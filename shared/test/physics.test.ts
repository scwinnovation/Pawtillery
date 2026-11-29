import { test, expect } from 'vitest';
import { launchVelocity, stepBody, isOutOfWorld, barrelPivot, barrelTip, windVector, SIM_DT, GRAVITY, WIND_ACCEL } from '../src/physics';

function landingX(wind: { angleDeg: number; strength: number }, windFactor: number): number {
  const pos = { x: 0, y: 0 }, vel = launchVelocity(45, 1, 100, 900);
  const w = { windFactor, gravityFactor: 1 };
  do stepBody(pos, vel, wind, w, SIM_DT); while (pos.y <= 0);
  return pos.x;
}
const none = { angleDeg: 0, strength: 0 };
const tail = { angleDeg: 0, strength: 12 };

test('constants', () => { expect(GRAVITY).toBe(400); expect(WIND_ACCEL).toBe(8); });
test('no wind 45° range ≈ v²/g', () => {
  const x = landingX(none, 1);
  expect(x).toBeGreaterThan(2025 * 0.97); expect(x).toBeLessThan(2025 * 1.03);
});
test('facing left mirrors x', () => {
  const l = launchVelocity(30, -1, 50, 900), r = launchVelocity(30, 1, 50, 900);
  expect(l.x).toBeLessThan(0); expect(l.x).toBeCloseTo(-r.x); expect(l.y).toBeCloseTo(r.y);
});
test('windVector direction', () => {
  const up = windVector({ angleDeg: 90, strength: 5 });
  expect(up.x).toBeCloseTo(0); expect(up.y).toBeCloseTo(-40);
});
test('tailwind increases range; windFactor 0.2 reduces its effect', () => {
  const base = landingX(none, 1);
  const full = landingX(tail, 1) - base, weak = landingX(tail, 0.2) - base;
  expect(full).toBeGreaterThan(0);
  expect(weak).toBeLessThan(full * 0.3);
});
test('isOutOfWorld top is open', () => {
  expect(isOutOfWorld({ x: 100, y: -5000 }, 2400, 1200)).toBe(false);
  expect(isOutOfWorld({ x: 100, y: 1300 }, 2400, 1200)).toBe(true);
  expect(isOutOfWorld({ x: -201, y: 0 }, 2400, 1200)).toBe(true);
  expect(isOutOfWorld({ x: 2601, y: 0 }, 2400, 1200)).toBe(true);
});
test('barrelTip', () => {
  const r = barrelTip({ x: 100, y: 500, facing: 1 }, 0);
  expect(r.x).toBeCloseTo(100 + 12 + 40); expect(r.y).toBeCloseTo(500 - 34);
  const l = barrelTip({ x: 100, y: 500, facing: -1 }, 0);
  expect(l.x).toBeCloseTo(100 - 12 - 40); expect(l.y).toBeCloseTo(500 - 34);
});
test('barrelPivot is where the barrel turns: the tip is 40 units out from it', () => {
  expect(barrelPivot({ x: 100, y: 500, facing: 1 })).toEqual({ x: 112, y: 466 });
  expect(barrelPivot({ x: 100, y: 500, facing: -1 })).toEqual({ x: 88, y: 466 });
  const unit = { x: 100, y: 500, facing: -1 as const };
  const p = barrelPivot(unit);
  const t = barrelTip(unit, 37);
  expect(Math.hypot(t.x - p.x, t.y - p.y)).toBeCloseTo(40);
});
