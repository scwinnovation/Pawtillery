/**
 * The terrain, drawn once at world resolution (1 px per terrain cell) to offscreen canvases and
 * then carved like the shared mask: `destination-out` removes exactly the cells
 * `Terrain.apply` empties, so what players see is what shots hit. Hard material lives on its own
 * canvas, which is never carved (craters only remove dirt).
 *
 * Everything is painted inside each polygon's clip, so the opaque pixels match the rasterized
 * mask (up to anti-aliasing at the edges).
 */
import type { MapDef, MapPolygon, TerrainChange } from '@game/shared';
import { OUTLINE, type ArtKit, type TerrainStyle } from '../art';
import type { Camera } from './camera';

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];
type ColumnChange = Extract<TerrainChange, { kind: 'column' }>;

/** Height of the darker strata band along the underside. */
const DIRT_BAND = 18;
const HARD_BAND = 10;
/** Edges steeper than this (|dy| / |dx|) are cliffs: no grass. */
const GRASS_MAX_SLOPE = 1.5;
/** Ink outline inside each polygon (half the stroke is clipped away). */
const OUTLINE_W = 6;
/** Scorch band around a crater: from r − SCORCH_IN to r + SCORCH_OUT, this colour fading out. */
const SCORCH_IN = 2;
const SCORCH_OUT = 12;
const SCORCH = 'rgba(43, 26, 16, 0.55)';
const SCORCH_CLEAR = 'rgba(43, 26, 16, 0)';

/** The cells a column change empties: x0..x0+w-1, y0..y0+h-1 (as `Terrain.apply` clips them). */
export function columnRect(c: ColumnChange, width: number, height: number): { x: number; y: number; w: number; h: number } {
  const x0 = Math.max(0, Math.floor(c.x - c.halfWidth));
  const x1 = Math.min(width - 1, Math.floor(c.x + c.halfWidth));
  const y0 = Math.max(0, Math.floor(c.fromY));
  const y1 = Math.min(height, c.toY);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0 + 1), h: Math.max(0, y1 - y0) };
}

/** Even-odd point-in-polygon. */
function inside(points: Pt[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i]!;
    const [xj, yj] = points[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * The polygon's upward-facing edges (sky above, ground below, not steeper than a cliff), joined
 * into polylines in outline order. Grass grows along these.
 */
export function topEdgeRuns(points: Pt[]): Pt[][] {
  const n = points.length;
  const isTop = (i: number): boolean => {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[(i + 1) % n]!;
    const dx = bx - ax;
    const dy = by - ay;
    if (dx === 0 || Math.abs(dy) > GRASS_MAX_SLOPE * Math.abs(dx)) return false;
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    return !inside(points, mx, my - 1.5) && inside(points, mx, my + 1.5);
  };
  const tops = Array.from({ length: n }, (_, i) => isTop(i));
  // Start just after a non-top edge so a run that wraps past the first point stays whole.
  const start = tops.indexOf(false);
  if (start < 0) return n > 0 ? [[...points, points[0]!]] : [];
  const runs: Pt[][] = [];
  let run: Pt[] | null = null;
  for (let k = 1; k <= n; k++) {
    const i = (start + k) % n;
    if (tops[i]) {
      run ??= [points[i]!];
      run.push(points[(i + 1) % n]!);
    } else if (run) {
      runs.push(run);
      run = null;
    }
  }
  if (run) runs.push(run);
  return runs;
}

function trace(c: Ctx, points: Pt[]): void {
  c.beginPath();
  c.moveTo(points[0]![0], points[0]![1]);
  for (let i = 1; i < points.length; i++) c.lineTo(points[i]![0], points[i]![1]);
  c.closePath();
}

function traceRuns(c: Ctx, runs: Pt[][], dy = 0): void {
  c.beginPath();
  for (const run of runs) {
    c.moveTo(run[0]![0], run[0]![1] + dy);
    for (let i = 1; i < run.length; i++) c.lineTo(run[i]![0], run[i]![1] + dy);
  }
}

function bounds(points: Pt[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1 };
}

/** Deterministic noise for pebbles and strata wobble (same picture on every client). */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x1_0000_0000;
  };
}

/** Paints inside `points` (clip): `body` then the ink outline. */
function clipped(c: Ctx, points: Pt[], body: () => void): void {
  c.save();
  trace(c, points);
  c.clip('evenodd');
  body();
  trace(c, points);
  c.strokeStyle = OUTLINE;
  c.lineWidth = OUTLINE_W;
  c.lineJoin = 'round';
  c.stroke();
  c.restore();
}

function paintDirt(c: Ctx, poly: MapPolygon, s: TerrainStyle, rand: () => number): void {
  const pts = poly.points;
  const b = bounds(pts);
  const runs = topEdgeRuns(pts);
  clipped(c, pts, () => {
    // Shade everywhere, then the body shifted up: a darker band stays along the underside.
    c.fillStyle = s.dirtShade;
    c.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    c.save();
    c.translate(0, -DIRT_BAND);
    trace(c, pts);
    c.fillStyle = s.dirt;
    c.fill('evenodd');
    c.restore();

    // Strata: soft wavy lines.
    c.strokeStyle = s.dirtShade;
    c.globalAlpha = 0.35;
    c.lineWidth = 4;
    c.lineCap = 'round';
    for (let y = b.y0 + 70; y < b.y1 - DIRT_BAND; y += 64) {
      const phase = rand() * 6;
      c.beginPath();
      c.moveTo(b.x0, y);
      for (let x = b.x0; x <= b.x1 + 40; x += 40) c.lineTo(x, y + Math.sin(x / 90 + phase) * 6);
      c.stroke();
    }
    // Pebbles.
    c.globalAlpha = 0.45;
    c.fillStyle = s.dirtShade;
    const count = Math.round(((b.x1 - b.x0) * (b.y1 - b.y0)) / 6000);
    for (let i = 0; i < count; i++) {
      c.beginPath();
      c.ellipse(b.x0 + rand() * (b.x1 - b.x0), b.y0 + 24 + rand() * (b.y1 - b.y0), 3 + rand() * 4, 2 + rand() * 3, rand() * 3, 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 1;

    // Grass cap along the top edges (only the inner half of each stroke survives the clip).
    c.lineJoin = 'round';
    c.lineCap = 'round';
    traceRuns(c, runs);
    c.strokeStyle = 'rgba(42, 26, 16, 0.25)';
    c.lineWidth = 32;
    c.stroke();
    c.strokeStyle = s.grass;
    c.lineWidth = 26;
    c.stroke();
    // Scalloped lower edge of the turf.
    c.fillStyle = s.grass;
    for (const run of runs) {
      for (let i = 0; i + 1 < run.length; i++) {
        const [ax, ay] = run[i]!;
        const [bx, by] = run[i + 1]!;
        const len = Math.hypot(bx - ax, by - ay);
        for (let d = 8; d < len; d += 22) {
          const k = d / len;
          c.beginPath();
          c.arc(ax + (bx - ax) * k, ay + (by - ay) * k + 12, 6, 0, Math.PI * 2);
          c.fill();
        }
      }
    }
    traceRuns(c, runs);
    c.strokeStyle = s.grassLight;
    c.lineWidth = 12;
    c.stroke();
  });
}

function paintHard(c: Ctx, poly: MapPolygon, s: TerrainStyle): void {
  const pts = poly.points;
  const b = bounds(pts);
  const runs = topEdgeRuns(pts);
  clipped(c, pts, () => {
    c.fillStyle = s.hardShade;
    c.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    c.save();
    c.translate(HARD_BAND * 0.6, -HARD_BAND);
    trace(c, pts);
    c.fillStyle = s.hard;
    c.fill('evenodd');
    c.restore();
    traceRuns(c, runs);
    c.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    c.lineWidth = 14;
    c.lineJoin = 'round';
    c.stroke();
  });
}

interface Layer { canvas: HTMLCanvasElement; ctx: Ctx; x: number; y: number }

function makeLayer(x: number, y: number, w: number, h: number): Layer | null {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(w));
  canvas.height = Math.max(1, Math.ceil(h));
  const ctx = canvas.getContext('2d');
  return ctx ? { canvas, ctx, x, y } : null;
}

export class TerrainLayer {
  readonly width: number;
  readonly height: number;
  private readonly style: TerrainStyle;
  private readonly dirt: Layer | null;
  /** Cropped to the hard polygons' bounds; null when the map has none. */
  private readonly hard: Layer | null;

  constructor(map: MapDef, art: ArtKit) {
    this.width = map.width;
    this.height = map.height;
    this.style = art.terrainStyle(map.theme);
    const rand = rng(map.id.length * 7919 + map.polygons.length);

    this.dirt = makeLayer(0, 0, map.width, map.height);
    if (this.dirt) {
      for (const p of map.polygons) if (p.material === 'dirt') paintDirt(this.dirt.ctx, p, this.style, rand);
    }

    const hard = map.polygons.filter((p) => p.material === 'hard');
    if (hard.length) {
      const b = bounds(hard.flatMap((p) => p.points));
      const x = Math.max(0, Math.floor(b.x0) - 1);
      const y = Math.max(0, Math.floor(b.y0) - 1);
      this.hard = makeLayer(x, y, Math.ceil(b.x1) + 1 - x, Math.ceil(b.y1) + 1 - y);
      if (this.hard) {
        this.hard.ctx.translate(-x, -y);
        for (const p of hard) paintHard(this.hard.ctx, p, this.style);
      }
    } else {
      this.hard = null;
    }
  }

  /** Carves the dirt as `Terrain.apply` does, then inks a thin rim on what is left. */
  apply(change: TerrainChange): void {
    const c = this.dirt?.ctx;
    if (!c) return;
    const s = this.style;
    c.save();
    c.globalCompositeOperation = 'destination-out';
    if (change.kind === 'circle') {
      c.beginPath();
      c.arc(change.x, change.y, change.r, 0, Math.PI * 2);
      c.fill();
      // Strokes centred on the crater edge: only the half on the remaining dirt shows.
      c.globalCompositeOperation = 'source-atop';
      c.beginPath();
      c.arc(change.x, change.y, change.r, 0, Math.PI * 2);
      c.strokeStyle = s.dirtShade;
      c.lineWidth = 10;
      c.stroke();
      c.strokeStyle = OUTLINE;
      c.lineWidth = 4;
      c.stroke();
    } else {
      const r = columnRect(change, this.width, this.height);
      if (r.w > 0 && r.h > 0) {
        c.fillRect(r.x, r.y, r.w, r.h);
        c.globalCompositeOperation = 'source-atop';
        c.fillStyle = s.dirtShade;
        c.fillRect(r.x - 5, r.y, 5, r.h + 5);
        c.fillRect(r.x + r.w, r.y, 5, r.h + 5);
        c.fillRect(r.x - 5, r.y + r.h, r.w + 10, 5);
        c.fillStyle = OUTLINE;
        c.fillRect(r.x - 2, r.y, 2, r.h + 2);
        c.fillRect(r.x + r.w, r.y, 2, r.h + 2);
        c.fillRect(r.x - 2, r.y + r.h, r.w + 4, 2);
      }
    }
    c.restore();
  }

  /**
   * Scorches the ground around a crater: a dark band from r − 2 out to r + 12, fading to nothing.
   * Painted `source-atop` into the terrain bitmaps, so it lands only where terrain is, and it
   * stays for the rest of the match (the crater carved after it removes the inside).
   */
  scorch(x: number, y: number, r: number): void {
    for (const layer of [this.dirt, this.hard]) {
      const c = layer?.ctx;
      if (!c) continue;
      c.save();
      c.globalCompositeOperation = 'source-atop';
      const g = c.createRadialGradient(x, y, Math.max(0, r - SCORCH_IN), x, y, r + SCORCH_OUT);
      g.addColorStop(0, SCORCH);
      g.addColorStop(1, SCORCH_CLEAR);
      c.fillStyle = g;
      c.beginPath();
      c.arc(x, y, r + SCORCH_OUT, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
  }

  /**
   * Draws the visible part of the terrain. `ctx` is in screen space (CSS px; the caller applies
   * any device-pixel scale) and `cam` is the camera (world point at the screen centre).
   */
  draw(ctx: Ctx, cam: Camera, viewW: number, viewH: number): void {
    const z = cam.zoom;
    const left = cam.x - viewW / 2 / z;
    const top = cam.y - viewH / 2 / z;
    const right = left + viewW / z;
    const bottom = top + viewH / z;
    for (const layer of [this.dirt, this.hard]) {
      if (!layer) continue;
      const sx0 = Math.max(layer.x, Math.floor(left));
      const sy0 = Math.max(layer.y, Math.floor(top));
      const sx1 = Math.min(layer.x + layer.canvas.width, Math.ceil(right));
      const sy1 = Math.min(layer.y + layer.canvas.height, Math.ceil(bottom));
      if (sx1 <= sx0 || sy1 <= sy0) continue;
      ctx.drawImage(
        layer.canvas,
        sx0 - layer.x, sy0 - layer.y, sx1 - sx0, sy1 - sy0,
        (sx0 - left) * z, (sy0 - top) * z, (sx1 - sx0) * z, (sy1 - sy0) * z,
      );
    }
  }
}
