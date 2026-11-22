/** Small drawing helpers shared by the art modules. */
import { OUTLINE } from './palette';

type Ctx = CanvasRenderingContext2D;
type Fill = string | CanvasGradient | null;

/**
 * A module-level Path2D cache. The path is built on first use (not at import) so modules load
 * in environments without Path2D, and then reused every frame.
 */
export function path(d: string): () => Path2D {
  let p: Path2D | null = null;
  return () => (p ??= new Path2D(d));
}

/** Fill `p` (or the current path) and ink it with the outline colour when `lw > 0`. */
export function paint(ctx: Ctx, p: Path2D | null, fill: Fill, lw = 3, ink: string = OUTLINE): void {
  if (fill) {
    ctx.fillStyle = fill;
    if (p) ctx.fill(p);
    else ctx.fill();
  }
  if (lw > 0) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = ink;
    if (p) ctx.stroke(p);
    else ctx.stroke();
  }
}

/** Stroke only, in a given colour. */
export function line(ctx: Ctx, p: Path2D | null, color: string, lw: number): void {
  ctx.lineWidth = lw;
  ctx.strokeStyle = color;
  if (p) ctx.stroke(p);
  else ctx.stroke();
}

export function ellipse(ctx: Ctx, cx: number, cy: number, rx: number, ry: number, fill: Fill, lw = 0, rot = 0): void {
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2);
  paint(ctx, null, fill, lw);
}

export function circle(ctx: Ctx, cx: number, cy: number, r: number, fill: Fill, lw = 0, ink: string = OUTLINE): void {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  paint(ctx, null, fill, lw, ink);
}

export function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: Fill, lw = 0): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  paint(ctx, null, fill, lw);
}

/** Run `draw` with a temporary global alpha. */
export function withAlpha(ctx: Ctx, alpha: number, draw: () => void): void {
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * alpha;
  draw();
  ctx.globalAlpha = prev;
}

export const TAU = Math.PI * 2;
export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
