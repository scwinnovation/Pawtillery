/** Parts reused across vehicles: wheels, bolts and hubs. Rig units. */
import { C, OUTLINE } from '../palette';
import { circle, line } from '../draw';

type Ctx = CanvasRenderingContext2D;

/** A wooden wheel with cross spokes and a gold hub. */
export function woodWheel(ctx: Ctx, x: number, y: number, r: number): void {
  circle(ctx, x, y, r, C.wood, 3);
  // cel shade on the lower-back quarter, then a highlight arc
  ctx.beginPath();
  ctx.arc(x, y, r - 1.5, Math.PI * 0.15, Math.PI * 0.85);
  ctx.arc(x, y, r - 5, Math.PI * 0.85, Math.PI * 0.15, true);
  ctx.closePath();
  ctx.fillStyle = C.woodShade;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r - 4, Math.PI * 1.15, Math.PI * 1.45);
  line(ctx, null, C.woodLight, 2.5);
  ctx.beginPath();
  ctx.moveTo(x, y - r + 2);
  ctx.lineTo(x, y + r - 2);
  ctx.moveTo(x - r + 2, y);
  ctx.lineTo(x + r - 2, y);
  line(ctx, null, OUTLINE, 2.5);
  circle(ctx, x, y, r * 0.28, C.gold, 2.5);
}

/** A small dark wheel with a gold cap. */
export function rubberWheel(ctx: Ctx, x: number, y: number, r: number): void {
  circle(ctx, x, y, r, C.steelDark, 3);
  ctx.beginPath();
  ctx.arc(x, y, r - 3, Math.PI * 1.1, Math.PI * 1.5);
  line(ctx, null, '#7a8091', 2);
  circle(ctx, x, y, r * 0.45, C.gold, 2);
  circle(ctx, x, y, r * 0.16, C.goldShade);
}

/** A round pivot hub with a bolt. */
export function hub(ctx: Ctx, r: number, fill: string = C.steel, bolt: string = C.gold): void {
  circle(ctx, 0, 0, r, fill, 3);
  circle(ctx, 0, 0, r * 0.36, bolt);
  circle(ctx, -r * 0.35, -r * 0.35, r * 0.18, 'rgba(255,255,255,.55)');
}

/** A row of rivets. */
export function rivets(ctx: Ctx, xs: number[], y: number, r = 1.8, fill: string = C.gold): void {
  for (const x of xs) circle(ctx, x, y, r, fill, 1.2);
}
