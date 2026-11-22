/** Explosions, dust and the zap strike. World units; `progress` runs 0 → 1 over the effect's life. */
import { OUTLINE } from './palette';
import { TAU, circle, clamp01, line, withAlpha } from './draw';

type Ctx = CanvasRenderingContext2D;

const easeOut = (p: number): number => 1 - (1 - p) * (1 - p);

/** Puff tones: base, hard shade. Hot core → fire → smoke. */
const HOT = ['#fff7c2', '#ffe066'] as const;
const YELLOW = ['#fff36b', '#ffcf3a'] as const;
const ORANGE = ['#ff9d2e', '#e0661a'] as const;
const SMOKE = ['#c9c2d4', '#9890a8'] as const;

interface Puff { x: number; y: number; r: number }

/**
 * Cel-shaded puffs drawn as one merged cloud: an ink silhouette, then the hard shade tone, then the
 * base tone nudged up-left so a crescent of shade shows along the lower right.
 */
function cloud(ctx: Ctx, puffs: Puff[], tone: readonly [string, string], ink = 2.5): void {
  ctx.fillStyle = OUTLINE;
  ctx.beginPath();
  for (const p of puffs) {
    ctx.moveTo(p.x + p.r + ink, p.y);
    ctx.arc(p.x, p.y, p.r + ink, 0, TAU);
  }
  ctx.fill();
  ctx.fillStyle = tone[1];
  ctx.beginPath();
  for (const p of puffs) {
    ctx.moveTo(p.x + p.r, p.y);
    ctx.arc(p.x, p.y, p.r, 0, TAU);
  }
  ctx.fill();
  ctx.fillStyle = tone[0];
  ctx.beginPath();
  for (const p of puffs) {
    const cx = p.x - p.r * 0.16;
    const cy = p.y - p.r * 0.18;
    ctx.moveTo(cx + p.r * 0.8, cy);
    ctx.arc(cx, cy, p.r * 0.8, 0, TAU);
  }
  ctx.fill();
}

function ring(n: number, dist: number, size: number, rise: number, seed: number): Puff[] {
  const out: Puff[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + seed;
    const jitter = 0.8 + 0.4 * ((i * 7 + seed * 10) % 5) / 5;
    out.push({ x: Math.cos(a) * dist, y: Math.sin(a) * dist * 0.85 - rise, r: size * jitter });
  }
  return out;
}

export function drawExplosion(ctx: Ctx, x: number, y: number, radius: number, progress: number): void {
  const p = clamp01(progress);
  if (p >= 1) return;
  const R = radius;
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = p > 0.7 ? (1 - p) / 0.3 : 1;

  // Shockwave ring and sparks in the first moments.
  if (p < 0.45) {
    const q = p / 0.45;
    withAlpha(ctx, 1 - q, () => {
      ctx.beginPath();
      ctx.arc(0, 0, R * (0.6 + 0.9 * q), 0, TAU);
      line(ctx, null, '#fffbe0', 4 * (1 - q) + 1);
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + 0.2;
        const r0 = R * (0.5 + 0.8 * q);
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        ctx.lineTo(Math.cos(a) * (r0 + R * 0.3), Math.sin(a) * (r0 + R * 0.3));
      }
      ctx.lineCap = 'round';
      line(ctx, null, '#ffcf3a', 3);
    });
  }

  const grow = easeOut(Math.min(1, p * 1.6));
  const rise = R * 0.45 * p * p;
  const outer = ring(9, R * (0.25 + 0.5 * grow), R * (0.3 + 0.12 * grow) * (1 - 0.35 * p), rise, 0.3);
  const inner = ring(5, R * (0.1 + 0.2 * grow), R * (0.3 + 0.08 * grow) * (1 - 0.5 * p), rise * 1.2, 1.1);
  const ink = Math.max(1.5, R * 0.05);

  const outerTone = p < 0.45 ? ORANGE : SMOKE;
  const innerTone = p < 0.35 ? YELLOW : p < 0.6 ? ORANGE : SMOKE;
  // Once both rings are smoke, one big centre puff replaces the inner ring so it reads as one mass.
  if (innerTone === outerTone) {
    const dist = R * (0.25 + 0.5 * grow);
    cloud(ctx, [...outer, { x: 0, y: -rise, r: dist * 0.85 }], outerTone, ink);
  }
  else {
    cloud(ctx, outer, outerTone, ink);
    cloud(ctx, inner, innerTone, ink);
  }
  if (p < 0.3) {
    const hot = 1 - p / 0.3;
    cloud(ctx, [{ x: 0, y: -rise, r: R * 0.32 * (0.6 + 0.4 * hot) }], HOT, 0);
  }
  ctx.restore();
}

export function drawDust(ctx: Ctx, x: number, y: number, progress: number): void {
  const p = clamp01(progress);
  if (p >= 1) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = p > 0.6 ? (1 - p) / 0.4 : 1;
  const spread = easeOut(p);
  const puffs: Puff[] = [];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI + (i / 5) * Math.PI; // upper half
    puffs.push({
      x: Math.cos(a) * 24 * spread,
      y: Math.sin(a) * 13 * spread - 14 * p,
      r: (7 + 4 * ((i * 3) % 4) / 4) * (0.6 + 0.6 * spread) * (1 - 0.4 * p),
    });
  }
  cloud(ctx, puffs, ['#f0dcbc', '#cfae84'], 1.5);
  // Pebbles thrown in little arcs.
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI * (0.2 + 0.15 * i);
    const v = 36 + 8 * (i % 3);
    const px = Math.cos(a) * v * p;
    const py = Math.sin(a) * v * p + 50 * p * p;
    circle(ctx, px, py, 2.4, '#7a5230', 1.2, OUTLINE);
  }
  ctx.restore();
}

export function drawStrike(ctx: Ctx, x: number, fromY: number, toY: number, progress: number): void {
  const p = clamp01(progress);
  if (p >= 1) return;
  const w = 16 * Math.sqrt(1 - p) * (0.9 + 0.1 * Math.sin(p * 90));
  const top = Math.min(fromY, toY);
  const h = Math.abs(toY - fromY);
  ctx.save();
  ctx.translate(x, 0);
  const g = ctx.createLinearGradient(-w * 1.6, 0, w * 1.6, 0);
  g.addColorStop(0, 'rgba(255,40,70,0)');
  g.addColorStop(0.5, 'rgba(255,60,90,.55)');
  g.addColorStop(1, 'rgba(255,40,70,0)');
  ctx.fillStyle = g;
  ctx.fillRect(-w * 1.6, top, w * 3.2, h);
  ctx.fillStyle = '#ff2d48';
  ctx.fillRect(-w / 2, top, w, h);
  ctx.fillStyle = '#fff0f2';
  ctx.fillRect(-w / 6, top, w / 3, h);
  // A crackle running down the beam.
  ctx.beginPath();
  ctx.moveTo(0, top);
  for (let yy = top, i = 0; yy < top + h; yy += 18, i++) ctx.lineTo((i % 2 ? 1 : -1) * w * 0.9, yy + 9);
  ctx.lineJoin = 'round';
  withAlpha(ctx, 0.8, () => line(ctx, null, '#ffffff', 1.5));
  // Impact flash.
  const r = 28 * (1 - p) + 6;
  const fg = ctx.createRadialGradient(0, toY, 0, 0, toY, r);
  fg.addColorStop(0, 'rgba(255,255,255,1)');
  fg.addColorStop(0.4, 'rgba(255,90,110,.8)');
  fg.addColorStop(1, 'rgba(255,40,70,0)');
  circle(ctx, 0, toY, r, fg);
  ctx.restore();
}
