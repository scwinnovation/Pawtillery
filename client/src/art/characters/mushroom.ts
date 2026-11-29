/**
 * Mushroom: a golden porcini-like cap with cream spots over a pale stem that carries the face. The
 * cap is flatter than the sketch's so the face clears the rim inside the unchanged hitbox.
 */
import { ellipse, line, paint, path } from '../draw';
import { cel, type CharacterDesign } from './rig';

const MUSH = {
  cap: '#e8a536', capShade: '#bf7418', capLight: '#ffe08f', spot: '#fff6e2',
  gill: '#f6ead2', gillLine: '#8f6a45', lip: '#9a5512', rimLight: '#ffd36e',
  stem: '#fbefdc', stemShade: '#e0caa8', iris: '#b05cff',
};
const DEG = Math.PI / 180;

const STEM = path('M-22.4 -40 C-24 -57.6 -24 -80 -20 -97.6 L20 -97.6 C24 -80 24 -57.6 22.4 -40Z');
const CAP = path(
  'M-39 -102.2 C-42.9 -107.8 -38.2 -122.7 -21.8 -128.9 C-10.9 -133.2 10.9 -133.2 21.8 -128.9 ' +
  'C38.2 -122.7 42.9 -107.8 39 -102.2 C28.1 -97.9 -28.1 -97.9 -39 -102.2Z',
);
/** A caramel lip just inside the cap's lower edge, and a pale-gold rim light along its upper left. */
const CAP_LIP = path('M-39 -102.2 C-28.1 -97.9 28.1 -97.9 39 -102.2');
const CAP_TOP = path('M-37.4 -107.2 C-37.4 -119.6 -26.5 -127 -14 -130.1 C-6.2 -132 3.1 -132 9.4 -131.3');
const GILL_LINES = path('M-26 -99.5 l1.5 -3 M-16 -98.6 l0.8 -3 M-6 -98.2 l0 -3 M4 -98.2 l0 -3 M14 -98.6 l-0.8 -3 M24 -99.3 l-1.5 -3');
/** Cap spots: x, y, rx, ry. */
const SPOTS = [
  [-23, -114, 6.4, 4.4], [3, -124.5, 7, 3.9], [25, -113.5, 5.6, 4], [-6.5, -109.5, 4, 2.9], [13.5, -106, 3.8, 2.5], [-33.5, -105.5, 3, 2.1],
] as const;

export const mushroom: CharacterDesign = {
  figure(ctx) {
    const s = STEM();
    cel(ctx, s, MUSH.stem, MUSH.stemShade, -5.6, 0);
    // The cap's shadow across the top of the stem.
    ctx.save();
    ctx.clip(s);
    ellipse(ctx, 0, -97, 28, 6.5, MUSH.stemShade);
    ctx.restore();
    paint(ctx, s, null, 3);
  },
  face: { eyeL: { x: -9.2, y: -85 }, eyeR: { x: 12.2, y: -85 }, eyeRadius: 9, mouth: { x: 1.5, y: -72 }, iris: MUSH.iris, blush: '#ff8fb4' },
  /** The gills and cap go over the face, so shout brows tuck under the cap. */
  overFace(ctx) {
    ellipse(ctx, 0, -100.3, 36, 5, MUSH.gill, 3);
    line(ctx, GILL_LINES(), MUSH.gillLine, 1.6);
    const cap = CAP();
    cel(ctx, cap, MUSH.cap, MUSH.capShade, -7, -2.5);
    ctx.save();
    ctx.clip(cap);
    line(ctx, CAP_LIP(), MUSH.lip, 7);
    line(ctx, CAP_TOP(), MUSH.rimLight, 4);
    for (const [x, y, rx, ry] of SPOTS) ellipse(ctx, x, y, rx, ry, MUSH.spot, 2);
    ctx.restore();
    ellipse(ctx, -15.6, -123.3, 6.2, 2.5, MUSH.capLight, 0, -25 * DEG);
    paint(ctx, cap, null, 3);
  },
  hands: { fill: MUSH.stem, light: '#ffffff', x: 17.5 },
  extents: { top: 133.2, decorationTop: 133.2, halfWidth: 42.9 },
};
