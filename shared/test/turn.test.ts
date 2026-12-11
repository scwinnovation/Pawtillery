import { expect, test } from 'vitest';
import {
  MOVE_GAUGE, SS_MAX, SUDDEN_DEATH_TURN, START_DELAY_MAX, TIMEOUT_DELAY, TURN_MS,
  addSs, checkWinner, createRng, pickNextUnit, rollWind, turnDelay,
} from '../src/index';
import { makeUnit } from './shot-helpers';

test('turn constants match the spec', () => {
  expect({ TURN_MS, TIMEOUT_DELAY, SUDDEN_DEATH_TURN, MOVE_GAUGE, SS_MAX, START_DELAY_MAX })
    .toEqual({ TURN_MS: 20_000, TIMEOUT_DELAY: 900, SUDDEN_DEATH_TURN: 40, MOVE_GAUGE: 120, SS_MAX: 100, START_DELAY_MAX: 200 });
});

test('turnDelay formula', () => {
  expect(turnDelay({ shotDelay: 700, itemDelay: 300, movedUnits: 40, secondsUsed: 7.26 })).toBe(1113);
});

test('turnDelay rounds secondsUsed x 10 with Math.round', () => {
  const base = { shotDelay: 0, itemDelay: 0, movedUnits: 0 };
  expect(turnDelay({ ...base, secondsUsed: 0 })).toBe(0);
  expect(turnDelay({ ...base, secondsUsed: 0.04 })).toBe(0);  // 0.4 -> 0
  expect(turnDelay({ ...base, secondsUsed: 0.05 })).toBe(1);  // 0.5 -> 1 (Math.round)
  expect(turnDelay({ ...base, secondsUsed: 20 })).toBe(200);
});

test('pickNextUnit lowest delay, tie by lastTurnIndex, skips dead and forfeited', () => {
  const a = makeUnit('a', 'A', 0, { delay: 500, lastTurnIndex: 3 });
  const b = makeUnit('b', 'B', 0, { delay: 300, lastTurnIndex: 9 });
  const dead = makeUnit('dead', 'B', 0, { delay: 10, alive: false });
  const quit = makeUnit('quit', 'A', 0, { delay: 10, forfeited: true });
  expect(pickNextUnit([a, b, dead, quit])?.id).toBe('b');

  const t1 = makeUnit('t1', 'A', 0, { delay: 400, lastTurnIndex: 7 });
  const t2 = makeUnit('t2', 'B', 0, { delay: 400, lastTurnIndex: 2 });
  expect(pickNextUnit([t1, t2])?.id).toBe('t2');

  const s1 = makeUnit('s1', 'A', 0, { delay: 400, lastTurnIndex: 2 });
  const s2 = makeUnit('s2', 'B', 0, { delay: 400, lastTurnIndex: 2 });
  expect(pickNextUnit([s1, s2])?.id).toBe('s1');
});

test('pickNextUnit returns null when no unit can act', () => {
  expect(pickNextUnit([])).toBeNull();
  expect(pickNextUnit([makeUnit('d', 'A', 0, { alive: false }), makeUnit('f', 'B', 0, { forfeited: true })])).toBeNull();
});

test('rollWind ranges', () => {
  const rng = createRng(1234);
  let minAngle = Infinity, maxAngle = -Infinity, minStr = Infinity, maxStr = -Infinity;
  for (let i = 0; i < 2000; i++) {
    const w = rollWind(rng);
    expect(Number.isInteger(w.angleDeg) && Number.isInteger(w.strength)).toBe(true);
    minAngle = Math.min(minAngle, w.angleDeg);
    maxAngle = Math.max(maxAngle, w.angleDeg);
    minStr = Math.min(minStr, w.strength);
    maxStr = Math.max(maxStr, w.strength);
  }
  expect(minAngle).toBe(0);
  expect(maxAngle).toBe(359);
  expect(minStr).toBe(0);
  expect(maxStr).toBe(12);
});

test('addSs adds dealt/10 + taken/15 without rounding', () => {
  const unit = makeUnit('a', 'A', 0, { ss: 10 });
  addSs(unit, 25, 30); // 10 + 2.5 + 2 = 14.5
  expect(unit.ss).toBeCloseTo(14.5, 10);
});

test('addSs caps at SS_MAX', () => {
  const unit = makeUnit('a', 'A', 0, { ss: 95 });
  addSs(unit, 1000, 1000);
  expect(unit.ss).toBe(SS_MAX);
  expect(SS_MAX).toBe(100);
});

test('winner when one team left; draw when none left; no winner when both remain', () => {
  const a1 = makeUnit('a1', 'A', 0);
  const b1 = makeUnit('b1', 'B', 0);
  expect(checkWinner([a1, b1])).toEqual({ over: false });

  const b1Dead = makeUnit('b1d', 'B', 0, { alive: false });
  expect(checkWinner([a1, b1Dead])).toEqual({ over: true, winner: 'A' });

  const a1Quit = makeUnit('a1q', 'A', 0, { forfeited: true });
  expect(checkWinner([a1Quit, b1])).toEqual({ over: true, winner: 'B' });

  expect(checkWinner([makeUnit('a2', 'A', 0, { alive: false }), makeUnit('b2', 'B', 0, { forfeited: true })]))
    .toEqual({ over: true, winner: 'draw' });
  expect(checkWinner([])).toEqual({ over: true, winner: 'draw' });
});
