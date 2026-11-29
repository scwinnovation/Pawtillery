import { Vec2, degToRad } from './math';
import type { WeaponDef } from './weapons';

export const GRAVITY = 400;
export const WIND_ACCEL = 8;
export const SIM_DT = 1 / 60;
export const MAX_SIM_SECONDS = 20;
export const OUT_MARGIN = 200;

const PIVOT_X = 12;
const PIVOT_Y = 34;
const BARREL_LENGTH = 40;

export interface Wind { angleDeg: number; strength: number }

/** Wind acceleration. 0° blows right, 90° blows up (y is down). */
export function windVector(w: Wind): Vec2 {
  const a = degToRad(w.angleDeg);
  const k = w.strength * WIND_ACCEL;
  return { x: Math.cos(a) * k, y: -Math.sin(a) * k };
}

/** maxSpeed is the final max speed (already scaled by any weapon speed factor). */
export function launchVelocity(angleDeg: number, facing: 1 | -1, power: number, maxSpeed: number): Vec2 {
  const a = degToRad(angleDeg);
  const speed = (maxSpeed * power) / 100;
  return { x: Math.cos(a) * speed * facing, y: -Math.sin(a) * speed };
}

/** Semi-implicit Euler: velocity first, then position. Mutates pos and vel. */
export function stepBody(
  pos: Vec2,
  vel: Vec2,
  wind: Wind,
  w: Pick<WeaponDef, 'windFactor' | 'gravityFactor'>,
  dt: number,
): void {
  const wv = windVector(wind);
  vel.x += wv.x * w.windFactor * dt;
  vel.y += (GRAVITY * w.gravityFactor + wv.y * w.windFactor) * dt;
  pos.x += vel.x * dt;
  pos.y += vel.y * dt;
}

/** The top of the world is open. */
export function isOutOfWorld(pos: Vec2, width: number, height: number): boolean {
  return pos.x < -OUT_MARGIN || pos.x > width + OUT_MARGIN || pos.y > height + 50;
}

/** Where the barrel turns: above the hull, a little toward the facing side. */
export function barrelPivot(unit: { x: number; y: number; facing: 1 | -1 }): Vec2 {
  return { x: unit.x + PIVOT_X * unit.facing, y: unit.y - PIVOT_Y };
}

export function barrelTip(unit: { x: number; y: number; facing: 1 | -1 }, angleDeg: number): Vec2 {
  const a = degToRad(angleDeg);
  const p = barrelPivot(unit);
  return {
    x: p.x + Math.cos(a) * BARREL_LENGTH * unit.facing,
    y: p.y - Math.sin(a) * BARREL_LENGTH,
  };
}
