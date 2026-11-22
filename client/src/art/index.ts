/**
 * Pawtillery's art kit: everything the game shows is drawn here in Canvas 2D. Game code draws only
 * through `art`, so the look can later be swapped for sprite sheets without touching game logic.
 */
import type { CatLook, MapTheme, VehicleId, WeaponId } from '@paw/shared';
import { COAT_COLORS, SCARF_COLORS } from './palette';
import { drawCatPortrait } from './cat';
import { drawUnit, type UnitPose } from './vehicles';
import { drawProjectile } from './projectiles';
import { drawDust, drawExplosion, drawStrike } from './effects';
import { drawBackground, terrainStyle, type Cam, type TerrainStyle } from './background';

export type { UnitPose } from './vehicles';
export type { Cam, TerrainStyle } from './background';
export { COAT_COLORS, SCARF_COLORS, OUTLINE, type CatColors } from './palette';
export { isBlinking } from './cat';

type Ctx = CanvasRenderingContext2D;

export interface ArtKit {
  /** A cat riding its vehicle; `pose.x, y` is the feet (bottom-centre of the hitbox) in world units. */
  drawUnit(ctx: Ctx, vehicle: VehicleId, look: CatLook, pose: UnitPose): void;
  /** `t` is seconds since launch (spin, flicker); `vx, vy` orient the shot and its speed lines. */
  drawProjectile(ctx: Ctx, weapon: WeaponId, x: number, y: number, vx: number, vy: number, t: number): void;
  drawExplosion(ctx: Ctx, x: number, y: number, radius: number, progress: number): void;
  drawDust(ctx: Ctx, x: number, y: number, progress: number): void;
  /** The zap beam from the sky at column `x`. */
  drawStrike(ctx: Ctx, x: number, fromY: number, toY: number, progress: number): void;
  /** Fills a `w`×`h` viewport in screen space; `cam` is the world point at the top-left plus zoom. */
  drawBackground(ctx: Ctx, theme: MapTheme, cam: Cam, w: number, h: number, t: number): void;
  terrainStyle(theme: MapTheme): TerrainStyle;
  /** The cat's head and scarf fitted to a `size`×`size` square at the current origin. */
  drawPortrait(ctx: Ctx, look: CatLook, size: number): void;
}

export const art: ArtKit = {
  drawUnit,
  drawProjectile,
  drawExplosion,
  drawDust,
  drawStrike,
  drawBackground,
  terrainStyle,
  drawPortrait: (ctx, look, size) => drawCatPortrait(ctx, COAT_COLORS[look.coat], SCARF_COLORS[look.scarf], size),
};
