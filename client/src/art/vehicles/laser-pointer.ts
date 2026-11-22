/** Laser Pointer: a rounded gadget cart with an antenna and a glowing red-lens pointer barrel. */
import { C, OUTLINE } from '../palette';
import { circle, line, paint, path, roundRect, withAlpha } from '../draw';
import { BARREL_LEN, type VehicleArt } from './rig';
import { hub, rubberWheel } from './parts';

const SHELL = { base: '#e9ecff', shade: '#b3bbe6', light: '#ffffff', trim: '#9b7bff', trimShade: '#6a4ad0' };
const PEN = { base: '#7d8cff', shade: '#4f5cd6', light: '#c3cbff' };

const HULL = path('M-46 -22 C-48 -44 -34 -62 -4 -63 C26 -64 46 -50 46 -30 L46 -22Z');
const HULL_SHADE = path('M46 -30 C46 -50 26 -64 4 -63 C24 -58 36 -46 36 -30 L36 -22 L46 -22Z');
const HULL_SHINE = path('M-38 -38 C-36 -50 -26 -57 -14 -59');
const TRIM = path('M-46 -34 C-20 -30 20 -30 46 -34 L46 -28 C20 -24 -20 -24 -46 -28Z');
const VENTS = path('M18 -50 l8 0 M17 -45 l10 0 M18 -40 l8 0');
const ANTENNA = path('M-38 -56 C-42 -70 -50 -80 -54 -96');

export const laserPointer: VehicleArt = {
  seat: { x: -12, y: -1 },

  back(ctx, pose) {
    ctx.lineCap = 'round';
    line(ctx, ANTENNA(), OUTLINE, 5);
    line(ctx, ANTENNA(), '#c9d2e0', 2.5);
    const on = Math.sin(pose.t * 5) > 0;
    if (on) withAlpha(ctx, 0.35, () => circle(ctx, -54, -97, 9, C.red));
    circle(ctx, -54, -97, 5, on ? '#ff6b6b' : C.redDeep, 2.5);
    circle(ctx, -55.5, -98.5, 1.5, C.white);
  },

  body(ctx) {
    roundRect(ctx, -44, -24, 88, 12, 6, C.steelDark, 3);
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
    line(ctx, HULL_SHINE(), SHELL.light, 3);
    line(ctx, VENTS(), SHELL.shade, 2);
    paint(ctx, hull, null, 3);
    line(ctx, TRIM(), OUTLINE, 1.5);
    // Status lights.
    circle(ctx, -32, -42, 2.6, '#ff4d5e', 1.5);
    circle(ctx, -24, -44, 2.6, C.gold, 1.5);
    circle(ctx, -16, -45, 2.6, '#6ee36e', 1.5);
  },

  barrel(ctx, pose) {
    const L = BARREL_LEN;
    roundRect(ctx, -6, -7, L - 6, 14, 7, PEN.base, 3);
    roundRect(ctx, -2, 1.5, L - 14, 4, 2, PEN.shade, 0);
    roundRect(ctx, 0, -5, L - 18, 2.5, 1.2, PEN.light, 0);
    roundRect(ctx, 8, -10, 14, 4, 2, '#c9d2e0', 2);
    circle(ctx, 28, -3.5, 2.2, C.red, 1.5);
    roundRect(ctx, L - 14, -8, 10, 16, 3, '#c9d2e0', 2.5);
    ctx.fillStyle = '#8e99ad';
    ctx.fillRect(L - 13, 2, 8, 4);
    // Glowing lens at the tip.
    const pulse = 0.75 + 0.25 * Math.sin(pose.t * 8);
    const g = ctx.createRadialGradient(L - 2, 0, 1, L - 2, 0, 16);
    g.addColorStop(0, 'rgba(255,240,240,.95)');
    g.addColorStop(0.3, 'rgba(255,60,80,.7)');
    g.addColorStop(1, 'rgba(255,40,60,0)');
    withAlpha(ctx, pulse, () => circle(ctx, L - 2, 0, 16, g));
    circle(ctx, L - 3, 0, 5, '#ff2d48', 2.5);
    circle(ctx, L - 4.5, -1.5, 1.8, C.white);
  },

  mount(ctx) {
    hub(ctx, 8);
  },
};
