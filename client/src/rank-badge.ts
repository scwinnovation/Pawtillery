import type { RankBadge } from '@game/shared';
import { rankBadgeCanvas, rankBadgeTitle } from './art';
import { h } from './dom';

/**
 * A rank insignia for menus and rows (20 px unless `size` says otherwise). The tier name (or how
 * to get ranked) is the canvas's hover title; the wrapper carries no text, so screen readers
 * announce the name once.
 */
export function rankBadgeEl(badge: RankBadge, size = 20): HTMLElement {
  const canvas = rankBadgeCanvas(badge, size);
  canvas.title = rankBadgeTitle(badge);
  return h('span', { class: `rank-badge ${badge.unranked ? 'unranked' : `tier-${badge.tier}`}` }, canvas);
}
