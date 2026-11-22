export type CoatId = 'orange' | 'grey' | 'tuxedo' | 'cream';
export type ScarfId = 'red' | 'blue' | 'yellow' | 'purple' | 'green' | 'pink';

export interface CatLook {
  coat: CoatId;
  scarf: ScarfId;
}

export const COATS: CoatId[] = ['orange', 'grey', 'tuxedo', 'cream'];
export const SCARVES: ScarfId[] = ['red', 'blue', 'yellow', 'purple', 'green', 'pink'];

export function isValidLook(x: unknown): x is CatLook {
  if (typeof x !== 'object' || x === null) return false;
  const { coat, scarf } = x as Record<string, unknown>;
  return COATS.includes(coat as CoatId) && SCARVES.includes(scarf as ScarfId);
}
