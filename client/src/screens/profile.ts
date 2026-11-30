import {
  MAPS,
  VEHICLES,
  VEHICLE_IDS,
  type AccountStats,
  type AccountSummary,
  type HistoryRow,
  type ProfileView,
  type VehicleId,
} from '@game/shared';
import { rankBadgeLabel } from '../art';
import { characterPortrait } from '../portrait';
import { h, openModal, replaceChildren } from '../dom';
import { errorText, request } from '../net';
import { rankBadgeEl } from '../rank-badge';
import type { AppContext } from '../router';
import { scope, type Scope } from '../scope';

/** Told when a profile opened from a name link opens and closes (to hold a screen while it's up). */
export interface ProfileTracker { opened(): void; closed(): void }

/**
 * A player's name. A signed-in player's is a button that opens their profile (its modal closes
 * with `s`); a guest's is plain text. Always a text node, never markup.
 */
export function nameLink(
  ctx: AppContext, s: Scope, nickname: string, accountId: string | undefined, cls = '', track?: ProfileTracker,
): HTMLElement {
  const open = ctx.openProfile;
  if (!accountId || !open) return h('span', cls ? { class: cls } : null, nickname);
  return h('button', {
    type: 'button',
    class: `name-link${cls ? ` ${cls}` : ''}`,
    title: 'See profile',
    on: {
      click: () => {
        track?.opened();
        s.add(track ? open(accountId, () => track.closed()) : open(accountId));
      },
    },
  }, nickname);
}

const RESULT_LETTER: Record<HistoryRow['result'], string> = { win: 'W', loss: 'L', draw: 'D' };
const RESULT_WORD: Record<HistoryRow['result'], string> = { win: 'Win', loss: 'Loss', draw: 'Draw' };

const count = (n: number): string => n.toLocaleString('en-US');

/** "+20", "−14" (a real minus sign), "±0". */
export function signed(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0';
}

/** The most-played vehicle, or null before the first match. */
export function favouriteVehicle(vehicles: AccountStats['vehicles']): VehicleId | null {
  let best: VehicleId | null = null;
  for (const id of VEHICLE_IDS) if ((vehicles[id] ?? 0) > 0 && (best === null || vehicles[id] > vehicles[best])) best = id;
  return best;
}

/** A long local date: "December 20, 2026" (in the browser's language). */
export const longDate = (ms: number): string =>
  new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
const shortDate = (ms: number): string => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function statsList(stats: AccountStats): HTMLElement {
  const fav = favouriteVehicle(stats.vehicles);
  const rate = stats.matches > 0 ? `${Math.round((100 * stats.wins) / stats.matches)}%` : '—';
  const entries: [string, string][] = [
    ['Matches', count(stats.matches)],
    ['W / L / D', `${stats.wins} / ${stats.losses} / ${stats.draws}`],
    ['Win rate', rate],
    ['Ranked W / L / D', `${stats.rankedWins} / ${stats.rankedLosses} / ${stats.rankedDraws}`],
    ['Kills', count(stats.kills)],
    ['Damage', count(stats.damage)],
    ['Shots', count(stats.shots)],
    ['Favourite ride', fav ? VEHICLES[fav].name : '—'],
  ];
  return h('dl', { class: 'profile-stats' },
    entries.map(([label, value]) => h('div', { class: 'profile-stat' }, h('dt', null, label), h('dd', null, value))));
}

/** Matches played per ride, most played first (ties in the vehicle list's order), zeros left out. */
export function ridesPlayed(vehicles: AccountStats['vehicles']): Array<[VehicleId, number]> {
  return VEHICLE_IDS.map((id): [VehicleId, number] => [id, vehicles[id] ?? 0])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
}

/** The per-ride list (spec 5.6), as compact chips; null before the first match. */
function ridesList(stats: AccountStats): HTMLElement | null {
  const rides = ridesPlayed(stats.vehicles);
  if (rides.length === 0) return null;
  return h('ul', { class: 'profile-rides', 'aria-label': 'Matches per ride' },
    rides.map(([id, n]) => h('li', { class: 'profile-ride', title: `${VEHICLES[id].name}: ${n} match${n === 1 ? '' : 'es'}` },
      h('span', { class: 'ride-name' }, VEHICLES[id].name),
      h('span', { class: 'ride-count' }, count(n)))));
}

function historyTable(rows: HistoryRow[], own: boolean): HTMLElement {
  if (rows.length === 0) return h('p', { class: 'empty-note' }, 'No matches yet. Go play one!');
  return h('div', { class: 'table-wrap history-wrap' },
    h('table', { class: 'history-table' },
      h('thead', null, h('tr', null,
        h('th', { scope: 'col' }, 'Date'),
        h('th', { scope: 'col' }, 'Map'),
        h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Ranked')),
        h('th', { scope: 'col' }, 'Team'),
        h('th', { scope: 'col' }, 'Result'),
        own ? h('th', { scope: 'col', class: 'num' }, 'Δ') : null,
        h('th', { scope: 'col', class: 'num' }, 'Gold'),
        h('th', { scope: 'col', class: 'num' }, 'Dmg'))),
      h('tbody', null, rows.map((r) => h('tr', { class: `history-row ${r.result}` },
        h('td', { class: 'history-date' }, shortDate(r.at)),
        h('td', { class: 'history-map' }, MAPS[r.mapId]?.name ?? r.mapId),
        h('td', null, r.ranked ? h('span', { class: 'history-ranked', title: 'Ranked', 'aria-label': 'Ranked' }, '🏆') : null),
        h('td', null, h('span', { class: `history-team team-${r.team}`, title: `Team ${r.team}`, 'aria-label': `Team ${r.team}` }, r.team)),
        h('td', null, h('span', { class: `history-result ${r.result}`, title: RESULT_WORD[r.result], 'aria-label': RESULT_WORD[r.result] },
          RESULT_LETTER[r.result])),
        own ? h('td', { class: 'num' }, r.ratingDelta !== null && r.ranked ? h('span', { class: `history-delta${r.ratingDelta < 0 ? ' minus' : ''}` }, signed(r.ratingDelta)) : null) : null,
        h('td', { class: 'num' }, `🪙 ${r.gold}`),
        h('td', { class: 'num' }, count(r.damage)))))));
}

/**
 * An account's profile in a modal: badge, name, portrait, ladder place, stats and the last 20
 * matches. Your own adds your rating and Rename, Sign out and Delete account. Returns `close`.
 */
export function openProfile(ctx: AppContext, accountId: string, onClose?: () => void): () => void {
  const s = scope();
  const body = h('div', { class: 'profile' }, h('p', { class: 'modal-loading', role: 'status' }, 'Loading…'));
  const closeBtn = h('button', { type: 'button', class: 'btn btn-plain', on: { click: () => close() } }, 'Close');
  const close = openModal('Player profile', [body, h('div', { class: 'form-actions modal-foot' }, closeBtn)], () => {
    s.dispose();
    onClose?.();
  }, { panelClass: 'profile-modal' });

  void request(ctx.socket, 'profile.get', { accountId }).then((res) => {
    if (!s.alive) return;
    if (!res.ok) {
      replaceChildren(body, h('p', { class: 'form-error', role: 'alert' }, errorText(res.error)));
      return;
    }
    render(res.value as ProfileView);
  });

  const render = (v: ProfileView) => {
    const name = h('h3', { class: 'profile-name' }, v.nickname);
    replaceChildren(body,
      h('header', { class: 'profile-head' },
        h('span', { class: 'portrait-frame profile-portrait' }, characterPortrait(v.look.character)),
        h('div', { class: 'profile-id' },
          name,
          h('div', { class: 'profile-rank' },
            rankBadgeEl(v.rank, 28),
            h('span', { class: 'profile-tier' }, rankBadgeLabel(v.rank)),
            h('span', { class: 'profile-position' }, v.position === null ? 'Unplaced' : `#${v.position} on the ladder`),
            v.isSelf && v.rating !== undefined ? h('span', { class: 'profile-rating' }, `Rating ${v.rating}`) : null))),
      statsList(v.stats),
      ridesList(v.stats),
      h('h4', { class: 'profile-section' }, 'Recent matches'),
      historyTable(v.history, v.isSelf),
      v.isSelf ? ownActions(v, name) : null);
  };

  /** Rename, Sign out and Delete account, on your own profile. */
  const ownActions = (v: ProfileView, name: HTMLElement): HTMLElement => {
    const input = h('input', {
      id: 'rename-input', class: 'text-input', type: 'text', maxlength: 16, value: v.nickname,
      autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'rename-error',
    });
    const save = h('button', { type: 'submit', class: 'btn btn-blue' }, 'Rename');
    const error = h('p', { id: 'rename-error', class: 'form-error rename-error', role: 'alert' });
    const rename = h('form', {
      class: 'rename-form',
      on: {
        submit: async (e) => {
          e.preventDefault();
          if (save.disabled) return;
          save.disabled = true;
          const res = await request(ctx.socket, 'account.rename', { nickname: input.value.trim() });
          if (!s.alive) return;
          save.disabled = false;
          if (res.ok) {
            const a = res.value as AccountSummary;
            name.textContent = a.nickname;
            input.value = a.nickname;
            error.textContent = '';
            return;
          }
          const at = ctx.account?.renameAvailableAt;
          error.textContent = res.error === 'rename-too-soon' && at ? `You can rename again on ${longDate(at)}` : errorText(res.error);
        },
      },
    },
    h('label', { class: 'field-label', for: 'rename-input' }, 'Name'),
    h('div', { class: 'rename-row' }, input, save),
    error);

    return h('section', { class: 'profile-own' },
      rename,
      h('p', { class: 'muted rename-hint' }, 'You can change your name once every 30 days.'),
      h('div', { class: 'profile-actions' },
        h('button', { type: 'button', class: 'btn btn-plain', on: { click: () => { close(); void ctx.signOut?.(); } } }, 'Sign out'),
        h('button', { type: 'button', class: 'btn btn-red', on: { click: () => confirmDelete() } }, 'Delete account…')));
  };

  /** A second modal: type DELETE, exactly, to enable the button. */
  const confirmDelete = () => {
    const input = h('input', {
      id: 'delete-confirm', class: 'text-input', type: 'text', autocomplete: 'off', spellcheck: 'false',
      autocapitalize: 'characters', 'aria-describedby': 'delete-note',
    });
    const go = h('button', { type: 'submit', class: 'btn btn-red', disabled: true }, 'Delete forever');
    const cancel = h('button', { type: 'button', class: 'btn btn-plain', on: { click: () => closeDialog() } }, 'Cancel');
    const error = h('p', { class: 'form-error', role: 'alert' });
    /** While the delete is out, the dialog stays: no Cancel, Escape or backdrop tap. */
    let busy = false;
    const sync = () => {
      go.disabled = busy || input.value !== 'DELETE';
      cancel.disabled = busy;
      input.readOnly = busy;
    };
    input.addEventListener('input', sync);
    const form = h('form', {
      class: 'delete-form',
      on: {
        submit: async (e) => {
          e.preventDefault();
          if (busy || input.value !== 'DELETE' || !ctx.deleteAccount) return;
          busy = true;
          sync();
          const res = await ctx.deleteAccount();
          busy = false;
          if (res.ok) {
            closeDialog();
            close();
            return;
          }
          if (!s.alive) return;
          error.textContent = errorText(res.error);
          sync();
        },
      },
    },
    h('p', { id: 'delete-note', class: 'delete-note' },
      'This deletes your account for good: its name, gold, rank and match history. It can’t be undone.'),
    h('label', { class: 'field-label', for: 'delete-confirm' }, 'Type DELETE to confirm'),
    input,
    error,
    h('div', { class: 'form-actions' },
      cancel,
      go));
    const closeDialog = openModal('Delete your account?', form, undefined, { panelClass: 'delete-modal', canDismiss: () => !busy });
    s.add(closeDialog);
  };

  return close;
}
