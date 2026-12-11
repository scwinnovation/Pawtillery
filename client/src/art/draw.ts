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

type SegmentKind = 'M' | 'L' | 'C' | 'Q';

/**
 * Walks SVG path data `d` (M L H V C Q Z, absolute and relative), calling `seg` once per command in
 * absolute coordinates: it starts at (x0, y0) and `p` holds its points, control points first and the
 * end point last. H and V arrive as L, and Z as an L back to the subpath start.
 */
function walkPath(d: string, seg: (kind: SegmentKind, x0: number, y0: number, p: readonly number[]) => void): void {
  const toks = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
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
    if (n === undefined) throw new Error(`path data: unsupported command ${cmd}`);
    if (n === 0) {
      seg('L', x, y, [startX, startY]);
      x = startX;
      y = startY;
      continue;
    }
    const rel = cmd !== up;
    const v = toks.slice(i, i + n).map(Number);
    i += n;
    let p: number[];
    if (up === 'H') p = [rel ? x + v[0]! : v[0]!, y];
    else if (up === 'V') p = [x, rel ? y + v[0]! : v[0]!];
    else p = v.map((c, j) => (rel ? c + (j % 2 ? y : x) : c));
    seg(up === 'M' ? 'M' : up === 'C' ? 'C' : up === 'Q' ? 'Q' : 'L', x, y, p);
    x = p[p.length - 2]!;
    y = p[p.length - 1]!;
    if (up === 'M') {
      startX = x;
      startY = y;
      // Further pairs after M are line-tos.
      cmd = rel ? 'l' : 'L';
    }
  }
}

/**
 * The box around every point of SVG path data `d`, control points included, so it bounds the drawn
 * curve (ink not included). Handles M L H V C Q Z, absolute and relative.
 */
export function pathBounds(d: string): Bounds {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  walkPath(d, (_kind, _x0, _y0, p) => {
    for (let j = 0; j < p.length; j += 2) {
      b.x0 = Math.min(b.x0, p[j]!);
      b.y0 = Math.min(b.y0, p[j + 1]!);
      b.x1 = Math.max(b.x1, p[j]!);
      b.y1 = Math.max(b.y1, p[j + 1]!);
    }
  });
  return b;
}

/** Steps each curve is sampled at when measuring its reach. */
const REACH_STEPS = 16;

/**
 * How far the drawn curve of SVG path data `d` gets from the origin (ink not included). Each C or Q
 * segment is sampled at 16 steps; control points are not counted, as the curve never reaches them.
 */
export function pathReach(d: string): number {
  let reach = 0;
  const see = (x: number, y: number): void => {
    reach = Math.max(reach, Math.hypot(x, y));
  };
  walkPath(d, (kind, x0, y0, p) => {
    if (kind === 'M' || kind === 'L') {
      see(p[0]!, p[1]!);
      return;
    }
    for (let k = 1; k <= REACH_STEPS; k++) {
      const t = k / REACH_STEPS;
      const u = 1 - t;
      if (kind === 'Q') {
        see(u * u * x0 + 2 * u * t * p[0]! + t * t * p[2]!, u * u * y0 + 2 * u * t * p[1]! + t * t * p[3]!);
      } else {
        const a = u * u * u;
        const b = 3 * u * u * t;
        const c = 3 * u * t * t;
        const e = t * t * t;
        see(a * x0 + b * p[0]! + c * p[2]! + e * p[4]!, a * y0 + b * p[1]! + c * p[3]! + e * p[5]!);
      }
    }
  });
  return reach;
}

/**
 * Extra ink width, in the current drawing units (0 except inside `withInkBoost`). On phones a
 * projectile's outlines draw 2 world units thicker (`drawProjectile`). The boost goes to:
 * - every outline `paint` strokes (the shapes' silhouettes, including `circle`, `ellipse`, `roundRect`);
 * - every `line` drawn in OUTLINE: the ink under stroke-only decorations (stems, tendrils, tails).
 * Interior ink detail lines drawn over a shape (folds, rings, strands) pass `interior` to `line` and
 * get none, so the inside of a shot does not fill up with ink.
 */
let boost = 0;

/** The ink boost in force, in the current drawing units. */
export function inkBoost(): number {
  return boost;
}

/**
 * Runs `draw` with the ink boost set to `width` (current drawing units), then puts the previous one
 * back even if `draw` throws. Art that scales its drawing by `k` passes `inkBoost() / k`.
 */
export function withInkBoost(width: number, draw: () => void): void {
  const prev = boost;
  boost = width;
  try {
    draw();
  } finally {
    boost = prev;
  }
}

/** Fill `p` (or the current path) and ink it with the outline colour when `lw > 0`. */
export function paint(ctx: Ctx, p: Path2D | null, fill: Fill, lw = 3, ink: string = OUTLINE): void {
  if (fill) {
    ctx.fillStyle = fill;
    if (p) ctx.fill(p);
    else ctx.fill();
  }
  if (lw > 0) {
    ctx.lineWidth = lw + boost;
    ctx.strokeStyle = ink;
    if (p) ctx.stroke(p);
    else ctx.stroke();
  }
}

/**
 * Stroke only, in a given colour. An OUTLINE line takes the ink boost unless it is `interior` (an ink
 * detail line drawn over a shape).
 */
export function line(ctx: Ctx, p: Path2D | null, color: string, lw: number, interior = false): void {
  ctx.lineWidth = color === OUTLINE && !interior ? lw + boost : lw;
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
