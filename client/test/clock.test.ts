import { describe, expect, test } from 'vitest';
import type { TurnInfo } from '@game/shared';
import { ServerClock, secondsLeft } from '../src/battle/clock';

const turn = (startsAt: number, deadline: number): TurnInfo => ({
  unitId: 'p1', wind: { angleDeg: 0, strength: 0 }, turnNumber: 2, startsAt, deadline, suddenDeath: false,
});

describe('ServerClock', () => {
  test('maps local time to server time from serverNow samples', () => {
    let local = 1000;
    const clock = new ServerClock(() => local);
    expect(clock.now()).toBe(1000); // no sample yet: local time
    clock.sync(51_000); // server is 50 s ahead
    expect(clock.now()).toBe(51_000);
    local = 1500;
    expect(clock.now()).toBe(51_500);
  });

  test('a fresher (less delayed) sample wins at once; a staler one only nudges', () => {
    let local = 0;
    const clock = new ServerClock(() => local);
    clock.sync(10_000);
    local = 100;
    clock.sync(10_000 + 100 - 80); // arrived 80 ms late
    expect(clock.now()).toBeGreaterThan(10_100 - 80);
    expect(clock.now()).toBeLessThan(10_100);
    clock.sync(10_000 + 100 + 30); // the best estimate so far
    expect(clock.now()).toBe(10_130);
  });
});

describe('secondsLeft', () => {
  test('counts down from the deadline, only once the turn has started', () => {
    const t = turn(10_000, 30_000);
    expect(secondsLeft(t, 5_000)).toBe(20); // previous shot still animating
    expect(secondsLeft(t, 10_000)).toBe(20);
    expect(secondsLeft(t, 10_001)).toBe(20); // rounds up
    expect(secondsLeft(t, 29_500)).toBe(1);
    expect(secondsLeft(t, 31_000)).toBe(0);
  });
});
