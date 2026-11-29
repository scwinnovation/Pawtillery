import { RANK_TIERS, type Look, type MatchResult, type MatchRewardsMessage, type RankBadge, type TeamId } from '@game/shared';
import { rankBadgeLabel } from '../art';
import { characterPortrait } from '../portrait';
import { h, replaceChildren, toast } from '../dom';
import { errorText, listen, request } from '../net';
import { rankBadgeEl } from '../rank-badge';
import type { AppContext, Screen } from '../router';
import { scope, type Scope } from '../scope';
import { nameLink, signed, type ProfileTracker } from './profile';

/** The results stay up at least this long, even when the room is already waiting. */
export const RESULTS_MIN_MS = 3000;
/**
 * How long signed-in players see "saving…" before the rewards settle quietly without it (a
 * forfeit, or a drop during the grace period, gets no `match.rewards`; `account.state` still
 * brings the header's gold up to date).
 */
export const REWARDS_WAIT_MS = 5000;
const CONFETTI = 42;
const CONFETTI_COLORS = ['var(--sun)', 'var(--pink)', 'var(--blue)', 'var(--green)', 'var(--violet)', 'var(--orange)', 'var(--teal)'];

export interface ResultsData {
  result: MatchResult;
  /** Each unit's look, by player id (for the top damage dealer's portrait). */
  looks: Record<string, Look>;
  /** The signed-in players' accounts and rank badges, by player id (guests are absent). */
  accounts?: Record<string, { accountId: string; rank?: RankBadge }>;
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
 * is `waiting` again) and the results have been up for `RESULTS_MIN_MS`, but not while a profile
 * opened from here is still open.
 */
export function resultsScreen(): Screen {
  const s = scope();

  return {
    mount(root, ctx: AppContext, raw) {
      const { result, looks } = raw as ResultsData;
      const meId = ctx.me?.id;
      // Who was signed in: as the battle saw it, else as the room has it now.
      const accounts: NonNullable<ResultsData['accounts']> = { ...(raw as ResultsData).accounts };
      for (const m of ctx.room?.members ?? []) {
        if (m.accountId && !accounts[m.playerId]) accounts[m.playerId] = { accountId: m.accountId, rank: m.rank };
      }
      // Rewards are a signed-in thing: guests see none of it.
      const withRewards = ctx.account !== null;
      const rewardCells = new Map<string, HTMLElement>();
      /** Profiles opened from this screen: while one is up, it doesn't go back to the room under it. */
      let profilesOpen = 0;
      const tracker: ProfileTracker = {
        opened: () => { profilesOpen++; },
        closed: () => {
          profilesOpen--;
          if (s.alive) back();
        },
      };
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
                  h('span', { class: 'portrait-frame big' }, mvpLook ? characterPortrait(mvpLook.character) : null),
                  h('figcaption', null,
                    h('span', { class: 'results-mvp-label' }, '★ Top damage'),
                    h('strong', { class: 'results-mvp-name' }, mvp.nickname),
                    h('span', { class: 'results-mvp-dmg' }, `${mvp.damageDealt} damage`)))
              : null,
            h('div', { class: 'table-wrap results-table-wrap' },
              h('table', { class: 'results-table' },
                h('thead', null, h('tr', null,
                  h('th', { scope: 'col' }, 'Player'),
                  h('th', { scope: 'col' }, 'Team'),
                  h('th', { scope: 'col', class: 'num' }, 'Damage'),
                  h('th', { scope: 'col', class: 'num' }, 'Kills'),
                  h('th', { scope: 'col', class: 'num' }, 'Shots'),
                  withRewards ? h('th', { scope: 'col', class: 'col-rewards' }, 'Rewards') : null)),
                h('tbody', null, rows.map((r) => {
                  const tr = row(ctx, s, tracker, r, r.playerId === meId, result.winner, accounts[r.playerId]);
                  if (withRewards) {
                    const cell = h('td', { class: 'col-rewards' });
                    if (accounts[r.playerId]) rewardCells.set(r.playerId, cell);
                    tr.appendChild(cell);
                  }
                  return tr;
                }))))),
          h('footer', { class: 'results-foot' },
            h('p', { class: 'results-status muted', role: 'status' }, 'Back to the room in a moment…'),
            leave))));

      if (withRewards) {
        // "saving…" until the rewards come (they usually came already, during the end beat).
        let settled = false;
        // Only this match's rewards: every player they name played in it.
        const ours = (msg: MatchRewardsMessage) => msg.perPlayer.every((p) => result.players.some((r) => r.playerId === p.playerId));
        const show = (msg: MatchRewardsMessage) => {
          if (!ours(msg)) return;
          settled = true;
          for (const [playerId, cell] of rewardCells) {
            const entry = msg.perPlayer.find((p) => p.playerId === playerId);
            replaceChildren(cell, entry ? rewardsOf(entry, playerId === meId ? msg.mine : undefined) : null);
          }
        };
        const saving = () => {
          for (const cell of rewardCells.values()) replaceChildren(cell, h('span', { class: 'reward-saving' }, 'saving…'));
        };
        if (ctx.rewards && ours(ctx.rewards)) show(ctx.rewards);
        else {
          saving();
          s.timeout(() => {
            if (!settled) for (const cell of rewardCells.values()) replaceChildren(cell);
          }, REWARDS_WAIT_MS);
        }
        s.add(listen(ctx.socket, 'match.rewards', s.guard((msg) => show(msg))));
      }

      // Back to the room: once it is waiting again and the results have had their moment.
      let waiting = ctx.room?.status === 'waiting';
      let held = true;
      const back = () => {
        if (waiting && !held && profilesOpen === 0) ctx.router.show('room');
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

const tierIndex = (b: RankBadge): number => RANK_TIERS.findIndex((t) => t.id === b.tier);

/** Up (1), down (-1) or the same (0). Earning a first rank is up; tiers hidden while unranked don't count. */
function rankMove(before: RankBadge, after: RankBadge): number {
  if (after.unranked) return 0;
  if (before.unranked) return 1;
  return Math.sign(tierIndex(after) - tierIndex(before));
}

/** One player's gold, a rank change, and (your own row only) your rating change. */
function rewardsOf(entry: MatchRewardsMessage['perPlayer'][number], mine?: MatchRewardsMessage['mine']): HTMLElement {
  const move = entry.rankBefore && entry.rankAfter ? rankMove(entry.rankBefore, entry.rankAfter) : 0;
  const label = entry.rankAfter ? rankBadgeLabel(entry.rankAfter) : '';
  return h('span', { class: 'rewards' },
    h('span', { class: 'reward-gold', title: 'Gold earned' }, `🪙 +${entry.gold}`),
    mine
      ? h('span', { class: `reward-delta${mine.ratingAfter < mine.ratingBefore ? ' minus' : ''}`, title: 'Rating change' },
          signed(mine.ratingAfter - mine.ratingBefore))
      : null,
    move !== 0 && entry.rankAfter
      ? h('span', {
          class: `reward-rank ${move > 0 ? 'up' : 'down'}`,
          title: `${move > 0 ? 'Ranked up' : 'Ranked down'} to ${label}`,
        }, h('span', { 'aria-hidden': 'true' }, move > 0 ? '▲' : '▼'), rankBadgeEl(entry.rankAfter))
      : null);
}

function row(
  ctx: AppContext, s: Scope, track: ProfileTracker, r: Row, isMe: boolean, winner: TeamId | 'draw', account?: { accountId: string; rank?: RankBadge },
): HTMLTableRowElement {
  return h('tr', { class: `team-${r.team}${isMe ? ' me' : ''}${r.team === winner ? ' won' : ''}` },
    h('th', { scope: 'row', class: 'results-name' },
      account?.rank ? rankBadgeEl(account.rank) : null,
      nameLink(ctx, s, r.nickname, account?.accountId, '', track),
      isMe ? h('span', { class: 'you' }, ' (you)') : null),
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
