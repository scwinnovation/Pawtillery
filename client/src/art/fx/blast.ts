/**
 * The explosion as layers on a timeline (world units, age in ms since the impact):
 *
 * | age        | layer                                                            |
 * |------------|------------------------------------------------------------------|
 * | 0–60       | core grows to 0.9r (easeOutExpo), held, fading out by 300        |
 * | 40–260     | shaped fire ring (easeOutBack), peaking at exactly r             |
 * | 0–200      | shockwave line 0.6r → 2r, width 6 → 0                            |
 * | 260–900    | smoke rising 0.6r                                                |
 *
 * The fire core and ring stay within the real blast radius r, so the damaging footprint never
 * looks bigger than it is. Only the shockwave line, smoke, sparks and debris reach beyond it.
 * Each family's style picks the ring and core silhouettes (`blast-shapes.ts`) and the palette; the
 * timeline is the same for all. Drawing is pure (no randomness) and allocation-free.
 */
import type { ShotSlot } from '@game/shared';
import { OUTLINE } from '../palette';
import { TAU } from '../draw';
import { hotCore, puffs, traceCore, traceShape, type BlastShape } from './blast-shapes';
import { easeOutBack, easeOutExpo, easeOutQuad } from './ease';
import type { Particles } from './particles';
import { glowSprite } from './sprites';

type Ctx = CanvasRenderingContext2D;

export interface BlastStyle {
  /** The ring and core silhouettes. */
  shape: BlastShape;
  /** Hot, mid and deep fire tones. */
  fire: readonly [string, string, string];
  smoke: string;
  shock: string;
}

export const BASE_BLAST: BlastStyle = {
  shape: 'fire', fire: ['#ffe066', '#ff9d2e', '#e0661a'], smoke: '#c9c2d4', shock: '#fffbe0',
};

export const BLAST_MS = 900;
/** The core's growth to 0.9r. A blast caught by a hit-stop still grows this far on real time (`BattleFx`). */
export const CORE_GROW_MS = 60;
const CORE_FADE_MS = 300;
const CORE_MAX = 0.9;
const RING_FROM_MS = 40;
const RING_TO_MS = 260;
const RING_GONE_MS = 420;
/** The ring settles here (fraction of r) after peaking at exactly r. */
const RING_SETTLE = 0.87;
const SHOCK_MS = 200;
/** The Special Shot's outer layer: two racing rings and radial streaks (lines only, past r). */
export const SS_RING_MS = 260;
export const SS_RING_FROM = 0.9;
export const SS_RING_TO = 2.2;
export const SS_RING_W = 10;
export const SS_STREAKS = 8;
export const SS_STREAK_MS = 180;
export const SS_STREAK_TO = 1.6;
const SS_INNER = 0.85;
const SS_INK = 4;
const SS_STREAK_W = 4;
const SMOKE_FROM_MS = 260;
const SMOKE_RISE = 0.6;
const SCREEN_FLASH_MS = 120;
const SCREEN_FLASH_ALPHA = 0.18;
const HOT_WHITE = '#fffbe8';
/** One fixed spark colour: the sprite cache stays warm. */
const SPARK_COLOR = '#ffe066';

/** Peak of easeOutBack(p, s) over [0, 1]: 1 + 4s³ / (27(s + 1)²). */
const backPeak = (s: number): number => 1 + (4 * s ** 3) / (27 * (s + 1) ** 2);

/** The easeOutBack overshoot whose peak is 1 / RING_SETTLE, so the ring peaks at exactly r. */
const RING_BACK = (() => {
  let lo = 0;
  let hi = 10;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (backPeak(mid) < 1 / RING_SETTLE) lo = mid;
    else hi = mid;
  }
  return lo;
})();

/** 0–60 ms: easeOutExpo to 0.9r; then held while it fades (alpha) until 300 ms; then 0. */
export function coreRadius(r: number, ageMs: number): number {
  if (!(ageMs >= 0) || ageMs >= CORE_FADE_MS) return 0;
  return r * CORE_MAX * (ageMs < CORE_GROW_MS ? easeOutExpo(ageMs / CORE_GROW_MS) : 1);
}

function coreAlpha(ageMs: number): number {
  return ageMs < CORE_GROW_MS ? 1 : Math.max(0, 1 - (ageMs - CORE_GROW_MS) / (CORE_FADE_MS - CORE_GROW_MS));
}

/** The fire ring's outer extent: 40–260 ms easeOutBack peaking at exactly r, then 0.87r. */
export function ringRadius(r: number, ageMs: number): number {
  if (!(ageMs >= RING_FROM_MS)) return 0;
  const p = Math.min(1, (ageMs - RING_FROM_MS) / (RING_TO_MS - RING_FROM_MS));
  return Math.min(r, r * RING_SETTLE * easeOutBack(p, RING_BACK));
}

/** A cel-shaded smoke cloud of puffs: ink silhouette, shade tone, then the base tone nudged up-left. */
function smokeCloud(ctx: Ctx, n: number, d: number, pr: number, rise: number, ink: number, base: string, shade: string): void {
  ctx.fillStyle = OUTLINE;
  ctx.beginPath();
  puffs(ctx, n, d, pr, rise, ink);
  ctx.fill();
  ctx.fillStyle = shade;
  ctx.beginPath();
  puffs(ctx, n, d, pr, rise, 0);
  ctx.fill();
  ctx.fillStyle = base;
  ctx.beginPath();
  puffs(ctx, n, d, pr, rise, 0, -0.16, -0.18, 0.8);
  ctx.fill();
}

/** The cel-shaded fire ring in `shape`, outer extent `rr` (ink included): ink, shade, then base nudged up-left. */
function cloud(ctx: Ctx, shape: BlastShape, n: number, rr: number, ink: number, base: string, shade: string): void {
  ctx.fillStyle = OUTLINE;
  ctx.beginPath();
  traceShape(ctx, shape, rr, ink, n);
  ctx.fill();
  ctx.fillStyle = shade;
  ctx.beginPath();
  traceShape(ctx, shape, rr, 0, n, ink);
  ctx.fill();
  ctx.fillStyle = base;
  ctx.beginPath();
  traceShape(ctx, shape, rr, 0, n, ink, -0.16, -0.18, 0.8);
  ctx.fill();
}

/** Lobe count seed for a blast of radius `r`: 9–12. */
const lobes = (r: number): number => 9 + (Math.round(r) % 4);

/** The blast at (x, y) with blast radius `r`, `ageMs` into its life (nothing at or after BLAST_MS). */
export function drawBlast(ctx: Ctx, x: number, y: number, r: number, ageMs: number, style: BlastStyle, ssLayer = false): void {
  if (!(ageMs >= 0) || ageMs >= BLAST_MS || !(r > 0)) return;
  const n = lobes(r);
  const alpha0 = ctx.globalAlpha;
  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = 'round';

  if (ssLayer) drawSsLayer(ctx, r, ageMs, style, alpha0);

  // Shockwave: a thin line racing out past the blast.
  if (ageMs < SHOCK_MS) {
    const q = ageMs / SHOCK_MS;
    ctx.globalAlpha = alpha0 * (1 - 0.5 * q);
    ctx.beginPath();
    ctx.arc(0, 0, r * (0.6 + 1.4 * easeOutQuad(q)), 0, TAU);
    ctx.lineWidth = 6 * (1 - q);
    ctx.strokeStyle = style.shock;
    ctx.stroke();
  }

  // Smoke, behind the fire: rises from the ring and fades.
  if (ageMs >= SMOKE_FROM_MS) {
    const k = (ageMs - SMOKE_FROM_MS) / (BLAST_MS - SMOKE_FROM_MS);
    const a = k < 0.15 ? k / 0.15 : k < 0.45 ? 1 : 1 - (k - 0.45) / 0.55;
    const base = r * RING_SETTLE;
    const pr = base * 0.3 * (1 + 0.35 * k);
    ctx.globalAlpha = alpha0 * a * 0.9;
    smokeCloud(ctx, n, base * 0.5 * (1 + 0.3 * k), pr, r * SMOKE_RISE * easeOutQuad(k), Math.max(1.5, r * 0.04), style.smoke, style.smoke);
    ctx.globalAlpha = alpha0 * a * 0.35;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    puffs(ctx, n, base * 0.5 * (1 + 0.3 * k), pr, r * SMOKE_RISE * easeOutQuad(k), 0, -0.2, -0.22, 0.6);
    ctx.fill();
  }

  ctx.globalAlpha = alpha0;
  drawBlastBody(ctx, r, ageMs, style);
  ctx.restore();
}

/** The SS layer, behind everything: two ink-edged rings 0.9r → 2.2r and 8 streaks out to 1.6r (origin-centred). */
function drawSsLayer(ctx: Ctx, r: number, ageMs: number, style: BlastStyle, alpha0: number): void {
  if (ageMs < SS_RING_MS) {
    const q = ageMs / SS_RING_MS;
    const outer = r * (SS_RING_FROM + (SS_RING_TO - SS_RING_FROM) * easeOutQuad(q));
    const w = SS_RING_W * (1 - q);
    ctx.globalAlpha = alpha0 * (1 - 0.4 * q);
    for (let k = 0; k < 2; k++) {
      const rad = k === 0 ? outer : outer * SS_INNER;
      ctx.beginPath();
      ctx.arc(0, 0, rad, 0, TAU);
      ctx.lineWidth = w + SS_INK * (1 - q);
      ctx.strokeStyle = OUTLINE;
      ctx.stroke();
      ctx.lineWidth = w;
      ctx.strokeStyle = style.fire[1];
      ctx.stroke();
    }
  }
  if (ageMs < SS_STREAK_MS) {
    const q = ageMs / SS_STREAK_MS;
    const to = r * (1 + (SS_STREAK_TO - 1) * easeOutQuad(q));
    const from = r * (1 + 0.5 * (SS_STREAK_TO - 1) * q);
    ctx.globalAlpha = alpha0 * (1 - q);
    ctx.lineWidth = SS_STREAK_W * (1 - q);
    ctx.strokeStyle = style.shock;
    ctx.lineCap = 'round';
    for (let i = 0; i < SS_STREAKS; i++) {
      const a = ((i + 0.5) / SS_STREAKS) * TAU;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(c * from, sn * from);
      ctx.lineTo(c * to, sn * to);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  }
  ctx.globalAlpha = alpha0;
}

/**
 * The blast's fire ring and core at the origin, in the style's shape (no shockwave, no smoke, no
 * transform): the ring's outer edge, ink included, is ringRadius and the core's coreRadius, so
 * neither ever reaches beyond r. Paints at the canvas's current alpha, and leaves it as found.
 */
export function drawBlastBody(ctx: Ctx, r: number, ageMs: number, style: BlastStyle): void {
  if (!(ageMs >= 0) || ageMs >= BLAST_MS || !(r > 0)) return;
  const alpha0 = ctx.globalAlpha;
  const fire = style.fire;

  // Fire ring.
  const rr = ringRadius(r, ageMs);
  if (rr > 0 && ageMs < RING_GONE_MS) {
    const ink = Math.min(Math.max(1.5, r * 0.05), rr * 0.1);
    const base = ageMs < 120 ? fire[0] : ageMs < RING_TO_MS ? fire[1] : fire[2];
    const shade = ageMs < 120 ? fire[1] : fire[2];
    ctx.globalAlpha = alpha0 * (ageMs < RING_TO_MS ? 1 : 1 - (ageMs - RING_TO_MS) / (RING_GONE_MS - RING_TO_MS));
    cloud(ctx, style.shape, lobes(r), rr, ink, base, shade);
  }

  // Core: the hot fire tone, white-hot inside for the fiery shapes.
  const cr = coreRadius(r, ageMs);
  if (cr > 0) {
    ctx.globalAlpha = alpha0 * coreAlpha(ageMs);
    ctx.fillStyle = fire[0];
    ctx.beginPath();
    traceCore(ctx, style.shape, cr);
    ctx.fill();
    if (hotCore(style.shape)) {
      ctx.fillStyle = HOT_WHITE;
      ctx.beginPath();
      ctx.arc(-cr * 0.08, -cr * 0.1, cr * 0.6, 0, TAU);
      ctx.fill();
    }
  }
  ctx.globalAlpha = alpha0;
}

/** The glow under the units lasts this long (real time). */
export const GLOW_MS = 90;
const GLOW_ALPHA = 0.55;

/**
 * The soft glow an impact leaves under the units for its first 90 ms: a sprite disc of 0.6r,
 * `0.55 × (1 - age / GLOW_MS) × alphaScale`. `ageMs` is real time, so a hit-stop never holds it.
 */
export function drawImpactGlow(ctx: Ctx, x: number, y: number, r: number, ageMs: number, color: string, alphaScale: number): void {
  if (!(ageMs >= 0) || ageMs >= GLOW_MS || !(r > 0)) return;
  const a = GLOW_ALPHA * (1 - ageMs / GLOW_MS) * alphaScale;
  if (!(a > 0)) return;
  const d = r * 1.2;
  const img = glowSprite(color, d);
  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * a;
  ctx.drawImage(img, x - d / 2, y - d / 2, d, d);
  ctx.globalAlpha = alpha;
}

/** The tinted full-screen flash's alpha: 0.18 → 0 over 120 ms, times `alphaScale` (the motion setting). */
export function screenFlashAlpha(ageMs: number, alphaScale: number): number {
  if (!(ageMs >= 0) || ageMs >= SCREEN_FLASH_MS) return 0;
  return Math.max(0, SCREEN_FLASH_ALPHA * (1 - ageMs / SCREEN_FLASH_MS) * alphaScale);
}

/** The full-screen flash (screen space, `w`×`h`), tinted `color`, blended `source-over`. */
export function drawScreenFlash(ctx: Ctx, w: number, h: number, ageMs: number, alphaScale: number, color: string): void {
  const a = screenFlashAlpha(ageMs, alphaScale);
  if (a <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = a;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** How many sparks an impact throws: 8–12. */
export function sparkCount(rand: () => number): number {
  return 8 + Math.min(4, Math.floor(rand() * 5));
}

/** `n` additive sparks: 10–18 long, 500–800 u/s, mostly upward, 250 ms. */
export function spawnSparks(p: Particles, x: number, y: number, n: number, rand: () => number): void {
  for (let i = 0; i < n; i++) {
    const a = -Math.PI - 0.35 + rand() * (Math.PI + 0.7);
    const v = 500 + rand() * 300;
    p.spawn({
      kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, lifeMs: 250,
      size: 10 + 2 * Math.min(4, Math.floor(rand() * 5)), color: SPARK_COLOR, additive: true, drag: 2, fadeFrom: 0.3,
    });
  }
}

export const DEBRIS_COUNT: Record<ShotSlot, number> = { s1: 10, s2: 14, ss: 20 };

/**
 * Terrain chunks thrown up from the impact: 10/14/20 by slot, 3–7 units, 250–550 u/s at
 * −20°…−160°, gravity 1400, spin ±8 rad/s, one bounce at 0.35, 900–1200 ms.
 */
export function spawnDebris(
  p: Particles, x: number, y: number, slot: ShotSlot, colors: readonly string[], rand: () => number,
): void {
  const n = DEBRIS_COUNT[slot];
  for (let i = 0; i < n; i++) {
    const a = -((20 + rand() * 140) * Math.PI) / 180;
    const v = 250 + rand() * 300;
    p.spawn({
      kind: 'chunk', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      lifeMs: 900 + rand() * 300, size: 3 + Math.min(4, Math.floor(rand() * 5)),
      color: colors[Math.floor(rand() * colors.length)] ?? OUTLINE,
      gravity: 1400, spin: (rand() * 2 - 1) * 8, bounce: 0.35, fadeFrom: 0.75,
    });
  }
}
