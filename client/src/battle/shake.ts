import type { ShotSlot } from '@game/shared';

/** Trauma added per impact, by the shot's slot. */
export const TRAUMA: Record<ShotSlot, number> = { s1: 0.3, s2: 0.45, ss: 0.8 };
export const DIRECT_TRAUMA = 0.25;
export const MAX_SHAKE_PX = 18;
export const MAX_ROLL_DEG = 1.2;
export const NOISE_HZ = 25;
export const DECAY_PER_S = 1.5;
export const PHONE_SHAKE = 0.7;

// Per-axis seeds so x, y and roll wander independently.
const SEED_X = 17;
const SEED_Y = 71;
const SEED_ROT = 131;

function lattice(i: number, seed: number): number {
  let n = (Math.imul(i, 374761393) + Math.imul(seed, 668265263)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n ^= n >>> 16;
  return ((n >>> 0) / 4294967295) * 2 - 1;
}

/** Smooth 1-D value noise in [-1, 1]. */
function noise(t: number, seed: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const s = f * f * (3 - 2 * f);
  const a = lattice(i, seed);
  return a + (lattice(i + 1, seed) - a) * s;
}

export class Trauma {
  value = 0;

  add(a: number): void {
    this.value = Math.min(1, this.value + a);
  }

  update(dtSec: number): void {
    this.value = Math.max(0, this.value - DECAY_PER_S * dtSec);
  }

  /** The furthest `offset` moves the view right now, along either axis (px), at `scale`. */
  reach(scale: number): number {
    return MAX_SHAKE_PX * this.value * this.value * scale;
  }

  /** Writes the current shake into `out` (no allocation). Shake is trauma squared. */
  offset(timeSec: number, scale: number, roll: boolean, out: { x: number; y: number; rot: number }): void {
    const shake = this.value * this.value * scale;
    const t = timeSec * NOISE_HZ;
    out.x = shake === 0 ? 0 : MAX_SHAKE_PX * shake * noise(t, SEED_X);
    out.y = shake === 0 ? 0 : MAX_SHAKE_PX * shake * noise(t, SEED_Y);
    out.rot = shake === 0 || !roll ? 0 : MAX_ROLL_DEG * shake * noise(t, SEED_ROT);
  }
}
