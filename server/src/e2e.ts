import type { GameServerOptions } from './app';

/** The match seed in e2e mode, so every e2e run sees the same start delays and winds. */
export const E2E_SEED = 20261122;

/**
 * What `GAME_E2E=1` changes (see index.ts): a fixed seed, the flat `e2e-flat` map allowed, and a
 * roomier hello limit for browsers that all connect from one address. Turns keep the real 20 s.
 */
export const E2E_OPTIONS: Omit<GameServerOptions, 'port' | 'staticDir'> = {
  seed: () => E2E_SEED,
  extraMaps: ['e2e-flat'],
  helloLimit: { capacity: 50, refillPerSec: 5 },
};
