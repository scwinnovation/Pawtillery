/** Draws a cat riding its vehicle. Each vehicle is a layered `VehicleArt` in rig units. */
import type { CatLook, VehicleId } from '@paw/shared';
import { COAT_COLORS, SCARF_COLORS } from '../palette';
import { EAR_TIP_Y, drawCatBack, drawCatHead, drawCatPaws } from '../cat';
import { ellipse, withAlpha } from '../draw';
import { PIVOT, RECOIL, RIG_SCALE, type UnitPose, type VehicleArt } from './rig';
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

export function drawUnit(ctx: CanvasRenderingContext2D, vehicle: VehicleId, look: CatLook, pose: UnitPose): void {
  const v = VEHICLE_ART[vehicle];
  const coat = COAT_COLORS[look.coat];
  const scarf = SCARF_COLORS[look.scarf];

  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.scale(pose.facing * RIG_SCALE, RIG_SCALE);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';

  withAlpha(ctx, 0.2, () => ellipse(ctx, 0, 2, 50, 6, '#000'));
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

  if (!v.barrelOverCat) drawBarrel(ctx, v, pose);

  ctx.save();
  ctx.translate(v.seat.x, v.seat.y);
  drawCatPaws(ctx, coat);
  // Idle bob; a hurt cat shivers instead.
  const dx = pose.hurt ? Math.sin(pose.t * 70) * 1.5 : 0;
  const dy = pose.hurt ? 0 : Math.sin(pose.t * 2.4) * HEAD_BOB;
  ctx.translate(dx, dy);
  drawCatHead(ctx, coat, scarf, pose);
  ctx.restore();
  if (v.barrelOverCat) drawBarrel(ctx, v, pose);
  ctx.restore();
}

function drawBarrel(ctx: CanvasRenderingContext2D, v: VehicleArt, pose: UnitPose): void {
  ctx.save();
  ctx.translate(PIVOT.x, PIVOT.y);
  ctx.rotate(-pose.angle * DEG);
  ctx.save();
  ctx.translate(-pose.recoil * RECOIL, 0);
  v.barrel(ctx, pose);
  ctx.restore();
  v.mount?.(ctx, pose);
  ctx.restore();
}
