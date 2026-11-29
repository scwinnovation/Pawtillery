// Shared fixtures for the shot simulation tests (not a test file itself).
import { Terrain, MAT } from '../src/terrain';
import { type UnitState, type TeamId, settleUnit } from '../src/unit';
import { type ShotContext, type ShotEvent, type ShotInput, simulateShot } from '../src/shot';

export const W = 2400;
export const H = 1200;
export const GROUND = 800;

/** Flat dirt slab from y 800 to 1100 across the whole map. Built once, cloned per ctx. */
export const SLAB = (() => {
  const t = new Terrain(W, H);
  t.fillPolygon([[0, GROUND], [W, GROUND], [W, 1100], [0, 1100]], MAT.Dirt);
  return t;
})();

export function makeUnit(id: string, team: TeamId, x: number, over: Partial<UnitState> = {}): UnitState {
  return {
    id, playerId: `p-${id}`, nickname: `cat_${id}`, team, vehicle: 'crate-tank',
    look: { coat: 'orange', scarf: 'red' },
    x, y: 0, facing: team === 'A' ? 1 : -1, angle: 45,
    hp: 1000, maxHp: 1000, alive: true, delay: 0, ss: 0, items: [], lastTurnIndex: 0,
    stats: { damageDealt: 0, kills: 0, shotsFired: 0 }, connected: true, forfeited: false,
    ...over,
  };
}

/** Settles the units onto the terrain (the slab by default). */
export function makeCtx(units: UnitState[], terrain: Terrain = SLAB.clone()): ShotContext {
  for (const c of units) settleUnit(c, terrain);
  return { terrain, units, wind: { angleDeg: 0, strength: 0 }, suddenDeath: false };
}

export function input(over: Partial<ShotInput> = {}, mods: Partial<ShotInput['mods']> = {}): ShotInput {
  return {
    shooterId: 'a', slot: 's1', angle: 45, power: 50,
    mods: { double: false, teleport: false, powerSpice: false, ...mods },
    ...over,
  };
}

export const ofType = <K extends ShotEvent['type']>(events: ShotEvent[], type: K) =>
  events.filter((e): e is Extract<ShotEvent, { type: K }> => e.type === type);

/** Scan powers until `accept` likes the outcome. Each attempt gets a fresh world. */
export function scanPower(
  build: () => ShotContext,
  base: Partial<ShotInput>,
  mods: Partial<ShotInput['mods']>,
  accept: (events: ShotEvent[], ctx: ShotContext) => boolean,
) {
  for (let p = 0; p <= 100; p += 0.25) {
    const ctx = build();
    const out = simulateShot(ctx, input({ ...base, power: p }, mods));
    if (accept(out.events, ctx)) return { power: p, ctx, out };
  }
  throw new Error('no power satisfied the scan');
}
