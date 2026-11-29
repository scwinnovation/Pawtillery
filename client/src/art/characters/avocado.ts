/** Avocado: a halved avocado, flesh forward, with the pit as its belly. */
import { ellipse, line, paint, path, TAU } from '../draw';
import { cel, type CharacterDesign } from './rig';

const AVO = {
  skin: '#3d6a28', skinLight: '#5d8f3a', band: '#a9cf55', flesh: '#d8eb8e', fleshShade: '#b9d468',
  fleshLight: '#f2f3b8', pit: '#a5643a', pitShade: '#7a4422', pitLight: '#d39a68', hand: '#8fbf45',
};
const DEG = Math.PI / 180;

const BODY = path(
  'M0 -133.2 C19 -133.2 29.4 -121.1 31.1 -105.5 C32.9 -91.7 38.9 -81.3 38.9 -63.1 C38.9 -48.4 33.7 -38.1 24.2 -34.6 ' +
  'L-24.2 -34.6 C-33.7 -38.1 -38.9 -48.4 -38.9 -63.1 C-38.9 -81.3 -32.9 -91.7 -31.1 -105.5 C-29.4 -121.1 -19 -133.2 0 -133.2Z',
);
/** The pit, raised a little from the sketch so most of it shows above the rim. */
const PIT = { x: 0, y: -73.5, r: 12 };

export const avocado: CharacterDesign = {
  figure(ctx) {
    const p = BODY();
    cel(ctx, p, AVO.flesh, AVO.fleshShade, -7.5, -2.5);
    // The skin ring: a pale band just inside the dark skin, both following the outline.
    ctx.save();
    ctx.clip(p);
    line(ctx, p, AVO.band, 19);
    line(ctx, p, AVO.skin, 13);
    ctx.restore();
    ellipse(ctx, -24, -110, 2.6, 7.8, AVO.skinLight, 0, 20 * DEG);
    ellipse(ctx, PIT.x, PIT.y, PIT.r + 5.5, PIT.r + 5, AVO.fleshLight);
    ellipse(ctx, PIT.x, PIT.y, PIT.r, PIT.r + 0.4, AVO.pitShade, 3);
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(PIT.x, PIT.y, PIT.r, PIT.r + 0.4, 0, 0, TAU);
    ctx.clip();
    ellipse(ctx, PIT.x - 2.4, PIT.y - 2.2, PIT.r - 1.2, PIT.r - 0.8, AVO.pit);
    ctx.restore();
    ellipse(ctx, PIT.x, PIT.y, PIT.r, PIT.r + 0.4, null, 3);
    ellipse(ctx, PIT.x - 5.5, PIT.y - 5.5, 3.8, 2.5, AVO.pitLight, 0, -35 * DEG);
    paint(ctx, p, null, 3);
  },
  face: { eyeL: { x: -9.7, y: -104 }, eyeR: { x: 11.7, y: -104 }, eyeRadius: 9, mouth: { x: 1.5, y: -91 }, iris: '#ff9a2a', blush: '#ff8fb4' },
  /** Spread wide so the pit shows between them. */
  hands: { fill: AVO.hand, light: AVO.flesh, x: 21 },
  extents: { top: 133.2, decorationTop: 133.2, halfWidth: 38.9 },
};
