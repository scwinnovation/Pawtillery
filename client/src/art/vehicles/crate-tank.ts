/**
 * Crate Tank: a green-painted slatted produce crate on treads, a stencilled leaf on its side, carrot
 * tops poking out of the back, and a tin-can cannon.
 */
import { C, OUTLINE } from '../palette';
import { circle, ellipse, line, paint, path, roundRect } from '../draw';
import { BARREL_LEN, type VehicleArt } from './rig';
import { hub } from './parts';

/** The crate's paint, the shadow between its slats, the bare wood where the paint has chipped. */
const PAINT = { base: '#3fae72', shade: '#2c8656', light: '#8fe0a8', post: '#33975f', gap: '#1d4a35', chip: '#e2b273', stencil: '#fff4d2' };
const TIN = { base: '#d6dce8', shade: '#9aa4b8', light: '#ffffff', rib: '#7d879c', label: '#ffb02e', labelShade: '#e07f12' };
const TOPS = { base: '#5cc24a', shade: '#3a8f34', carrot: '#ff8a2a' };

const TREAD_TEETH = path('M-36 -22 v-3 M-24 -22 v-3 M-12 -22 v-3 M0 -22 v-3 M12 -22 v-3 M24 -22 v-3 M36 -22 v-3');
const WHEELS = [-33, -11, 11, 33];
/** Slats, top to bottom: [y, height]. The top one is the rim the rider's hands rest on. */
const SLATS: [number, number][] = [[-62, 12], [-46.5, 11], [-31, 10.5]];
// A leaf stencil: two halves with the gaps a stencil leaves (the midrib and the stem bridge).
const LEAF_A = path('M-27 -40.5 C-24 -47 -12 -48.5 -3 -44 C-10 -42.5 -19 -41.5 -26 -39.5Z');
const LEAF_B = path('M-26 -38.5 C-19 -40.5 -11 -41.5 -3 -42.5 C-8 -36 -19 -34.5 -26 -38.5Z');
const LEAF_STEM = path('M-28 -39 l-5 1.5');
const CHIPS = path('M30 -60 l-5 0 l2 3 l-4 1 l3 2 l4 -1Z');
const NAILS = [[-37.5, -56], [37.5, -56], [-37.5, -41], [37.5, -41], [-37.5, -26], [37.5, -26]] as const;
// Carrot tops: feathery fronds leaning out of the back corner, behind the rider.
const FRONDS = path('M-44 -62 C-48 -72 -54 -80 -62 -84 M-44 -62 C-44 -74 -46 -82 -50 -90 M-40 -62 C-38 -70 -38 -76 -36 -82');
const FROND_LEAVES = path(
  'M-52 -77 l-6 -1 M-55 -80 l-1 -6 M-58 -82 l-5 2 M-46 -80 l-5 -3 M-47 -85 l4 -3 M-49 -88 l-5 -1 M-38 -73 l4 -3 M-37 -78 l-5 -2',
);

export const crateTank: VehicleArt = {
  seat: { x: -10, y: 0 },

  back(ctx) {
    ctx.lineCap = 'round';
    line(ctx, FRONDS(), OUTLINE, 6);
    line(ctx, FROND_LEAVES(), OUTLINE, 5.5);
    line(ctx, FRONDS(), TOPS.base, 3);
    line(ctx, FROND_LEAVES(), TOPS.base, 2.5);
    circle(ctx, -43, -62, 5, TOPS.carrot, 2.5);
  },

  body(ctx) {
    // Treads.
    roundRect(ctx, -48, -22, 96, 22, 11, C.steelDark, 3);
    ctx.beginPath();
    ctx.moveTo(-40, -6);
    ctx.lineTo(40, -6);
    line(ctx, null, C.steelDeep, 5);
    ctx.beginPath();
    ctx.moveTo(-38, -19);
    ctx.lineTo(38, -19);
    line(ctx, null, '#6b7184', 2);
    for (const x of WHEELS) {
      circle(ctx, x, -11, 6.5, C.gold, 2.5);
      circle(ctx, x, -11, 2.4, C.goldShade);
    }
    line(ctx, TREAD_TEETH(), OUTLINE, 2);

    // The dark inside of the crate, seen between the slats.
    roundRect(ctx, -42, -62, 84, 42, 2, PAINT.gap, 3);
    for (const [y, h] of SLATS) {
      roundRect(ctx, -42, y, 84, h, 2, PAINT.base, 0);
      ctx.fillStyle = PAINT.shade;
      ctx.fillRect(-41, y + h - 3.5, 82, 3);
      ctx.fillStyle = PAINT.light;
      ctx.fillRect(-32, y + 2, 50, 2);
      roundRect(ctx, -42, y, 84, h, 2, null, 2.5);
    }
    paint(ctx, CHIPS(), PAINT.chip, 1.2);
    // Corner posts with their nails.
    for (const x of [-42, 33]) {
      roundRect(ctx, x, -62, 9, 42, 2, PAINT.post, 3);
      ctx.fillStyle = x < 0 ? PAINT.light : PAINT.shade;
      ctx.fillRect(x + 2, -59, 2.5, 36);
    }
    for (const [x, y] of NAILS) circle(ctx, x, y, 1.4, '#c9d2e0', 1);
    // The stencilled leaf.
    paint(ctx, LEAF_A(), PAINT.stencil, 0);
    paint(ctx, LEAF_B(), PAINT.stencil, 0);
    ctx.lineCap = 'round';
    line(ctx, LEAF_STEM(), PAINT.stencil, 2.2);
    ctx.beginPath();
    ctx.moveTo(-42, -62);
    ctx.lineTo(42, -62);
    line(ctx, null, OUTLINE, 3.5);
  },

  barrel(ctx) {
    // A tin can turned cannon: ribbed silver ends, a bright label round the middle, an open rolled rim.
    const L = BARREL_LEN;
    roundRect(ctx, -4, -9, L - 8, 18, 4, TIN.base, 3);
    ctx.fillStyle = TIN.shade;
    ctx.fillRect(-2, 2.5, L - 8, 5);
    ctx.fillStyle = TIN.light;
    ctx.fillRect(1, -6.5, L - 12, 2.5);
    roundRect(ctx, 10, -9, 20, 18, 0, TIN.label, 0);
    ctx.fillStyle = TIN.labelShade;
    ctx.fillRect(10, 2.5, 20, 6.5);
    ctx.beginPath();
    ctx.moveTo(10, -9);
    ctx.lineTo(10, 9);
    ctx.moveTo(30, -9);
    ctx.lineTo(30, 9);
    line(ctx, null, OUTLINE, 2);
    ctx.beginPath();
    for (const x of [4, 7, 34]) {
      ctx.moveTo(x, -7.5);
      ctx.lineTo(x, 7.5);
    }
    line(ctx, null, TIN.rib, 1.4);
    // A little leaf on the label.
    ctx.beginPath();
    ctx.ellipse(20, -1, 5, 2.6, -0.5, 0, Math.PI * 2);
    paint(ctx, null, PAINT.base, 1.5);
    // The rolled rim of the can's open end.
    roundRect(ctx, L - 10, -12, 10, 24, 4, TIN.base, 3);
    ctx.fillStyle = TIN.shade;
    ctx.fillRect(L - 9, 2, 8, 8);
    ctx.fillStyle = TIN.light;
    ctx.fillRect(L - 8, -9, 2.5, 7);
    ellipse(ctx, L - 1.5, 0, 2.5, 8.5, C.steelDeep, 0);
  },

  mount(ctx) {
    hub(ctx, 10, PAINT.shade);
  },
};
