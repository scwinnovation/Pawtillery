/**
 * Character rig space, shared with the vehicles' seats: rig units, the origin on the seat floor,
 * facing +x, y down. A character is drawn in three layers that `drawRiderUnit` composes with the
 * vehicle the same way the old rider's back, head and arms were:
 * - `back`: the whole figure, behind the hull, so a narrow or domed hull still shows a body sitting
 *   in it rather than one floating above it;
 * - `body`: the figure again, clipped to above the tub rim and drawn over the hull and barrel, with
 *   the face and the topper;
 * - `front`: the hands resting on the rim.
 */
import type { Vec2 } from '@game/shared';
import { RIG_SCALE } from '../vehicles/rig';
import { ellipse, pathBounds, type Bounds, type PathRef } from '../draw';
import { drawFace, type Face, type FaceLayout } from './face';

type Ctx = CanvasRenderingContext2D;

/**
 * Seat-space y of the tub rim: `body` is clipped to above it. Every seat's rim sits at about −62
 * (ink to −64), so the clip leaves the rim's ink line showing.
 */
export const RIM_Y = -63.5;
/** Seat-space y of the hands resting on the rim. */
const HANDS_Y = -61;
const HANDS_X = 15;

/** A signature part on top (the tomato's calyx, the corn's silk), drawn with its base at the origin. */
export interface Topper {
  at: Vec2;
  draw(ctx: Ctx): void;
}

/**
 * One measured outline of a character: its path's bounds placed at `at` (seat space). `ink` is the
 * stroke width that counts toward the size: 0 for filled shapes, whose outline ink is not counted
 * (the 107 reference was measured the same way), and the full stroke for stroke-only parts such as the
 * corn's silk, whose stroke is the shape.
 */
export interface Part { bounds: Bounds; at: Vec2; ink: number }

const ORIGIN: Vec2 = { x: 0, y: 0 };

/** Measures `p` placed at `at`, counting `ink` (see `Part`). */
export function part(p: PathRef, at: Vec2 = ORIGIN, ink = 0): Part {
  return { bounds: pathBounds(p.d), at, ink };
}

/** The outlines a character's size is measured from. */
export interface CharacterParts {
  /** The main body's outlines. */
  body: readonly Part[];
  /** Thin decorations that may rise up to 20 world units above the body (silk, calyx). */
  decorations: readonly Part[];
}

/** One character's drawing, in seat space (rig units). */
export interface CharacterDesign {
  /** The whole body without its face or topper. */
  figure(ctx: Ctx): void;
  face: FaceLayout;
  topper?: Topper;
  /** The hands on the rim; `x` is their distance from the centre (default 15). */
  hands: { fill: string; light: string; x?: number };
  /**
   * The outlines that set the size: the paths `figure` and `topper` draw (inner details, face and
   * hands sit inside them). The extents come from these, so a path that grows grows the extents.
   */
  parts: CharacterParts;
}

export interface CharacterArt {
  /** Behind the vehicle's hull: the full figure (the part the hull hides, and any back decoration). */
  back(ctx: Ctx, t: number): void;
  /** The body and face, over the hull and barrel, clipped to above the rim; the topper on top. */
  body(ctx: Ctx, face: Face): void;
  /** The hands resting on the tub rim. */
  front(ctx: Ctx): void;
  /**
   * Sizes in world units, measured from the parts' paths (control points included, so they bound
   * the curves; see `Part` for ink) about the seat floor and seat centre.
   * `bodyTop`: the main body's top above the seat floor (≤ 107).
   */
  readonly bodyTop: number;
  /** From the seat centre to the widest outline, decorations included (≤ 35). */
  readonly halfWidth: number;
  /** The tallest point above the seat floor, decorations included (≤ bodyTop + 20). */
  readonly decorationTop: number;
  /** Where the face sits, seat space: outfits place glasses by it. */
  readonly face: FaceLayout;
  /** The signature topper, re-seated on top of a hat when the fit says so. */
  readonly topper?: Topper;
}

/** Rig units above the seat floor of the highest of `parts`. */
const topOf = (parts: readonly Part[]): number =>
  Math.max(...parts.map((p) => -(p.bounds.y0 + p.at.y) + p.ink / 2));
/** Rig units from the seat centre to the furthest side of any of `parts`. */
const halfWidthOf = (parts: readonly Part[]): number =>
  Math.max(...parts.map((p) => Math.max(-(p.bounds.x0 + p.at.x), p.bounds.x1 + p.at.x) + p.ink / 2));

export function makeCharacter(d: CharacterDesign): CharacterArt {
  const { body, decorations } = d.parts;
  const bodyTop = topOf(body);
  return {
    back(ctx) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      d.figure(ctx);
      ctx.restore();
    },
    body(ctx, face) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.save();
      ctx.beginPath();
      ctx.rect(-200, -400, 400, 400 + RIM_Y);
      ctx.clip();
      d.figure(ctx);
      drawFace(ctx, d.face, face);
      ctx.restore();
      if (d.topper) drawTopper(ctx, d.topper);
      ctx.restore();
    },
    front(ctx) {
      const hx = d.hands.x ?? HANDS_X;
      hand(ctx, -hx, d.hands);
      hand(ctx, hx, d.hands);
    },
    bodyTop: bodyTop * RIG_SCALE,
    halfWidth: halfWidthOf([...body, ...decorations]) * RIG_SCALE,
    decorationTop: (decorations.length ? Math.max(bodyTop, topOf(decorations)) : bodyTop) * RIG_SCALE,
    face: d.face,
    topper: d.topper,
  };
}

/** One stubby hand resting on the rim at `x`. */
function hand(ctx: Ctx, x: number, h: CharacterDesign['hands']): void {
  ellipse(ctx, x, HANDS_Y, 8.5, 6.5, h.fill, 2.5);
  ellipse(ctx, x - 2.5, HANDS_Y - 2, 3, 1.6, h.light);
}

export function drawTopper(ctx: Ctx, topper: Topper): void {
  ctx.save();
  ctx.translate(topper.at.x, topper.at.y);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  topper.draw(ctx);
  ctx.restore();
}

/** Cel shading that follows the outline: the shade shows as a crescent on the lower-right edge of `p`. */
export function cel(ctx: Ctx, p: Path2D, base: string, shade: string, dx: number, dy: number): void {
  ctx.save();
  ctx.clip(p);
  ctx.fillStyle = shade;
  ctx.fill(p);
  ctx.translate(dx, dy);
  ctx.fillStyle = base;
  ctx.fill(p);
  ctx.restore();
}
