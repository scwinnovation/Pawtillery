/**
 * The crate family (Cabbage, Twin Sprouts, Mega Melon): the classic fire blast with sparks and
 * debris. Mega Melon's payoff: rind chunks burst out, and 180 ms later a second pulse inside the
 * same radius (a core re-flare to 0.7r and a shock ring out to r, not a new fire blast) leaves a
 * seed-splat decal on the ground below for 1.5 s. Its dust: grey smoke and yellow sparks.
 */
import type { DustLook, FamilyFx } from './base';
import { DEFAULT_FAMILY, spawnDust } from './base';

const RIND = ['#2f7a32', '#4f9a3a', '#9fd46a'] as const;
const RIND_CHUNKS = 6;
const RIND_SIZE = 15;
const SECOND_PULSE_MS = 180;
const FLARE_R = 0.7;
const SPLAT_R = 0.8;
const SPLAT_MS = 1500;
export const CRATE_DUST: DustLook = { puff: '#e4ddd2', kind: 'spark', bits: ['#ffe066'] };

export const CRATE_FX: FamilyFx = {
  ...DEFAULT_FAMILY,
  trail: 'smoke',
  dust(fx, x, y) {
    spawnDust(fx, x, y, CRATE_DUST);
  },
  onImpact(fx, imp, now) {
    DEFAULT_FAMILY.onImpact(fx, imp, now);
    if (imp.weapon !== 'mega-melon' || imp.kind !== 'explosion' || !(imp.radius > 0)) return;
    const rand = fx.rand;
    // Rind chunks fanned upward, -15° to -165°.
    for (let i = 0; i < RIND_CHUNKS; i++) {
      const a = -Math.PI * (0.08 + (0.84 * (i + rand())) / RIND_CHUNKS);
      const v = 380 + rand() * 180;
      fx.particles.spawn({
        kind: 'shard', x: imp.x, y: imp.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, lifeMs: 1100, size: RIND_SIZE,
        color: RIND[i % RIND.length]!, gravity: 1400, spin: (rand() * 2 - 1) * 12, bounce: 0.3, fadeFrom: 0.75,
      });
    }
    const { x, y, radius: r } = imp;
    fx.later(now + SECOND_PULSE_MS, (at) => {
      fx.pulse('flare', x, y, r * FLARE_R, at);
      fx.pulse('shock', x, y, r, at);
      // On the ground under the impact (a direct hit bursts mid-body); none over a gap.
      const ground = fx.groundBelow(x, y);
      if (ground !== null) fx.decal('splat', x, ground, r * SPLAT_R, at + SPLAT_MS);
    });
  },
};
