/**
 * The popcorn family (Popcorn, Mega Popcorn, Popcorn Storm): a soft buttery puff inside the blast
 * radius that releases 10 popped kernels, which drift down over 2.5 s. Popcorn Storm's payoff: the
 * sky dims by 25% from the shot's start until 400 ms after its last sub-shell lands. Its dust:
 * buttery puffs and kernels.
 */
import { spawnDebris } from '../blast';
import type { DustLook, FamilyFx } from './base';
import { DEFAULT_FAMILY, spawnDust } from './base';

const KERNEL_COLORS = ['#fffbe8', '#ffcf4a'] as const;
const KERNELS = 10;
const KERNEL_MS = 2500;
const KERNEL_SIZE = 9;
const KERNEL_GRAVITY = 260;
const KERNEL_DRAG = 1.4;
const BUTTER = '#ffe9a8';
const PUFFS = 3;
/** The puffs stay inside the blast radius: centres within 0.3r, at most 0.6r across. */
const PUFF_SPREAD = 0.3;
const PUFF_SIZE = 0.6;
const STORM_DIM = 0.25;
const STORM_TAIL_MS = 400;
export const POPCORN_DUST: DustLook = { puff: '#fff2cc', kind: 'tuft', bits: KERNEL_COLORS };

export const POPCORN_FX: FamilyFx = {
  ...DEFAULT_FAMILY,
  /** A few big round buttery lobes round a cream core. */
  blast: { shape: 'pop', fire: ['#fffbe8', '#ffe9a8', '#ffc94a'], smoke: '#fff2cc', shock: '#fffbe8' },
  trail: 'kernels',
  onImpact(fx, imp) {
    if (imp.kind !== 'explosion' || !(imp.radius > 0)) return;
    const { x, y, radius: r } = imp;
    const rand = fx.rand;
    const p = fx.particles;
    // A storm's eight sub-shells throw an S1's worth of dirt each, so a whole storm fits the particle cap.
    spawnDebris(p, x, y, imp.weapon === 'popcorn-storm' ? 's1' : imp.slot, fx.terrainColors, rand);
    // Sized in steps of 8, so the sprite cache stays warm.
    const size = Math.max(8, Math.round((r * PUFF_SIZE) / 8) * 8);
    for (let i = 0; i < PUFFS; i++) {
      const a = (i / PUFFS) * Math.PI * 2 + rand();
      p.spawn({
        kind: 'puff', x: x + Math.cos(a) * r * PUFF_SPREAD * 0.5, y: y - r * 0.2 + Math.sin(a) * r * PUFF_SPREAD * 0.5,
        vx: Math.cos(a) * 10, vy: -12, lifeMs: 900, size, color: BUTTER, drag: 2, grow: 0.25, fadeFrom: 0.3,
      });
    }
    // Popped kernels tossed up and out, then drifting down slowly (drag holds them in the air).
    for (let i = 0; i < KERNELS; i++) {
      const a = -Math.PI * (0.12 + (0.76 * (i + rand())) / KERNELS);
      const v = 180 + rand() * 140;
      p.spawn({
        kind: 'tuft', x, y: y - 4, vx: Math.cos(a) * v, vy: Math.sin(a) * v, lifeMs: KERNEL_MS, size: KERNEL_SIZE,
        color: KERNEL_COLORS[i % KERNEL_COLORS.length]!, gravity: KERNEL_GRAVITY, drag: KERNEL_DRAG,
        spin: (rand() * 2 - 1) * 6, bounce: 0.2, fadeFrom: 0.75,
      });
    }
  },
  onShotStart(fx, impacts, start) {
    let lastT = -Infinity;
    for (const s of impacts) if (s.weapon === 'popcorn-storm') lastT = Math.max(lastT, s.t);
    if (lastT > -Infinity) fx.skyDim(STORM_DIM, start + lastT + STORM_TAIL_MS, start);
  },
  dust(fx, x, y) {
    spawnDust(fx, x, y, POPCORN_DUST);
  },
};
