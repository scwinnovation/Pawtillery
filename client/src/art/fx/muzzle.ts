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
 * | 0–120     | the vehicle's burst (crate: 5-point star), full 50 ms then shrinking; 22-unit shock ring |
 * | 0–150     | camera kick, decaying                                                 |
 * | 0–250     | shout face                                                            |
 *
 * Curves are pure and allocation-free; out-of-range or NaN ages give the rest pose.
 */
import type { VehicleId } from '@game/shared';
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

const POD_GREEN = '#7bd44a';
const LEAF = '#4fae3c';
const SALAD_DROP = '#ffb347';
const CHILI_RED = '#e8452c';
const CHILI_YELLOW = '#ffd23a';
const BUTTER = '#fff1a8';
const KERNEL = '#f6d365';
const SOIL = '#8a5a34';
const DUST = '#d8c3a0';

/** Fill then outline the current path. */
function paint(ctx: Ctx, fill: string, lw: number): void {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
}

/** A pointed leaf from (cx, cy) along angle `a`, `len` long and `wid` wide, added to the current path. */
function leaf(ctx: Ctx, cx: number, cy: number, a: number, len: number, wid: number): void {
  const c = Math.cos(a);
  const s = Math.sin(a);
  ctx.moveTo(cx, cy);
  ctx.quadraticCurveTo(cx + c * len * 0.5 - s * wid, cy + s * len * 0.5 + c * wid, cx + c * len, cy + s * len);
  ctx.quadraticCurveTo(cx + c * len * 0.5 + s * wid, cy + s * len * 0.5 - c * wid, cx, cy);
  ctx.closePath();
}

/** A forward teardrop: round end at (cx, cy), point `len` further along angle `a`, added to the current path. */
function drop(ctx: Ctx, cx: number, cy: number, a: number, len: number, wid: number): void {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const tx = cx + c * len;
  const ty = cy + s * len;
  ctx.moveTo(tx, ty);
  ctx.bezierCurveTo(cx - c * wid * 0.4 + s * wid * 1.6, cy - s * wid * 0.4 - c * wid * 1.6, cx - c * wid * 0.4 - s * wid * 1.6, cy - s * wid * 0.4 + c * wid * 1.6, tx, ty);
  ctx.closePath();
}

/** A circle as its own sub-path of the current path. */
function blob(ctx: Ctx, cx: number, cy: number, rad: number): void {
  ctx.moveTo(cx + rad, cy);
  ctx.arc(cx, cy, rad, 0, TAU);
}

/** A diamond fleck centred (cx, cy), pointing along angle `a`, added to the current path. */
function fleck(ctx: Ctx, cx: number, cy: number, a: number, len: number): void {
  const c = Math.cos(a);
  const s = Math.sin(a);
  ctx.moveTo(cx + c * len, cy + s * len);
  ctx.lineTo(cx - s * len * 0.5, cy + c * len * 0.5);
  ctx.lineTo(cx - c * len * 0.6, cy - s * len * 0.6);
  ctx.lineTo(cx + s * len * 0.5, cy - c * len * 0.5);
  ctx.closePath();
}

/** Crate: the 5-point star with a white-hot core. */
function burstCrate(ctx: Ctx, r: number): void {
  ctx.beginPath();
  star(ctx, r);
  paint(ctx, STAR_COLOR, Math.max(1.5, r * 0.1));
  ctx.beginPath();
  star(ctx, r * 0.55);
  ctx.fillStyle = STAR_CORE;
  ctx.fill();
}

/** Pod: a green ring and three leaf flecks. */
function burstPod(ctx: Ctx, r: number): void {
  const lw = Math.max(1.5, r * 0.1);
  ctx.beginPath();
  ctx.arc(r * 0.1, 0, r * 0.55, 0, TAU);
  ctx.lineWidth = r * 0.26 + lw * 2;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.lineWidth = r * 0.26;
  ctx.strokeStyle = POD_GREEN;
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const a = (i - 1) * 0.6;
    leaf(ctx, Math.cos(a) * r * 0.7, Math.sin(a) * r * 0.7, a, r * 0.55, r * 0.2);
  }
  paint(ctx, LEAF, lw);
}

/** Salad: three forward teardrops. */
function burstSalad(ctx: Ctx, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const a = (i - 1) * 0.4;
    drop(ctx, Math.cos(a) * r * 0.3, Math.sin(a) * r * 0.3, a, r * (i === 1 ? 1.1 : 0.85), r * 0.17);
  }
  paint(ctx, SALAD_DROP, Math.max(1.5, r * 0.08));
}

/** Chili: a long flame tongue, red outside, yellow within. */
function burstChili(ctx: Ctx, r: number): void {
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.4);
  ctx.quadraticCurveTo(r * 0.8, -r * 0.45, r * 1.25, 0);
  ctx.quadraticCurveTo(r * 0.8, r * 0.45, 0, r * 0.4);
  ctx.closePath();
  paint(ctx, CHILI_RED, Math.max(1.5, r * 0.1));
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.2);
  ctx.quadraticCurveTo(r * 0.55, -r * 0.22, r * 0.85, 0);
  ctx.quadraticCurveTo(r * 0.55, r * 0.22, 0, r * 0.2);
  ctx.closePath();
  ctx.fillStyle = CHILI_YELLOW;
  ctx.fill();
}

/** Popcorn: a butter puff and one kernel. */
function burstPopcorn(ctx: Ctx, r: number): void {
  ctx.beginPath();
  blob(ctx, 0, 0, r * 0.45);
  blob(ctx, r * 0.35, -r * 0.3, r * 0.32);
  blob(ctx, r * 0.4, r * 0.3, r * 0.3);
  paint(ctx, BUTTER, Math.max(1.5, r * 0.1));
  ctx.beginPath();
  ctx.moveTo(r * 1.0 + r * 0.2, -r * 0.1);
  ctx.ellipse(r * 1.0, -r * 0.1, r * 0.2, r * 0.14, 0, 0, TAU);
  paint(ctx, KERNEL, Math.max(1.5, r * 0.07));
}

/** Root: four soil flecks and a dust puff. */
function burstRoot(ctx: Ctx, r: number): void {
  const lw = Math.max(1.5, r * 0.08);
  ctx.beginPath();
  blob(ctx, 0, 0, r * 0.5);
  blob(ctx, -r * 0.1, r * 0.25, r * 0.35);
  paint(ctx, DUST, lw);
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = (i - 1.5) * 0.45;
    fleck(ctx, Math.cos(a) * r * (0.8 + (i % 2) * 0.25), Math.sin(a) * r * (0.8 + (i % 2) * 0.25), a, r * 0.28);
  }
  paint(ctx, SOIL, lw);
}

/**
 * The muzzle burst at the barrel tip (x, y), firing along `dirRad` (world, y down), `ageMs` after
 * the release: the vehicle's own burst (1.8 × barrelW × scale, set a little ahead of the muzzle:
 * crate a 5-point star, pod a green ring with leaf flecks, salad three teardrops, chili a flame
 * tongue, popcorn a butter puff with a kernel, root soil flecks in a dust puff) and a thin shock
 * ring racing out to 22 × scale units over 120 ms.
 */
export function drawMuzzleFlash(ctx: Ctx, vehicle: VehicleId, x: number, y: number, dirRad: number, barrelW: number, ageMs: number, scale: number): void {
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
    switch (vehicle) {
      case 'pod-launcher': burstPod(ctx, r); break;
      case 'salad-slinger': burstSalad(ctx, r); break;
      case 'chili-blaster': burstChili(ctx, r); break;
      case 'popcorn-mortar': burstPopcorn(ctx, r); break;
      case 'root-drill': burstRoot(ctx, r); break;
      default: burstCrate(ctx, r);
    }
  }
  ctx.restore();
}
