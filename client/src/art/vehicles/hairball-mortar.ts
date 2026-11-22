/** Hairball Mortar: a pot-bellied glazed ceramic pot on stubby paw legs with a fat mortar tube. */
import { OUTLINE } from '../palette';
import { ellipse, line, paint, path, roundRect } from '../draw';
import { BARREL_LEN, type VehicleArt } from './rig';
import { hub } from './parts';
import { drawHairball } from '../projectiles';

const GLAZE = { base: '#5fc9a8', shade: '#3a9c80', light: '#b4f2dc', cream: '#f8ead0', creamShade: '#dcc59c' };
const FUR = { base: '#c9a27a', shade: '#9a7552', light: '#ecd2b0' };

const POT = path('M-40 -60 C-52 -50 -54 -34 -44 -24 C-36 -16 36 -16 44 -24 C54 -34 52 -50 40 -60Z');
const POT_SHADE = path('M40 -60 C52 -50 54 -34 44 -24 C36 -16 -10 -16 -24 -18 C14 -20 36 -24 40 -36 C44 -46 42 -54 34 -60Z');
const POT_SHINE = path('M-40 -48 C-44 -40 -42 -32 -38 -28');
const BAND = path('M-50 -44 C-20 -38 20 -38 50 -44 L51 -36 C20 -30 -20 -30 -51 -36Z');
const BAND_DOTS = path('M-34 -37 h0.1 M-22 -35.5 h0.1 M-10 -35 h0.1 M2 -35 h0.1 M14 -35.5 h0.1 M26 -36.5 h0.1');
const TOES = path('M-36 -1 v-4 M-31 -1 v-4 M31 -1 v-4 M36 -1 v-4');
// Mortar tube: a bellied ceramic tube with a flared lip; fur tuft poking out of the mouth.
const TUBE = path('M-6 -12 C6 -19 24 -19 32 -11 L36 -10 L36 10 L32 11 C24 19 6 19 -6 12Z');
const TUBE_SHADE = path('M-4 11 C6 17 22 17 32 10 L36 9 L36 4 C26 11 8 12 -4 6Z');
const TUFT = path('M-9 -14 L-8 -22 L-4 -16 L-1 -26 L2 -16 L6 -23 L7 -14Z');
const TUFT_STRANDS = path('M-1 -17 l0 -5 M3 -16 l1 -3');

export const hairballMortar: VehicleArt = {
  seat: { x: -16, y: 2 },

  body(ctx) {
    // Back legs (darker), then the pot, then front legs with paw feet.
    roundRect(ctx, -24, -22, 12, 18, 5, GLAZE.shade, 2.5);
    roundRect(ctx, 14, -22, 12, 18, 5, GLAZE.shade, 2.5);
    const pot = POT();
    paint(ctx, pot, GLAZE.base, 0);
    paint(ctx, POT_SHADE(), GLAZE.shade, 0);
    paint(ctx, BAND(), GLAZE.cream, 0);
    ctx.lineCap = 'round';
    line(ctx, BAND_DOTS(), GLAZE.shade, 4);
    line(ctx, POT_SHINE(), GLAZE.light, 3.5);
    paint(ctx, pot, null, 3);
    line(ctx, BAND(), OUTLINE, 1.5);
    roundRect(ctx, -44, -66, 88, 9, 4.5, GLAZE.cream, 3);
    ctx.fillStyle = GLAZE.creamShade;
    ctx.fillRect(10, -61, 30, 3);
    for (const x of [-34, 34]) {
      roundRect(ctx, x - 7, -24, 14, 20, 6, GLAZE.base, 2.5);
      ellipse(ctx, x, -3, 9, 4.5, GLAZE.cream, 2.5);
    }
    line(ctx, TOES(), OUTLINE, 1.4);
  },

  barrel(ctx) {
    const L = BARREL_LEN;
    // A loaded hairball first so the lip overlaps it.
    ctx.save();
    ctx.translate(L + 1, 0);
    drawHairball(ctx, 0, 11, FUR.base, FUR.shade, FUR.light);
    ctx.restore();
    const tube = TUBE();
    paint(ctx, tube, GLAZE.base, 0);
    paint(ctx, TUBE_SHADE(), GLAZE.shade, 0);
    ctx.fillStyle = GLAZE.light;
    ctx.fillRect(4, -13, 20, 3);
    ctx.fillStyle = GLAZE.cream;
    ctx.fillRect(12, -17, 6, 34);
    paint(ctx, tube, null, 3);
    roundRect(ctx, 34, -15, L - 32, 30, 5, GLAZE.cream, 3);
    ctx.fillStyle = GLAZE.creamShade;
    ctx.fillRect(35.5, 4, L - 35, 9);
    // Fur tuft caught on the rim.
    ctx.save();
    ctx.translate(L - 8, 0);
    paint(ctx, TUFT(), FUR.base, 2);
    line(ctx, TUFT_STRANDS(), FUR.shade, 1.3);
    ctx.restore();
  },

  mount(ctx) {
    hub(ctx, 9, GLAZE.cream);
  },
};
