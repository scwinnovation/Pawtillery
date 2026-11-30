/**
 * What a family recipe is, and the default every family starts from: the base blast, sparks and
 * terrain debris.
 */
import type { ShotEvent } from '@game/shared';
import type { BattleFx } from '../../../battle/fx';
import type { Impact } from '../../../battle/impact-plan';
import { BASE_BLAST, sparkCount, spawnDebris, spawnSparks, type BlastStyle } from '../blast';
import type { TrailStyle } from '../trails';

export interface FamilyFx {
  blast: BlastStyle;
  /** How the family's projectiles trail through the air. */
  trail: TrailStyle;
  /** Extra particles or effects at an impact (the default: sparks and debris). */
  onImpact(fx: BattleFx, imp: Impact, now: number): void;
  /**
   * Called once at shot start with every impact and the shot's events, for look-ahead effects
   * (warnings, shadows, threads). `shotStartNow` is the world time of the shot's t = 0, so an
   * event at `t` plays at world time `shotStartNow + t`.
   */
  onShotStart?(fx: BattleFx, impacts: readonly Impact[], shotStartNow: number, events: readonly ShotEvent[]): void;
}

export const DEFAULT_FAMILY: FamilyFx = {
  blast: BASE_BLAST,
  trail: 'smoke',
  onImpact(fx, imp) {
    spawnSparks(fx.particles, imp.x, imp.y, sparkCount(fx.rand), fx.rand);
    spawnDebris(fx.particles, imp.x, imp.y, imp.slot, fx.terrainColors, fx.rand);
  },
};
