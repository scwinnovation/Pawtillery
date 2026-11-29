import { describe, expect, test } from 'vitest';
import { Terrain, MAT } from '../src/terrain';
import { walkUnit } from '../src/unit';
import { makeUnit } from './shot-helpers';

const GROUND = 100;

/** Small world: flat dirt from y=100 down, optionally edited by the test. */
function flat(w = 200, h = 200): Terrain {
  const t = new Terrain(w, h);
  t.fillPolygon([[0, GROUND], [w, GROUND], [w, h], [0, h]], MAT.Dirt);
  return t;
}

/** Fill column x from y down to the bottom with a material. */
function column(t: Terrain, x: number, fromY: number, m: 0 | 1 | 2 = MAT.Dirt) {
  for (let y = fromY; y < t.height; y++) t.cells[y * t.width + x] = m;
}

function unitAt(x: number, y: number, facing: 1 | -1 = 1) {
  return makeUnit('a', 'A', x, { x, y, facing });
}

describe('walkUnit', () => {
  test('walks on flat ground and turns to face direction', () => {
    const t = flat();
    const unit = unitAt(50, GROUND, -1);
    const r = walkUnit(unit, t, 1, 10);
    expect(r).toEqual({ moved: 10, fell: false });
    expect(unit.x).toBe(60);
    expect(unit.y).toBe(GROUND);
    expect(unit.facing).toBe(1);
    const r2 = walkUnit(unit, t, -1, 4);
    expect(r2).toEqual({ moved: 4, fell: false });
    expect(unit.x).toBe(56);
    expect(unit.facing).toBe(-1);
  });

  test('climbs a 45° slope', () => {
    const t = flat();
    for (let x = 60; x < 200; x++) column(t, x, GROUND - (x - 59));
    const unit = unitAt(50, GROUND);
    const r = walkUnit(unit, t, 1, 20);
    expect(r).toEqual({ moved: 20, fell: false });
    expect(unit.x).toBe(70);
    expect(unit.y).toBe(GROUND - 11);
  });

  test('climbs a 60° slope (alternating 1- and 2-row steps)', () => {
    const t = flat();
    const rise = (i: number) => Math.round(i * 1.73);
    for (let x = 60; x < 200; x++) column(t, x, GROUND - rise(x - 59));
    const unit = unitAt(50, GROUND);
    const r = walkUnit(unit, t, 1, 20);
    expect(r).toEqual({ moved: 20, fell: false });
    expect(unit.x).toBe(70);
    expect(unit.y).toBe(GROUND - rise(11));
  });

  test('a 70° wall (3-row steps) blocks', () => {
    const t = flat();
    for (let x = 60; x < 200; x++) column(t, x, GROUND - (x - 59) * 3);
    const unit = unitAt(55, GROUND);
    const r = walkUnit(unit, t, 1, 20);
    expect(r).toEqual({ moved: 4, fell: false });
    expect(unit.x).toBe(59);
    expect(unit.y).toBe(GROUND);
  });

  test('a sheer wall blocks', () => {
    const t = flat();
    for (let x = 70; x < 200; x++) column(t, x, GROUND - 80);
    const unit = unitAt(60, GROUND);
    expect(walkUnit(unit, t, 1, 30)).toEqual({ moved: 9, fell: false });
    expect(unit.x).toBe(69);
  });

  test('steps down any height', () => {
    const t = flat();
    for (let x = 0; x < 80; x++) column(t, x, 60);
    const unit = unitAt(70, 60);
    const r = walkUnit(unit, t, 1, 15);
    expect(r).toEqual({ moved: 15, fell: false });
    expect(unit.x).toBe(85);
    expect(unit.y).toBe(GROUND);
  });

  test('ceiling too low for the body blocks', () => {
    const t = flat();
    for (let x = 70; x < 80; x++) for (let y = 40; y < 60; y++) t.cells[y * t.width + x] = MAT.Dirt;
    const unit = unitAt(60, GROUND);
    expect(walkUnit(unit, t, 1, 30)).toEqual({ moved: 9, fell: false });
    expect(unit.x).toBe(69);
  });

  test('cannot pass through a hard fence', () => {
    const t = flat();
    for (let x = 90; x < 93; x++) column(t, x, 0, MAT.Hard);
    const unit = unitAt(80, GROUND);
    expect(walkUnit(unit, t, 1, 50)).toEqual({ moved: 9, fell: false });
    expect(unit.x).toBe(89);
    expect(unit.y).toBe(GROUND);
  });

  test('dir change with maxUnits 0 only turns', () => {
    const t = flat();
    const unit = unitAt(50, GROUND, 1);
    expect(walkUnit(unit, t, -1, 0)).toEqual({ moved: 0, fell: false });
    expect(unit.facing).toBe(-1);
    expect(unit.x).toBe(50);
    expect(unit.y).toBe(GROUND);
  });

  test('turns even when the first step is blocked', () => {
    const t = flat();
    column(t, 51, 0, MAT.Hard);
    const unit = unitAt(50, GROUND, -1);
    expect(walkUnit(unit, t, 1, 5)).toEqual({ moved: 0, fell: false });
    expect(unit.facing).toBe(1);
    expect(unit.x).toBe(50);
  });

  test('fractional maxUnits floors to whole steps', () => {
    const t = flat();
    const unit = unitAt(50, GROUND);
    expect(walkUnit(unit, t, 1, 3.9)).toEqual({ moved: 3, fell: false });
    expect(unit.x).toBe(53);
  });

  test('walking off a cliff over the void reports fell', () => {
    const t = new Terrain(200, 200);
    t.fillPolygon([[0, GROUND], [80, GROUND], [80, 200], [0, 200]], MAT.Dirt);
    const unit = unitAt(75, GROUND);
    const r = walkUnit(unit, t, 1, 10);
    expect(r).toEqual({ moved: 5, fell: true });
    expect(unit.x).toBe(80);
    expect(unit.y).toBe(t.height + 100);
  });

  test('world sides block like walls', () => {
    const t = flat();
    const left = unitAt(3, GROUND);
    expect(walkUnit(left, t, -1, 10)).toEqual({ moved: 3, fell: false });
    expect(left.x).toBe(0);
    const right = unitAt(197, GROUND);
    expect(walkUnit(right, t, 1, 10)).toEqual({ moved: 2, fell: false });
    expect(right.x).toBe(199);
  });

  test('dead units do not move', () => {
    const t = flat();
    const unit = unitAt(50, GROUND, -1);
    unit.alive = false;
    expect(walkUnit(unit, t, 1, 10)).toEqual({ moved: 0, fell: false });
    expect(unit.x).toBe(50);
    expect(unit.facing).toBe(-1);
  });
});
