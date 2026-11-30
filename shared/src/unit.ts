import type { Terrain } from './terrain';
import type { Look } from './look';
import type { VehicleId } from './vehicles';
import type { ItemId } from './items';

export type TeamId = 'A' | 'B';

export interface UnitStats { damageDealt: number; kills: number; shotsFired: number }

export interface UnitState {
  id: string;
  playerId: string;
  nickname: string;
  team: TeamId;
  vehicle: VehicleId;
  look: Look;
  /** Feet: bottom-center of the hitbox. y is down. */
  x: number;
  y: number;
  facing: 1 | -1;
  angle: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  delay: number;
  ss: number;
  items: ItemId[];
  lastTurnIndex: number;
  stats: UnitStats;
  connected: boolean;
  forfeited: boolean;
}

/** Every vehicle shares this hitbox (VehicleDef.hitbox). */
export const UNIT_WIDTH = 60;
export const UNIT_HEIGHT = 50;

export function unitHitbox(unit: Pick<UnitState, 'x' | 'y'>): { x0: number; y0: number; x1: number; y1: number } {
  return { x0: unit.x - UNIT_WIDTH / 2, y0: unit.y - UNIT_HEIGHT, x1: unit.x + UNIT_WIDTH / 2, y1: unit.y };
}

/**
 * How far above the feet projectiles can hit a unit. The drawn unit's head reaches about 107 world
 * units up (thin decorations such as the corn's silk reach a little higher), so shells stop at the
 * head instead of passing through it.
 */
export const UNIT_COLLISION_HEIGHT = 105;

/**
 * The box projectiles collide with (contact, drill pass, beam column): the hull hitbox's width,
 * extended up to cover the unit's head. Walking, settling and the damage-distance centre keep
 * using `unitHitbox` (60×50).
 */
export function unitCollisionBox(unit: Pick<UnitState, 'x' | 'y'>): { x0: number; y0: number; x1: number; y1: number } {
  return { x0: unit.x - UNIT_WIDTH / 2, y0: unit.y - UNIT_COLLISION_HEIGHT, x1: unit.x + UNIT_WIDTH / 2, y1: unit.y };
}

/**
 * Drops the unit onto the first surface at or below the top of its hitbox.
 * `toY === null` means nothing is below (the void): y is left unchanged and the caller kills the unit.
 */
export function settleUnit(unit: Pick<UnitState, 'x' | 'y'>, terrain: Terrain): { fromY: number; toY: number | null } {
  const fromY = unit.y;
  const toY = terrain.surfaceBelow(unit.x, unit.y - UNIT_HEIGHT);
  if (toY !== null) unit.y = toY;
  return { fromY, toY };
}

/** Highest step-up per 1-unit step: ceil(tan 60° = 1.73) rows on the integer grid. */
const MAX_STEP_UP = 2;

/**
 * Walks the unit along the surface, one whole unit at a time (floor(maxUnits) steps), stopping
 * early when blocked. Sets `facing` first, even if no step is taken. A step is blocked by solid
 * cells in the destination column from y-3 up to y-50 (walls, hard fence, low ceilings, world
 * sides). Dropping to a lower surface is always allowed; walking onto nothing sets y past the
 * world bottom and reports `fell` (the caller kills the unit). `moved` counts whole units.
 */
export function walkUnit(
  unit: UnitState,
  terrain: Terrain,
  dir: 1 | -1,
  maxUnits: number,
): { moved: number; fell: boolean } {
  if (!unit.alive) return { moved: 0, fell: false };
  unit.facing = dir;
  const steps = Math.floor(maxUnits);
  let moved = 0;
  for (let i = 0; i < steps; i++) {
    const nx = unit.x + dir;
    if (nx < 0 || nx > terrain.width - 1) break;
    let blocked = false;
    for (let yy = unit.y - MAX_STEP_UP - 1; yy >= unit.y - UNIT_HEIGHT; yy--) {
      if (terrain.isSolid(nx, yy)) { blocked = true; break; }
    }
    if (blocked) break;
    const surface = terrain.surfaceBelow(nx, unit.y - MAX_STEP_UP);
    unit.x = nx;
    moved++;
    if (surface === null) {
      unit.y = terrain.height + 100;
      return { moved, fell: true };
    }
    unit.y = surface;
  }
  return { moved, fell: false };
}
