import type { RankBadge } from '@paw/shared';
import { rankBadgeCanvas, rankBadgeTitle } from './art';
import { h } from './dom';

/**
 * A 20 px rank insignia for menus and rows. The tier name (or how to get ranked) is the canvas's
 * hover title; the wrapper carries no text, so screen readers announce the name once.
 */
export function rankBadgeEl(badge: RankBadge): HTMLElement {
  const canvas = rankBadgeCanvas(badge, 20);
  canvas.title = rankBadgeTitle(badge);
  return h('span', { class: `rank-badge ${badge.unranked ? 'unranked' : `tier-${badge.tier}`}` }, canvas);
}
