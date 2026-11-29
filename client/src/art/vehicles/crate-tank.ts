/** Crate Tank: a cardboard box on treads with a blue toy cannon (from the art sample). */
import { C, OUTLINE } from '../palette';
import { circle, line, paint, path, roundRect, withAlpha } from '../draw';
import { BARREL_LEN, type VehicleArt } from './rig';
import { hub } from './parts';

const FLAP_BACK = path('M-42 -62 L-60 -78 L-52 -86 L-30 -62Z');
const FLAP_FRONT = path('M42 -62 L60 -78 L52 -86 L30 -62Z');
const FLAP_FOLDS = path('M-38 -64 L-54 -79 M38 -64 L54 -79');
const TREAD_TEETH = path('M-36 -22 v-3 M-24 -22 v-3 M-12 -22 v-3 M0 -22 v-3 M12 -22 v-3 M24 -22 v-3 M36 -22 v-3');
const TAPE_CUT = path('M-42 -48 l4 4 l-4 4 M42 -48 l-4 4 l4 4');
const WHEELS = [-33, -11, 11, 33];

export const crateTank: VehicleArt = {
  seat: { x: -10, y: 0 },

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

    // Flaps, box, shade side, tape and the paw stamp.
    paint(ctx, FLAP_BACK(), C.cardFlap, 3);
    paint(ctx, FLAP_FRONT(), C.cardDark, 3);
    line(ctx, FLAP_FOLDS(), C.cardInk, 1.5);
    ctx.beginPath();
    ctx.rect(-42, -62, 84, 42);
    paint(ctx, null, C.card, 0);
    ctx.fillStyle = C.cardShade;
    ctx.fillRect(16, -60.5, 24.5, 39);
    ctx.fillStyle = C.cardLight;
    ctx.fillRect(-39, -59, 4, 36);
    ctx.beginPath();
    ctx.rect(-42, -62, 84, 42);
    paint(ctx, null, null, 3);
    ctx.beginPath();
    ctx.rect(-42, -48, 84, 8);
    paint(ctx, null, C.cardLight, 2);
    line(ctx, TAPE_CUT(), C.cardInk, 1.2);
    withAlpha(ctx, 0.75, () => {
      circle(ctx, -18, -30, 4.5, C.cardInk);
      circle(ctx, -24, -37, 2, C.cardInk);
      circle(ctx, -18, -39, 2, C.cardInk);
      circle(ctx, -12, -37, 2, C.cardInk);
    });
    ctx.beginPath();
    ctx.moveTo(-42, -62);
    ctx.lineTo(42, -62);
    line(ctx, null, OUTLINE, 3.5);
  },

  barrel(ctx) {
    const L = BARREL_LEN;
    roundRect(ctx, -4, -9, L - 4, 18, 5, C.blue, 3);
    ctx.fillStyle = C.blueShade;
    ctx.fillRect(-2, 1.5, L - 8, 6);
    ctx.fillStyle = C.blueLight;
    ctx.fillRect(2, -6, L - 14, 3);
    roundRect(ctx, 14, -12, 7, 24, 2, C.gold, 3);
    roundRect(ctx, L - 12, -13, 12, 26, 4, C.gold, 3);
    ctx.fillStyle = C.goldShade;
    ctx.fillRect(L - 11, 2, 10, 9);
    ctx.fillStyle = '#fff2a8';
    ctx.fillRect(L - 10, -10, 3, 8);
  },

  mount(ctx) {
    hub(ctx, 10);
  },
};
