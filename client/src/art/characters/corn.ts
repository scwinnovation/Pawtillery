/** Corn: a cob with kernel rows, husk leaves peeling down its sides and a tuft of silk on top. */
import { OUTLINE } from '../palette';
import { ellipse, line, paint, path, withAlpha } from '../draw';
import { cel, part, type CharacterDesign } from './rig';

const CORN = {
  base: '#ffd23a', shade: '#e9a514', light: '#fff3a6', kernel: '#dc9c14',
  husk: '#7cc443', huskShade: '#4f9a2e', huskLight: '#b5e57d', silk: '#f0c46a',
};
const DEG = Math.PI / 180;

const COB = path(
  'M0 -132.7 C14.2 -132.7 22.1 -120.1 22.9 -102.7 C23.7 -79 23.7 -55.3 22.9 -31.6 L-22.9 -31.6 ' +
  'C-23.7 -55.3 -23.7 -79 -22.9 -102.7 C-22.1 -120.1 -14.2 -132.7 0 -132.7Z',
);
const HUSK_L = path('M-26.9 -31.6 C-33.2 -55.3 -36.3 -79 -42.7 -101.1 C-31.6 -88.5 -22.1 -69.5 -12.6 -31.6Z');
const HUSK_R = path('M26.9 -31.6 C33.2 -55.3 36.3 -79 42.7 -101.1 C31.6 -88.5 22.1 -69.5 12.6 -31.6Z');
const HUSK_VEINS = path('M-22.1 -36.3 C-26.9 -56.9 -30 -75.8 -36.3 -91.6 M22.1 -36.3 C26.9 -56.9 30 -75.8 36.3 -91.6');
/** Kernel grid: rows bowed a little toward the viewer, columns straight. */
const KERNEL_LINES = path(
  Array.from({ length: 14 }, (_, i) => `M-28 ${-126 + i * 7} Q0 ${-123.6 + i * 7} 28 ${-126 + i * 7}`).join(' ') +
  Array.from({ length: 7 }, (_, i) => ` M${-19 + i * 7} -134 L${-19 + i * 7} -32`).join(''),
);
/** One highlight per kernel, as one path so the grid is a single fill. */
const KERNEL_SHINE = path(
  Array.from({ length: 14 * 8 }, (_, n) => {
    const x = -22.5 + (n % 8) * 7;
    const y = -122.5 + Math.floor(n / 8) * 7;
    return `M${x + 1.5} ${y} a1.5 1.1 0 1 0 -3 0 a1.5 1.1 0 1 0 3 0`;
  }).join(' '),
);
// Silk, base at the origin; drawn as a 5-unit ink stroke under a 2.6-unit silk stroke.
const SILK_AT = { x: 0, y: -131.1 };
const SILK_INK = 5;
const SILK = path(
  'M0 0.8 C-3.2 -5.5 -7.9 -7.9 -11.9 -6.3 M0 0.8 C0 -6.3 2.4 -11.1 6.3 -13.4 M0 0.8 C3.2 -3.9 7.9 -4.7 11.9 -1.6 ' +
  'M0 0.8 C-1.6 -6.3 -4.7 -11.1 -3.2 -15',
);

export const corn: CharacterDesign = {
  figure(ctx) {
    const p = COB();
    cel(ctx, p, CORN.base, CORN.shade, -5.5, -2.4);
    ctx.save();
    ctx.clip(p);
    withAlpha(ctx, 0.55, () => line(ctx, KERNEL_LINES(), CORN.kernel, 1.2));
    withAlpha(ctx, 0.7, () => paint(ctx, KERNEL_SHINE(), CORN.light, 0));
    ctx.restore();
    ellipse(ctx, -12.6, -118.5, 4, 7.1, CORN.light, 0, 20 * DEG);
    paint(ctx, p, null, 3);
    // Husk leaves peeling down the sides.
    husk(ctx, HUSK_L());
    husk(ctx, HUSK_R());
    ctx.lineCap = 'round';
    line(ctx, HUSK_VEINS(), CORN.huskLight, 1.8);
  },
  topper: {
    at: SILK_AT,
    draw(ctx) {
      line(ctx, SILK(), OUTLINE, SILK_INK);
      line(ctx, SILK(), CORN.silk, 2.6);
    },
  },
  face: { eyeL: { x: -10.3, y: -88.5 }, eyeR: { x: 12.3, y: -88.5 }, eyeRadius: 9.5, mouth: { x: 1.5, y: -75.5 }, iris: '#3ea8ff', blush: '#ff9a7a' },
  hands: { fill: CORN.base, light: CORN.light },
  parts: { body: [part(COB), part(HUSK_L), part(HUSK_R)], decorations: [part(SILK, SILK_AT, SILK_INK)] },
};

function husk(ctx: CanvasRenderingContext2D, h: Path2D): void {
  cel(ctx, h, CORN.husk, CORN.huskShade, -3.2, -1.6);
  paint(ctx, h, null, 2.8);
}
