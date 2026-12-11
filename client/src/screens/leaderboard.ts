import { RANKED_MIN_GAMES, type Look, type LeaderboardView, type RankBadge } from '@game/shared';
import { characterPortrait } from '../portrait';
import { h, openModal, replaceChildren } from '../dom';
import { errorText, request } from '../net';
import { rankBadgeEl } from '../rank-badge';
import type { AppContext } from '../router';
import { scope } from '../scope';
import { nameLink } from './profile';

interface Row {
  position: number | null;
  accountId: string;
  nickname: string;
  look: Look;
  rank: RankBadge;
  rating?: number;
  me: boolean;
  pinned?: boolean;
}

/**
 * The ladder's top 100 in a modal: place, badge, portrait and name (a name opens that profile).
 * Ratings show on your own row only. Outside the top 100 (or unplaced) your row is pinned at the
 * bottom; inside it, highlighted in place. Returns `close`, which also closes a profile it opened.
 */
export function openLeaderboard(ctx: AppContext): () => void {
  const s = scope();
  const body = h('div', { class: 'leaderboard' }, h('p', { class: 'modal-loading', role: 'status' }, 'Loading…'));
  const closeBtn = h('button', { type: 'button', class: 'btn btn-plain', on: { click: () => close() } }, 'Close');
  const close = openModal('🏆 Leaderboard', [body, h('div', { class: 'form-actions modal-foot' }, closeBtn)], () => s.dispose(), { panelClass: 'leaderboard-modal' });

  const row = (r: Row): HTMLElement =>
    h('li', { class: `lb-row${r.me ? ' me' : ''}${r.pinned ? ' pinned' : ''}${r.position !== null && r.position <= 3 ? ` podium p${r.position}` : ''}` },
      h('span', { class: 'lb-pos' }, r.position === null ? '—' : String(r.position)),
      rankBadgeEl(r.rank),
      h('span', { class: 'portrait-frame tiny' }, characterPortrait(r.look.character)),
      nameLink(ctx, s, r.nickname, r.accountId, 'lb-name'),
      r.me && r.position === null ? h('span', { class: 'lb-unplaced muted' }, 'Unplaced') : null,
      r.me && r.rating !== undefined ? h('span', { class: 'lb-rating' }, `Rating ${r.rating}`) : null);

  const render = (v: LeaderboardView) => {
    const myId = ctx.account?.id;
    const rows: Row[] = v.top.map((e, i) => ({ ...e, position: i + 1, me: e.accountId === myId }));
    const a = ctx.account;
    if (a && v.me && !rows.some((r) => r.me)) {
      rows.push({
        position: v.me.position, accountId: a.id, nickname: a.nickname, look: a.look, rank: a.rank,
        rating: v.me.rating, me: true, pinned: true,
      });
    }
    replaceChildren(body,
      v.top.length === 0
        ? h('p', { class: 'empty-note' }, `No ranked players yet. Play ${RANKED_MIN_GAMES} ranked matches to get on the ladder!`)
        : null,
      rows.length > 0 ? h('ol', { class: 'lb-list' }, rows.map(row)) : null);
    // Your own row in view: highlighted in place, or pinned at the bottom.
    body.querySelector('.lb-row.me')?.scrollIntoView?.({ block: 'nearest' });
  };

  void request(ctx.socket, 'leaderboard.get', {}).then((res) => {
    if (!s.alive) return;
    if (!res.ok) replaceChildren(body, h('p', { class: 'form-error', role: 'alert' }, errorText(res.error)));
    else render(res.value as LeaderboardView);
  });

  return close;
}
