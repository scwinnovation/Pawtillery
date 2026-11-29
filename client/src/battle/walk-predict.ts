/**
 * Walks my own unit ahead of the server, so the walk answers the key at once. It runs the engine's
 * `walkUnit` on the mirror's terrain at the vehicle's speed, and keeps the path it walked (by move
 * gauge left) to judge the server's updates, which describe where the unit was a moment ago:
 *
 * - an update within SNAP_UNITS of the predicted path is fine (the prediction is just ahead);
 * - one further off means the prediction went wrong (a refused move, a terrain mismatch): it
 *   jumps to the server's position and goes on from there;
 * - once the walk stops and the server has gone quiet, the scene eases onto the server's final
 *   position (`shouldSettle`).
 *
 * The server stays authoritative: shots leave from where it says the unit is.
 */
import { walkUnit, type UnitState, type Terrain, type Vec2 } from '@game/shared';

/** Prediction errors above this many world units snap to the server position. */
export const SNAP_UNITS = 4;
/** Stopped, with no server update for this long: the last update was final. */
export const SETTLE_MS = 250;

export class WalkPredictor {
  /** My unit as predicted; null when it isn't my turn. */
  unit: UnitState | null = null;
  moveLeft = 0;

  private dir: -1 | 0 | 1 = 0;
  private acc = 0;
  /** Predicted position by move gauge left. */
  private readonly trail = new Map<number, Vec2>();
  private quietAt = 0;
  private settled = true;

  constructor(private readonly terrain: Terrain, private readonly speed: number) {}

  get walking(): boolean {
    return this.unit !== null && this.dir !== 0;
  }

  /** Starts from the server's state (a turn of mine has started). */
  begin(unit: UnitState, moveLeft: number): void {
    this.unit = { ...unit };
    this.dir = 0;
    this.acc = 0;
    this.settled = true;
    this.syncTo({ x: unit.x, y: unit.y, moveLeft });
  }

  end(): void {
    this.unit = null;
    this.dir = 0;
  }

  setDir(dir: -1 | 0 | 1, now: number): void {
    const c = this.unit;
    if (!c) return;
    if (dir !== 0) c.facing = dir;
    else if (this.dir !== 0) {
      this.quietAt = now;
      this.settled = false;
    }
    this.dir = dir;
    this.acc = 0;
  }

  face(dir: 1 | -1): void {
    if (this.unit) this.unit.facing = dir;
  }

  /** Walks for `dtSec`, one whole unit at a time as the engine does. */
  step(dtSec: number): void {
    const c = this.unit;
    if (!c || this.dir === 0) return;
    this.acc += this.speed * dtSec;
    while (this.acc >= 1) {
      this.acc -= 1;
      if (this.moveLeft <= 0) break;
      const { x, y } = c;
      const r = walkUnit(c, this.terrain, this.dir, 1);
      if (r.fell) {
        // Over a ledge into the void: stay at the edge and let the server say what happened.
        c.x = x;
        c.y = y;
        break;
      }
      if (r.moved === 0) break; // blocked
      this.moveLeft -= 1;
      this.trail.set(this.moveLeft, { x: c.x, y: c.y });
    }
    if (this.acc >= 1) this.acc = 0;
  }

  /** A server position for my unit. True when the prediction was off and jumped to it. */
  onServer(pos: { x: number; y: number; moveLeft: number }, now: number): boolean {
    const c = this.unit;
    if (!c) return false;
    this.quietAt = now;
    const ref = this.trail.get(pos.moveLeft) ?? c;
    if (Math.hypot(pos.x - ref.x, pos.y - ref.y) <= SNAP_UNITS) return false;
    this.syncTo(pos);
    return true;
  }

  /** Stopped and the server has gone quiet: true once per stop. */
  shouldSettle(now: number): boolean {
    if (!this.unit || this.settled || this.dir !== 0 || now - this.quietAt < SETTLE_MS) return false;
    this.settled = true;
    return true;
  }

  /** Takes the server's position as the new start. */
  syncTo(pos: { x: number; y: number; moveLeft: number }): void {
    const c = this.unit;
    if (!c) return;
    c.x = pos.x;
    c.y = pos.y;
    this.moveLeft = pos.moveLeft;
    this.trail.clear();
    this.trail.set(pos.moveLeft, { x: pos.x, y: pos.y });
  }
}
