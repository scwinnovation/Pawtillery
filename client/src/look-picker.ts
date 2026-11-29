import { CHARACTER_NAMES, CHARACTERS, type CharacterId } from '@game/shared';
import { h } from './dom';
import { characterPortrait } from './portrait';

export interface LookPickerOptions {
  /** The character shown as chosen, or null for none (a first-time player picks one). */
  selected: CharacterId | null;
  onPick(id: CharacterId): void;
}

/**
 * The four characters as large portrait buttons with their names; the chosen one is
 * `aria-pressed`. Plain buttons, so Tab/Enter/Space and taps all work. Used by the nickname form,
 * the signup step and an account's "Change character".
 */
export function lookPicker(opts: LookPickerOptions): HTMLElement {
  const buttons = CHARACTERS.map((id) => {
    const portrait = characterPortrait(id);
    // The button's text names it; the picture is decoration.
    portrait.setAttribute('aria-hidden', 'true');
    return h('button', {
      type: 'button',
      class: 'character-card',
      dataset: { character: id },
      'aria-pressed': String(id === opts.selected),
      on: { click: () => pick(id) },
    }, portrait, h('span', { class: 'character-name' }, CHARACTER_NAMES[id]));
  });

  const pick = (id: CharacterId) => {
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(CHARACTERS[i] === id)));
    opts.onPick(id);
  };

  return h('div', { class: 'character-picker', role: 'group', 'aria-label': 'Character' }, buttons);
}
