import { RANK_TIERS, type RankBadge } from '@paw/shared';
import { h } from './dom';

/**
 * A rank badge for menus. Placeholder until the rank insignia art lands: a text pill with the tier
 * name (or "Unranked" before the placement games). Swap the body of this one function for the art.
 */
export function rankBadgeEl(badge: RankBadge): HTMLElement {
  const name = RANK_TIERS.find((t) => t.id === badge.tier)?.name ?? badge.tier;
  return badge.unranked
    ? h('span', { class: 'rank-badge unranked', title: 'Unranked: play 5 ranked matches to get a rank' }, 'Unranked')
    : h('span', { class: `rank-badge tier-${badge.tier}`, title: `Rank: ${name}` }, name);
}
