import { COATS, SCARVES, type CatLook } from '@game/shared';
import { COAT_LABELS, SCARF_COLORS, catPortrait } from './cat-portrait';
import { h, replaceChildren } from './dom';

/** The look a new player starts from, when nothing is saved. */
export const DEFAULT_LOOK: CatLook = { coat: 'orange', scarf: 'red' };

export interface LookPicker {
  /** The big portrait of the current look. */
  preview: HTMLElement;
  coatRow: HTMLElement;
  scarfRow: HTMLElement;
}

/**
 * Coat and scarf swatches (radio groups of buttons) and a preview, editing `look` in place.
 * Used by the nickname form, the signup step and an account's "Change cat".
 */
export function lookPicker(look: CatLook, previewClass = 'portrait-frame big'): LookPicker {
  const preview = h('div', { class: previewClass });
  const coatRow = h('div', { class: 'swatches coats', role: 'radiogroup', 'aria-label': 'Coat' });
  const scarfRow = h('div', { class: 'swatches scarves', role: 'radiogroup', 'aria-label': 'Scarf' });

  const renderPreview = () => replaceChildren(preview, catPortrait(look));
  const renderPickers = () => {
    replaceChildren(coatRow, COATS.map((coat) =>
      h('button', {
        type: 'button',
        class: `swatch coat${look.coat === coat ? ' on' : ''}`,
        role: 'radio',
        'aria-checked': String(look.coat === coat),
        title: COAT_LABELS[coat],
        on: { click: () => { look.coat = coat; renderPickers(); renderPreview(); } },
      }, catPortrait({ coat, scarf: look.scarf }, COAT_LABELS[coat]))));
    replaceChildren(scarfRow, SCARVES.map((scarf) =>
      h('button', {
        type: 'button',
        class: `swatch scarf${look.scarf === scarf ? ' on' : ''}`,
        role: 'radio',
        'aria-checked': String(look.scarf === scarf),
        'aria-label': `${scarf} scarf`,
        title: `${scarf[0]!.toUpperCase()}${scarf.slice(1)} scarf`,
        style: { '--swatch': SCARF_COLORS[scarf] },
        on: { click: () => { look.scarf = scarf; renderPickers(); renderPreview(); } },
      })));
  };

  renderPreview();
  renderPickers();
  return { preview, coatRow, scarfRow };
}
