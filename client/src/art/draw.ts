/** Small drawing helpers shared by the art modules. */
import { OUTLINE } from './palette';

type Ctx = CanvasRenderingContext2D;
type Fill = string | CanvasGradient | null;

/** A cached path: call it for the Path2D; `d` is its SVG path data, for measuring. */
export interface PathRef {
  (): Path2D;
  readonly d: string;
}

/**
 * A module-level Path2D cache. The path is built on first use (not at import) so modules load
 * in environments without Path2D, and then reused every frame.
 */
export function path(d: string): PathRef {
  let p: Path2D | null = null;
  return Object.assign(() => (p ??= new Path2D(d)), { d });
}

export interface Bounds { x0: number; y0: number; x1: number; y1: number }

/** Numbers each command takes; arcs are not supported. */
const PATH_ARITY: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, Z: 0 };

/**
 * The box around every point of SVG path data `d`, control points included, so it bounds the drawn
 * curve (ink not included). Handles M L H V C Q Z, absolute and relative.
 */
export function pathBounds(d: string): Bounds {
  const toks = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const see = (x: number, y: number): void => {
    b.x0 = Math.min(b.x0, x);
    b.y0 = Math.min(b.y0, y);
    b.x1 = Math.max(b.x1, x);
    b.y1 = Math.max(b.y1, y);
  };
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let cmd = '';
  let i = 0;
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i]!)) cmd = toks[i++]!;
    const up = cmd.toUpperCase();
    const n = PATH_ARITY[up];
    if (n === undefined) throw new Error(`pathBounds: unsupported command ${cmd}`);
    if (n === 0) {
      x = startX;
      y = startY;
      continue;
    }
    const rel = cmd !== up;
    const v = toks.slice(i, i + n).map(Number);
    i += n;
    if (up === 'H') x = rel ? x + v[0]! : v[0]!;
    else if (up === 'V') y = rel ? y + v[0]! : v[0]!;
    else {
      for (let j = 0; j < n; j += 2) see(rel ? x + v[j]! : v[j]!, rel ? y + v[j + 1]! : v[j + 1]!);
      x = rel ? x + v[n - 2]! : v[n - 2]!;
      y = rel ? y + v[n - 1]! : v[n - 1]!;
    }
    see(x, y);
    if (up === 'M') {
      startX = x;
      startY = y;
      // Further pairs after M are line-tos.
      cmd = rel ? 'l' : 'L';
    }
  }
  return b;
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
