/**
 * Where the comic word goes on screen, so it never covers a hit unit. Screen space (CSS px).
 * The no-go boxes are each hit unit's visual box (`hitZone`), the blast core and the live damage
 * numbers, plus what the word keeps off without going around it (the HUD, the name plates);
 * `placeLetter` tries above the headline's own cluster, then beside it, then below, then scans the
 * view. No module state (last frame's spot lives in the caller's `out`), and allocation-free when
 * given an `out`.
 */
import type { Camera } from './camera';

/** An axis-aligned box in screen px. */
export interface Box { x0: number; y0: number; x1: number; y1: number }

/** A hit unit's visual half-width about its x (world units): the character fit limit. */
export const HIT_HALF_W = 35;
/** A hit unit's visual height above its feet (world units): body top 107 plus decorations 20. */
export const HIT_TOP = 127;

/** The screen box of a unit standing at (feetX, feetY): ±HIT_HALF_W about x, from the feet up HIT_TOP. */
export function hitZone(
  feetX: number, feetY: number, cam: Camera, w: number, h: number,
  out: Box = { x0: 0, y0: 0, x1: 0, y1: 0 },
): Box {
  const sx = (feetX - cam.x) * cam.zoom + w / 2;
  const sy = (feetY - cam.y) * cam.zoom + h / 2;
  out.x0 = sx - HIT_HALF_W * cam.zoom;
  out.x1 = sx + HIT_HALF_W * cam.zoom;
  out.y0 = sy - HIT_TOP * cam.zoom;
  out.y1 = sy;
  return out;
}

/**
 * Where the word goes, and the memory that keeps it there: `kept` says a spot was chosen on an
 * earlier frame. Its offset from the blast core's centre is kept in two parts per axis: (`hx`, `hy`),
 * screen px within the word's own half size (the word does not scale with the camera), and the rest,
 * (`dx`, `dy`), in world units (screen px ÷ the `unit` it was placed with). So under a zoom the word's
 * edge nearest the core rides the world, and the word neither hops nor drifts by its own size.
 * Clear `kept` for a new word.
 */
export interface Placement { x: number; y: number; kept: boolean; dx: number; dy: number; hx: number; hy: number }

export function newPlacement(): Placement {
  return { x: 0, y: 0, kept: false, dx: 0, dy: 0, hx: 0, hy: 0 };
}

/** How far apart the last-resort scan tries spots (px). */
const SCAN_STEP = 16;
const NONE: readonly Box[] = [];

/**
 * The centre for a word `hw` × `hh` (half sizes, px) from the impact whose blast core is `core`, in a
 * `w` × `h` view: off the core, every `avoid` box (hit units, numbers) and every `keepOff` box (the
 * HUD, name plates), `gap` px inside the view. Its cluster is the core and the `avoid` boxes within
 * `gap` of it (the unit it hit); a `keepOff` box never joins it. In order of preference:
 * 1. above the cluster at the core's x (clamped into the view), lifted over any box in the way;
 * 2. beside the cluster on the side with more room, then the other side: vertically centred on it,
 *    nudged up or down (the smaller move) past any box in the way;
 * 3. below the cluster, pushed down past any box in the way;
 * 4. the clear spot on a SCAN_STEP grid nearest the core;
 * 5. if nothing in the view is clear, the first, clamped into the view.
 * A spot is taken only if it is inside the view and clear. Last frame's spot (`out`, while `kept`),
 * at the same offset from the core in world units (`unit`: screen px per world unit, the camera's
 * zoom), wins while it is still clear, so the word does not hop. Allocation-free when given `out`.
 */
export function placeLetter(
  hw: number, hh: number, core: Box, avoid: readonly Box[], w: number, h: number, gap: number,
  out: Placement = newPlacement(), unit = 1, keepOff: readonly Box[] = NONE,
): Placement {
  const ax = (core.x0 + core.x1) / 2;
  const ay = (core.y0 + core.y1) / 2;
  if (out.kept) {
    const kx = ax + out.hx + out.dx * unit;
    const ky = ay + out.hy + out.dy * unit;
    if (fits(kx, ky, hw, hh, core, avoid, keepOff, w, h, gap)) return set(out, kx, ky);
  }

  let cx0 = core.x0;
  let cy0 = core.y0;
  let cx1 = core.x1;
  let cy1 = core.y1;
  for (const b of avoid) {
    if (b.x0 > core.x1 + gap || b.x1 < core.x0 - gap || b.y0 > core.y1 + gap || b.y1 < core.y0 - gap) continue;
    cx0 = Math.min(cx0, b.x0);
    cy0 = Math.min(cy0, b.y0);
    cx1 = Math.max(cx1, b.x1);
    cy1 = Math.max(cy1, b.y1);
  }
  const x = clampAxis(ax, hw, w, gap);

  // 1. Above.
  const aboveY = push(x, cy0 - gap - hh, -1, hw, hh, core, avoid, keepOff, gap);
  if (fits(x, aboveY, hw, hh, core, avoid, keepOff, w, h, gap)) return keep(out, x, aboveY, ax, ay, hw, hh, unit);
  // 2. Beside: the roomier side first.
  const midY = clampAxis((cy0 + cy1) / 2, hh, h, gap);
  const rightFirst = w - cx1 >= cx0;
  for (let i = 0; i < 2; i++) {
    const right = rightFirst === (i === 0);
    const bx = right ? cx1 + gap + hw : cx0 - gap - hw;
    const up = push(bx, midY, -1, hw, hh, core, avoid, keepOff, gap);
    const down = push(bx, midY, 1, hw, hh, core, avoid, keepOff, gap);
    const upOk = fits(bx, up, hw, hh, core, avoid, keepOff, w, h, gap);
    const downOk = fits(bx, down, hw, hh, core, avoid, keepOff, w, h, gap);
    if (upOk && (!downOk || midY - up <= down - midY)) return keep(out, bx, up, ax, ay, hw, hh, unit);
    if (downOk) return keep(out, bx, down, ax, ay, hw, hh, unit);
  }
  // 3. Below.
  const belowY = push(x, cy1 + gap + hh, 1, hw, hh, core, avoid, keepOff, gap);
  if (fits(x, belowY, hw, hh, core, avoid, keepOff, w, h, gap)) return keep(out, x, belowY, ax, ay, hw, hh, unit);
  // 4. The clear spot nearest the core.
  let best = Infinity;
  let sx = 0;
  let sy = 0;
  for (let gy = gap + hh; gy <= h - gap - hh + 1e-6; gy += SCAN_STEP) {
    for (let gx = gap + hw; gx <= w - gap - hw + 1e-6; gx += SCAN_STEP) {
      const d = (gx - ax) * (gx - ax) + (gy - ay) * (gy - ay);
      if (d < best && fits(gx, gy, hw, hh, core, avoid, keepOff, w, h, gap)) {
        best = d;
        sx = gx;
        sy = gy;
      }
    }
  }
  if (best < Infinity) return keep(out, sx, sy, ax, ay, hw, hh, unit);
  // 5. Nothing is clear: above, clamped into the view (not kept, so it is looked for again next frame).
  out.kept = false;
  return set(out, x, clampAxis(cy0 - gap - hh, hh, h, gap));
}

/**
 * `y` moved up (`dir` −1) or down (+1) until the word at (x, y) overlaps neither the core nor any
 * box: each time past the box it hits, `gap` beyond it. NaN if it does not settle.
 */
function push(
  x: number, y: number, dir: number, hw: number, hh: number, core: Box, avoid: readonly Box[], keepOff: readonly Box[], gap: number,
): number {
  for (let i = 0; i <= avoid.length + keepOff.length + 1; i++) {
    const b = overlapping(x, y, hw, hh, core, avoid, keepOff);
    if (!b) return y;
    y = dir < 0 ? b.y0 - gap - hh : b.y1 + gap + hh;
  }
  return Number.NaN;
}

function overlapping(x: number, y: number, hw: number, hh: number, core: Box, avoid: readonly Box[], keepOff: readonly Box[]): Box | null {
  if (hits(x, y, hw, hh, core)) return core;
  for (const b of avoid) if (hits(x, y, hw, hh, b)) return b;
  for (const b of keepOff) if (hits(x, y, hw, hh, b)) return b;
  return null;
}

function hits(x: number, y: number, hw: number, hh: number, b: Box): boolean {
  return x - hw < b.x1 && b.x0 < x + hw && y - hh < b.y1 && b.y0 < y + hh;
}

/** `v` clamped so ±`half` stays `gap` inside [0, size]; the middle when it cannot. */
function clampAxis(v: number, half: number, size: number, gap: number): number {
  if (half * 2 + gap * 2 > size) return size / 2;
  return Math.min(size - gap - half, Math.max(gap + half, v));
}

/** Slack for the view-edge test, so a position clamped onto the edge still counts as inside. */
const EPS = 1e-6;

function fits(
  x: number, y: number, hw: number, hh: number, core: Box, avoid: readonly Box[], keepOff: readonly Box[], w: number, h: number, gap: number,
): boolean {
  if (!(x - hw >= gap - EPS && x + hw <= w - gap + EPS && y - hh >= gap - EPS && y + hh <= h - gap + EPS)) return false;
  return overlapping(x, y, hw, hh, core, avoid, keepOff) === null;
}

/**
 * Takes (x, y) and remembers its offset from the core's centre (ax, ay): up to the word's half size
 * (`hw`, `hh`) in px, the rest in world units (`Placement`).
 */
function keep(out: Placement, x: number, y: number, ax: number, ay: number, hw: number, hh: number, unit: number): Placement {
  out.kept = true;
  out.hx = Math.min(hw, Math.max(-hw, x - ax));
  out.hy = Math.min(hh, Math.max(-hh, y - ay));
  out.dx = (x - ax - out.hx) / unit;
  out.dy = (y - ay - out.hy) / unit;
  return set(out, x, y);
}

function set(out: Placement, x: number, y: number): Placement {
  out.x = x;
  out.y = y;
  return out;
}
