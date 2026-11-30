/**
 * Per-family impact recipes, keyed by vehicle. Every family starts from DEFAULT_FAMILY (the base
 * blast, sparks and terrain debris) and replaces what it does its own way.
 */
import type { VehicleId } from '@game/shared';
import type { FamilyFx } from './base';
import { CHILI_FX } from './chili-blaster';
import { CRATE_FX } from './crate-tank';
import { POD_FX } from './pod-launcher';
import { POPCORN_FX } from './popcorn-mortar';
import { ROOT_FX } from './root-drill';
import { SALAD_FX } from './salad-slinger';

export { DEFAULT_FAMILY, type FamilyFx } from './base';

export const FAMILY_FX: Record<VehicleId, FamilyFx> = {
  'crate-tank': CRATE_FX,
  'pod-launcher': POD_FX,
  'salad-slinger': SALAD_FX,
  'chili-blaster': CHILI_FX,
  'popcorn-mortar': POPCORN_FX,
  'root-drill': ROOT_FX,
};
