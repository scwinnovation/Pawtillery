import { describe, expect, test } from 'vitest';
import { MAT, Match, Terrain, VEHICLES, walkUnit, type UnitState, type MatchConfig } from '@game/shared';
import { MatchMirror } from '../src/battle/mirror';
import { SETTLE_MS, SNAP_UNITS, WalkPredictor } from '../src/battle/walk-predict';

const config: MatchConfig = {
  mapId: 'sunny-isles', seed: 4, mode: 'teamDeathmatch',
  players: [
    { playerId: 'p1', nickname: 'Mochi', team: 'A', vehicle: 'crate-tank', look: { coat: 'orange', scarf: 'red' }, items: [] },
    { playerId: 'p2', nickname: 'Tofu', team: 'B', vehicle: 'crate-tank', look: { coat: 'grey', scarf: 'blue' }, items: [] },
  ],
};

function setup() {
  const match = new Match(config, 0);
  const mirror = new MatchMirror(match.snapshot());
  const unit = mirror.units[0]!;
  const p = new WalkPredictor(mirror.terrain, VEHICLES[unit.vehicle].walkSpeed);
  p.begin(unit, 120);
  return { mirror, unit, p };
}

/** Where the engine's walkUnit puts the unit after `units` whole steps. */
function engineWalk(mirror: MatchMirror, unit: UnitState, dir: 1 | -1, units: number) {
  const c = { ...unit };
  walkUnit(c, mirror.terrain, dir, units);
  return { x: c.x, y: c.y };
}

describe('WalkPredictor', () => {
  test('walks at the vehicle speed along the surface, as the engine would', () => {
    const { mirror, unit, p } = setup();
    p.setDir(1, 0);
    for (let i = 0; i < 30; i++) p.step(1 / 60); // half a second at 60 units/s
    expect(p.moveLeft).toBe(120 - 30);
    expect({ x: p.unit!.x, y: p.unit!.y }).toEqual(engineWalk(mirror, unit, 1, 30));
    expect(p.unit!.facing).toBe(1);
    // It leaves the mirror's unit alone.
    expect(mirror.units[0]!.x).toBe(unit.x);
    p.setDir(0, 500);
    p.step(1);
    expect(p.moveLeft).toBe(90);
  });

  test('stops when the move gauge is empty', () => {
    const { mirror, unit, p } = setup();
    p.setDir(1, 0);
    p.step(5);
    expect(p.moveLeft).toBe(0);
    expect({ x: p.unit!.x, y: p.unit!.y }).toEqual(engineWalk(mirror, unit, 1, 120));
  });

  test('on the real map, walking left stops at the ledge (101 units on would be the void)', () => {
    const { mirror, unit, p } = setup();
    p.setDir(-1, 0);
    p.step(5);
    expect(p.moveLeft).toBe(20);
    expect({ x: p.unit!.x, y: p.unit!.y }).toEqual(engineWalk(mirror, unit, -1, 100));
  });

  test('a server position on the predicted path is kept; one off by more than 4 units snaps', () => {
    const { mirror, unit, p } = setup();
    expect(SNAP_UNITS).toBe(4);
    p.setDir(1, 0);
    p.step(0.5); // 30 units ahead
    // The server lags behind: after 12 units it was here.
    const at12 = engineWalk(mirror, unit, 1, 12);
    expect(p.onServer({ ...at12, moveLeft: 108 }, 100)).toBe(false);
    expect(p.moveLeft).toBe(90);
    // A small mismatch (3 units) is fine.
    expect(p.onServer({ x: at12.x + 3, y: at12.y, moveLeft: 108 }, 120)).toBe(false);
    // The server says the unit is somewhere else: take its word.
    expect(p.onServer({ x: at12.x + 20, y: at12.y, moveLeft: 108 }, 140)).toBe(true);
    expect({ x: p.unit!.x, y: p.unit!.y, moveLeft: p.moveLeft }).toEqual({ x: at12.x + 20, y: at12.y, moveLeft: 108 });
  });

  test('once stopped and the server has gone quiet, it asks to settle on the server position (once)', () => {
    const { p } = setup();
    p.setDir(1, 0);
    p.step(0.2);
    p.setDir(0, 1000);
    expect(p.shouldSettle(1000 + SETTLE_MS - 1)).toBe(false);
    p.onServer({ x: p.unit!.x, y: p.unit!.y, moveLeft: p.moveLeft }, 1100);
    expect(p.shouldSettle(1100 + SETTLE_MS - 1)).toBe(false);
    expect(p.shouldSettle(1100 + SETTLE_MS)).toBe(true);
    expect(p.shouldSettle(1100 + SETTLE_MS + 500)).toBe(false);
    // Not while walking.
    p.setDir(1, 2000);
    expect(p.shouldSettle(9000)).toBe(false);
  });

  test('never walks over a ledge: the server decides the fall', () => {
    // A 10-cell-wide shelf; nothing to the right.
    const t = new Terrain(40, 100);
    t.fillPolygon([[0, 50], [10, 50], [10, 100], [0, 100]], MAT.Dirt);
    const unit = { ...new MatchMirror(new Match(config, 0).snapshot()).units[0]!, x: 5, y: 50, facing: 1 as const };
    const p = new WalkPredictor(t, 60);
    p.begin(unit, 120);
    p.setDir(1, 0);
    p.step(1);
    expect(p.unit!.x).toBe(9);
    expect(p.unit!.y).toBe(50);
  });

  test('face turns the predicted unit; end forgets it', () => {
    const { p } = setup();
    p.face(-1);
    expect(p.unit!.facing).toBe(-1);
    p.end();
    expect(p.unit).toBeNull();
    p.setDir(1, 0);
    p.step(1);
    expect(p.unit).toBeNull();
  });
});
