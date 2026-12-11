/**
 * The chili family (Hot Chili, Double Chili, Chili Beam): a heat ring rolling out to the blast
 * radius, crackling sparks and a small scorch dot on the ground. Chili Beam's payoff: a dashed
 * targeting line in the shooter's team colour marks the strike column for 400 ms, then the beam
 * lands: a solid core exactly the real damage column (2 × halfWidth = 24 units) in a translucent
 * glow out to 48, a white flash and sparks where it meets the ground (no fire blast: the beam deals
 * no splash damage), and the shaft glows molten for 2 s. Its dust: warm puffs and chili sparks.
 */
import { WEAPONS } from '@game/shared';
import type { BattleFx } from '../../../battle/fx';
import { AIM_MS, BEAM_MS } from '../beam';
import { spawnDebris } from '../blast';
import type { DustLook, FamilyFx } from './base';
import { DEFAULT_FAMILY, spawnDust } from './base';

/** The beam's half width: the real damage column is twice it. */
export const BEAM_HALF_WIDTH = (() => {
  const b = WEAPONS['chili-beam'].behavior;
  return b.kind === 'beam' ? b.halfWidth : 0;
})();

const CRACKLE = ['#ff5a2a', '#ffd23a'] as const;
const CRACKLE_SPARKS = 10;
const BEAM_SPARKS = 12;
const SCORCH_R = 0.3;
const SCORCH_MS = 1500;
const MOLTEN_MS = 2000;
export const CHILI_DUST: DustLook = { puff: '#ffd9b0', kind: 'spark', bits: CRACKLE };

export const CHILI_FX: FamilyFx = {
  ...DEFAULT_FAMILY,
  /** Flame tongues, long and short, round a white-hot core (Hot and Double Chili). */
  blast: { shape: 'heat', fire: ['#fff1a8', '#ff5a2a', '#b8241a'], smoke: '#8a6a6a', shock: '#fff1a8' },
  trail: 'glow',
  onImpact(fx, imp, now) {
    // A strike's look is the beam's (`chiliBeam`), with no blast of its own.
    if (imp.kind !== 'explosion' || !(imp.radius > 0)) return;
    const { x, y, radius: r } = imp;
    spawnDebris(fx.particles, x, y, imp.slot, fx.terrainColors, fx.rand);
    fx.pulse('heat', x, y, r, now);
    crackle(fx, x, y, CRACKLE_SPARKS, 450);
    // On the crater floor, once the crater is dug (the terrain change follows the explosion).
    fx.later(now, (at) => {
      const ground = fx.groundBelow(x, y);
      if (ground !== null) fx.decal('scorch', x, ground, r * SCORCH_R, at + SCORCH_MS);
    });
  },
  onShotStart(fx, impacts, start) {
    for (const s of impacts) {
      if (s.kind !== 'strike') continue;
      const landAt = start + s.t;
      const color = fx.shotColor;
      fx.later(Math.max(start, landAt - AIM_MS), (at) => fx.column('aim', s.x, s.y, s.y, 0, at, landAt, color));
    }
  },
  dust(fx, x, y) {
    spawnDust(fx, x, y, CHILI_DUST);
  },
};

/**
 * The Chili Beam lands on column `x` at world time `now`, meeting the ground at `fromY` and digging
 * its shaft to `toY`: the beam for 500 ms, the flash's sparks, and the molten shaft for 2 s.
 */
export function chiliBeam(fx: BattleFx, x: number, fromY: number, toY: number, now: number): void {
  fx.column('beam', x, fromY, toY, BEAM_HALF_WIDTH, now, now + BEAM_MS);
  crackle(fx, x, fromY, BEAM_SPARKS, 520);
  const depth = Math.abs(toY - fromY);
  if (depth > 0) fx.decal('molten', x, (fromY + toY) / 2, depth / 2, now + MOLTEN_MS, BEAM_HALF_WIDTH);
}

/** `n` additive chili sparks flying up and out from (x, y), up to `speed` units per second. */
function crackle(fx: BattleFx, x: number, y: number, n: number, speed: number): void {
  const rand = fx.rand;
  for (let i = 0; i < n; i++) {
    const a = -Math.PI * (0.08 + (0.84 * (i + rand())) / n);
    const v = speed * (0.55 + 0.45 * rand());
    fx.particles.spawn({
      kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, lifeMs: 300, size: 10,
      color: CRACKLE[i % CRACKLE.length]!, additive: true, drag: 3, gravity: 600, fadeFrom: 0.35,
    });
  }
}
