import { afterEach, describe, expect, test, vi } from 'vitest';
import { MAPS, MAT, Terrain, terrainFromMap, type TerrainChange } from '@game/shared';
import { art } from '../src/art';
import { TerrainLayer, columnRect, topEdgeRuns } from '../src/battle/terrain-layer';
import { mockContext } from './mock-canvas';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('columnRect', () => {
  test('covers exactly the cells a column change clears in the shared terrain', () => {
    const changes: Extract<TerrainChange, { kind: 'column' }>[] = [
      { kind: 'column', x: 100.4, halfWidth: 12, fromY: 20.7, toY: 80 },
      { kind: 'column', x: 3, halfWidth: 10, fromY: -5, toY: 40 }, // clipped at the left and top
      { kind: 'column', x: 196, halfWidth: 8, fromY: 150, toY: 200 }, // clipped at the right and bottom
    ];
    for (const change of changes) {
      const t = new Terrain(200, 200);
      t.cells.fill(MAT.Dirt);
      t.apply(change);
      const r = columnRect(change, 200, 200);
      for (let y = 0; y < 200; y++) {
        for (let x = 0; x < 200; x++) {
          const inRect = x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
          expect(t.get(x, y) === MAT.Empty, `cell ${x},${y}`).toBe(inRect);
        }
      }
    }
  });
});

describe('topEdgeRuns', () => {
  test('finds the upward-facing edges of a polygon, joined into runs', () => {
    // A peaked plateau: both slopes join into one run; walls and the underside are not tops.
    const poly: [number, number][] = [[0, 100], [40, 90], [80, 100], [80, 200], [0, 200]];
    expect(topEdgeRuns(poly)).toEqual([[[0, 100], [40, 90], [80, 100]]]);
    // Same shape, the other winding.
    expect(topEdgeRuns([...poly].reverse()).map((r) => r.length)).toEqual([3]);
  });

  test('cliffs steeper than the grass limit break a run', () => {
    const poly: [number, number][] = [[0, 100], [50, 100], [52, 160], [100, 160], [100, 300], [0, 300]];
    const runs = topEdgeRuns(poly);
    expect(runs).toHaveLength(2);
    expect(runs).toEqual(expect.arrayContaining([[[0, 100], [50, 100]], [[52, 160], [100, 160]]]));
  });

  test('every map has grass to stand on', () => {
    for (const map of Object.values(MAPS)) {
      const dirt = map.polygons.filter((p) => p.material === 'dirt');
      const runs = dirt.flatMap((p) => topEdgeRuns(p.points));
      expect(runs.length).toBeGreaterThan(0);
      // Each run's points really are on a surface of the rasterized mask (solid below, empty above).
      const t = terrainFromMap(map);
      for (const run of runs) {
        for (let i = 0; i + 1 < run.length; i++) {
          const mx = (run[i]![0] + run[i + 1]![0]) / 2;
          const my = (run[i]![1] + run[i + 1]![1]) / 2;
          // Solid below; above, only sky or a hard landmark standing on the ground.
          expect(t.isSolid(mx, my + 3), `${map.id} ${mx},${my}`).toBe(true);
          expect(t.get(mx, my - 3), `${map.id} ${mx},${my}`).not.toBe(MAT.Dirt);
        }
      }
    }
  });
});

describe('TerrainLayer', () => {
  test('paints every polygon, then carves circles and columns with destination-out', () => {
    const { ctx, calls, compositeOps } = mockContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    const layer = new TerrainLayer(MAPS['garden-fence'], art);
    expect(calls.filter((c) => c === 'clip').length).toBe(MAPS['garden-fence'].polygons.length);

    calls.length = 0;
    layer.apply({ kind: 'circle', x: 500, y: 600, r: 36 });
    expect(compositeOps).toContain('destination-out');
    expect(calls).toContain('arc');
    // Then the rim is inked only onto what is left (source-atop), and the mode is restored.
    expect(compositeOps.at(-1)).toBe('source-atop');
    expect(calls.filter((c) => c === 'save').length).toBe(calls.filter((c) => c === 'restore').length);

    calls.length = 0;
    compositeOps.length = 0;
    layer.apply({ kind: 'column', x: 500, halfWidth: 12, fromY: 600, toY: 700 });
    expect(compositeOps[0]).toBe('destination-out');
    expect(calls).toContain('fillRect');
  });

  test('scorch paints only where terrain is solid', () => {
    const { ctx, calls, compositeOps } = mockContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    const layer = new TerrainLayer(MAPS['garden-fence'], art);
    calls.length = 0;
    compositeOps.length = 0;
    layer.scorch(500, 600, 36);
    // source-atop keeps the paint on existing (solid) pixels only; nothing is drawn over sky.
    expect(compositeOps.length).toBeGreaterThan(0);
    expect(compositeOps.every((op) => op === 'source-atop')).toBe(true);
    expect(calls).toContain('createRadialGradient');
    expect(calls).toContain('fill');
    expect(calls.filter((c) => c === 'save').length).toBe(calls.filter((c) => c === 'restore').length);
  });

  test('draws only the visible part of the world', () => {
    const { ctx } = mockContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    const layer = new TerrainLayer(MAPS['sunny-isles'], art);
    const target = mockContext();
    // View 800×400 at zoom 2 centred on (1000, 500): world x 800..1200, y 400..600.
    layer.draw(target.ctx, { x: 1000, y: 500, zoom: 2 }, 800, 400);
    const blit = target.drawImages[0]!;
    expect(blit.slice(1)).toEqual([800, 400, 400, 200, 0, 0, 800, 400]);
    // Looking at sky only: nothing to draw.
    const sky = mockContext();
    layer.draw(sky.ctx, { x: 1000, y: -250, zoom: 2 }, 800, 100);
    expect(sky.drawImages).toHaveLength(0);
  });
});
