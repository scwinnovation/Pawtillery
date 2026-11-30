/**
 * The Chili Beam's columns (world units, ages in ms), replacing the old strike art:
 * - the targeting line: a dashed line in the shooter's team colour down the strike column, for the
 *   400 ms before the beam lands;
 * - the beam: a chili-red solid core exactly the real damage column (2 × halfWidth across), a
 *   translucent heat glow out to twice that (alpha ≤ 0.35: side strips that never overlap each
 *   other or the core), and a white flash where it meets the ground, no wider than the core. No
 *   fire blast: the beam deals no splash damage.
 * Drawing is pure (no randomness) and allocation-free.
 */
import { TAU } from '../draw';

type Ctx = CanvasRenderingContext2D;

/** How long the beam shows. */
export const BEAM_MS = 500;
/** The targeting line shows this long before the beam. */
export const AIM_MS = 400;

const CORE = '#e8262e';
const CORE_HOT = '#ffb04a';
const CORE_WHITE = '#fff6e0';
const GLOW = '#ff6a2a';
/** The glow never paints above this alpha (its strips don't overlap, so this is also its composite). */
const GLOW_ALPHA = 0.35;
/** The outer glow strip is this much fainter than the inner one. */
const GLOW_OUTER = 0.55;
/** The glow reaches this many half widths either side of the column's centre; the inner strip half way. */
const GLOW_REACH = 2;
const GLOW_INNER = 1.5;
/** The core holds solid this long, then fades out by BEAM_MS. */
const BEAM_HOLD_MS = 380;
const FLASH_MS = 120;
const FLICKER_HZ = 22;
/** Read-only: handed to setLineDash every frame, so no array is allocated per frame. */
const AIM_DASH: number[] = [10, 8];
const NO_DASH: number[] = [];
const AIM_WIDTH = 3;
const AIM_ALPHA = 0.85;
const AIM_TICK = 10;

/**
 * The beam down column `x` from `top` (the sky) through the ground at `groundY` to the bottom of its
 * shaft at `bottomY`, `ageMs` into its life (nothing outside [0, BEAM_MS)). The solid core is
 * exactly 2 × `halfW` across, the glow 4 × `halfW`; the ground flash is never wider than the core.
 */
export function drawBeam(ctx: Ctx, x: number, top: number, groundY: number, bottomY: number, halfW: number, ageMs: number): void {
  if (!(ageMs >= 0) || ageMs >= BEAM_MS || !(halfW > 0)) return;
  const y0 = Math.min(top, groundY);
  const h = Math.max(groundY, bottomY) - y0;
  const fade = ageMs < BEAM_HOLD_MS ? 1 : 1 - (ageMs - BEAM_HOLD_MS) / (BEAM_MS - BEAM_HOLD_MS);
  const flicker = 0.85 + 0.15 * Math.sin((ageMs / 1000) * FLICKER_HZ * TAU);
  const alpha0 = ctx.globalAlpha;
  ctx.save();
  // The heat glow: strips either side of the core (none overlapping), the inner one brighter, the
  // outer one ending exactly GLOW_REACH half widths out.
  const reach = halfW * GLOW_REACH;
  const inner = halfW * GLOW_INNER;
  ctx.fillStyle = GLOW;
  ctx.globalAlpha = alpha0 * GLOW_ALPHA * GLOW_OUTER * flicker * fade;
  ctx.fillRect(x - reach, y0, reach - inner, h);
  ctx.fillRect(x + inner, y0, reach - inner, h);
  ctx.globalAlpha = alpha0 * GLOW_ALPHA * flicker * fade;
  ctx.fillRect(x - inner, y0, inner - halfW, h);
  ctx.fillRect(x + halfW, y0, inner - halfW, h);
  // The solid core: the real damage column, with a hot centre.
  ctx.globalAlpha = alpha0 * fade;
  ctx.fillStyle = CORE;
  ctx.fillRect(x - halfW, y0, halfW * 2, h);
  ctx.fillStyle = CORE_HOT;
  ctx.fillRect(x - halfW * 0.55, y0, halfW * 1.1, h);
  ctx.fillStyle = CORE_WHITE;
  ctx.fillRect(x - halfW * 0.2 * flicker, y0, halfW * 0.4 * flicker, h);
  // Where it meets the ground: a white flash filling the core's width, fading out.
  if (ageMs < FLASH_MS) {
    ctx.globalAlpha = alpha0 * (1 - ageMs / FLASH_MS);
    ctx.fillStyle = CORE_WHITE;
    ctx.beginPath();
    ctx.arc(x, groundY, halfW, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * The targeting line: dashed, in `color`, from `top` (the sky) down to the ground at `groundY`,
 * with a short tick across the column where the beam will land. `leftMs` until the beam; it
 * brightens as the strike nears.
 */
export function drawAimLine(ctx: Ctx, x: number, top: number, groundY: number, color: string, leftMs: number): void {
  if (!(leftMs > 0)) return;
  const near = 1 - Math.min(1, leftMs / AIM_MS);
  const alpha0 = ctx.globalAlpha;
  ctx.save();
  ctx.globalAlpha = alpha0 * AIM_ALPHA * (0.5 + 0.5 * near);
  ctx.strokeStyle = color;
  ctx.lineWidth = AIM_WIDTH;
  ctx.lineCap = 'round';
  ctx.setLineDash(AIM_DASH);
  // The dashes march down the column.
  ctx.lineDashOffset = -leftMs * 0.08;
  ctx.beginPath();
  ctx.moveTo(x, Math.min(top, groundY));
  ctx.lineTo(x, groundY);
  ctx.stroke();
  ctx.setLineDash(NO_DASH);
  ctx.beginPath();
  ctx.moveTo(x - AIM_TICK, groundY);
  ctx.lineTo(x + AIM_TICK, groundY);
  ctx.stroke();
  ctx.restore();
}
