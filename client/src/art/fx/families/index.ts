/**
 * Per-family impact recipes, keyed by vehicle. Every family starts from DEFAULT_FAMILY (the base
 * blast, sparks and terrain debris); the families with their own recipe replace it here.
 */
import type { VehicleId } from '@game/shared';
import { DEFAULT_FAMILY, type FamilyFx } from './base';
import { CRATE_FX } from './crate-tank';
import { POD_FX } from './pod-launcher';
import { SALAD_FX } from './salad-slinger';

export { DEFAULT_FAMILY, type FamilyFx } from './base';

export const FAMILY_FX: Record<VehicleId, FamilyFx> = {
  'crate-tank': CRATE_FX,
  'pod-launcher': POD_FX,
  'salad-slinger': SALAD_FX,
  'chili-blaster': { ...DEFAULT_FAMILY, trail: 'glow' },
  'popcorn-mortar': { ...DEFAULT_FAMILY, trail: 'kernels' },
  'root-drill': { ...DEFAULT_FAMILY, trail: 'spiral' },
};
