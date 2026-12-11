/** Tomato: a round, glossy tomato with creases at the shoulders and a leafy calyx on top. */
import { C } from '../palette';
import { ellipse, line, paint, path } from '../draw';
import { cel, part, type CharacterDesign } from './rig';

const TOM = { base: '#ff5a3c', shade: '#d6322e', light: '#ff9c7e', crease: '#e5413a', leaf: '#4fbf3c', leafShade: '#2f8a2a' };
const DEG = Math.PI / 180;

const BODY = path(
  'M0 -123.6 C9.2 -130 24.8 -130 34 -119 C43.2 -107 43.2 -79.4 35.9 -62.9 C30.4 -50.9 15.6 -44.5 0 -44.5 ' +
  'C-15.6 -44.5 -30.4 -50.9 -35.9 -62.9 C-43.2 -79.4 -43.2 -107 -34 -119 C-24.8 -130 -9.2 -130 0 -123.6Z',
);
const CREASES = path('M-11 -124.5 C-22.1 -118.1 -29.4 -107 -31.3 -94.2 M11 -124.5 C22.1 -118.1 29.4 -107 31.3 -94.2');
// Calyx and stem, base at the origin.
const CALYX = path(
  'M0 0 Q-9.2 -4.6 -21.2 4.6 Q-11 2.8 -6.4 1.8 Q-11 -6.4 -14.7 -10.1 Q-4.6 -6.4 -0.9 -1.8 ' +
  'Q3.7 -8.3 12 -11 Q7.4 -5.5 5.5 -0.9 Q14.7 -2.8 23 4.6 Q11 3.7 5.5 2.8 Q3.7 8.3 0 11 Q-2.8 6.4 0 0Z',
);
/** Where the calyx and stem sit, on the top dimple. */
const TOPPER_AT = { x: 0, y: -124.5 };
const STEM = path('M-1.8 -1.8 C-2.8 -7.4 -0.9 -12 2.8 -14.7 L5.5 -12 C2.8 -10.1 1.8 -6.4 2.8 -1.8Z');

export const tomato: CharacterDesign = {
  figure(ctx) {
    const p = BODY();
    cel(ctx, p, TOM.base, TOM.shade, -8.3, -3.7);
    ctx.lineCap = 'round';
    line(ctx, CREASES(), TOM.crease, 2.5);
    // Gloss: a soft highlight with two white glints.
    ellipse(ctx, -22, -110.5, 8.3, 4.6, TOM.light, 0, -40 * DEG);
    ellipse(ctx, -26.7, -101.5, 2.2, 1.8, C.white);
    ellipse(ctx, -21.2, -115.3, 3.2, 1.7, C.white, 0, -40 * DEG);
    paint(ctx, p, null, 3);
  },
  topper: {
    at: TOPPER_AT,
    draw(ctx) {
      paint(ctx, STEM(), TOM.leafShade, 2.5);
      paint(ctx, CALYX(), TOM.leaf, 2.5);
    },
  },
  face: { eyeL: { x: -10.9, y: -92.3 }, eyeR: { x: 12.9, y: -92.3 }, eyeRadius: 10, mouth: { x: 1.9, y: -76.5 }, iris: '#29b8a3', blush: '#ff9fb0' },
  hands: { fill: TOM.base, light: TOM.light },
  parts: { body: [part(BODY)], decorations: [part(STEM, TOPPER_AT), part(CALYX, TOPPER_AT)] },
};
