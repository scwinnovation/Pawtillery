/**
 * Per-family impact recipes. Every vehicle starts from DEFAULT_FAMILY (the base blast, sparks and
 * terrain debris); the family recipes replace entries here.
 */
import type { VehicleId } from '@game/shared';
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
  /** Called once at shot start with every impact, for look-ahead effects (warnings, shadows). */
  onShotStart?(fx: BattleFx, impacts: readonly Impact[], shotStartNow: number): void;
}

export const DEFAULT_FAMILY: FamilyFx = {
  blast: BASE_BLAST,
  trail: 'smoke',
  onImpact(fx, imp) {
    spawnSparks(fx.particles, imp.x, imp.y, sparkCount(fx.rand), fx.rand);
    spawnDebris(fx.particles, imp.x, imp.y, imp.slot, fx.terrainColors, fx.rand);
  },
};

export const FAMILY_FX: Record<VehicleId, FamilyFx> = {
  'crate-tank': { ...DEFAULT_FAMILY, trail: 'smoke' },
  'pod-launcher': { ...DEFAULT_FAMILY, trail: 'vine' },
  'salad-slinger': { ...DEFAULT_FAMILY, trail: 'juice' },
  'chili-blaster': { ...DEFAULT_FAMILY, trail: 'glow' },
  'popcorn-mortar': { ...DEFAULT_FAMILY, trail: 'kernels' },
  'root-drill': { ...DEFAULT_FAMILY, trail: 'spiral' },
};
