import { expect, test } from 'vitest';
import { MAT, Terrain, type TerrainChange } from '../src/index';

test('fillPolygon rasterizes with even-odd scanlines', () => {
  const t = new Terrain(100, 100);
  t.fillPolygon([[10, 50], [90, 50], [90, 90], [10, 90]], MAT.Dirt);
  expect(t.get(50, 70)).toBe(MAT.Dirt);
  expect(t.get(50, 40)).toBe(MAT.Empty);
  expect(t.get(-5, 70)).toBe(MAT.Empty);
});
test('carveCircle removes dirt but not hard', () => {
  const t = new Terrain(100, 100);
  t.fillPolygon([[0, 50], [100, 50], [100, 100], [0, 100]], MAT.Dirt);
  t.fillPolygon([[48, 40], [52, 40], [52, 100], [48, 100]], MAT.Hard);
  const removed = t.carveCircle(50, 60, 10);
  expect(removed).toBeGreaterThan(200);
  expect(t.get(45, 60)).toBe(MAT.Empty);
  expect(t.get(50, 60)).toBe(MAT.Hard);
});
test('carveColumn stops at hard', () => {
  const t = new Terrain(100, 100);
  t.fillPolygon([[0, 50], [100, 50], [100, 100], [0, 100]], MAT.Dirt);
  t.fillPolygon([[0, 80], [100, 80], [100, 100], [0, 100]], MAT.Hard);
  expect(t.carveColumn(50, 3, 50)).toBe(80);
  expect(t.get(50, 70)).toBe(MAT.Empty);
  expect(t.get(50, 80)).toBe(MAT.Hard);
});
test('carveColumn reaches world bottom when no hard cell', () => {
  const t = new Terrain(100, 100);
  t.fillPolygon([[0, 50], [100, 50], [100, 100], [0, 100]], MAT.Dirt);
  expect(t.carveColumn(50, 3, 50)).toBe(100);
  expect(t.get(50, 99)).toBe(MAT.Empty);
  expect(t.get(60, 99)).toBe(MAT.Dirt);
});
test('carveColumn stops at maxY, and the change replays identically', () => {
  const base = new Terrain(100, 100);
  base.fillPolygon([[0, 50], [100, 50], [100, 100], [0, 100]], MAT.Dirt);
  const direct = base.clone();
  expect(direct.carveColumn(50, 3, 50, 70)).toBe(70);
  expect(direct.get(50, 69)).toBe(MAT.Empty);
  expect(direct.get(50, 70)).toBe(MAT.Dirt);
  // Hard above maxY still wins.
  const hard = base.clone();
  hard.fillPolygon([[0, 60], [100, 60], [100, 62], [0, 62]], MAT.Hard);
  expect(hard.carveColumn(50, 3, 50, 70)).toBe(60);
  const replay = base.clone();
  replay.apply({ kind: 'column', x: 50, halfWidth: 3, fromY: 50, toY: 70 });
  expect(replay.cells).toEqual(direct.cells);
});
test('surfaceBelow finds top of ground or null over void', () => {
  const t = new Terrain(100, 100);
  t.fillPolygon([[0, 60], [50, 60], [50, 100], [0, 100]], MAT.Dirt);
  expect(t.surfaceBelow(20, 0)).toBe(60);
  expect(t.surfaceBelow(80, 0)).toBeNull();
  expect(t.surfaceBelow(20, 70)).toBeNull();
});
test('apply replays changes identically to direct carving', () => {
  const base = new Terrain(100, 100);
  base.fillPolygon([[0, 50], [100, 50], [100, 100], [0, 100]], MAT.Dirt);
  base.fillPolygon([[0, 90], [100, 90], [100, 100], [0, 100]], MAT.Hard);
  const direct = base.clone();
  const replay = base.clone();
  direct.carveCircle(30, 60, 12);
  const stop = direct.carveColumn(70, 4, 50);
  const changes: TerrainChange[] = [
    { kind: 'circle', x: 30, y: 60, r: 12 },
    { kind: 'column', x: 70, halfWidth: 4, fromY: 50, toY: stop },
  ];
  changes.forEach((c) => replay.apply(c));
  expect(replay.cells).toEqual(direct.cells);
  expect(replay.cells).not.toEqual(base.cells);
});
