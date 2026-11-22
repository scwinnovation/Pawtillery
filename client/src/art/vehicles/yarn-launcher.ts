/** Yarn Launcher: a wicker basket on wooden wheels with a pink tube loaded with yarn (art sample). */
import { C } from '../palette';
import { circle, line, paint, path, roundRect, withAlpha } from '../draw';
import { BARREL_LEN, type VehicleArt } from './rig';
import { hub, woodWheel } from './parts';

const BASKET = path('M-44 -62 L44 -62 L36 -22 L-36 -22Z');
const BASKET_SHADE = path('M18 -62 L44 -62 L36 -22 L14 -22Z');

function weaveD(): string {
  let d = '';
  for (let y = -60; y <= -22; y += 8) {
    d += `M-48 ${y}`;
    for (let x = -48; x < 48; x += 8) d += ` q2 -2.5 4 0 t4 0`;
    d += ' ';
  }
  return d;
}
const WEAVE = path(weaveD());
const WEAVE_CROSS = path(Array.from({ length: 12 }, (_, i) => `M${-44 + i * 8} -62 v40`).join(' '));
const YARN_WRAP = path('M-8 -9 q8 6 16 0 M-11 -1 q11 7 22 0 M-8 7 q8 -6 16 0 M-3 -11 q-5 11 0 22');
const STRAND = path('M10 6 q10 6 4 16 q-3 6 3 10');

export const yarnLauncher: VehicleArt = {
  seat: { x: -10, y: 0 },

  body(ctx) {
    woodWheel(ctx, -28, -15, 15);
    woodWheel(ctx, 28, -15, 15);

    const basket = BASKET();
    paint(ctx, basket, C.wicker, 0);
    ctx.save();
    ctx.clip(basket);
    line(ctx, WEAVE_CROSS(), C.wickerCross, 1.5);
    line(ctx, WEAVE(), C.wickerLine, 1.6);
    withAlpha(ctx, 0.35, () => paint(ctx, BASKET_SHADE(), '#8b5129', 0));
    ctx.fillStyle = 'rgba(255,240,200,.45)';
    ctx.fillRect(-40, -58, 6, 34);
    ctx.restore();
    paint(ctx, basket, null, 3);
    roundRect(ctx, -47, -67, 94, 9, 4.5, C.wood, 3);
    ctx.fillStyle = C.woodLight;
    ctx.fillRect(-42, -65, 60, 2);
    roundRect(ctx, -40, -31, 80, 7, 3.5, C.wood, 3);
  },

  barrel(ctx) {
    const L = BARREL_LEN;
    roundRect(ctx, -4, -10, L - 6, 20, 10, C.pink, 3);
    roundRect(ctx, 0, 2, L - 14, 6, 3, C.pinkShade, 0);
    roundRect(ctx, 4, -7, L - 20, 3, 1.5, C.pinkLight, 0);
    // The loaded yarn ball sits in the muzzle; shots leave from its centre.
    ctx.save();
    ctx.translate(L - 4, 0);
    ctx.lineCap = 'round';
    line(ctx, STRAND(), C.yarn, 2.5);
    circle(ctx, 0, 0, 12, C.yarn, 3);
    ctx.beginPath();
    ctx.arc(0, 0, 10, Math.PI * 0.1, Math.PI * 0.9);
    line(ctx, null, C.yarnLine, 3);
    line(ctx, YARN_WRAP(), C.yarnLine, 2);
    circle(ctx, -4, -6, 2.2, '#d4c4ff');
    ctx.restore();
  },

  mount(ctx) {
    hub(ctx, 9, C.wood);
  },
};
