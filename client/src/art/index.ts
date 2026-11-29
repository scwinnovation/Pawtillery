/**
 * Pawtillery's art kit: everything the game shows is drawn here in Canvas 2D. Game code draws only
 * through `art`, so the look can later be swapped for sprite sheets without touching game logic.
 */
import type { CatLook, MapTheme, RankBadge, VehicleId, WeaponId } from '@paw/shared';
import { COAT_COLORS, SCARF_COLORS } from './palette';
import { drawCatPortrait } from './cat';
import { drawUnit, type UnitPose } from './vehicles';
import { drawProjectile } from './projectiles';
import { drawDust, drawExplosion, drawStrike } from './effects';
import { drawBackground, terrainStyle, type Cam, type TerrainStyle } from './background';
import { drawRankBadge } from './rank';

export { UNIT_VISUAL_TOP, type UnitPose } from './vehicles';
export type { Cam, TerrainStyle } from './background';
export { COAT_COLORS, SCARF_COLORS, OUTLINE, type CatColors } from './palette';
export { isBlinking } from './cat';
export { rankBadgeCanvas, rankBadgeLabel, rankBadgeTitle } from './rank';

type Ctx = CanvasRenderingContext2D;

/**
 * Every draw call restores the canvas state it changes (transform, styles, alpha), but the
 * current path is not part of canvas state: it is left dirty, so callers must `beginPath()` before
 * building their own path.
 */
export interface ArtKit {
  /**
   * A cat riding its vehicle; `pose.x, y` is the feet (bottom-centre of the hitbox) in world units.
   * The drawing reaches `UNIT_VISUAL_TOP` above the feet.
   */
  drawUnit(ctx: Ctx, vehicle: VehicleId, look: CatLook, pose: UnitPose): void;
  /** `t` is seconds since launch (spin, flicker); `vx, vy` orient the shot and its speed lines. */
  drawProjectile(ctx: Ctx, weapon: WeaponId, x: number, y: number, vx: number, vy: number, t: number): void;
  /**
   * Cel-shaded blast at (x, y) sized by `radius` (world units, e.g. the weapon's blastRadius).
   * `progress` runs 0 → 1 over the effect's life; at ≥ 1 nothing is drawn.
   */
  drawExplosion(ctx: Ctx, x: number, y: number, radius: number, progress: number): void;
  /**
   * Dust puffs and pebbles at (x, y), about 60 world units across at full spread, for terrain breaking.
   * `progress` runs 0 → 1 over the effect's life; at ≥ 1 nothing is drawn.
   */
  drawDust(ctx: Ctx, x: number, y: number, progress: number): void;
  /** The zap beam from the sky at column `x`. */
  drawStrike(ctx: Ctx, x: number, fromY: number, toY: number, progress: number): void;
  /**
   * Fills a `w`×`h` viewport in screen space (call it before applying the camera transform).
   * `cam.x, cam.y` is the world point at the viewport's top-left corner and `cam.zoom` the screen
   * px per world unit; layers scroll at parallax 0.2 (far) and 0.5 (near).
   */
  drawBackground(ctx: Ctx, theme: MapTheme, cam: Cam, w: number, h: number, t: number): void;
  terrainStyle(theme: MapTheme): TerrainStyle;
  /** The cat's head and scarf fitted to a `size`×`size` square at the current origin. */
  drawPortrait(ctx: Ctx, look: CatLook, size: number): void;
  /**
   * The rank insignia for `badge` (the grey "?" tag when `badge.unranked`), centred on (x, y) and
   * `size` px tall. Below 28 px it drops fine detail so the silhouette reads at name-plate size.
   * For the DOM use `rankBadgeCanvas(badge, cssSize)`, which caches the rendered bitmap.
   */
  drawRankBadge(ctx: Ctx, badge: RankBadge, x: number, y: number, size: number): void;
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
  drawRankBadge,
};
