/** Draws a cat riding its vehicle. Each vehicle is a layered `VehicleArt` in rig units. */
import type { CatLook, VehicleId } from '@game/shared';
import { C, COAT_COLORS, SCARF_COLORS, type CatColors } from '../palette';
import { EAR_TIP_Y, drawCatBack, drawCatHead, drawCatPaws } from '../cat';
import { circle, ellipse, TAU, withAlpha } from '../draw';
import { BARREL_LEN, PIVOT, RIG_SCALE, type UnitPose, type VehicleArt } from './rig';
import { boxTank } from './box-tank';
import { yarnLauncher } from './yarn-launcher';
import { fishboneCatapult } from './fishbone-catapult';
import { laserPointer } from './laser-pointer';
import { hairballMortar } from './hairball-mortar';
import { scratchDrill } from './scratch-drill';

export type { UnitPose } from './rig';

const VEHICLE_ART: Record<VehicleId, VehicleArt> = {
  'box-tank': boxTank,
  'yarn-launcher': yarnLauncher,
  'fishbone-catapult': fishboneCatapult,
  'laser-pointer': laserPointer,
  'hairball-mortar': hairballMortar,
  'scratch-drill': scratchDrill,
};

type Ctx = CanvasRenderingContext2D;

const DEG = Math.PI / 180;
/** Idle head bob amplitude, rig units. */
const HEAD_BOB = 0.9;

/**
 * The highest drawn point of any unit (ear tips at the top of the idle bob), in world units
 * relative to the feet: negative, since y is down (about −120). Put name plates above it.
 */
export const UNIT_VISUAL_TOP = Math.floor(
  (Math.min(...Object.values(VEHICLE_ART).map((v) => v.seat.y)) + EAR_TIP_Y - HEAD_BOB) * RIG_SCALE,
);

/**
 * Charge: barrel vibration amplitude (rig units at charge 1) and frequency. 27 Hz, not 30: 30 Hz is
 * half a cycle per 60 fps frame, so at some phases the barrel barely moves.
 */
const CHARGE_SHAKE = 1.5;
const CHARGE_HZ = 27;
/** Charge: muzzle glow radius at charge 1, world units. */
const GLOW_R = 10;

export function drawUnit(ctx: CanvasRenderingContext2D, vehicle: VehicleId, look: CatLook, pose: UnitPose): void {
  const v = VEHICLE_ART[vehicle];
  const coat = COAT_COLORS[look.coat];
  const scarf = SCARF_COLORS[look.scarf];

  ctx.save();
  ctx.translate(pose.x, pose.y);
  drawRig(ctx, v, coat, scarf, pose, true);
  ctx.restore();
  if (pose.tint > 0) drawTint(ctx, v, coat, scarf, pose);
}

/** The unit with its feet at the current origin (world units). `shadow` adds the ground shadow. */
function drawRig(ctx: Ctx, v: VehicleArt, coat: CatColors, scarf: string, pose: UnitPose, shadow: boolean): void {
  ctx.scale(pose.facing * RIG_SCALE, RIG_SCALE);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';

  if (shadow) withAlpha(ctx, 0.2, () => ellipse(ctx, 0, 2, 50, 6, '#000'));
  // Squash about the feet: the origin is already there.
  if (pose.squashX !== 1 || pose.squashY !== 1) ctx.scale(pose.squashX, pose.squashY);
  if (v.back) {
    ctx.save();
    v.back(ctx, pose);
    ctx.restore();
  }

  ctx.save();
  ctx.translate(v.seat.x, v.seat.y);
  drawCatBack(ctx, coat, pose.t);
  ctx.restore();

  ctx.save();
  v.body(ctx, pose);
  ctx.restore();

  if (!v.barrelOverUnit) drawBarrel(ctx, v, pose);

  ctx.save();
  ctx.translate(v.seat.x, v.seat.y);
  drawCatPaws(ctx, coat);
  // Idle bob; a hurt cat shivers instead.
  const hurt = pose.expression === 'hurt';
  const dx = hurt ? Math.sin(pose.t * 70) * 1.5 : 0;
  const dy = hurt ? 0 : Math.sin(pose.t * 2.4) * HEAD_BOB;
  ctx.translate(dx, dy);
  drawCatHead(ctx, coat, scarf, pose);
  ctx.restore();
  if (v.barrelOverUnit) drawBarrel(ctx, v, pose);
}

function drawBarrel(ctx: Ctx, v: VehicleArt, pose: UnitPose): void {
  ctx.save();
  ctx.translate(PIVOT.x, PIVOT.y);
  ctx.rotate(-pose.angle * DEG);
  ctx.save();
  // Recoil is in world units, barrel space in rig units. Charge shakes it across its axis.
  const shake = pose.charge > 0 ? Math.sin(pose.t * TAU * CHARGE_HZ) * CHARGE_SHAKE * pose.charge : 0;
  ctx.translate(-pose.recoil / RIG_SCALE, shake);
  v.barrel(ctx, pose);
  if (pose.charge > 0) muzzleGlow(ctx, (GLOW_R / RIG_SCALE) * Math.min(1, pose.charge));
  ctx.restore();
  v.mount?.(ctx, pose);
  ctx.restore();
}

/** An unoutlined glow of radius `r` (rig units) centred on the muzzle, with a white-hot core. */
function muzzleGlow(ctx: Ctx, r: number): void {
  withAlpha(ctx, 0.3, () => circle(ctx, BARREL_LEN, 0, r, C.muzzleGlow));
  withAlpha(ctx, 0.35, () => circle(ctx, BARREL_LEN, 0, r * 0.65, C.muzzleGlow));
  withAlpha(ctx, 0.85, () => circle(ctx, BARREL_LEN, 0, r * 0.3, C.white));
}

/**
 * The tint overlay's offscreen box around the feet, world units, rendered at TINT_PX pixels per
 * world unit. It holds the largest unit at full squash (1.15) with its barrel and glow at any angle.
 */
const TINT_BOX = { x: -96, y: -150, w: 192, h: 170 } as const;
const TINT_PX = 2;
let tintCanvas: OffscreenCanvas | null = null;
let tintCtx: Ctx | null = null;

/**
 * The white flash: the unit is drawn into one reused offscreen canvas, its silhouette filled white
 * (`source-atop`), and the result blitted over the unit at `tint` alpha. Nothing is allocated after
 * the first tinted frame. Skipped where OffscreenCanvas is missing.
 */
function drawTint(ctx: Ctx, v: VehicleArt, coat: CatColors, scarf: string, pose: UnitPose): void {
  if (!tintCanvas) {
    if (typeof OffscreenCanvas === 'undefined') return;
    tintCanvas = new OffscreenCanvas(TINT_BOX.w * TINT_PX, TINT_BOX.h * TINT_PX);
    tintCtx = tintCanvas.getContext('2d') as unknown as Ctx | null;
  }
  const o = tintCtx;
  if (!o) return;
  const pw = TINT_BOX.w * TINT_PX;
  const ph = TINT_BOX.h * TINT_PX;
  o.save();
  o.setTransform(1, 0, 0, 1, 0, 0);
  o.globalAlpha = 1;
  o.globalCompositeOperation = 'source-over';
  o.clearRect(0, 0, pw, ph);
  o.setTransform(TINT_PX, 0, 0, TINT_PX, -TINT_BOX.x * TINT_PX, -TINT_BOX.y * TINT_PX);
  drawRig(o, v, coat, scarf, pose, false);
  o.setTransform(1, 0, 0, 1, 0, 0);
  o.globalCompositeOperation = 'source-atop';
  o.fillStyle = C.white;
  o.fillRect(0, 0, pw, ph);
  o.restore();
  withAlpha(ctx, Math.min(1, pose.tint), () =>
    ctx.drawImage(tintCanvas!, pose.x + TINT_BOX.x, pose.y + TINT_BOX.y, TINT_BOX.w, TINT_BOX.h),
  );
}
