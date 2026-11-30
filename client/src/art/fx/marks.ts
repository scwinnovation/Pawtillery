/**
 * The short-lived world marks the family recipes compose (world units, ages in ms):
 * - pulses: a core re-flare, a shock ring and a springy ring. Each stays within the radius it is
 *   given, ink and stroke width included, so a recipe passing the real blast radius stays honest;
 * - links: a glowing vine thread arching between two points, grown towards the second;
 * - decals: lingering marks on the ground (a seed splat, a landing shadow).
 * Everything but the flare's hot core is translucent (alpha ≤ 0.6), so none of it reads as solid.
 * Drawing is pure (no randomness) and allocation-free.
 */
import { TAU } from '../draw';
import { easeOutElastic, easeOutExpo, easeOutQuad } from './ease';

type Ctx = CanvasRenderingContext2D;

export type PulseKind = 'flare' | 'shock' | 'spring';
export type DecalKind = 'splat' | 'crack' | 'molten' | 'shadow';

/** How long each pulse lasts. */
export const PULSE_MS: Readonly<Record<PulseKind, number>> = { flare: 260, shock: 240, spring: 700 };

const FLARE_GROW_MS = 60;
const FLARE_HOT = '#ffe066';
const FLARE_WHITE = '#fffbe8';
const SHOCK_COLOR = '#fffbe0';
const SHOCK_FROM = 0.35;
const SHOCK_WIDTH = 6;
const SPRING_COLOR = '#8fdc3e';
const SPRING_WIDTH = 4;
/** Decorations never paint above this alpha. */
const MAX_ALPHA = 0.6;

/** The peak of easeOutElastic over [0, 1]: a springy ring scaled by it peaks at exactly r. */
const ELASTIC_PEAK = (() => {
  let peak = 1;
  for (let i = 0; i <= 2000; i++) peak = Math.max(peak, easeOutElastic(i / 2000));
  return peak;
})();

/** A pulse of radius `r` at (x, y), `ageMs` into its life (nothing outside [0, PULSE_MS)). */
export function drawPulse(ctx: Ctx, kind: PulseKind, x: number, y: number, r: number, ageMs: number): void {
  if (!(ageMs >= 0) || ageMs >= PULSE_MS[kind] || !(r > 0)) return;
  const q = ageMs / PULSE_MS[kind];
  const alpha0 = ctx.globalAlpha;
  ctx.save();
  switch (kind) {
    case 'flare': {
      // A hot core flaring out to r, then fading: like the blast's core, unoutlined.
      const cr = r * easeOutExpo(Math.min(1, ageMs / FLARE_GROW_MS));
      ctx.globalAlpha = alpha0 * (ageMs < FLARE_GROW_MS ? 1 : 1 - (ageMs - FLARE_GROW_MS) / (PULSE_MS.flare - FLARE_GROW_MS));
      ctx.fillStyle = FLARE_HOT;
      ctx.beginPath();
      ctx.arc(x, y, cr, 0, TAU);
      ctx.fill();
      ctx.fillStyle = FLARE_WHITE;
      ctx.beginPath();
      ctx.arc(x - cr * 0.08, y - cr * 0.1, cr * 0.6, 0, TAU);
      ctx.fill();
      break;
    }
    case 'shock': {
      // A thin ring racing out from 0.35r to exactly r (its outer edge), thinning as it goes.
      const lw = SHOCK_WIDTH * (1 - q);
      ring(ctx, x, y, r * (SHOCK_FROM + (1 - SHOCK_FROM) * easeOutQuad(q)), lw, SHOCK_COLOR, alpha0 * MAX_ALPHA * (1 - q));
      break;
    }
    case 'spring': {
      // Springs out to exactly r (its outer edge) and settles back inside, fading.
      const edge = (r * easeOutElastic(q)) / ELASTIC_PEAK;
      ring(ctx, x, y, edge, SPRING_WIDTH, SPRING_COLOR, alpha0 * MAX_ALPHA * (1 - q) * (1 - q));
      break;
    }
  }
  ctx.restore();
}

/** A stroked ring whose outer edge (half the stroke included) is `edge`. */
function ring(ctx: Ctx, x: number, y: number, edge: number, lw: number, color: string, alpha: number): void {
  const w = Math.min(lw, edge);
  if (!(w > 0.2)) return;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = w;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, edge - w / 2, 0, TAU);
  ctx.stroke();
}

const LINK_GLOW = '#c8ff8a';
const LINK_CORE = '#5cc23a';
const LINK_SHINE = '#f0ffd8';
const LINK_GLOW_W = 12;
const LINK_CORE_W = 3;
const LINK_SHINE_W = 1.2;
const LINK_MIN_RISE = 24;
const LINK_MAX_RISE = 120;

/** How high a link arches above the middle of its two points: a quarter of their distance, 24–120. */
function linkRise(x1: number, y1: number, x2: number, y2: number): number {
  return Math.min(LINK_MAX_RISE, Math.max(LINK_MIN_RISE, 0.25 * Math.hypot(x2 - x1, y2 - y1)));
}

/** The point `s` (0–1) of the way along the link's arch from (x1, y1) to (x2, y2), written into `out`. */
export function linkPoint(x1: number, y1: number, x2: number, y2: number, s: number, out: { x: number; y: number }): { x: number; y: number } {
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2 - 2 * linkRise(x1, y1, x2, y2);
  const u = 1 - s;
  out.x = u * u * x1 + 2 * u * s * cx + s * s * x2;
  out.y = u * u * y1 + 2 * u * s * cy + s * s * y2;
  return out;
}

const tip = { x: 0, y: 0 };

/**
 * A vine thread arching from (x1, y1) towards (x2, y2), `grown` (0–1) of the way there, glowing
 * brighter as `glow` (0–1) builds. A translucent halo (≤ 0.35), a thin core and a shine line.
 */
export function drawLink(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, grown: number, glow: number): void {
  const s = Math.max(0, Math.min(1, grown));
  if (!(s > 0)) return;
  const g = Math.max(0, Math.min(1, glow));
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2 - 2 * linkRise(x1, y1, x2, y2);
  // de Casteljau: the first `s` of the curve is itself a quadratic.
  const qx = x1 + (cx - x1) * s;
  const qy = y1 + (cy - y1) * s;
  linkPoint(x1, y1, x2, y2, s, tip);
  const alpha0 = ctx.globalAlpha;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  arch(ctx, x1, y1, qx, qy, LINK_GLOW, LINK_GLOW_W, alpha0 * (0.18 + 0.17 * g));
  arch(ctx, x1, y1, qx, qy, LINK_CORE, LINK_CORE_W, alpha0 * MAX_ALPHA);
  arch(ctx, x1, y1, qx, qy, LINK_SHINE, LINK_SHINE_W, alpha0 * MAX_ALPHA * (0.5 + 0.5 * g));
  ctx.restore();
}

/** One stroke of a link: from (x1, y1) over the control point (qx, qy) to `tip`. */
function arch(ctx: Ctx, x1: number, y1: number, qx: number, qy: number, color: string, w: number, alpha: number): void {
  ctx.globalAlpha = alpha;
  ctx.lineWidth = w;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(qx, qy, tip.x, tip.y);
  ctx.stroke();
}

const SPLAT_JUICE = '#ff5f6d';
const SPLAT_SEED = '#2a1a12';
const SPLAT_ALPHA = 0.45;
const SPLAT_GROW_MS = 120;
const SPLAT_FADE_MS = 600;
/** The splat lies flat on the ground. */
const SPLAT_FLAT = 0.55;
const SPLAT_LOBES = 7;
const SPLAT_SEEDS = 7;
const SHADOW_COLOR = '#1a1420';
const SHADOW_LEAD_MS = 250;

/**
 * A decal of radius `r` at (x, y): `ageMs` since it was laid (NaN or negative: fully formed) and
 * `leftMs` until it goes. Every decal stays within r.
 */
export function drawDecal(ctx: Ctx, kind: DecalKind, x: number, y: number, r: number, ageMs: number, leftMs: number): void {
  if (!(leftMs > 0) || !(r > 0)) return;
  const alpha0 = ctx.globalAlpha;
  ctx.save();
  switch (kind) {
    case 'splat': {
      // Melon juice splashed flat, its lobes reaching at most 0.94r, with dark seeds scattered in it.
      const grow = ageMs >= 0 ? 0.6 + 0.4 * easeOutQuad(Math.min(1, ageMs / SPLAT_GROW_MS)) : 1;
      const fade = Math.min(1, leftMs / SPLAT_FADE_MS);
      const k = r * grow;
      ctx.translate(x, y);
      ctx.scale(1, SPLAT_FLAT);
      ctx.globalAlpha = alpha0 * SPLAT_ALPHA * fade;
      ctx.fillStyle = SPLAT_JUICE;
      ctx.beginPath();
      ctx.arc(0, 0, k * 0.62, 0, TAU);
      for (let i = 0; i < SPLAT_LOBES; i++) {
        const a = (i / SPLAT_LOBES) * TAU + 0.4;
        const d = k * (0.66 + (0.1 * ((i * 3) % 4)) / 3);
        const lr = k * (0.12 + (0.06 * ((i * 5) % 3)) / 2);
        ctx.moveTo(Math.cos(a) * d + lr, Math.sin(a) * d);
        ctx.arc(Math.cos(a) * d, Math.sin(a) * d, lr, 0, TAU);
      }
      ctx.fill();
      ctx.globalAlpha = alpha0 * MAX_ALPHA * fade;
      ctx.fillStyle = SPLAT_SEED;
      const sr = Math.max(1.5, k * 0.05);
      ctx.beginPath();
      for (let i = 0; i < SPLAT_SEEDS; i++) {
        const a = (i / SPLAT_SEEDS) * TAU + 1.1;
        const d = k * (0.2 + (0.3 * ((i * 4) % 7)) / 6);
        const sx = Math.cos(a) * d;
        const sy = Math.sin(a) * d;
        ctx.moveTo(sx + sr, sy);
        ctx.ellipse(sx, sy, sr, sr * 0.6, a, 0, TAU);
      }
      ctx.fill();
      break;
    }
    case 'shadow': {
      // Darkens and widens over the last 250 ms before the drop lands.
      const k = Math.max(0, Math.min(1, 1 - leftMs / SHADOW_LEAD_MS));
      const rx = r * (0.4 + 0.6 * k);
      ctx.globalAlpha = alpha0 * (0.1 + 0.25 * k);
      ctx.fillStyle = SHADOW_COLOR;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, rx * 0.3, 0, 0, TAU);
      ctx.fill();
      break;
    }
    case 'crack':
    case 'molten':
      // Laid by the root and chili recipes; not drawn yet.
      break;
  }
  ctx.restore();
}
