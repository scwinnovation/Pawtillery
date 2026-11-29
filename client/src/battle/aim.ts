/**
 * Aiming geometry (spec 5.10): the touch aim handle that orbits the unit, and the short dotted
 * guide line that leaves the barrel. The guide confirms the angle only: it ignores wind and
 * power, and never shows the arc or the landing point.
 */
import { clamp, degToRad, type Vec2 } from '@game/shared';
import { OUTLINE } from '../art';

/** Length of the dotted guide, in world units. */
export const GUIDE_LENGTH = 80;
/** The aim handle sits this far from the barrel pivot along the angle, in world units. */
export const HANDLE_DISTANCE = 70;
/** A touch this close to the handle (screen px) grabs it. */
export const HANDLE_GRAB_PX = 70;
/**
 * The facing flips only when the drag is clearly on the other side: within this share of the
 * distance from the vertical it holds, so aiming straight up doesn't flip-flop.
 */
const FLIP_DEADBAND = 0.1;

const SUN = '#ffcf3a';

/**
 * The angle a drag from `pivot` to `point` asks for: measured from the horizontal toward the side
 * the point is on (up is positive; y is down), in whole degrees, clamped to [min, max]. Dragging
 * to the other side flips the facing.
 */
export function angleFromDrag(pivot: Vec2, point: Vec2, facing: 1 | -1, min: number, max: number): { angle: number; facing: 1 | -1 } {
  const dx = point.x - pivot.x;
  const dy = point.y - pivot.y;
  const dist = Math.hypot(dx, dy);
  const side: 1 | -1 = dist > 0 && Math.abs(dx) > FLIP_DEADBAND * dist ? (dx > 0 ? 1 : -1) : facing;
  const deg = (Math.atan2(-dy, Math.abs(dx)) * 180) / Math.PI;
  return { angle: Math.round(clamp(deg, min, max)), facing: side };
}

/** The direction a shot leaves at `angle` (unit vector, world space). */
export function aimDirection(angle: number, facing: 1 | -1): Vec2 {
  const a = degToRad(angle);
  return { x: Math.cos(a) * facing, y: -Math.sin(a) };
}

/** The guide line: GUIDE_LENGTH units from the barrel tip in the launch direction. */
export function guideSegment(tip: Vec2, angle: number, facing: 1 | -1): [Vec2, Vec2] {
  const d = aimDirection(angle, facing);
  return [{ x: tip.x, y: tip.y }, { x: tip.x + d.x * GUIDE_LENGTH, y: tip.y + d.y * GUIDE_LENGTH }];
}

/** Draws the dotted guide in screen space (ink under white, so it reads on sky and dirt). */
export function drawGuide(g: CanvasRenderingContext2D, from: Vec2, to: Vec2): void {
  g.save();
  g.lineCap = 'round';
  g.setLineDash([1, 8]);
  g.beginPath();
  g.moveTo(from.x, from.y);
  g.lineTo(to.x, to.y);
  g.lineWidth = 7;
  g.strokeStyle = 'rgba(42, 26, 16, 0.55)';
  g.stroke();
  g.lineWidth = 4;
  g.strokeStyle = '#ffffff';
  g.stroke();
  g.restore();
}

/**
 * Draws the touch aim handle in screen space: a faint orbit over the vehicle's angle range on the
 * facing side, a spoke from the pivot and the yellow knob, with the angle in front of the hull
 * (clear of the name plate). The scene draws the guide over it.
 */
export function drawHandle(
  g: CanvasRenderingContext2D, pivot: Vec2, handle: Vec2, facing: 1 | -1, angle: number, min: number, max: number,
): void {
  const r = Math.hypot(handle.x - pivot.x, handle.y - pivot.y);
  // Canvas angles turn clockwise (y is down): the range [min, max] above the horizon on the facing side.
  const a0 = facing === 1 ? -degToRad(max) : Math.PI + degToRad(min);
  const a1 = facing === 1 ? -degToRad(min) : Math.PI + degToRad(max);
  g.save();
  g.lineCap = 'round';
  g.beginPath();
  g.arc(pivot.x, pivot.y, r, a0, a1);
  g.lineWidth = 3;
  g.strokeStyle = 'rgba(255, 207, 58, 0.45)';
  g.stroke();
  g.beginPath();
  g.moveTo(pivot.x, pivot.y);
  g.lineTo(handle.x, handle.y);
  g.lineWidth = 3;
  g.strokeStyle = SUN;
  g.stroke();
  g.beginPath();
  g.arc(handle.x, handle.y, 10, 0, Math.PI * 2);
  g.fillStyle = SUN;
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = OUTLINE;
  g.stroke();
  // The angle, level with the pivot just outside the orbit.
  g.font = '900 14px ui-rounded, "Nunito", system-ui, sans-serif';
  g.textAlign = facing === 1 ? 'left' : 'right';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  const tx = pivot.x + facing * (r + 8);
  const ty = pivot.y + 10;
  g.lineWidth = 4;
  g.strokeStyle = OUTLINE;
  g.strokeText(`${Math.round(angle)}°`, tx, ty);
  g.fillStyle = SUN;
  g.fillText(`${Math.round(angle)}°`, tx, ty);
  g.restore();
}
