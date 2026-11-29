import { describe, expect, test } from 'vitest';
import {
  RANK_TIERS, START_RATING, RANKED_MIN_GAMES, PAIR_WINDOW_MS, MATCH_GOLD_CAP, MIN_TURNS_FOR_GOLD,
  RENAME_COOLDOWN_MS, tierFor, rankBadge, expectedScore, kFactor, nextRating, teamRating, matchGold,
} from '../src';

describe('rank tiers', () => {
  test('constants', () => {
    expect(START_RATING).toBe(1000);
    expect(RANKED_MIN_GAMES).toBe(5);
    expect(PAIR_WINDOW_MS).toBe(600_000);
    expect(MATCH_GOLD_CAP).toBe(100);
    expect(MIN_TURNS_FOR_GOLD).toBe(3);
    expect(RENAME_COOLDOWN_MS).toBe(30 * 86_400_000);
  });
  test('tier table', () => {
    expect(RANK_TIERS.map((t) => t.name)).toEqual([
      'Kitten', 'Alley Cat', 'House Cat', 'Tomcat', 'Prowler', 'Night Hunter', 'Big Cat', 'Lion Heart',
    ]);
    expect(RANK_TIERS.map((t) => t.min)).toEqual([0, 900, 1050, 1200, 1350, 1500, 1700, 1900]);
  });
  test('boundaries', () => {
    expect(tierFor(0)).toBe('kitten');
    expect(tierFor(899)).toBe('kitten');
    expect(tierFor(900)).toBe('alley-cat');
    expect(tierFor(1049)).toBe('alley-cat');
    expect(tierFor(1050)).toBe('house-cat');
    expect(tierFor(1199)).toBe('house-cat');
    expect(tierFor(1200)).toBe('tomcat');
    expect(tierFor(1350)).toBe('prowler');
    expect(tierFor(1500)).toBe('night-hunter');
    expect(tierFor(1700)).toBe('big-cat');
    expect(tierFor(1899)).toBe('big-cat');
    expect(tierFor(1900)).toBe('lion-heart');
    expect(tierFor(5000)).toBe('lion-heart');
  });
  test('unranked below 5 games', () => {
    expect(rankBadge(1000, 4)).toEqual({ tier: 'alley-cat', unranked: true });
    expect(rankBadge(1000, 5)).toEqual({ tier: 'alley-cat', unranked: false });
  });
});

describe('elo', () => {
  test('expected score', () => {
    expect(expectedScore(1000, 1000)).toBeCloseTo(0.5);
    expect(expectedScore(1400, 1000)).toBeCloseTo(10 / 11, 5);
  });
  test('teamRating is the mean', () => {
    expect(teamRating([1000, 1200])).toBe(1100);
  });
  test('K factor switches after 10 games', () => {
    expect(kFactor(0)).toBe(40);
    expect(kFactor(9)).toBe(40);
    expect(kFactor(10)).toBe(24);
  });
  test('equal teams win gives +20 at K=40', () => {
    expect(nextRating(1000, 0, 0.5, 1)).toBe(1020);
    expect(nextRating(1000, 0, 0.5, 0)).toBe(980);
    expect(nextRating(1000, 0, 0.5, 0.5)).toBe(1000);
  });
  test('K=24 after 10 games', () => {
    expect(nextRating(1000, 10, 0.5, 1)).toBe(1012);
  });
  test('rounds and floors at 0', () => {
    expect(nextRating(5, 0, 0.5, 0)).toBe(0);
    expect(nextRating(1000, 0, 0.6, 1)).toBe(1016);
  });
});

describe('gold', () => {
  const base = { won: false, draw: false, damage: 0, kills: 0, forfeited: false, turns: 5 };
  test('win with damage and kill', () => {
    expect(matchGold({ ...base, won: true, damage: 1300, kills: 1 })).toBe(68);
  });
  test('draw and loss', () => {
    expect(matchGold({ ...base, draw: true })).toBe(35);
    expect(matchGold(base)).toBe(20);
  });
  test('caps at 100', () => {
    expect(matchGold({ ...base, won: true, damage: 100000, kills: 20 })).toBe(100);
  });
  test('fewer than 3 turns pays 0, 3 turns pays normally', () => {
    expect(matchGold({ ...base, won: true, damage: 1300, kills: 1, turns: 2 })).toBe(0);
    expect(matchGold({ ...base, won: true, damage: 1300, kills: 1, turns: 3 })).toBe(68);
  });
  test('forfeit gives 0', () => {
    expect(matchGold({ ...base, won: true, damage: 1300, kills: 1, forfeited: true })).toBe(0);
  });
});
