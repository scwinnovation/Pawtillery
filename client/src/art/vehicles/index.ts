/**
 * Draws a rider on its vehicle. Each vehicle is a layered `VehicleArt` in rig units; the rider (the
 * player's vegetable character) is a `Rider` layered around it.
 */
import { CHARACTERS, type Look, type VehicleId } from '@game/shared';
import { C } from '../palette';
import { CHARACTER_ART } from '../characters';
import type { Face } from '../characters/face';
import { circle, ellipse, TAU, withAlpha } from '../draw';
import { BARREL_LEN, PIVOT, RIG_SCALE, type UnitPose, type VehicleArt } from './rig';
import { crateTank } from './crate-tank';
import { podLauncher } from './pod-launcher';
import { saladSlinger } from './salad-slinger';
import { chiliBlaster } from './chili-blaster';
import { popcornMortar } from './popcorn-mortar';
import { rootDrill } from './root-drill';

export type { UnitPose } from './rig';

export const VEHICLE_ART: Record<VehicleId, VehicleArt> = {
  'crate-tank': crateTank,
  'pod-launcher': podLauncher,
  'salad-slinger': saladSlinger,
  'chili-blaster': chiliBlaster,
  'popcorn-mortar': popcornMortar,
  'root-drill': rootDrill,
};

type Ctx = CanvasRenderingContext2D;

const DEG = Math.PI / 180;
/** Idle head bob amplitude, rig units. */
export const HEAD_BOB = 0.9;

/**
 * What rides a vehicle, in seat space (rig units, the origin on the seat floor, facing +x), as three
 * layers: `back` behind the hull, `body` over the hull and barrel (it bobs, or shivers when hurt),
 * and `front` over the body. A `CharacterArt` is a Rider.
 */
export interface Rider {
  back(ctx: Ctx, t: number): void;
  body(ctx: Ctx, face: Face): void;
  front(ctx: Ctx): void;
}

/** World units above the seat floor of the highest point any rider draws (its tallest decoration). */
const RIDER_TOP = Math.max(...CHARACTERS.map((id) => CHARACTER_ART[id].decorationTop));

/** Rig y of the highest seat (y is down). */
const HIGHEST_SEAT_Y = Math.min(...Object.values(VEHICLE_ART).map((v) => v.seat.y));

/**
 * World y, relative to the feet, of the top of a rider reaching `riderTop` world units above its
 * seat floor, on the highest seat at the top of the idle bob (rounded up the screen).
 */
export function unitVisualTop(riderTop: number): number {
  return Math.floor((HIGHEST_SEAT_Y - HEAD_BOB) * RIG_SCALE - riderTop);
}

/**
 * The highest drawn point of any unit (the tallest rider decoration, at the top of the idle bob on
 * the highest seat), in world units relative to the feet: negative, since y is down (about −120).
 * Put name plates above it.
 */
export const UNIT_VISUAL_TOP = unitVisualTop(RIDER_TOP);

/**
 * Charge: barrel vibration amplitude (rig units at charge 1) and frequency. 27 Hz, not 30: 30 Hz is
 * half a cycle per 60 fps frame, so at some phases the barrel barely moves.
 */
const CHARGE_SHAKE = 1.5;
const CHARGE_HZ = 27;
/** Charge: the muzzle glow's base radius, world units; at full charge it is CHARGE_GLOW_MAX times this. */
const GLOW_R = 10;
const CHARGE_GLOW_MAX = 2.2;
/**
 * Above half charge the glow pulses at PULSE_HZ, dipping by up to PULSE_AMP (never beyond full size).
 * The dip fades in over charge PULSE_FROM → PULSE_FULL (smoothstep), so the pulse never snaps in.
 */
const PULSE_HZ = 6;
const PULSE_AMP = 0.15;
const PULSE_FROM = 0.5;
const PULSE_FULL = 0.6;

export function drawUnit(ctx: CanvasRenderingContext2D, vehicle: VehicleId, look: Look, pose: UnitPose): void {
  drawRiderUnit(ctx, vehicle, CHARACTER_ART[look.character], pose);
}

/** `rider` on `vehicle`; `pose.x, y` is the feet in world units. */
export function drawRiderUnit(ctx: Ctx, vehicle: VehicleId, rider: Rider, pose: UnitPose): void {
  const v = VEHICLE_ART[vehicle];
  ctx.save();
  ctx.translate(pose.x, pose.y);
  drawRig(ctx, v, rider, pose, true);
  ctx.restore();
  if (pose.tint > 0) drawTint(ctx, v, rider, pose);
}

/** The unit with its feet at the current origin (world units). `shadow` adds the ground shadow. */
function drawRig(ctx: Ctx, v: VehicleArt, rider: Rider, pose: UnitPose, shadow: boolean): void {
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

  // Idle bob; a hurt rider shivers instead. The back moves with the body so the two stay joined.
  const hurt = pose.expression === 'hurt';
  const dx = hurt ? Math.sin(pose.t * 70) * 1.5 : 0;
  const dy = hurt ? 0 : Math.sin(pose.t * 2.4) * HEAD_BOB;

  ctx.save();
  ctx.translate(v.seat.x + dx, v.seat.y + dy);
  rider.back(ctx, pose.t);
  ctx.restore();

  ctx.save();
  v.body(ctx, pose);
  ctx.restore();

  if (!v.barrelOverUnit) drawBarrel(ctx, v, pose);

  ctx.save();
  ctx.translate(v.seat.x + dx, v.seat.y + dy);
  rider.body(ctx, pose);
  ctx.restore();
  ctx.save();
  ctx.translate(v.seat.x, v.seat.y);
  rider.front(ctx);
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
  if (pose.charge > 0) {
    const c = Math.min(1, pose.charge);
    const k = Math.min(1, Math.max(0, (c - PULSE_FROM) / (PULSE_FULL - PULSE_FROM)));
    const pulse = 1 - PULSE_AMP * k * k * (3 - 2 * k) * (0.5 - 0.5 * Math.sin(pose.t * TAU * PULSE_HZ));
    muzzleGlow(ctx, (GLOW_R * CHARGE_GLOW_MAX / RIG_SCALE) * c * pulse);
  }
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
function drawTint(ctx: Ctx, v: VehicleArt, rider: Rider, pose: UnitPose): void {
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
  drawRig(o, v, rider, pose, false);
  o.setTransform(1, 0, 0, 1, 0, 0);
  o.globalCompositeOperation = 'source-atop';
  o.fillStyle = C.white;
  o.fillRect(0, 0, pw, ph);
  o.restore();
  withAlpha(ctx, Math.min(1, pose.tint), () =>
    ctx.drawImage(tintCanvas!, pose.x + TINT_BOX.x, pose.y + TINT_BOX.y, TINT_BOX.w, TINT_BOX.h),
  );
}
