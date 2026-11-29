/** Fishbone Catapult: a wooden cart with a tub seat and a throwing arm ending in a fish-shaped bucket. */
import { C, OUTLINE } from '../palette';
import { circle, ellipse, line, paint, path, roundRect } from '../draw';
import { BARREL_LEN, type VehicleArt } from './rig';
import { woodWheel } from './parts';

const FISH = { body: '#3ec7c0', shade: '#249a99', light: '#9ff2e6', inside: '#1d5a63', fin: '#ff9d2e' };

const TUB = path('M-46 -64 L10 -64 L6 -32 L-42 -32Z');
const TUB_SHADE = path('M-4 -64 L10 -64 L6 -32 L-6 -32Z');
const TUB_PLANKS = path('M-32 -63 L-30 -33 M-18 -63 L-17 -33 M-4 -63 L-5 -33');
const BRACKET = path('M2 -34 L12 -52 L20 -52 L30 -34Z');
const BRACKET_GRAIN = path('M10 -38 L14 -48 M20 -38 L18 -46');
const ROPE = path('M-36 -30 C-10 -24 20 -24 40 -30');
const ARM_BINDINGS = path('M8 -6 l-2 12 M12 -6 l-2 12 M26 -6 l-2 12 M30 -6 l-2 12');
const POST_GRAIN = path('M41 -70 v26 M44 -60 v12');
// Fish bucket, centred at its own origin, nose toward +x, open mouth of the cup facing -y.
const FISH_BODY = path('M-12 -2 C-10 -10 6 -12 13 -3 C15 0 14 4 11 6 C4 12 -8 11 -12 4Z');
const FISH_SHADE = path('M-12 4 C-8 11 4 12 11 6 C14 4 15 1 13 -1 C10 6 -2 8 -12 2Z');
const FISH_TAIL = path('M-11 1 L-20 -7 L-18 1 L-20 9Z');
const FISH_SCALES = path('M-4 3 q2 2 4 0 M2 4 q2 2 4 0 M-1 7 q2 2 4 0');
const BONE = path('M-6 -10 L3 -14 M-4 -13 l-2 -3 M-1 -14 l-1 -3 M1 -15 l0 -3');

export const fishboneCatapult: VehicleArt = {
  // The arm swings up to 89°, so it draws over the cat, who sits further back to keep the face clear.
  seat: { x: -22, y: 0 },
  barrelOverUnit: true,

  body(ctx) {
    // Stop post with a padded bumper the arm slams into.
    roundRect(ctx, 37, -76, 10, 44, 3, C.wood, 3);
    ctx.fillStyle = C.woodShade;
    ctx.fillRect(43, -74, 3, 40);
    line(ctx, POST_GRAIN(), C.woodShade, 1.2);
    roundRect(ctx, 31, -84, 22, 10, 5, C.pink, 3);
    roundRect(ctx, 34, -82, 12, 3, 1.5, C.pinkLight, 0);
    woodWheel(ctx, -30, -14, 14);
    woodWheel(ctx, 30, -14, 14);
    // Base beam.
    roundRect(ctx, -48, -36, 96, 12, 3, C.wood, 3);
    ctx.fillStyle = C.woodShade;
    ctx.fillRect(-46, -29, 92, 4);
    ctx.fillStyle = C.woodLight;
    ctx.fillRect(-44, -34, 70, 2);
    circle(ctx, -42, -30, 1.8, C.gold, 1.2);
    circle(ctx, 42, -30, 1.8, C.gold, 1.2);
    // Tub seat the cat rides in.
    const tub = TUB();
    paint(ctx, tub, '#d79a5a', 0);
    paint(ctx, TUB_SHADE(), C.woodShade, 0);
    ctx.fillStyle = C.woodLight;
    ctx.fillRect(-41, -60, 4, 24);
    line(ctx, TUB_PLANKS(), C.woodShade, 1.5);
    paint(ctx, tub, null, 3);
    roundRect(ctx, -48, -58, 60, 5, 2, C.steel, 2);
    roundRect(ctx, -45, -42, 53, 5, 2, C.steel, 2);
    // Arm bracket and its rope spring.
    paint(ctx, BRACKET(), C.wood, 3);
    line(ctx, BRACKET_GRAIN(), C.woodShade, 1.5);
    ctx.lineCap = 'round';
    line(ctx, ROPE(), '#e8d3a0', 3);
  },

  barrel(ctx) {
    const L = BARREL_LEN;
    roundRect(ctx, -10, -6, L - 10, 12, 5, C.wood, 3);
    ctx.fillStyle = C.woodShade;
    ctx.fillRect(-8, 1.5, L - 14, 3);
    ctx.fillStyle = C.woodLight;
    ctx.fillRect(-6, -4, L - 18, 2);
    line(ctx, ARM_BINDINGS(), '#e8d3a0', 2);
    // Fish-shaped bucket at the end of the arm, loaded with a fishbone.
    ctx.save();
    ctx.translate(L - 6, -5);
    ctx.scale(1.25, 1.25);
    paint(ctx, FISH_TAIL(), FISH.fin, 2.5);
    ctx.lineCap = 'round';
    line(ctx, BONE(), OUTLINE, 3.5);
    line(ctx, BONE(), '#fffaf0', 2);
    const body = FISH_BODY();
    paint(ctx, body, FISH.body, 0);
    paint(ctx, FISH_SHADE(), FISH.shade, 0);
    line(ctx, FISH_SCALES(), FISH.shade, 1.4);
    paint(ctx, body, null, 2.5);
    ellipse(ctx, -1, -5, 9, 3, FISH.inside, 2);
    ellipse(ctx, -5, -6, 3, 1, FISH.light);
    circle(ctx, 8, 0, 2.8, C.white, 1.5);
    circle(ctx, 8.6, 0.3, 1.3, C.eye);
    ctx.restore();
  },

  mount(ctx) {
    circle(ctx, 0, 0, 7, C.woodShade, 3);
    circle(ctx, 0, 0, 2.8, C.gold);
  },
};
