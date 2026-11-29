/**
 * Small cat-head portrait for menus (coat swatches, member cards), drawn by the art kit's one cat
 * rig into a canvas. Exports (`catPortrait`, `COAT_LABELS`, `SCARF_COLORS`) are what the screens use.
 */
import type { CatLook, CoatId } from '@game/shared';
import { art } from './art';

export { SCARF_COLORS } from './art';

export const COAT_LABELS: Record<CoatId, string> = {
  orange: 'Orange tabby',
  grey: 'Grey tabby',
  tuxedo: 'Tuxedo',
  cream: 'Cream',
};

/** Backing-store size: sharp in the 160 px frame on 2× screens; CSS scales it to the frame. */
const PX = 320;

/** A canvas cat head wearing `look`. Size it with CSS (`width`/`height`). */
export function catPortrait(look: CatLook, label = `${COAT_LABELS[look.coat]} cat`): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = PX;
  canvas.height = PX;
  canvas.className = 'cat-portrait';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label);
  // Environments without Canvas 2D (tests under jsdom) get the labelled, blank canvas.
  if (typeof Path2D !== 'undefined') {
    const ctx = canvas.getContext('2d');
    if (ctx) art.drawPortrait(ctx, look, PX);
  }
  return canvas;
}
