/**
 * Small character portrait for menus (the character picker, member cards), drawn by the art kit
 * into a canvas.
 */
import { CHARACTER_NAMES, type CharacterId } from '@game/shared';
import { art } from './art';

/** Backing-store size: sharp in the 160 px frame on 2× screens; CSS scales it to the frame. */
const PX = 320;

/** A canvas portrait of `character`, labelled with its name. Size it with CSS (`width`/`height`). */
export function characterPortrait(character: CharacterId, label = CHARACTER_NAMES[character]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = PX;
  canvas.height = PX;
  canvas.className = 'portrait';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label);
  // Environments without Canvas 2D (tests under jsdom) get the labelled, blank canvas.
  if (typeof Path2D !== 'undefined') {
    const ctx = canvas.getContext('2d');
    if (ctx) art.drawPortrait(ctx, { character }, PX);
  }
  return canvas;
}
