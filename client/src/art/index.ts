/**
 * Pawtillery's art kit: everything the game shows is drawn here in Canvas 2D. Game code draws only
 * through `art`, so the look can later be swapped for sprite sheets without touching game logic.
 */
import type { CatLook, MapTheme, RankBadge, VehicleId, WeaponId } from '@paw/shared';
import { BASE_BLAST, drawBlast, type BlastStyle } from './fx/blast';
import { drawLettering } from './fx/lettering';
import { COAT_COLORS, SCARF_COLORS } from './palette';
import { drawCatPortrait, type Expression } from './cat';
import { drawUnit, type UnitPose } from './vehicles';
import { drawProjectile } from './projectiles';
import { drawStrike } from './effects';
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
   * The layered blast at (x, y) for blast radius `radius` (world units), `ageMs` into its 900 ms
   * life (nothing after). The fire core and ring stay within `radius`; the shockwave line and the
   * smoke reach past it. `style` defaults to the base fire colours.
   */
  drawBlast(ctx: Ctx, x: number, y: number, radius: number, ageMs: number, style?: BlastStyle): void;
  /** Comic lettering on a starburst centred on (x, y) (screen px), `ageMs` into its life, `px` tall. */
  drawLettering(ctx: Ctx, text: string, x: number, y: number, ageMs: number, px: number): void;
  /** The zap beam from the sky at column `x`. */
  drawStrike(ctx: Ctx, x: number, fromY: number, toY: number, progress: number): void;
  /**
   * Fills a `w`×`h` viewport in screen space (call it before applying the camera transform).
   * `cam.x, cam.y` is the world point at the viewport's top-left corner and `cam.zoom` the screen
   * px per world unit; layers scroll at parallax 0.2 (far) and 0.5 (near).
   */
  drawBackground(ctx: Ctx, theme: MapTheme, cam: Cam, w: number, h: number, t: number): void;
  terrainStyle(theme: MapTheme): TerrainStyle;
  /** The cat's head and scarf fitted to a `size`×`size` square at the current origin (idle face by default). */
  drawPortrait(ctx: Ctx, look: CatLook, size: number, expression?: Expression): void;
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
  drawBlast: (ctx, x, y, radius, ageMs, style = BASE_BLAST) => drawBlast(ctx, x, y, radius, ageMs, style),
  drawLettering,
  drawStrike,
  drawBackground,
  terrainStyle,
  drawPortrait: (ctx, look, size, expression) => drawCatPortrait(ctx, COAT_COLORS[look.coat], SCARF_COLORS[look.scarf], size, expression),
  drawRankBadge,
};
