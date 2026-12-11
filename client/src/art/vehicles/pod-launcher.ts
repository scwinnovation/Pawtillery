/**
 * Pod Launcher: an open pea pod riding on pea wheels, a curly tendril at its tail, and a lumpy
 * pod-shaped launch tube with a pea loaded in its mouth.
 */
import { OUTLINE } from '../palette';
import { circle, line, paint, path, roundRect } from '../draw';
import { BARREL_LEN, type VehicleArt } from './rig';
import { hub } from './parts';

const POD = { base: '#4fb548', shade: '#2f8a3a', light: '#a3e46c', lining: '#d9f59c', calyx: '#2f7a34' };
const PEA = { base: '#a8e85e', shade: '#6cb83c', light: '#efffc8', hub: '#3f8f34' };
const TUBE = { base: '#3c9e44', shade: '#2a7434', inside: '#1f5a2a', light: '#9be36d', ring: '#ffcf3a', ringShade: '#d99a12' };

// The hull: a pod split open along its top, lumpy where the peas sit, both tips curling up.
const HULL = path(
  'M-58 -78 C-52 -67 -46 -62 -36 -62 L30 -62 C38 -62 44 -64 50 -70 C54 -58 51 -46 41 -36 ' +
    'Q32 -21 21 -28 Q11 -19 0 -27 Q-11 -19 -21 -28 Q-32 -21 -42 -36 C-52 -46 -58 -60 -58 -78Z',
);
const HULL_SHADE = path(
  'M50 -58 C51 -48 48 -42 41 -36 Q32 -21 21 -28 Q11 -19 0 -27 Q-11 -19 -21 -28 Q-32 -21 -42 -36 ' +
    'C-46 -40 -48 -43 -50 -46 C-36 -36 -10 -36 14 -38 C30 -40 42 -46 50 -58Z',
);
/** The pod's lip: the pale inside seen along the opening. */
const LIP = path('M-54 -73 C-48 -66 -44 -64.5 -36 -64.5 L30 -64.5 C37 -64.5 42 -66 47 -68.5');
const SHINE = path('M-48 -58 C-40 -52 -30 -50 -20 -50');
const PEA_BUMPS = path('M-21 -34 q0 -5 0 -9 M0 -33 q0 -5 0 -9 M21 -34 q0 -5 0 -9');
const CALYX = path('M-58 -78 L-66 -80 L-60 -74 L-67 -70 L-58 -71 L-60 -64 L-54 -70Z');
const TENDRIL = path('M-64 -78 C-72 -84 -72 -96 -64 -98 C-57 -100 -55 -92 -61 -91');
// The launcher: a smaller pod split open along its top, a row of peas inside, its tip open at the muzzle.
const TUBE_BACK = path('M-8 -2 C-4 -10 4 -12 12 -12 L40 -12 C44 -12 46 -10 46 -6 L46 2 L-8 2Z');
const TUBE_FRONT = path('M-9 -3 C2 1 26 1 46 -3 L46 8 C46 11 44 12 40 12 Q33 15 27 11 Q20 15 13 11 Q6 15 0 10 C-6 8 -10 4 -9 -3Z');
const TUBE_SHADE = path('M-7 6 C-2 10 2 13 6 13 Q10 13 13 11 Q20 15 27 11 Q33 15 40 12 C44 12 46 11 46 8 L46 5 C30 9 10 9 -7 6Z');
const TUBE_LIP = path('M-6 -1.5 C4 1.5 26 1.5 44 -1.5');
/** The peas waiting in the launcher, behind the loaded one. */
const ROW = [6, 17, 28] as const;

export const podLauncher: VehicleArt = {
  seat: { x: -10, y: 0 },

  back(ctx) {
    ctx.lineCap = 'round';
    line(ctx, TENDRIL(), OUTLINE, 5.5);
    line(ctx, TENDRIL(), POD.base, 2.5);
  },

  body(ctx) {
    for (const x of [-26, 26]) peaWheel(ctx, x, -13, 13);

    const hull = HULL();
    paint(ctx, hull, POD.base, 0);
    paint(ctx, HULL_SHADE(), POD.shade, 0);
    ctx.lineCap = 'round';
    line(ctx, PEA_BUMPS(), POD.shade, 2);
    line(ctx, SHINE(), POD.light, 3.5);
    line(ctx, LIP(), POD.lining, 3);
    paint(ctx, hull, null, 3);
    paint(ctx, CALYX(), POD.calyx, 2.5);
  },

  barrel(ctx) {
    const L = BARREL_LEN;
    paint(ctx, TUBE_BACK(), TUBE.inside, 3);
    for (const x of ROW) peaBall(ctx, x, -4, 6.5);
    const front = TUBE_FRONT();
    paint(ctx, front, TUBE.base, 0);
    paint(ctx, TUBE_SHADE(), TUBE.shade, 0);
    ctx.lineCap = 'round';
    line(ctx, TUBE_LIP(), TUBE.light, 2.5);
    paint(ctx, front, null, 3);
    roundRect(ctx, 38, -14, 8, 28, 3, TUBE.ring, 2.5);
    ctx.fillStyle = TUBE.ringShade;
    ctx.fillRect(39, 4, 6, 8);
    // The loaded pea sits in the muzzle; shots leave from its centre.
    peaBall(ctx, L - 3, 0, 9);
  },

  mount(ctx) {
    hub(ctx, 9, POD.shade);
  },
};

/** A round pea: a cel-shaded green ball with a shine. */
function peaBall(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  circle(ctx, x, y, r, PEA.base);
  ctx.beginPath();
  ctx.arc(x, y, r - 1, Math.PI * 0.05, Math.PI * 0.95);
  ctx.quadraticCurveTo(x, y + r * 0.2, x + (r - 1) * Math.cos(Math.PI * 0.05), y + (r - 1) * Math.sin(Math.PI * 0.05));
  paint(ctx, null, PEA.shade, 0);
  circle(ctx, x - r * 0.35, y - r * 0.38, r * 0.24, PEA.light);
  circle(ctx, x, y, r, null, 3);
}

/** A pea for a wheel, with an axle cap. */
function peaWheel(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  peaBall(ctx, x, y, r);
  circle(ctx, x, y, r * 0.3, PEA.hub, 2);
}
