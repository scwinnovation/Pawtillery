import type { CatLook, MatchResult, TeamId } from '@paw/shared';
import { catPortrait } from '../cat-portrait';
import { h, toast } from '../dom';
import { errorText, listen, request } from '../net';
import type { AppContext, Screen } from '../router';
import { scope } from '../scope';

/** The results stay up at least this long, even when the room is already waiting. */
export const RESULTS_MIN_MS = 3000;
const CONFETTI = 42;
const CONFETTI_COLORS = ['var(--sun)', 'var(--pink)', 'var(--blue)', 'var(--green)', 'var(--violet)', 'var(--orange)', 'var(--teal)'];

export interface ResultsData {
  result: MatchResult;
  /** Each cat's look, by player id (for the top damage dealer's portrait). */
  looks: Record<string, CatLook>;
}

type Row = MatchResult['players'][number];

/** Winners first (on a draw, nobody), then by damage. */
function ranked(result: MatchResult): Row[] {
  const won = (r: Row) => (r.team === result.winner ? 0 : 1);
  return [...result.players].sort((a, b) => won(a) - won(b) || b.damageDealt - a.damageDealt);
}

/**
 * After a match: "Victory!", "Defeat" or "Draw" for me, the winning team, the top damage dealer's
 * portrait and everyone's numbers. Goes back to the room once the server has reset it (the room
 * is `waiting` again) and the results have been up for `RESULTS_MIN_MS`.
 */
export function resultsScreen(): Screen {
  const s = scope();

  return {
    mount(root, ctx: AppContext, raw) {
      const { result, looks } = raw as ResultsData;
      const meId = ctx.me?.id;
      const myTeam = result.players.find((p) => p.playerId === meId)?.team;
      const win = result.winner !== 'draw' && result.winner === myTeam;
      const title = result.winner === 'draw' ? 'Draw' : !myTeam ? `Team ${result.winner} wins!` : win ? 'Victory!' : 'Defeat';
      const outcome = result.winner === 'draw' ? 'draw' : win ? 'win' : 'loss';

      const rows = ranked(result);
      const mvp = rows.reduce<Row | undefined>((best, r) => (!best || r.damageDealt > best.damageDealt ? r : best), undefined);
      const mvpLook = mvp && (looks[mvp.playerId] ?? ctx.room?.members.find((m) => m.playerId === mvp.playerId)?.look);

      const leave = h('button', {
        type: 'button',
        class: 'btn btn-red',
        on: {
          click: async () => {
            leave.disabled = true;
            const res = await request(ctx.socket, 'room.leave', {});
            if (!s.alive) return;
            leave.disabled = false;
            if (!res.ok) toast(errorText(res.error), 'error');
          },
        },
      }, 'Leave');

      root.appendChild(h('main', { class: `screen results-screen ${outcome}` },
        win ? confetti() : null,
        h('section', { class: 'panel results-card', 'aria-labelledby': 'results-title' },
          h('header', { class: 'results-head' },
            h('h1', { id: 'results-title', class: 'logo results-title' }, title),
            h('p', { class: 'results-sub' },
              result.winner === 'draw'
                ? h('span', { class: 'results-winner draw' }, 'Nobody wins this one')
                : h('span', { class: `results-winner team-${result.winner}` }, `Team ${result.winner} wins!`),
              h('span', { class: 'results-turns' }, `${result.turns} turn${result.turns === 1 ? '' : 's'}`))),
          h('div', { class: 'results-body' },
            mvp
              ? h('figure', { class: `results-mvp team-${mvp.team}` },
                  h('span', { class: 'portrait-frame big' }, mvpLook ? catPortrait(mvpLook) : null),
                  h('figcaption', null,
                    h('span', { class: 'results-mvp-label' }, '★ Top damage'),
                    h('strong', { class: 'results-mvp-name' }, mvp.nickname),
                    h('span', { class: 'results-mvp-dmg' }, `${mvp.damageDealt} damage`)))
              : null,
            h('div', { class: 'table-wrap results-table-wrap' },
              h('table', { class: 'results-table' },
                h('thead', null, h('tr', null,
                  h('th', { scope: 'col' }, 'Cat'),
                  h('th', { scope: 'col' }, 'Team'),
                  h('th', { scope: 'col', class: 'num' }, 'Damage'),
                  h('th', { scope: 'col', class: 'num' }, 'Kills'),
                  h('th', { scope: 'col', class: 'num' }, 'Shots'))),
                h('tbody', null, rows.map((r) => row(r, r.playerId === meId, result.winner)))))),
          h('footer', { class: 'results-foot' },
            h('p', { class: 'results-status muted', role: 'status' }, 'Back to the room in a moment…'),
            leave))));

      // Back to the room: once it is waiting again and the results have had their moment.
      let waiting = ctx.room?.status === 'waiting';
      let held = true;
      const back = () => {
        if (waiting && !held) ctx.router.show('room');
      };
      s.timeout(() => {
        held = false;
        back();
      }, RESULTS_MIN_MS);
      s.add(listen(ctx.socket, 'room.state', s.guard((state) => {
        if (state?.status !== 'waiting') return; // null: app.ts goes to the lobby
        waiting = true;
        back();
      })));
    },
    unmount() {
      s.dispose();
    },
  };
}

function row(r: Row, isMe: boolean, winner: TeamId | 'draw'): HTMLTableRowElement {
  return h('tr', { class: `team-${r.team}${isMe ? ' me' : ''}${r.team === winner ? ' won' : ''}` },
    h('th', { scope: 'row', class: 'results-name' }, r.nickname, isMe ? h('span', { class: 'you' }, ' (you)') : null),
    h('td', null, h('span', { class: `team-tag team-${r.team}`, 'aria-label': `Team ${r.team}` }, r.team)),
    h('td', { class: 'num' }, r.damageDealt),
    h('td', { class: 'num' }, r.kills),
    h('td', { class: 'num' }, r.shotsFired));
}

/** Paper confetti falling behind the card (pure CSS; none under reduced motion). */
function confetti(): HTMLElement {
  return h('div', { class: 'confetti', 'aria-hidden': 'true' },
    Array.from({ length: CONFETTI }, (_, i) => h('i', {
      style: {
        '--x': `${(i * 97) % 100}%`,
        '--delay': `${-((i * 0.37) % 3.2).toFixed(2)}s`,
        '--dur': `${2.6 + ((i * 7) % 10) / 6}s`,
        '--spin': `${(i % 2 ? 1 : -1) * (300 + ((i * 53) % 400))}deg`,
        '--drift': `${((i * 31) % 60) - 30}px`,
        '--c': CONFETTI_COLORS[i % CONFETTI_COLORS.length]!,
      },
    })));
}
