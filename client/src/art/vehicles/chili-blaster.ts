/**
 * Chili Blaster: a domed retro ray-gun buggy with a flame decal and a chili-bulb antenna, carrying a
 * chili-red ray cannon (a big chili pepper ringed with gold coils) that glows at its tip.
 */
import { OUTLINE } from '../palette';
import { circle, line, paint, path, roundRect, withAlpha } from '../draw';
import { BARREL_LEN, type VehicleArt } from './rig';
import { hub, rubberWheel } from './parts';

const SHELL = { base: '#4a5bb0', shade: '#34428a', light: '#8fa0ea', trim: '#ffcf3a', trimShade: '#d99a12' };
const FLAME = { outer: '#ff6a2a', inner: '#ffd23a' };
const CHILI = { base: '#e8262c', shade: '#b0141f', light: '#ff8a7a', stem: '#5cc94a', stemShade: '#2f8a2a' };
const BRASS = { base: '#ffcf3a', shade: '#d99a12' };

const HULL = path('M-46 -22 C-48 -44 -34 -62 -4 -63 C26 -64 46 -50 46 -30 L46 -22Z');
const HULL_SHADE = path('M46 -30 C46 -50 26 -64 4 -63 C24 -58 36 -46 36 -30 L36 -22 L46 -22Z');
const HULL_SHINE = path('M-38 -38 C-36 -50 -26 -57 -14 -59');
const TRIM = path('M-46 -34 C-20 -30 20 -30 46 -34 L46 -28 C20 -24 -20 -24 -46 -28Z');
// A flame decal licking back along the side, away from the direction of travel.
const FLAMES = path('M8 -38 C2 -46 -8 -44 -14 -50 C-14 -46 -18 -44 -24 -47 C-22 -43 -28 -42 -34 -44 C-30 -40 -32 -37 -38 -37 C-24 -34 -6 -34 8 -38Z');
const FLAMES_INNER = path('M4 -38.5 C-2 -43 -8 -41 -12 -45 C-14 -41 -20 -41 -24 -42 C-20 -39 -26 -38 -30 -38 C-18 -36 -6 -36 4 -38.5Z');
const VENTS = path('M20 -50 l8 0 M19 -45 l10 0');
const ANTENNA = path('M-38 -56 C-42 -70 -50 -80 -54 -94');
// A little chili bulb on the antenna, hanging from its cap.
const BULB = path('M-58 -96 C-52 -100 -46 -98 -48 -92 C-50 -86 -56 -82 -62 -80 C-58 -84 -61 -90 -58 -96Z');
const BULB_CAP = path('M-60 -95 C-57 -99 -52 -100 -50 -97 C-52 -95 -56 -94 -60 -95Z');
// The chili, its stem end at the pivot and its narrowing tip at the muzzle.
const CHILI_BODY = path(`M0 -11 C14 -13 30 -10 40 -6 C45 -4 ${BARREL_LEN - 1} -3 ${BARREL_LEN + 1} 0 C${BARREL_LEN - 2} 2 45 3 40 5 C30 10 14 12 0 11 C-5 7 -5 -7 0 -11Z`);
const CHILI_SHADE = path(`M-3 5 C6 8 18 8 30 5 C38 3 46 1 ${BARREL_LEN + 1} 0 C${BARREL_LEN - 2} 2 45 3 40 5 C30 10 14 12 0 11 C-2 10 -3 8 -3 5Z`);
const CHILI_SHINE = path('M6 -7.5 C14 -9.5 24 -8.5 36 -5');
const CALYX = path('M-5 -12 C2 -16 10 -14 16 -9 C12 -7 10 -5 15 -2 C11 1 11 4 16 8 C9 14 0 14 -5 12Z');
const STEM = path('M-6 0 C-12 -2 -14 -10 -8 -14');

export const chiliBlaster: VehicleArt = {
  seat: { x: -12, y: -1 },

  back(ctx, pose) {
    ctx.lineCap = 'round';
    line(ctx, ANTENNA(), OUTLINE, 5);
    line(ctx, ANTENNA(), CHILI.stem, 2.5);
    const on = Math.sin(pose.t * 5) > 0;
    if (on) withAlpha(ctx, 0.4, () => circle(ctx, -55, -90, 11, '#ff6b4a'));
    paint(ctx, BULB(), on ? '#ff5a4a' : CHILI.shade, 2.5);
    circle(ctx, -54, -94, 1.6, '#ffffff');
    paint(ctx, BULB_CAP(), CHILI.stem, 2);
  },

  body(ctx) {
    roundRect(ctx, -44, -24, 88, 12, 6, '#33363f', 3);
    rubberWheel(ctx, -30, -9, 9);
    rubberWheel(ctx, 0, -9, 9);
    rubberWheel(ctx, 30, -9, 9);
    const hull = HULL();
    paint(ctx, hull, SHELL.base, 0);
    paint(ctx, HULL_SHADE(), SHELL.shade, 0);
    paint(ctx, TRIM(), SHELL.trim, 0);
    ctx.fillStyle = SHELL.trimShade;
    ctx.fillRect(30, -32, 16, 5);
    ctx.lineCap = 'round';
    line(ctx, HULL_SHINE(), SHELL.light, 3.5);
    line(ctx, VENTS(), SHELL.shade, 2.5);
    paint(ctx, FLAMES(), FLAME.outer, 1.5);
    paint(ctx, FLAMES_INNER(), FLAME.inner, 0);
    paint(ctx, hull, null, 3);
    line(ctx, TRIM(), OUTLINE, 1.5);
  },

  barrel(ctx, pose) {
    const L = BARREL_LEN;
    const chili = CHILI_BODY();
    paint(ctx, chili, CHILI.base, 0);
    paint(ctx, CHILI_SHADE(), CHILI.shade, 0);
    ctx.lineCap = 'round';
    line(ctx, CHILI_SHINE(), CHILI.light, 2.5);
    paint(ctx, chili, null, 3);
    // Gold coil rings round the chili.
    for (const [x, h] of [[20, 26], [32, 21]] as const) {
      roundRect(ctx, x, -h / 2, 5, h, 2, BRASS.base, 2.5);
      ctx.fillStyle = BRASS.shade;
      ctx.fillRect(x + 1, h / 2 - 6, 3, 4.5);
    }
    paint(ctx, CALYX(), CHILI.stem, 2.5);
    line(ctx, STEM(), OUTLINE, 5);
    line(ctx, STEM(), CHILI.stemShade, 2.5);
    // The glowing emitter at the tip.
    const pulse = 0.75 + 0.25 * Math.sin(pose.t * 8);
    const g = ctx.createRadialGradient(L - 2, 0, 1, L - 2, 0, 16);
    g.addColorStop(0, 'rgba(255,245,220,.95)');
    g.addColorStop(0.3, 'rgba(255,120,60,.7)');
    g.addColorStop(1, 'rgba(255,60,40,0)');
    withAlpha(ctx, pulse, () => circle(ctx, L - 2, 0, 16, g));
    circle(ctx, L - 3, 0, 4.5, '#fff1b0', 2.5);
    circle(ctx, L - 4, -1.2, 1.5, '#ffffff');
  },

  mount(ctx) {
    hub(ctx, 8, SHELL.shade);
  },
};
