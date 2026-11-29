/**
 * Salad Slinger: a wooden salad bowl, frilled with lettuce, on a cart with cucumber-slice wheels,
 * and a forked slingshot on a stand with a carrot loaded in its pouch. A slingshot, not a catapult:
 * no throwing arm, bucket or stop post.
 */
import { C, OUTLINE } from '../palette';
import { circle, line, paint, path, roundRect } from '../draw';
import { BARREL_LEN, type VehicleArt } from './rig';

const BOWL = { base: '#c97a3f', shade: '#9a5428', light: '#f0b277', grain: '#a86232' };
const LETTUCE = { base: '#8fd14f', shade: '#5fa83a', light: '#d4f59a' };
const CUKE = { rind: '#2f7a34', flesh: '#d6f2a0', seed: '#9fca5e', core: '#f2ffd2' };
const SLING = { wood: '#e2b273', woodShade: '#b57d3e', wrap: '#4aa3f0', band: '#ff5f7e', pouch: '#8a5a3a' };
const CARROT = { base: '#ff8a2a', shade: '#e0661a', light: '#ffc27a', top: '#5cc24a' };

/** The bowl, its rim at the seat's rim height, centred on the seat. */
const BOWL_BODY = path('M-57 -63 L13 -63 C12 -44 0 -31 -22 -31 C-44 -31 -56 -44 -57 -63Z');
const BOWL_SHADE = path('M13 -63 C12 -44 0 -31 -22 -31 C-36 -31 -46 -36 -52 -44 C-36 -38 -14 -38 -2 -46 C4 -51 7 -57 7 -63Z');
const BOWL_GRAIN = path('M-48 -52 C-38 -44 -14 -44 -2 -52 M-40 -40 C-30 -36 -16 -36 -8 -40');
const BOWL_SHINE = path('M-50 -56 C-48 -50 -44 -46 -40 -44');
const FOOT = path('M-36 -33 L-8 -33 L-5 -27 L-39 -27Z');
// Lettuce leaves frilling over the rim: one at each end and one draped over the front.
const LEAF_BACK = path('M-50 -62 C-60 -64 -66 -72 -62 -78 C-58 -74 -56 -80 -52 -76 C-50 -82 -45 -76 -44 -70 C-44 -66 -46 -63 -50 -62Z');
const LEAF_FRONT = path('M6 -62 C6 -70 12 -76 18 -74 C18 -70 22 -70 22 -66 C26 -66 24 -60 20 -58 C16 -56 10 -58 6 -62Z');
const LEAF_DRAPE = path('M-34 -63 C-30 -58 -28 -52 -24 -54 C-22 -50 -18 -52 -18 -55 C-14 -54 -12 -58 -12 -63Z');
const LEAF_VEINS = path('M-48 -64 L-58 -74 M-52 -68 l-4 -1 M10 -62 L18 -71 M14 -65 l4 1 M-24 -62 L-22 -55');
const RIM = path('M-57 -63 L13 -63');
const STAND = path('M3 -34 L11 -50 L19 -50 L27 -34Z');
const STAND_GRAIN = path('M11 -38 L14 -46 M20 -38 L18 -45');
// The slingshot along +x: a grip, then a Y fork whose two prongs open toward the muzzle.
const FORK = path(
  `M-8 -4.5 L20 -4.5 C26 -5 30 -9 34 -14 L${BARREL_LEN - 6} -18 L${BARREL_LEN - 1} -13 L38 -8 C34 -3 34 3 38 8 ` +
    `L${BARREL_LEN - 1} 13 L${BARREL_LEN - 6} 18 L34 14 C30 9 26 5 20 4.5 L-8 4.5 C-11 4.5 -11 -4.5 -8 -4.5Z`,
);
const FORK_SHADE = path(`M-8 1.5 L20 1.5 C27 2 31 6 36 11 L${BARREL_LEN - 3} 15 L${BARREL_LEN - 6} 18 L34 14 C30 9 26 5 20 4.5 L-8 4.5Z`);
const GRIP = path('M3 -5 l-2 10 M7 -5 l-2 10 M11 -5 l-2 10 M15 -5 l-2 10');
/** The rubber bands, from each prong tip to the pouch. */
const BANDS = path(`M${BARREL_LEN - 3} -15 L${BARREL_LEN - 9} -4 M${BARREL_LEN - 3} 15 L${BARREL_LEN - 9} 4`);
// The loaded carrot, nose toward the muzzle, its tail in the pouch.
const CARROT_BODY = path(`M36 -4.5 C40 -5 ${BARREL_LEN - 3} -3 ${BARREL_LEN + 2} 0 C${BARREL_LEN - 3} 3 40 5 36 4.5 C34 3 34 -3 36 -4.5Z`);
const CARROT_SHADE = path(`M35 2 C40 2 ${BARREL_LEN - 3} 1 ${BARREL_LEN + 2} 0 C${BARREL_LEN - 3} 3 40 5 36 4.5 C35 4 34.5 3 35 2Z`);
const CARROT_RINGS = path('M40 -4 l1 3 M45 -3 l0.8 2.4');
const CARROT_TOP = path('M35 -1 L29 -6 M35 0 L28 0 M35 1 L29 6');

export const saladSlinger: VehicleArt = {
  // The slingshot swings up to 89°, so it draws over the rider, who sits further back to keep the face clear.
  seat: { x: -22, y: 0 },
  barrelOverUnit: true,

  body(ctx) {
    for (const x of [-30, 30]) cucumberWheel(ctx, x, -14, 14);
    // Base beam.
    roundRect(ctx, -48, -36, 96, 12, 3, C.wood, 3);
    ctx.fillStyle = C.woodShade;
    ctx.fillRect(-46, -29, 92, 4);
    ctx.fillStyle = C.woodLight;
    ctx.fillRect(-44, -34, 70, 2);
    circle(ctx, -42, -30, 1.8, C.gold, 1.2);
    circle(ctx, 42, -30, 1.8, C.gold, 1.2);

    // The salad bowl the rider sits in.
    paint(ctx, FOOT(), BOWL.shade, 2.5);
    paint(ctx, LEAF_BACK(), LETTUCE.base, 2.5);
    paint(ctx, LEAF_FRONT(), LETTUCE.base, 2.5);
    const bowl = BOWL_BODY();
    paint(ctx, bowl, BOWL.base, 0);
    paint(ctx, BOWL_SHADE(), BOWL.shade, 0);
    ctx.lineCap = 'round';
    line(ctx, BOWL_GRAIN(), BOWL.grain, 1.6);
    line(ctx, BOWL_SHINE(), BOWL.light, 3.5);
    paint(ctx, bowl, null, 3);
    roundRect(ctx, -59, -66, 74, 7, 3.5, BOWL.light, 2.5);
    paint(ctx, LEAF_DRAPE(), LETTUCE.base, 2);
    line(ctx, LEAF_VEINS(), LETTUCE.light, 1.4);
    line(ctx, RIM(), OUTLINE, 2);

    // The slingshot's stand.
    paint(ctx, STAND(), C.wood, 3);
    line(ctx, STAND_GRAIN(), C.woodShade, 1.5);
  },

  barrel(ctx) {
    // Bands first, so the prongs overlap their ends; the carrot rides in the pouch between them.
    ctx.lineCap = 'round';
    line(ctx, BANDS(), OUTLINE, 5);
    line(ctx, BANDS(), SLING.band, 2.5);
    const fork = FORK();
    paint(ctx, fork, SLING.wood, 0);
    paint(ctx, FORK_SHADE(), SLING.woodShade, 0);
    paint(ctx, fork, null, 2.5);
    roundRect(ctx, -1, -6, 18, 12, 2, SLING.wrap, 2);
    line(ctx, GRIP(), '#2f83cc', 1.4);
    line(ctx, CARROT_TOP(), OUTLINE, 4.5);
    line(ctx, CARROT_TOP(), CARROT.top, 2.2);
    roundRect(ctx, BARREL_LEN - 13, -6, 7, 12, 3, SLING.pouch, 2);
    const carrot = CARROT_BODY();
    paint(ctx, carrot, CARROT.base, 0);
    paint(ctx, CARROT_SHADE(), CARROT.shade, 0);
    line(ctx, CARROT_RINGS(), CARROT.shade, 1.3);
    paint(ctx, carrot, null, 2.5);
  },

  mount(ctx) {
    circle(ctx, 0, 0, 7, C.woodShade, 3);
    circle(ctx, 0, 0, 2.8, C.gold);
  },
};

/** A cucumber slice for a wheel: dark rind, pale flesh, a ring of seeds round a light core. */
function cucumberWheel(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  circle(ctx, x, y, r, CUKE.rind, 3);
  circle(ctx, x, y, r - 3.5, CUKE.flesh);
  ctx.beginPath();
  ctx.arc(x, y, r - 4.5, Math.PI * 0.15, Math.PI * 0.85);
  ctx.arc(x, y, r - 7, Math.PI * 0.85, Math.PI * 0.15, true);
  ctx.closePath();
  paint(ctx, null, CUKE.seed, 0);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    ctx.beginPath();
    ctx.ellipse(x + Math.cos(a) * (r * 0.45), y + Math.sin(a) * (r * 0.45), 1.8, 1, a, 0, Math.PI * 2);
    paint(ctx, null, '#5f8f3a', 0);
  }
  circle(ctx, x, y, r * 0.22, CUKE.core, 1.5);
}
