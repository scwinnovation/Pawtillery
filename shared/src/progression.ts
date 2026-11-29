// Progression rules: rank tiers, Elo rating maths, match gold. Pure functions, no I/O.

export type RankTier =
  | 'seed' | 'sprout' | 'seedling' | 'sapling' | 'bloom' | 'harvest' | 'prize-pumpkin' | 'golden-harvest';

export interface RankBadge { tier: RankTier; unranked: boolean }

/** Ascending by `min`. */
export const RANK_TIERS: { id: RankTier; name: string; min: number }[] = [
  { id: 'seed', name: 'Seed', min: 0 },
  { id: 'sprout', name: 'Sprout', min: 900 },
  { id: 'seedling', name: 'Seedling', min: 1050 },
  { id: 'sapling', name: 'Sapling', min: 1200 },
  { id: 'bloom', name: 'Bloom', min: 1350 },
  { id: 'harvest', name: 'Harvest', min: 1500 },
  { id: 'prize-pumpkin', name: 'Prize Pumpkin', min: 1700 },
  { id: 'golden-harvest', name: 'Golden Harvest', min: 1900 },
];

export const START_RATING = 1000;
export const RANKED_MIN_GAMES = 5;
export const PAIR_WINDOW_MS = 600_000;
export const MATCH_GOLD_CAP = 100;
export const MIN_TURNS_FOR_GOLD = 3;
export const RENAME_COOLDOWN_MS = 30 * 86_400_000;

export function tierFor(rating: number): RankTier {
  let tier = RANK_TIERS[0]!;
  for (const t of RANK_TIERS) if (rating >= t.min) tier = t;
  return tier.id;
}

/** Always carries the computed tier; the UI renders the unranked style when `unranked` is set. */
export function rankBadge(rating: number, rankedPlayed: number): RankBadge {
  return { tier: tierFor(rating), unranked: rankedPlayed < RANKED_MIN_GAMES };
}

export function expectedScore(teamRating: number, otherRating: number): number {
  return 1 / (1 + 10 ** ((otherRating - teamRating) / 400));
}

export function kFactor(rankedPlayed: number): number {
  return rankedPlayed < 10 ? 40 : 24;
}

export function nextRating(rating: number, rankedPlayed: number, expected: number, score: 0 | 0.5 | 1): number {
  return Math.max(0, Math.round(rating + kFactor(rankedPlayed) * (score - expected)));
}

export function teamRating(ratings: number[]): number {
  return ratings.reduce((a, b) => a + b, 0) / ratings.length;
}

export function matchGold(p: { won: boolean; draw: boolean; damage: number; kills: number; forfeited: boolean; turns: number }): number {
  if (p.forfeited || p.turns < MIN_TURNS_FOR_GOLD) return 0;
  const gold = 20 + (p.won ? 30 : p.draw ? 15 : 0) + Math.floor(p.damage / 100) + 5 * p.kills;
  return Math.min(MATCH_GOLD_CAP, gold);
}
