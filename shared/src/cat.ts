import type { Terrain } from './terrain';
import type { CatLook } from './look';
import type { VehicleId } from './vehicles';
import type { ItemId } from './items';

export type TeamId = 'A' | 'B';

export interface CatStats { damageDealt: number; kills: number; shotsFired: number }

export interface CatState {
  id: string;
  playerId: string;
  nickname: string;
  team: TeamId;
  vehicle: VehicleId;
  look: CatLook;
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
  stats: CatStats;
  connected: boolean;
  forfeited: boolean;
}

/** Every vehicle shares this hitbox (VehicleDef.hitbox). */
export const CAT_WIDTH = 60;
export const CAT_HEIGHT = 50;

export function catHitbox(cat: Pick<CatState, 'x' | 'y'>): { x0: number; y0: number; x1: number; y1: number } {
  return { x0: cat.x - CAT_WIDTH / 2, y0: cat.y - CAT_HEIGHT, x1: cat.x + CAT_WIDTH / 2, y1: cat.y };
}

/**
 * How far above the feet projectiles can hit a cat. The drawn unit's head reaches about 107 world
 * units up (ear tips about 118), so shells stop at the head instead of passing through it.
 */
export const CAT_COLLISION_HEIGHT = 105;

/**
 * The box projectiles collide with (contact, drill pass, zap column): the hull hitbox's width,
 * extended up to cover the cat's head. Walking, settling and the damage-distance centre keep
 * using `catHitbox` (60×50).
 */
export function catCollisionBox(cat: Pick<CatState, 'x' | 'y'>): { x0: number; y0: number; x1: number; y1: number } {
  return { x0: cat.x - CAT_WIDTH / 2, y0: cat.y - CAT_COLLISION_HEIGHT, x1: cat.x + CAT_WIDTH / 2, y1: cat.y };
}

/**
 * Drops the cat onto the first surface at or below the top of its hitbox.
 * `toY === null` means nothing is below (the void): y is left unchanged and the caller kills the cat.
 */
export function settleCat(cat: Pick<CatState, 'x' | 'y'>, terrain: Terrain): { fromY: number; toY: number | null } {
  const fromY = cat.y;
  const toY = terrain.surfaceBelow(cat.x, cat.y - CAT_HEIGHT);
  if (toY !== null) cat.y = toY;
  return { fromY, toY };
}

/** Highest step-up per 1-unit step: ceil(tan 60° = 1.73) rows on the integer grid. */
const MAX_STEP_UP = 2;

/**
 * Walks the cat along the surface, one whole unit at a time (floor(maxUnits) steps), stopping
 * early when blocked. Sets `facing` first, even if no step is taken. A step is blocked by solid
 * cells in the destination column from y-3 up to y-50 (walls, hard fence, low ceilings, world
 * sides). Dropping to a lower surface is always allowed; walking onto nothing sets y past the
 * world bottom and reports `fell` (the caller kills the cat). `moved` counts whole units.
 */
export function walkCat(
  cat: CatState,
  terrain: Terrain,
  dir: 1 | -1,
  maxUnits: number,
): { moved: number; fell: boolean } {
  if (!cat.alive) return { moved: 0, fell: false };
  cat.facing = dir;
  const steps = Math.floor(maxUnits);
  let moved = 0;
  for (let i = 0; i < steps; i++) {
    const nx = cat.x + dir;
    if (nx < 0 || nx > terrain.width - 1) break;
    let blocked = false;
    for (let yy = cat.y - MAX_STEP_UP - 1; yy >= cat.y - CAT_HEIGHT; yy--) {
      if (terrain.isSolid(nx, yy)) { blocked = true; break; }
    }
    if (blocked) break;
    const surface = terrain.surfaceBelow(nx, cat.y - MAX_STEP_UP);
    cat.x = nx;
    moved++;
    if (surface === null) {
      cat.y = terrain.height + 100;
      return { moved, fell: true };
    }
    cat.y = surface;
  }
  return { moved, fell: false };
}
