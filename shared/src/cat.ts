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
 * Drops the cat onto the first surface at or below the top of its hitbox.
 * `toY === null` means nothing is below (the void): y is left unchanged and the caller kills the cat.
 */
export function settleCat(cat: Pick<CatState, 'x' | 'y'>, terrain: Terrain): { fromY: number; toY: number | null } {
  const fromY = cat.y;
  const toY = terrain.surfaceBelow(cat.x, cat.y - CAT_HEIGHT);
  if (toY !== null) cat.y = toY;
  return { fromY, toY };
}
