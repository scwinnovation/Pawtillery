/**
 * Root Drill: a ribbed galvanized garden trough of soil on a muddy chassis, roots trailing from its
 * back, with a garden-trowel drill: an orange trowel handle driving a spinning steel blade.
 */
import { C, OUTLINE } from '../palette';
import { line, paint, path, roundRect } from '../draw';
import { BARREL_LEN, type VehicleArt } from './rig';
import { hub, rivets, rubberWheel } from './parts';

const TIN = { base: '#b9c6d3', shade: '#8796a8', light: '#eef4fa', rib: '#97a6b8' };
const SOIL = { base: '#7a4a2a', light: '#a86a3e', root: '#e8c590', rootShade: '#b88d55' };
const TROWEL = { handle: '#ff8a1e', handleShade: '#d4650e', handleLight: '#ffc27a', blade: '#d5dcea', bladeShade: '#9aa4b8', spine: '#f4f8ff' };

/** The trough, its rolled lip at the rim. */
const TROUGH = path('M-46 -61 L32 -61 L28 -30 C27 -28 26 -27 24 -27 L-38 -27 C-40 -27 -41 -28 -42 -30Z');
const TROUGH_SHADE = path('M14 -61 L32 -61 L28 -30 C27 -28 26 -27 24 -27 L10 -27Z');
const RIBS = path('M-44 -53 L31 -53 M-43 -45 L30 -45 M-42 -37 L29 -37');
const RIB_LIGHTS = path('M-44 -51 L31 -51 M-43 -43 L30 -43 M-42 -35 L29 -35');
const SOIL_LUMPS = path('M-48 -63 C-48 -68 -42 -70 -38 -66 C-36 -70 -30 -69 -30 -64Z M22 -63 C22 -68 28 -70 31 -66 C33 -69 38 -67 36 -63Z');
const ROOTS = path('M-42 -34 C-50 -34 -54 -30 -58 -32 C-61 -33 -62 -36 -60 -38 M-42 -40 C-48 -42 -52 -46 -56 -44');
const MUD = path('M-42 -24 h0.1 M-30 -21 h0.1 M-6 -23 h0.1 M12 -21 h0.1 M34 -24 h0.1');
// The trowel blade: rounded shoulders narrowing to a point at the muzzle.
const BLADE = path(`M19 -11 C28 -15 40 -10 ${BARREL_LEN} 0 C40 10 28 15 19 11Z`);
const BLADE_SPINE = path(`M20 0 L${BARREL_LEN - 3} 0`);
const HANDLE = path('M-8 -9 C-8 -12 -5 -12 0 -11 L16 -9 L16 9 L0 11 C-5 12 -8 12 -8 9Z');
const HANDLE_GRIPS = path('M3 -10 v20 M8 -9.5 v19');

export const rootDrill: VehicleArt = {
  seat: { x: -12, y: 0 },

  body(ctx) {
    rubberWheel(ctx, -32, -9, 9);
    rubberWheel(ctx, -4, -9, 9);
    rubberWheel(ctx, 24, -9, 9);
    // Muddy chassis.
    roundRect(ctx, -50, -30, 98, 13, 5, '#5a5048', 3);
    ctx.fillStyle = '#463d36';
    ctx.fillRect(-47, -23, 92, 4);
    ctx.lineCap = 'round';
    line(ctx, MUD(), SOIL.light, 4);
    // Roots trailing from the back of the trough.
    line(ctx, ROOTS(), OUTLINE, 4.5);
    line(ctx, ROOTS(), SOIL.root, 2.2);
    // The galvanized trough with its ribs, soil heaped at both ends.
    paint(ctx, SOIL_LUMPS(), SOIL.base, 2.5);
    const trough = TROUGH();
    paint(ctx, trough, TIN.base, 0);
    paint(ctx, TROUGH_SHADE(), TIN.shade, 0);
    line(ctx, RIB_LIGHTS(), TIN.light, 1.6);
    line(ctx, RIBS(), TIN.rib, 2);
    ctx.fillStyle = TIN.light;
    ctx.fillRect(-40, -58, 4, 27);
    paint(ctx, trough, null, 3);
    roundRect(ctx, -49, -65, 84, 7, 3.5, TIN.light, 3);
    ctx.fillStyle = TIN.rib;
    ctx.fillRect(-46, -60.5, 78, 1.5);
    rivets(ctx, [-36, 20], -56, 1.8, '#e6ecf2');
  },

  barrel(ctx, pose) {
    const L = BARREL_LEN;
    // The trowel handle with its finger grips.
    const handle = HANDLE();
    paint(ctx, handle, TROWEL.handle, 0);
    ctx.fillStyle = TROWEL.handleShade;
    ctx.fillRect(-6, 3, 22, 7);
    ctx.fillStyle = TROWEL.handleLight;
    ctx.fillRect(-4, -8, 18, 2.5);
    ctx.lineCap = 'round';
    line(ctx, HANDLE_GRIPS(), TROWEL.handleShade, 1.6);
    paint(ctx, handle, null, 3);
    // The blade, with twist lines that scroll to suggest spin.
    const blade = BLADE();
    paint(ctx, blade, TROWEL.blade, 0);
    ctx.save();
    ctx.clip(blade);
    ctx.fillStyle = TROWEL.bladeShade;
    ctx.fillRect(18, 3, 34, 12);
    const phase = (pose.t * 30) % 8;
    ctx.beginPath();
    for (let x = 14 + phase; x < L + 8; x += 8) {
      ctx.moveTo(x, -12);
      ctx.lineTo(x + 6, 12);
    }
    line(ctx, null, '#6b768a', 2);
    line(ctx, BLADE_SPINE(), TROWEL.spine, 2);
    ctx.restore();
    paint(ctx, blade, null, 3);
    // The steel ferrule joining handle and blade.
    roundRect(ctx, 14, -12, 7, 24, 2, C.steel, 2.5);
    ctx.fillStyle = '#7a8091';
    ctx.fillRect(15.5, -10, 2, 20);
  },

  mount(ctx) {
    hub(ctx, 8, TROWEL.handleShade);
  },
};
