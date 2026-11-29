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

/** The four playable vegetables (the `Look` switch to a character is Task 5's). */
export type CharacterId = 'avocado' | 'tomato' | 'corn' | 'mushroom';
export const CHARACTERS: readonly CharacterId[] = ['avocado', 'tomato', 'corn', 'mushroom'];
export const CHARACTER_NAMES: Record<CharacterId, string> = {
  avocado: 'Avocado',
  tomato: 'Tomato',
  corn: 'Corn',
  mushroom: 'Mushroom',
};
