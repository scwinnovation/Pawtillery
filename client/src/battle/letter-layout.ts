/**
 * Where the comic word goes on screen, so it never covers a hit unit. Screen space (CSS px).
 * The no-go boxes are each hit unit's visual box (`hitZone`), the blast core and the live damage
 * numbers; `placeLetter` tries above them, then beside them, then below. Pure, and allocation-free
 * when given an `out`.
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
 * The centre for a word `hw` × `hh` (half sizes, px) anchored at screen x `anchorX`, in a `w` × `h`
 * view, kept `gap` px off the view's edges and the `avoid` boxes. In order of preference:
 * 1. centred above the highest box at `anchorX`, clamped into the view;
 * 2. beside the union of the boxes, on the side with more room, vertically centred on it;
 * 3. below the lowest box, at `anchorX`.
 * The first that overlaps no box and lies inside the view (less `gap`) wins; if none does, the
 * first, clamped into the view. With no boxes, it is the first with the view's middle as the top.
 */
export function placeLetter(
  hw: number, hh: number, anchorX: number, avoid: readonly Box[], w: number, h: number, gap: number,
  out: { x: number; y: number } = { x: 0, y: 0 },
): { x: number; y: number } {
  let ux0 = Infinity;
  let uy0 = Infinity;
  let ux1 = -Infinity;
  let uy1 = -Infinity;
  for (const b of avoid) {
    ux0 = Math.min(ux0, b.x0);
    uy0 = Math.min(uy0, b.y0);
    ux1 = Math.max(ux1, b.x1);
    uy1 = Math.max(uy1, b.y1);
  }
  if (avoid.length === 0) uy0 = uy1 = h / 2;
  const cx = clampAxis(anchorX, hw, w, gap);

  // 1. Above.
  const aboveY = clampAxis(uy0 - gap - hh, hh, h, gap);
  if (fits(cx, aboveY, hw, hh, avoid, w, h, gap)) return set(out, cx, aboveY);
  // 2. Beside, on the roomier side.
  const right = w - ux1 >= ux0;
  const bx = right ? ux1 + gap + hw : ux0 - gap - hw;
  const by = clampAxis((uy0 + uy1) / 2, hh, h, gap);
  if (fits(bx, by, hw, hh, avoid, w, h, gap)) return set(out, bx, by);
  // 3. Below.
  const belowY = uy1 + gap + hh;
  if (fits(cx, belowY, hw, hh, avoid, w, h, gap)) return set(out, cx, belowY);
  return set(out, cx, aboveY);
}

/** `v` clamped so ±`half` stays `gap` inside [0, size]; the middle when it cannot. */
function clampAxis(v: number, half: number, size: number, gap: number): number {
  if (half * 2 + gap * 2 > size) return size / 2;
  return Math.min(size - gap - half, Math.max(gap + half, v));
}

/** Slack for the view-edge test, so a position clamped onto the edge still counts as inside. */
const EPS = 1e-6;

function fits(x: number, y: number, hw: number, hh: number, avoid: readonly Box[], w: number, h: number, gap: number): boolean {
  if (x - hw < gap - EPS || x + hw > w - gap + EPS || y - hh < gap - EPS || y + hh > h - gap + EPS) return false;
  for (const b of avoid) if (x - hw < b.x1 && b.x0 < x + hw && y - hh < b.y1 && b.y0 < y + hh) return false;
  return true;
}

function set(out: { x: number; y: number }, x: number, y: number): { x: number; y: number } {
  out.x = x;
  out.y = y;
  return out;
}
