/**
 * Vehicle rig space. Units are drawn in "rig units" (the art sample's coordinates): origin at the
 * feet, +x toward the facing direction, y down. `RIG_SCALE` maps rig units to world units.
 * The barrel pivot and length come from `barrelTip` in shared physics so the drawn barrel tip is
 * exactly where shots leave.
 */
import { barrelTip } from '@game/shared';
import type { Expression } from '../characters/face';

/** World units per rig unit. A crate tank is ~96 rig units wide, ~77 world units. */
export const RIG_SCALE = 0.8;

const flat = barrelTip({ x: 0, y: 0, facing: 1 }, 0);
const up = barrelTip({ x: 0, y: 0, facing: 1 }, 90);

/** Barrel pivot in rig units. */
export const PIVOT = { x: up.x / RIG_SCALE, y: flat.y / RIG_SCALE } as const;
/** Pivot-to-tip distance in rig units; barrels are drawn along +x with the muzzle ending here. */
export const BARREL_LEN = (flat.x - up.x) / RIG_SCALE;
export interface UnitPose {
  /** Feet (bottom-centre of the hitbox), world units, camera already applied by the caller. */
  x: number;
  y: number;
  facing: 1 | -1;
  /** Degrees above horizontal, in the facing direction. */
  angle: number;
  /** World units the barrel is pushed back along its axis (0–14; a little below 0 as the elastic return overshoots). */
  recoil: number;
  /** Seconds, drives idle animation. */
  t: number;
  blink: boolean;
  expression: Expression;
  /** Unit scale about the feet, 1 = none (e.g. 1.08 / 0.92 on firing). */
  squashX: number;
  squashY: number;
  /**
   * 0..1: the barrel vibrates (1.5 rig units × charge at 27 Hz) and the muzzle glows (radius
   * 10 × 2.2 × charge, pulsing at 6 Hz above half charge).
   */
  charge: number;
  /** A sweat drop on the face (a heavy charge), for any expression. */
  sweat: boolean;
  /** 0..1: white overlay on the whole unit (blast flash). */
  tint: number;
}

type Ctx = CanvasRenderingContext2D;

/** One vehicle's drawing, split into layers around the rider. All in rig units. */
export interface VehicleArt {
  /** Where the rider's origin (its seat floor) sits. */
  seat: { x: number; y: number };
  /** Behind the rider entirely (antennas, tendrils, leaves at the back). */
  back?(ctx: Ctx, pose: UnitPose): void;
  /** The hull, drawn over the rider's lower body. */
  body(ctx: Ctx, pose: UnitPose): void;
  /** Barrel space: origin at the pivot, barrel along +x, muzzle ending at BARREL_LEN. Recoil applied. */
  barrel(ctx: Ctx, pose: UnitPose): void;
  /** Barrel space without recoil: hubs and mounts drawn over the barrel's root. */
  mount?(ctx: Ctx, pose: UnitPose): void;
  /** Draw the barrel over the rider instead of under it (barrels that swing up past the head). */
  barrelOverUnit?: boolean;
}
