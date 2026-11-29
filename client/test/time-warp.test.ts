import { describe, expect, test } from 'vitest';
import { TimeWarp, type Bend } from '../src/battle/time-warp';

const freeze = (at: number, ms: number): Bend => ({ kind: 'freeze', at, ms });

describe('TimeWarp', () => {
  test('no bends is identity', () => {
    const w = new TimeWarp([], 5000);
    for (const r of [0, 500, 3000]) expect(w.at(r)).toBe(r);
  });

  test('freeze holds then catches up', () => {
    const w = new TimeWarp([freeze(1000, 80)], 5000);
    expect(w.at(1000)).toBe(1000);
    expect(w.at(1040)).toBe(1000);
    expect(w.at(1080)).toBe(1000);
    expect(w.at(1180)).toBeCloseTo(1125, 6);
    expect(w.at(1400)).toBeCloseTo(1400, 6);
    expect(w.at(2000)).toBe(2000);
    expect(w.frozen(1050)).toBe(true);
    expect(w.frozen(1100)).toBe(false);
    expect(w.frozen(900)).toBe(false);
  });

  test('slow plays at factor, then catches up', () => {
    const w = new TimeWarp([{ kind: 'slow', from: 800, to: 1000, factor: 0.6 }], 5000);
    expect(w.at(800)).toBe(800);
    expect(w.at(900)).toBeCloseTo(860, 6);
    expect(w.at(800 + 200 / 0.6)).toBeCloseTo(1000, 6);
    // lag 133.3 then catches up at 1.25x, done 533.3 real ms later
    expect(w.at(1133.3333 + 100)).toBeCloseTo(1000 + 125, 2);
    expect(w.at(1800)).toBeCloseTo(1800, 6);
  });

  test('lag is capped', () => {
    const w = new TimeWarp([freeze(1000, 600)], 5000);
    let max = 0;
    for (let r = 0; r <= 5000; r += 5) max = Math.max(max, r - w.at(r));
    expect(max).toBeLessThanOrEqual(350 + 1e-6);
    expect(max).toBeGreaterThan(340);
  });

  test('a slow that would exceed the cap is shortened', () => {
    const w = new TimeWarp([{ kind: 'slow', from: 0, to: 2000, factor: 0.2 }], 8000);
    let max = 0;
    for (let r = 0; r <= 8000; r += 5) max = Math.max(max, r - w.at(r));
    expect(max).toBeLessThanOrEqual(350 + 1e-6);
  });

  test('snaps before the end', () => {
    const w = new TimeWarp([freeze(4800, 140)], 5000);
    expect(w.at(4850)).toBe(4850);
    expect(w.frozen(4850)).toBe(false);
    for (let r = 0; r <= 6000; r += 7) expect(w.at(r)).toBeLessThanOrEqual(r);
  });

  test('pure and monotonic', () => {
    const bends: Bend[] = [freeze(500, 80), { kind: 'slow', from: 900, to: 1200, factor: 0.5 }, freeze(2000, 140)];
    const a = new TimeWarp(bends, 5000);
    const b = new TimeWarp(bends, 5000);
    const rs = Array.from({ length: 200 }, (_, i) => i * 25);
    const inOrder = rs.map((r) => a.at(r));
    const shuffled = [...rs].sort((x, y) => ((x * 7919) % 101) - ((y * 7919) % 101));
    for (const r of shuffled) expect(b.at(r)).toBe(inOrder[rs.indexOf(r)]!);
    for (let i = 1; i < inOrder.length; i++) expect(inOrder[i]!).toBeGreaterThanOrEqual(inOrder[i - 1]!);
  });

  test('bends behind the start are harmless', () => {
    const w = new TimeWarp([freeze(100, 80)], 5000);
    const fresh = new TimeWarp([freeze(100, 80)], 5000).at(3000);
    w.at(50);
    w.at(120);
    expect(w.at(3000)).toBe(fresh);
    expect(fresh).toBe(3000);
  });

  test('overlap: a freeze reached while catching up adds to the lag, capped', () => {
    // freeze 1: lag 200 at real 1200. Catching up, p reaches 1100 at real 1200+100/1.25=1280 (lag 180).
    const w = new TimeWarp([freeze(1000, 200), freeze(1100, 200)], 6000);
    expect(w.at(1200)).toBe(1000);
    expect(w.at(1280)).toBeCloseTo(1100, 6);
    // second freeze shortened to 350 - 180 = 170 ms
    expect(w.at(1280 + 170)).toBeCloseTo(1100, 6);
    expect(w.frozen(1440)).toBe(true);
    expect(w.frozen(1451)).toBe(false);
    for (let r = 0; r <= 6000; r += 3) expect(r - w.at(r)).toBeLessThanOrEqual(350 + 1e-6);
  });

  test('overlap: a freeze inside a slow window pauses it, which then resumes', () => {
    const w = new TimeWarp([{ kind: 'slow', from: 800, to: 1000, factor: 0.5 }, freeze(900, 50)], 6000);
    expect(w.at(900)).toBeCloseTo(850, 6); // real 900 -> p 850 (slow)... freeze at p 900 comes later
    expect(w.at(1000)).toBeCloseTo(900, 6); // p 900 reached at real 1000
    expect(w.at(1050)).toBeCloseTo(900, 6); // held 50 ms
    expect(w.at(1150)).toBeCloseTo(950, 6); // slow resumes at 0.5
  });

  test('Infinity and negatives', () => {
    const w = new TimeWarp([freeze(10, 80)], 5000);
    expect(w.at(Infinity)).toBe(Infinity);
    expect(w.at(-5)).toBe(-5);
  });
});
