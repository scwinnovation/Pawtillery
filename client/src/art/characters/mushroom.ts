/**
 * Mushroom: a golden porcini-like cap with cream spots over a pale stem that carries the face. The
 * cap is the sketch's dome at one uniform scale, so it keeps the sketch's proportions; the face is
 * drawn over the gills so raised brows stay visible, and the hands rest at the stem's sides.
 */
import { ellipse, line, paint, path } from '../draw';
import { cel, part, type CharacterDesign } from './rig';

const MUSH = {
  cap: '#e8a536', capShade: '#bf7418', capLight: '#ffe08f', spot: '#fff6e2',
  gill: '#f6ead2', gillLine: '#8f6a45', lip: '#9a5512', rimLight: '#ffd36e',
  stem: '#fbefdc', stemShade: '#e0caa8', iris: '#b05cff',
};
const DEG = Math.PI / 180;

const STEM = path('M-20.2 -43.2 C-21.6 -59 -21.6 -79.2 -18 -95 L18 -95 C21.6 -79.2 21.6 -59 20.2 -43.2Z');
const CAP = path(
  'M-33.2 -100.3 C-36.5 -106.3 -32.5 -122.2 -18.6 -128.9 C-9.3 -133.5 9.3 -133.5 18.6 -128.9 ' +
  'C32.5 -122.2 36.5 -106.3 33.2 -100.3 C23.9 -95.7 -23.9 -95.7 -33.2 -100.3Z',
);
/** A caramel lip just inside the cap's lower edge, and a pale-gold rim light along its upper left. */
const CAP_LIP = path('M-33.2 -100.3 C-23.9 -95.7 23.9 -95.7 33.2 -100.3');
const CAP_TOP = path('M-31.9 -105.6 C-31.9 -118.9 -22.6 -126.9 -12 -130.2 C-5.3 -132.2 2.7 -132.2 8 -131.5');
const GILL_LINES = path(
  'M-22.6 -99 l1.3 -2.7 M-14.6 -98.3 l0.7 -2.7 M-6.6 -97.6 l0 -2.7 M1.3 -97.6 l0 -2.7 M9.3 -97.6 l-0.7 -2.7 ' +
  'M17.3 -98.3 l-1.3 -2.7 M23.9 -99 l-1.3 -2.7',
);
/** Cap spots: x, y, rx, ry (a little larger than the sketch's, for phone size). */
const SPOTS = [
  [-21.2, -112.3, 6, 4.5], [2.7, -124.2, 6.8, 4.2], [21.2, -112.3, 5.3, 4.2], [-6.6, -108.3, 3.8, 3], [12, -104.3, 3.6, 2.6], [-29.2, -103.5, 2.8, 2.1],
] as const;

export const mushroom: CharacterDesign = {
  figure(ctx) {
    const s = STEM();
    cel(ctx, s, MUSH.stem, MUSH.stemShade, -5, 0);
    // The cap's shadow across the top of the stem.
    ctx.save();
    ctx.clip(s);
    ellipse(ctx, 0, -95, 24, 5.5, MUSH.stemShade);
    ctx.restore();
    paint(ctx, s, null, 3);
    // Gills under the cap, then the cap with its lip, rim light and spots.
    ellipse(ctx, 0, -98.3, 30.5, 4.6, MUSH.gill, 3);
    line(ctx, GILL_LINES(), MUSH.gillLine, 1.6);
    const cap = CAP();
    cel(ctx, cap, MUSH.cap, MUSH.capShade, -6, -2.7);
    ctx.save();
    ctx.clip(cap);
    line(ctx, CAP_LIP(), MUSH.lip, 6);
    line(ctx, CAP_TOP(), MUSH.rimLight, 3.5);
    for (const [x, y, rx, ry] of SPOTS) ellipse(ctx, x, y, rx, ry, MUSH.spot, 2);
    ctx.restore();
    ellipse(ctx, -13.3, -122.9, 5.3, 2.3, MUSH.capLight, 0, -25 * DEG);
    paint(ctx, cap, null, 3);
  },
  face: { eyeL: { x: -8.6, y: -85.5 }, eyeR: { x: 11.6, y: -85.5 }, eyeRadius: 8.5, mouth: { x: 1.5, y: -72.5 }, iris: MUSH.iris, blush: '#ff8fb4' },
  /** At the stem's sides, clear of the mouth. */
  hands: { fill: MUSH.stem, light: '#ffffff', x: 21 },
  parts: { body: [part(CAP), part(STEM)], decorations: [] },
};
