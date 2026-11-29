/**
 * Character rig space, shared with the vehicles' seats: rig units, the origin on the seat floor,
 * facing +x, y down. A character is drawn in three layers that `drawRiderUnit` composes with the
 * vehicle the same way the cat's back, head and paws were:
 * - `back`: the whole figure, behind the hull, so a narrow or domed hull still shows a body sitting
 *   in it rather than one floating above it;
 * - `body`: the figure again, clipped to above the tub rim and drawn over the hull and barrel, with
 *   the face and the topper;
 * - `front`: the hands resting on the rim.
 */
import type { Vec2 } from '@game/shared';
import { RIG_SCALE } from '../vehicles/rig';
import { ellipse } from '../draw';
import { drawFace, drawSweat, type Face, type FaceLayout } from './face';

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

/** One character's drawing, in seat space (rig units). */
export interface CharacterDesign {
  /** The whole body without its face or topper. */
  figure(ctx: Ctx): void;
  face: FaceLayout;
  /** Parts drawn over the face, still clipped to above the rim (the mushroom's cap). */
  overFace?(ctx: Ctx): void;
  topper?: Topper;
  /** The hands on the rim; `x` is their distance from the centre (default 15). */
  hands: { fill: string; light: string; x?: number };
  /** Rig units above the seat floor and from its centre, measured from the paths' control points. */
  extents: { top: number; decorationTop: number; halfWidth: number };
}

export interface CharacterArt {
  /** Behind the vehicle's hull: the full figure (the part the hull hides, and any back decoration). */
  back(ctx: Ctx, t: number): void;
  /** The body and face, over the hull and barrel, clipped to above the rim; the topper on top. */
  body(ctx: Ctx, face: Face): void;
  /** The hands resting on the tub rim. */
  front(ctx: Ctx): void;
  /** World units above the seat floor (the feet) of the main body's top (≤ 107). */
  readonly bodyTop: number;
  /** World units from the seat centre to the widest drawn point, decorations included (≤ 35). */
  readonly halfWidth: number;
  /** World units above the seat floor of the tallest thin decoration (≤ bodyTop + 20). */
  readonly decorationTop: number;
  /** Where the face sits, seat space: outfits place glasses by it. */
  readonly face: FaceLayout;
  /** The signature topper, re-seated on top of a hat when the fit says so. */
  readonly topper?: Topper;
}

export function makeCharacter(d: CharacterDesign): CharacterArt {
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
      drawFigure(ctx, d, face);
      ctx.restore();
      if (d.topper) drawTopper(ctx, d.topper);
      ctx.restore();
    },
    front(ctx) {
      const hx = d.hands.x ?? HANDS_X;
      for (const x of [-hx, hx]) {
        ellipse(ctx, x, HANDS_Y, 8.5, 6.5, d.hands.fill, 2.5);
        ellipse(ctx, x - 2.5, HANDS_Y - 2, 3, 1.6, d.hands.light);
      }
    },
    bodyTop: d.extents.top * RIG_SCALE,
    halfWidth: d.extents.halfWidth * RIG_SCALE,
    decorationTop: d.extents.decorationTop * RIG_SCALE,
    face: d.face,
    topper: d.topper,
  };
}

/** The figure, its face and anything drawn over the face (the hurt sweat drop stays on top). */
export function drawFigure(ctx: Ctx, d: CharacterDesign, face: Face): void {
  d.figure(ctx);
  drawFace(ctx, d.face, face);
  if (d.overFace) {
    d.overFace(ctx);
    if (face.expression === 'hurt') drawSweat(ctx, d.face);
  }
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
