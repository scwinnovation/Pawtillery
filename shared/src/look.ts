/** The four playable vegetables. */
export type CharacterId = 'avocado' | 'tomato' | 'corn' | 'mushroom';
export const CHARACTERS: readonly CharacterId[] = ['avocado', 'tomato', 'corn', 'mushroom'];
export const CHARACTER_NAMES: Record<CharacterId, string> = {
  avocado: 'Avocado',
  tomato: 'Tomato',
  corn: 'Corn',
  mushroom: 'Mushroom',
};

/** How a player looks: which character rides their vehicle. */
export interface Look {
  character: CharacterId;
}

function isCharacterId(x: unknown): x is CharacterId {
  return CHARACTERS.includes(x as CharacterId);
}

/** Exactly `{ character }` with a known id: anything else (an old build's look, extra keys) is refused. */
export function isValidLook(x: unknown): x is Look {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const keys = Object.keys(x);
  return keys.length === 1 && keys[0] === 'character' && isCharacterId((x as Record<string, unknown>).character);
}
