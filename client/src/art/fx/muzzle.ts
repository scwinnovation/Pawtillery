/**
 * The firing animation's curves and the muzzle flash, all by `ms` since the release (the moment
 * the first projectile launches):
 *
 * | ms        | what                                                                  |
 * |-----------|-----------------------------------------------------------------------|
 * | 0–40      | barrel kicks back 14 units (easeOutQuad); unit slides back 3 units    |
 * | 40–360    | barrel returns with easeOutElastic (overshooting past rest)           |
 * | 40–340    | unit eases home                                                       |
 * | 0–60      | hull squashed to 1.08 / 0.92, recovering by 240                       |
 * | 0–120     | 5-point flash star, full for 50 ms then shrinking; 22-unit shock ring |
 * | 0–150     | camera kick, decaying                                                 |
 * | 0–250     | shout face                                                            |
 *
 * Curves are pure and allocation-free; out-of-range or NaN ages give the rest pose.
 */
import { OUTLINE } from '../palette';
import { TAU } from '../draw';
import { easeOutElastic, easeOutQuad } from './ease';

type Ctx = CanvasRenderingContext2D;

export const KICK_MS = 40;
export const RETURN_MS = 320;
export const KICK_UNITS = 14;
export const SQUASH_MS = 60;
export const SQUASH_RECOVER_MS = 180;
export const SLIDE_UNITS = 3;
export const SLIDE_MS = 300;
export const SHOUT_MS = 250;
export const CAM_KICK_PX = 6;
export const CAM_KICK_MS = 150;

const SQUASH_X = 1.08;
const SQUASH_Y = 0.92;
/** The flash star: full for 50 ms, then shrinking to nothing over 70 ms; its size per barrel width. */
const STAR_FULL_MS = 50;
const STAR_SHRINK_MS = 70;
const STAR_PER_W = 1.8;
const STAR_INNER = 0.45;
const RING_UNITS = 22;
const RING_MS = 120;
/** Nothing of the flash is left after this. */
export const MUZZLE_MS = Math.max(STAR_FULL_MS + STAR_SHRINK_MS, RING_MS);
/** A barrel's width near the muzzle, world units: the flash's size reference. */
export const BARREL_W = 14;

const STAR_COLOR = '#ffd23a';
const STAR_CORE = '#fffbe8';
const RING_COLOR = '#fffbe0';

/** The barrel's kick (world units): 0 → 14 in 40 ms (easeOutQuad), then easeOutElastic back to 0 by 360 ms. */
export function recoilAt(ms: number): number {
  if (!(ms >= 0) || ms >= KICK_MS + RETURN_MS) return 0;
  if (ms < KICK_MS) return KICK_UNITS * easeOutQuad(ms / KICK_MS);
  return KICK_UNITS * (1 - easeOutElastic((ms - KICK_MS) / RETURN_MS));
}

/** The hull's squash (x, y) about the feet, written into `out`: (1.08, 0.92) for 60 ms, back to (1, 1) by 240 ms. */
export function hullSquashAt(ms: number, out: [number, number] = [1, 1]): [number, number] {
  out[0] = 1;
  out[1] = 1;
  if (!(ms >= 0) || ms >= SQUASH_MS + SQUASH_RECOVER_MS) return out;
  const k = ms < SQUASH_MS ? 0 : easeOutQuad((ms - SQUASH_MS) / SQUASH_RECOVER_MS);
  out[0] = SQUASH_X + (1 - SQUASH_X) * k;
  out[1] = SQUASH_Y + (1 - SQUASH_Y) * k;
  return out;
}

/** How far the unit has slid back (world units, against its facing): 3 units in 40 ms, then home over 300 ms. */
export function slideAt(ms: number): number {
  if (!(ms >= 0) || ms >= KICK_MS + SLIDE_MS) return 0;
  if (ms < KICK_MS) return SLIDE_UNITS * easeOutQuad(ms / KICK_MS);
  const q = (ms - KICK_MS) / SLIDE_MS;
  return SLIDE_UNITS * (1 - q * q * (3 - 2 * q));
}

/** The camera kick's strength (1 → 0, quadratic) over 150 ms. */
export function camKickAt(ms: number): number {
  if (!(ms >= 0) || ms >= CAM_KICK_MS) return 0;
  const q = 1 - ms / CAM_KICK_MS;
  return q * q;
}

/** The flash star's outer radius: 1.8 × barrelW × scale for 50 ms, then shrinking to 0 over 70 ms. */
export function starRadius(barrelW: number, ageMs: number, scale: number): number {
  if (!(ageMs >= 0) || ageMs >= STAR_FULL_MS + STAR_SHRINK_MS) return 0;
  const full = STAR_PER_W * barrelW * scale;
  return ageMs < STAR_FULL_MS ? full : full * (1 - (ageMs - STAR_FULL_MS) / STAR_SHRINK_MS);
}

/** A 5-point star of outer radius `r` with one point along +x, added to the current path. */
function star(ctx: Ctx, r: number): void {
  for (let i = 0; i < 10; i++) {
    const a = (i * TAU) / 10;
    const d = i % 2 === 0 ? r : r * STAR_INNER;
    if (i === 0) ctx.moveTo(d, 0);
    else ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  ctx.closePath();
}

/**
 * The muzzle flash at the barrel tip (x, y), firing along `dirRad` (world, y down), `ageMs` after
 * the release: an outlined 5-point star (1.8 × barrelW × scale, a white-hot core) set a little
 * ahead of the muzzle, and a thin shock ring racing out to 22 × scale units over 120 ms.
 */
export function drawMuzzleFlash(ctx: Ctx, x: number, y: number, dirRad: number, barrelW: number, ageMs: number, scale: number): void {
  if (!(ageMs >= 0) || ageMs >= MUZZLE_MS) return;
  const alpha0 = ctx.globalAlpha;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(dirRad);
  ctx.lineJoin = 'round';

  if (ageMs < RING_MS) {
    const q = ageMs / RING_MS;
    ctx.globalAlpha = alpha0 * (1 - q);
    ctx.beginPath();
    ctx.arc(0, 0, RING_UNITS * scale * easeOutQuad(q), 0, TAU);
    ctx.lineWidth = 4 * scale * (1 - q);
    ctx.strokeStyle = RING_COLOR;
    ctx.stroke();
    ctx.globalAlpha = alpha0;
  }

  const r = starRadius(barrelW, ageMs, scale);
  if (r > 0) {
    ctx.translate(r * 0.35, 0);
    ctx.beginPath();
    star(ctx, r);
    ctx.fillStyle = STAR_COLOR;
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, r * 0.1);
    ctx.strokeStyle = OUTLINE;
    ctx.stroke();
    ctx.beginPath();
    star(ctx, r * 0.55);
    ctx.fillStyle = STAR_CORE;
    ctx.fill();
  }
  ctx.restore();
}
