import type { RankBadge } from '@paw/shared';
import { rankBadgeCanvas, rankBadgeTitle } from './art';
import { h } from './dom';

/** A 20 px rank insignia for menus and rows, with the tier name (or how to get ranked) on hover. */
export function rankBadgeEl(badge: RankBadge): HTMLElement {
  return h('span', {
    class: `rank-badge ${badge.unranked ? 'unranked' : `tier-${badge.tier}`}`,
    title: rankBadgeTitle(badge),
  }, rankBadgeCanvas(badge, 20));
}
