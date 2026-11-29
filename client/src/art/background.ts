/**
 * Map backgrounds, drawn in screen space to fill the viewport. Layers scroll with the camera at
 * parallax 0.2 (far) and 0.5 (near); only clouds, the sun glow and a few small things animate.
 */
import type { MapTheme } from '@game/shared';
import { OUTLINE } from './palette';
import { circle, ellipse, line, paint, path, roundRect, withAlpha } from './draw';

type Ctx = CanvasRenderingContext2D;
/** The camera: `x, y` is the world point at the viewport's top-left corner; `zoom` is screen px per world unit. */
export interface Cam { x: number; y: number; zoom: number }
export interface TerrainStyle { dirt: string; dirtShade: string; grass: string; grassLight: string; hard: string; hardShade: string }

const SUNNY_SKY: Stops = [[0, '#2b6fd6'], [0.55, '#7cc6ff'], [1, '#e4f6ff']];
const SUNNY_MIST: Stops = [[0, 'rgba(255,255,255,0)'], [1, 'rgba(255,255,255,.75)']];
const KITCHEN_WALL: Stops = [[0, '#ffe2b8'], [0.5, '#ffd39b'], [1, '#f5b97a']];
const WINDOW_SKY: Stops = [[0, '#4a9be8'], [1, '#bfe6ff']];
const SUNSET_SKY: Stops = [[0, '#3b2c7e'], [0.32, '#a24a93'], [0.6, '#ff8a5c'], [0.82, '#ffc26b'], [1, '#ffe4a0']];
const SUNSET_HAZE: Stops = [[0, 'rgba(255,190,150,0)'], [1, 'rgba(255,190,150,.45)']];

const FAR = 0.2;
const NEAR = 0.5;

/** Screen offset of a layer: `cam` is the world point at the viewport's top-left. */
function offset(cam: Cam, factor: number): { x: number; y: number } {
  return { x: -cam.x * cam.zoom * factor, y: -cam.y * cam.zoom * factor };
}

/** Calls `draw(x0)` for each horizontal repeat of a `period`-wide tile that touches [0, w). */
function tiles(w: number, period: number, shift: number, draw: (x0: number) => void): void {
  let x0 = (((shift % period) + period) % period) - period;
  for (; x0 < w; x0 += period) draw(x0);
}

function vgrad(ctx: Ctx, y0: number, y1: number, stops: Stops): CanvasGradient {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  for (const [o, c] of stops) g.addColorStop(o, c);
  return g;
}

type Stops = readonly (readonly [number, string])[];
interface Band { canvas: OffscreenCanvas; w: number; h: number }
/** Bands per gradient, most recently used first; a few sizes each (viewport, minimap, preview…). */
const bands = new Map<Stops, Band[]>();
const BANDS_PER_STOPS = 4;

/** The cached band for `stops` at pw×ph device pixels, rendering it on a miss (LRU per stops). */
function bandFor(stops: Stops, pw: number, ph: number): Band | null {
  let list = bands.get(stops);
  if (!list) bands.set(stops, (list = []));
  const i = list.findIndex((b) => b.w === pw && b.h === ph);
  if (i >= 0) {
    const [hit] = list.splice(i, 1);
    list.unshift(hit!);
    return hit!;
  }
  const canvas = new OffscreenCanvas(pw, ph);
  const bctx = canvas.getContext('2d');
  if (!bctx) return null;
  bctx.fillStyle = vgrad(bctx as unknown as Ctx, 0, ph, stops);
  bctx.fillRect(0, 0, pw, ph);
  const band = { canvas, w: pw, h: ph };
  list.unshift(band);
  list.length = Math.min(list.length, BANDS_PER_STOPS);
  return band;
}

/**
 * Fills a rectangle with a vertical gradient. Each band is rendered once at device resolution and
 * then blitted 1:1, which is much cheaper than a viewport-sized gradient fill on software-rastered
 * canvases. Falls back to a plain gradient fill where OffscreenCanvas is missing.
 */
function vband(ctx: Ctx, stops: Stops, x: number, y: number, w: number, h: number): void {
  if (h <= 0 || w <= 0) return;
  const k = typeof OffscreenCanvas === 'undefined' ? 0 : Math.abs(ctx.getTransform().a);
  const band = k > 0 ? bandFor(stops, Math.ceil(w * k), Math.ceil(h * k)) : null;
  if (band) {
    ctx.drawImage(band.canvas, x, y, w, h);
  } else {
    ctx.fillStyle = vgrad(ctx, y, y + h, stops);
    ctx.fillRect(x, y, w, h);
  }
}

function sunGlow(ctx: Ctx, x: number, y: number, r: number, core: string, glowRgb: string, t: number): void {
  const pulse = 1 + 0.05 * Math.sin(t * 1.6);
  const g = ctx.createRadialGradient(x, y, 0, x, y, r * pulse);
  g.addColorStop(0, `rgba(${glowRgb},1)`);
  g.addColorStop(0.35, `rgba(${glowRgb},.85)`);
  g.addColorStop(1, `rgba(${glowRgb},0)`);
  circle(ctx, x, y, r * pulse, g);
  circle(ctx, x, y, r * 0.27, core);
}

/** A puffy cloud: the shade tone first, nudged down, then the base, so a hard shade shows below. */
function cloud(ctx: Ctx, x: number, y: number, s: number, base: string, shade: string): void {
  const blobs: [number, number, number, number][] = [
    [0, 0, 56, 18], [30, -14, 30, 20], [-12, -12, 22, 14], [52, 2, 22, 11],
  ];
  ctx.fillStyle = shade;
  ctx.beginPath();
  for (const [bx, by, rx, ry] of blobs) {
    ctx.moveTo(x + (bx + rx) * s, y + (by + 5) * s);
    ctx.ellipse(x + bx * s, y + (by + 5) * s, rx * s, ry * s, 0, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.fillStyle = base;
  ctx.beginPath();
  for (const [bx, by, rx, ry] of blobs) {
    ctx.moveTo(x + (bx + rx) * s, y + by * s);
    ctx.ellipse(x + bx * s, y + by * s, rx * s, ry * s, 0, 0, Math.PI * 2);
  }
  ctx.fill();
}

// ---------- Sunny: the art sample's sky ----------

const FAR_ISLANDS = path(
  'M40 176 h86 l-12 14 l-14 22 l-10 -10 l-12 16 l-10 -18 l-14 8 l-6 -18Z ' +
    'M540 196 h70 l-10 12 l-10 18 l-10 -8 l-10 14 l-10 -16 l-10 4Z ' +
    'M300 160 h50 l-8 10 l-8 14 l-8 -6 l-8 10 l-8 -12 l-6 2Z',
);
const FAR_ISLAND_GRASS = path('M40 176 h86 v6 h-86z M540 196 h70 v6 h-70z M300 160 h50 v5 h-50z');
const FAR_TOWER = path('M572 196 v-26 h10 v26z M570 170 l7 -10 l7 10z');

function sunny(ctx: Ctx, cam: Cam, w: number, h: number, t: number): void {
  const u = h / 400;
  vband(ctx, SUNNY_SKY, 0, 0, w, h);
  const far = offset(cam, FAR);
  const near = offset(cam, NEAR);
  sunGlow(ctx, w * 0.8 + far.x * 0.15, 72 * u, 90 * u, '#fffbe6', '255,242,168', t);

  tiles(w, 760 * u, far.x + t * 6 * u, (x0) => {
    cloud(ctx, x0 + 90 * u, 70 * u + far.y, u, '#ffffff', '#cfe4f7');
    cloud(ctx, x0 + 420 * u, 44 * u + far.y, 0.75 * u, '#ffffff', '#cfe4f7');
    cloud(ctx, x0 + 640 * u, 120 * u + far.y, 0.55 * u, '#ffffff', '#cfe4f7');
  });

  tiles(w, 700 * u, far.x, (x0) => {
    ctx.save();
    ctx.translate(x0, far.y);
    ctx.scale(u, u);
    withAlpha(ctx, 0.75, () => {
      paint(ctx, FAR_ISLANDS(), '#7aa7d8', 0);
      paint(ctx, FAR_ISLAND_GRASS(), '#a6d39a', 0);
      paint(ctx, FAR_TOWER(), '#6e93c4', 0);
    });
    ctx.restore();
  });
  const mistTop = 180 * u + far.y;
  vband(ctx, SUNNY_MIST, 0, mistTop, w, 90 * u);
  ctx.fillStyle = 'rgba(255,255,255,.75)';
  ctx.fillRect(0, mistTop + 90 * u, w, Math.max(0, h - mistTop - 90 * u));

  tiles(w, 980 * u, near.x + t * 14 * u, (x0) => {
    cloud(ctx, x0 + 120 * u, 300 * u + near.y, 1.3 * u, '#ffffff', '#d8ebfa');
    cloud(ctx, x0 + 640 * u, 345 * u + near.y, 1.1 * u, '#ffffff', '#d8ebfa');
  });
}

// ---------- Kitchen: warm wall, tiles, window, shelf ----------

const CURTAIN_L = path('M0 0 h34 C30 40 34 80 22 120 C14 124 6 124 0 120Z');
const CURTAIN_R = path('M120 0 h-34 C90 40 86 80 98 120 C106 124 114 124 120 120Z');
const JAR = path('M-10 -26 h20 v4 C14 -20 16 -16 16 -10 V-2 C16 1 14 2 11 2 H-11 C-14 2 -16 1 -16 -2 V-10 C-16 -16 -14 -20 -10 -22Z');
const LADLE = path('M0 0 V54 M0 54 C-10 54 -12 66 0 68 C12 66 10 54 0 54');
const SPATULA = path('M0 0 V44 M-7 44 h14 v22 C7 70 -7 70 -7 66Z');
const PAN = path('M0 0 V30 M-22 44 C-22 30 22 30 22 44 C22 58 -22 58 -22 44Z');

function kitchen(ctx: Ctx, cam: Cam, w: number, h: number, t: number): void {
  const u = h / 400;
  vband(ctx, KITCHEN_WALL, 0, 0, w, h);
  const far = offset(cam, FAR);
  const near = offset(cam, NEAR);

  // Wallpaper stripes.
  ctx.fillStyle = 'rgba(255,255,255,.22)';
  tiles(w, 36 * u, far.x, (x0) => ctx.fillRect(x0, 0, 14 * u, h));

  // Tiled backsplash on the lower wall.
  const tileTop = 210 * u + far.y;
  const ts = 30 * u;
  ctx.fillStyle = '#bfe8e0';
  ctx.fillRect(0, tileTop, w, h - tileTop);
  ctx.beginPath();
  tiles(w, ts, far.x, (x0) => {
    ctx.moveTo(x0, tileTop);
    ctx.lineTo(x0, h);
  });
  for (let y = tileTop; y < h; y += ts) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  line(ctx, null, '#8fcbbf', 2 * u);
  ctx.fillStyle = 'rgba(255,255,255,.35)';
  tiles(w, ts * 4, far.x, (x0) => {
    for (let y = tileTop + 4 * u; y < h; y += ts * 2) ctx.fillRect(x0 + 4 * u, y, 8 * u, 3 * u);
  });
  ctx.fillStyle = '#e9a86a';
  ctx.fillRect(0, tileTop - 8 * u, w, 8 * u);
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(0, tileTop - 1 * u, w, 2 * u);

  tiles(w, 900 * u, far.x, (x0) => {
    ctx.save();
    ctx.translate(x0 + 120 * u, 40 * u + far.y);
    ctx.scale(u, u);
    // Window with a sky view.
    roundRect(ctx, -10, -10, 140, 140, 8, '#fffaf0', 4);
    vband(ctx, WINDOW_SKY, 0, 0, 120, 120);
    cloud(ctx, 40, 40, 0.45, '#ffffff', '#cfe4f7');
    cloud(ctx, 96, 78, 0.3, '#ffffff', '#cfe4f7');
    ctx.fillStyle = '#fffaf0';
    ctx.fillRect(57, 0, 6, 120);
    ctx.fillRect(0, 57, 120, 6);
    ctx.beginPath();
    ctx.rect(0, 0, 120, 120);
    line(ctx, null, OUTLINE, 3);
    paint(ctx, CURTAIN_L(), '#ff6f7f', 3);
    paint(ctx, CURTAIN_R(), '#ff6f7f', 3);
    ctx.fillStyle = '#ffffff';
    for (const [cx, cy] of [[10, 20], [20, 50], [8, 80], [16, 104], [110, 20], [100, 50], [112, 80], [104, 104]]) {
      circle(ctx, cx!, cy!, 3, '#ffd0d6');
    }
    roundRect(ctx, -16, 126, 152, 12, 4, '#fffaf0', 3);
    // Potted plant on the sill.
    roundRect(ctx, 86, 104, 22, 22, 3, '#e07a4a', 2.5);
    ellipse(ctx, 92, 96, 6, 12, '#4fbf3c', 2.5, -0.3);
    ellipse(ctx, 102, 94, 6, 13, '#4fbf3c', 2.5, 0.3);
    ctx.restore();

    // Shelf with jars.
    ctx.save();
    ctx.translate(x0 + 470 * u, 120 * u + far.y);
    ctx.scale(u, u);
    roundRect(ctx, -20, 0, 210, 10, 3, '#c48543', 3);
    const jars: [number, string, string][] = [[10, '#ffcf3a', '#ff4d5e'], [60, '#ff9fb8', '#3ea8ff'], [110, '#9be37a', '#b05cff'], [160, '#ffd9a8', '#ff9d2e']];
    for (const [jx, fill, lid] of jars) {
      ctx.save();
      ctx.translate(jx, -2);
      withAlpha(ctx, 0.9, () => paint(ctx, JAR(), '#e8f6ff', 2.5));
      roundRect(ctx, -13, -12, 26, 12, 3, fill, 0);
      roundRect(ctx, -12, -32, 24, 8, 3, lid, 2.5);
      ctx.fillStyle = 'rgba(255,255,255,.8)';
      ctx.fillRect(-12, -18, 3, 12);
      ctx.restore();
    }
    ctx.restore();

    // Wall clock with a swinging fish pendulum.
    ctx.save();
    ctx.translate(x0 + 760 * u, 80 * u + far.y);
    ctx.scale(u, u);
    ctx.save();
    ctx.rotate(Math.sin(t * 2.2) * 0.25);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 62);
    line(ctx, null, OUTLINE, 3);
    ellipse(ctx, 0, 66, 7, 9, '#ffcf3a', 2.5);
    ctx.restore();
    circle(ctx, 0, 0, 26, '#3ea8ff', 3.5);
    circle(ctx, 0, 0, 20, '#fffaf0', 2);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -14);
    ctx.moveTo(0, 0);
    ctx.lineTo(10, 4);
    ctx.lineCap = 'round';
    line(ctx, null, OUTLINE, 2.5);
    circle(ctx, 0, 0, 2.5, '#ff4d5e');
    ctx.restore();
  });

  // Near layer: utensils hanging from a rail, swaying a touch.
  const railY = 18 * u + near.y;
  ctx.fillStyle = '#8e99ad';
  ctx.fillRect(0, railY - 3 * u, w, 6 * u);
  tiles(w, 520 * u, near.x, (x0) => {
    const tools: [number, () => Path2D, string][] = [[60, LADLE, '#c9d2e0'], [150, SPATULA, '#ff9d2e'], [260, PAN, '#5a5f6e'], [380, LADLE, '#ff7ab0']];
    tools.forEach(([tx, shape, fill], i) => {
      ctx.save();
      ctx.translate(x0 + tx * u, railY);
      ctx.scale(u * 1.3, u * 1.3);
      ctx.rotate(Math.sin(t * 1.3 + i) * 0.04);
      ctx.lineCap = 'round';
      line(ctx, shape(), OUTLINE, 6);
      paint(ctx, shape(), fill, 0);
      line(ctx, shape(), fill, 3);
      circle(ctx, 0, 0, 4, '#c9d2e0', 2);
      ctx.restore();
    });
  });
}

// ---------- Garden: sunset, far trees and a fence line ----------

const TREES = path(
  'M0 120 C-10 120 -14 100 -4 92 C-14 80 -4 60 10 64 C14 48 36 46 42 62 C58 58 66 76 58 88 C68 98 62 120 50 120Z ' +
    'M150 120 C138 118 136 96 148 90 C142 70 166 58 176 72 C190 60 208 74 200 90 C212 100 206 120 194 120Z ' +
    'M260 120 C246 120 244 90 258 84 C254 60 286 44 300 64 C320 56 334 80 322 94 C334 104 326 120 312 120Z',
);
const TRUNKS = path('M22 120 v22 h8 v-22z M170 120 v22 h8 v-22z M286 120 v22 h8 v-22z');
const BUSHES = path(
  'M0 60 C0 30 30 20 46 34 C58 12 96 14 104 36 C124 26 150 40 146 60Z ' +
    'M220 60 C214 40 240 28 256 40 C270 24 300 32 300 60Z',
);

function picketRow(ctx: Ctx, w: number, shift: number, y: number, u: number, fill: string): void {
  const pw = 14 * u;
  const gap = 8 * u;
  ctx.fillStyle = fill;
  ctx.fillRect(0, y + 14 * u, w, 6 * u);
  ctx.fillRect(0, y + 34 * u, w, 6 * u);
  ctx.beginPath();
  tiles(w, pw + gap, shift, (x0) => {
    ctx.moveTo(x0, y + 6 * u);
    ctx.lineTo(x0 + pw / 2, y);
    ctx.lineTo(x0 + pw, y + 6 * u);
    ctx.lineTo(x0 + pw, y + 60 * u);
    ctx.lineTo(x0, y + 60 * u);
    ctx.closePath();
  });
  ctx.fill();
}

function garden(ctx: Ctx, cam: Cam, w: number, h: number, t: number): void {
  const u = h / 400;
  vband(ctx, SUNSET_SKY, 0, 0, w, h);
  const far = offset(cam, FAR);
  const near = offset(cam, NEAR);
  sunGlow(ctx, w * 0.32 + far.x * 0.15, 250 * u + far.y * 0.5, 130 * u, '#fff4c0', '255,210,120', t);

  tiles(w, 820 * u, far.x + t * 5 * u, (x0) => {
    cloud(ctx, x0 + 110 * u, 80 * u + far.y, 0.9 * u, '#ffb6c8', '#d9789c');
    cloud(ctx, x0 + 480 * u, 50 * u + far.y, 0.7 * u, '#ffc6b0', '#e08a86');
    cloud(ctx, x0 + 690 * u, 140 * u + far.y, 0.5 * u, '#ffd0a8', '#e89878');
  });

  // Far tree line and fence.
  const treeY = 200 * u + far.y;
  tiles(w, 360 * u, far.x, (x0) => {
    ctx.save();
    ctx.translate(x0, treeY);
    ctx.scale(u, u);
    paint(ctx, TRUNKS(), '#6a3d6e', 0);
    paint(ctx, TREES(), '#7d4a8a', 0);
    ctx.restore();
  });
  ctx.fillStyle = '#6a3d6e';
  ctx.fillRect(0, treeY + 140 * u, w, h);
  picketRow(ctx, w, far.x, treeY + 96 * u, u, '#b97a94');
  ctx.fillStyle = '#8f5a86';
  ctx.fillRect(0, treeY + 152 * u, w, h);

  vband(ctx, SUNSET_HAZE, 0, treeY + 60 * u, w, 110 * u);

  // Near bushes and fireflies.
  const bushY = 310 * u + near.y;
  tiles(w, 520 * u, near.x, (x0) => {
    ctx.save();
    ctx.translate(x0, bushY);
    ctx.scale(u * 1.4, u * 1.4);
    paint(ctx, BUSHES(), '#5a3270', 0);
    ctx.restore();
  });
  ctx.fillStyle = '#5a3270';
  ctx.fillRect(0, bushY + 84 * u, w, h);
  tiles(w, 400 * u, near.x, (x0) => {
    for (let i = 0; i < 4; i++) {
      const a = 0.5 + 0.5 * Math.sin(t * 2.5 + i * 1.7);
      const fx = x0 + (60 + i * 90) * u + Math.sin(t * 0.7 + i) * 10 * u;
      const fy = bushY - (10 + 24 * (i % 2)) * u + Math.cos(t * 0.9 + i) * 6 * u;
      withAlpha(ctx, a, () => {
        circle(ctx, fx, fy, 5 * u, 'rgba(255,240,150,.35)');
        circle(ctx, fx, fy, 2 * u, '#fff7b0');
      });
    }
  });
}

const PAINTERS: Record<MapTheme, (ctx: Ctx, cam: Cam, w: number, h: number, t: number) => void> = { sunny, kitchen, garden };

export function drawBackground(ctx: Ctx, theme: MapTheme, cam: Cam, w: number, h: number, t: number): void {
  ctx.save();
  ctx.lineJoin = 'round';
  PAINTERS[theme](ctx, cam, w, h, t);
  ctx.restore();
}

const TERRAIN: Record<MapTheme, TerrainStyle> = {
  // Island dirt and grass, stone for hard rock.
  sunny: { dirt: '#b8743f', dirtShade: '#8b5129', grass: '#4fbf3c', grassLight: '#8ff06a', hard: '#a69b91', hardShade: '#7d736b' },
  // Butcher-block counter with a mint laminate top; appliances in white enamel over steel.
  kitchen: { dirt: '#d9a066', dirtShade: '#a8713e', grass: '#6fd0c0', grassLight: '#b8f2e8', hard: '#e8eef5', hardShade: '#9aa8ba' },
  // Rich garden loam and lawn; the fence is painted wood.
  garden: { dirt: '#9b6235', dirtShade: '#6e4122', grass: '#5cc443', grassLight: '#a6f07a', hard: '#f3e9d8', hardShade: '#c4ae8c' },
};

export function terrainStyle(theme: MapTheme): TerrainStyle {
  return TERRAIN[theme];
}
