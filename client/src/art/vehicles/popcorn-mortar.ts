/**
 * Popcorn Mortar: a red-and-gold popcorn machine cart on spoked wagon wheels, its glass cabinet
 * heaped with popcorn round the rider, and a fat striped popcorn-box mortar overflowing at the mouth.
 */
import { OUTLINE } from '../palette';
import { circle, line, paint, path, roundRect } from '../draw';
import { BARREL_LEN, type VehicleArt } from './rig';
import { hub } from './parts';

const CART = { base: '#e8323a', shade: '#b81f2a', light: '#ff8f86', stripe: '#fff4e0', stripeShade: '#f0d9b8' };
const GOLD = { base: '#ffcf3a', shade: '#d99a12', light: '#fff2a8' };
const GLASS = { base: '#e6f5ff', glint: '#ffffff' };
const CORN = { puff: '#fff6dc', shade: '#f2cf72', kernel: '#d9951a' };

/** Popcorn heaped in the cabinet: puffs as [x, y, r], back row first. */
const HEAP: [number, number, number][] = [
  [-38, -46, 6], [-27, -48, 6.5], [-15, -47, 6], [-3, -48, 6.5], [9, -47, 6], [21, -48, 6.5], [32, -46, 6],
  [-33, -39, 6.5], [-20, -40, 7], [-7, -39, 6.5], [6, -40, 7], [19, -39, 6.5], [31, -39, 6],
];
const GLINT = path('M-40 -58 L-34 -58 L-42 -40 L-46 -40Z M-30 -58 L-27 -58 L-35 -42 L-37 -42Z');
const SCALLOPS = path('M-46 -34 q5.5 6 11 0 q5.5 6 11 0 q5.5 6 11 0 q5.5 6 11 0 q5.5 6 11 0 q5.5 6 11 0 q5.5 6 11 0 q5.5 6 11 0');
/** Puffs spilling from the mortar's mouth, barrel space. */
const SPILL: [number, number, number][] = [[BARREL_LEN - 6, -9, 6], [BARREL_LEN - 4, 8, 6], [BARREL_LEN + 1, -1, 7], [BARREL_LEN - 8, 1, 6]];
// The mortar: a popcorn box flaring toward the mouth.
const BOX = path('M-6 -11 L38 -15 L38 15 L-6 11 Q-10 0 -6 -11Z');
const BOX_STRIPES = path('M-8 -6.5 L40 -9 L40 -3 L-8 -2Z M-8 2 L40 3 L40 9 L-8 6.5Z');

export const popcornMortar: VehicleArt = {
  seat: { x: -16, y: 2 },

  body(ctx) {
    wagonWheel(ctx, -30, -15, 14);
    wagonWheel(ctx, 28, -15, 14);
    // The lower cabinet, red with a scalloped stripe and a gold kick rail.
    roundRect(ctx, -48, -36, 92, 16, 3, CART.base, 3);
    ctx.fillStyle = CART.shade;
    ctx.fillRect(-46, -27, 88, 5);
    ctx.save();
    ctx.beginPath();
    ctx.rect(-46, -34, 88, 6);
    ctx.clip();
    paint(ctx, SCALLOPS(), CART.stripe, 1.5);
    ctx.restore();
    roundRect(ctx, -50, -24, 96, 5, 2.5, GOLD.base, 2.5);

    // The glass cabinet full of popcorn; its gold top rail is the rim the rider's hands rest on.
    roundRect(ctx, -46, -62, 88, 28, 2, GLASS.base, 0);
    for (const [x, y, r] of HEAP) circle(ctx, x, y, r + 1.5, OUTLINE);
    for (const [x, y, r] of HEAP) puff(ctx, x, y, r);
    paint(ctx, GLINT(), GLASS.glint, 0);
    roundRect(ctx, -46, -62, 88, 28, 2, null, 3);
    for (const x of [-50, 37]) {
      roundRect(ctx, x, -64, 9, 32, 3, CART.base, 3);
      ctx.fillStyle = x < 0 ? CART.light : CART.shade;
      ctx.fillRect(x + 2, -60, 2.5, 24);
    }
    roundRect(ctx, -52, -66, 100, 7, 3.5, GOLD.base, 3);
    ctx.fillStyle = GOLD.shade;
    ctx.fillRect(-49, -61.5, 94, 1.5);
    ctx.fillStyle = GOLD.light;
    ctx.fillRect(-46, -64.5, 60, 1.5);
  },

  barrel(ctx) {
    const box = BOX();
    paint(ctx, box, CART.stripe, 0);
    paint(ctx, BOX_STRIPES(), CART.base, 0);
    ctx.save();
    ctx.clip(box);
    ctx.fillStyle = 'rgba(120,20,30,.25)';
    ctx.fillRect(-8, 6, 48, 10);
    ctx.restore();
    paint(ctx, box, null, 3);
    // The gold mouth, then the popcorn spilling out of it.
    roundRect(ctx, 34, -17, 10, 34, 4, GOLD.base, 3);
    ctx.fillStyle = GOLD.shade;
    ctx.fillRect(35.5, 5, 7, 10);
    for (const [x, y, r] of SPILL) circle(ctx, x, y, r + 1.5, OUTLINE);
    for (const [x, y, r] of SPILL) puff(ctx, x, y, r);
  },

  mount(ctx) {
    hub(ctx, 9, GOLD.base, CART.base);
  },
};

/** One popped kernel: a lumpy cream puff with a buttery shade and a kernel fleck. */
function puff(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  circle(ctx, x, y, r, CORN.puff);
  circle(ctx, x + r * 0.35, y + r * 0.35, r * 0.55, CORN.shade);
  circle(ctx, x - r * 0.25, y - r * 0.2, r * 0.55, CORN.puff);
  circle(ctx, x + r * 0.2, y + r * 0.45, r * 0.2, CORN.kernel);
}

/** A popcorn-cart wagon wheel: red rim, gold spokes and hub. */
function wagonWheel(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  circle(ctx, x, y, r, CART.base, 3);
  circle(ctx, x, y, r - 4, GOLD.light, 2);
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI + Math.PI / 8;
    ctx.moveTo(x + Math.cos(a) * (r - 4), y + Math.sin(a) * (r - 4));
    ctx.lineTo(x - Math.cos(a) * (r - 4), y - Math.sin(a) * (r - 4));
  }
  line(ctx, null, GOLD.shade, 2.5);
  circle(ctx, x, y, r * 0.28, GOLD.base, 2.5);
  ctx.beginPath();
  ctx.arc(x, y, r - 1.5, Math.PI * 1.1, Math.PI * 1.45);
  line(ctx, null, CART.light, 2);
}
