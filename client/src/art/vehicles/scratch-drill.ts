/** Scratch Drill: a sisal-rope drum on a carpet base with a spinning drill nose. */
import { C, OUTLINE } from '../palette';
import { circle, line, paint, path, roundRect } from '../draw';
import { BARREL_LEN, type VehicleArt } from './rig';
import { hub, rivets, rubberWheel } from './parts';

const ROPE = { base: '#e6c88e', shade: '#bf9a5e', light: '#fbe8bf', line: '#a88148' };
const CARPET = { base: '#8e6ad8', shade: '#6447a8', light: '#b79cf0' };
const DRILL = { housing: '#ff9d2e', housingShade: '#d9731a', housingLight: '#ffd08a', bit: '#d5dcea', bitShade: '#8e99ad' };

const DRUM = path('M-36 -64 L22 -64 C30 -64 34 -56 34 -46 C34 -36 30 -28 22 -28 L-36 -28 C-44 -28 -48 -36 -48 -46 C-48 -56 -44 -64 -36 -64Z');
const DRUM_SHADE = path('M-48 -40 C-46 -32 -42 -28 -36 -28 L22 -28 C30 -28 34 -36 34 -40Z');
// Sisal wraps: each strand a dark groove with a light ridge beside it, bowed like a wrapped drum.
const ROPE_GROOVES = path(Array.from({ length: 15 }, (_, i) => `M${-46 + i * 6} -66 q5 20 0 40`).join(' '));
const ROPE_RIDGES = path(Array.from({ length: 15 }, (_, i) => `M${-43 + i * 6} -66 q5 20 0 40`).join(' '));
const CAP = path('M-36 -64 C-44 -64 -48 -56 -48 -46 C-48 -36 -44 -28 -36 -28 C-40 -34 -41 -40 -41 -46 C-41 -52 -40 -58 -36 -64Z');
const TUFTS = path('M-40 -26 l2 -3 l2 3 M-24 -26 l2 -3 l2 3 M-8 -26 l2 -3 l2 3 M8 -26 l2 -3 l2 3 M24 -26 l2 -3 l2 3');
const BIT = path(`M18 -11 L${BARREL_LEN} 0 L18 11Z`);

export const scratchDrill: VehicleArt = {
  seat: { x: -12, y: 0 },

  body(ctx) {
    rubberWheel(ctx, -32, -9, 9);
    rubberWheel(ctx, -4, -9, 9);
    rubberWheel(ctx, 24, -9, 9);
    // Carpet base, like the foot of a scratching post.
    roundRect(ctx, -50, -30, 98, 14, 5, CARPET.base, 3);
    ctx.fillStyle = CARPET.shade;
    ctx.fillRect(-47, -22, 92, 4);
    ctx.lineCap = 'round';
    line(ctx, TUFTS(), CARPET.light, 1.6);
    // Sisal-rope drum the cat sits on.
    const drum = DRUM();
    paint(ctx, drum, ROPE.base, 0);
    ctx.save();
    ctx.clip(drum);
    line(ctx, ROPE_RIDGES(), ROPE.light, 1.4);
    line(ctx, ROPE_GROOVES(), ROPE.line, 1.6);
    paint(ctx, DRUM_SHADE(), 'rgba(140,90,30,.35)', 0);
    ctx.fillStyle = ROPE.light;
    ctx.fillRect(-36, -60, 54, 3);
    ctx.restore();
    paint(ctx, CAP(), CARPET.base, 2);
    paint(ctx, drum, null, 3);
    rivets(ctx, [-30, -10, 10], -31, 1.8, '#c9d2e0');
  },

  barrel(ctx, pose) {
    const L = BARREL_LEN;
    roundRect(ctx, -6, -12, 26, 24, 6, DRILL.housing, 3);
    ctx.fillStyle = DRILL.housingShade;
    ctx.fillRect(-4, 3, 22, 7);
    ctx.fillStyle = DRILL.housingLight;
    ctx.fillRect(-2, -9, 18, 3);
    rivets(ctx, [2, 12], -1, 1.8);
    // The bit with spiral flutes that scroll to suggest spin.
    const bit = BIT();
    paint(ctx, bit, DRILL.bit, 0);
    ctx.save();
    ctx.clip(bit);
    ctx.fillStyle = DRILL.bitShade;
    ctx.fillRect(18, 2, 34, 10);
    const phase = (pose.t * 30) % 8;
    ctx.beginPath();
    for (let x = 14 + phase; x < L + 8; x += 8) {
      ctx.moveTo(x, -12);
      ctx.lineTo(x + 6, 12);
    }
    line(ctx, null, '#6b768a', 2);
    ctx.restore();
    paint(ctx, bit, null, 3);
    roundRect(ctx, 16, -13, 5, 26, 2, C.steel, 2.5);
    circle(ctx, L - 1.5, 0, 1, OUTLINE);
  },

  mount(ctx) {
    hub(ctx, 8);
  },
};
