/**
 * Drag-to-fire maths: the slingshot pull (unit-relative), the power-bar position, and the lift-off
 * sampler that reads the aim a short moment before release so a flick of the finger off the screen
 * doesn't move the shot.
 */
import { clamp, type Vec2 } from '@game/shared';
import { angleFromDrag } from './aim';

/** A pull starts this close (CSS px) to the unit's body centre. */
export const PULL_GRAB_PX = 60;
/** Pulls shorter than this are a dead zone: no change, power 0, release cancels. */
export const PULL_DEAD_PX = 24;
/** Past the dead zone, this much more pull is full power. */
export const PULL_FULL_PX = 200;
/** The shot is read from the sample at least this old at release. */
export const LIFT_OFF_MS = 60;
/** Releasing the power bar below this power cancels. */
export const BAR_CANCEL_POWER = 2;

export interface ShotAim { angle: number; facing: 1 | -1; power: number }

/**
 * The shot a pull to `pointer` asks for, or null inside the dead zone. The shot flies opposite the
 * pull: the angle comes from the pointer mirrored through the pivot.
 */
export function pullToShot(pivot: Vec2, pointer: Vec2, facing: 1 | -1, min: number, max: number): ShotAim | null {
  const dist = Math.hypot(pointer.x - pivot.x, pointer.y - pivot.y);
  if (dist < PULL_DEAD_PX) return null;
  const mirrored = { x: 2 * pivot.x - pointer.x, y: 2 * pivot.y - pointer.y };
  const aim = angleFromDrag(pivot, mirrored, facing, min, max);
  const power = Math.round(clamp((dist - PULL_DEAD_PX) / PULL_FULL_PX, 0, 1) * 100);
  return { angle: aim.angle, facing: aim.facing, power };
}

/** Power for a pointer at `x` along a bar starting at `left`: 0-100, whole numbers, clamped. */
export function barPower(x: number, left: number, width: number): number {
  return Math.round(clamp((x - left) / width, 0, 1) * 100);
}

const RING = 16;

/**
 * Keeps the latest 16 (time, value) samples in a fixed ring. `atLiftOff(now)` is the latest sample
 * at least LIFT_OFF_MS old, else the oldest kept; null when empty (or when that sample is null).
 */
export class LiftOffSampler<T> {
  private readonly ts = new Array<number>(RING).fill(0);
  private readonly vs = new Array<T | undefined>(RING).fill(undefined);
  private head = 0; // next write slot
  private count = 0;

  push(t: number, v: T): void {
    this.ts[this.head] = t;
    this.vs[this.head] = v;
    this.head = (this.head + 1) % RING;
    if (this.count < RING) this.count++;
  }

  atLiftOff(now: number): T | null {
    if (this.count === 0) return null;
    const oldest = (this.head - this.count + RING) % RING;
    let pick = oldest;
    for (let i = 0; i < this.count; i++) {
      const slot = (oldest + i) % RING;
      if ((this.ts[slot] as number) <= now - LIFT_OFF_MS) pick = slot;
      else break;
    }
    return (this.vs[pick] ?? null) as T | null;
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.vs.fill(undefined);
  }
}
