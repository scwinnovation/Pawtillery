import { describe, expect, test } from 'vitest';
import { CHARGE_MS, GlintGate, chargeCrouch, powerAt } from '../src/battle/charge';

describe('charge', () => {
  test('powerAt ramps to 100 at 2500ms and clamps', () => {
    expect(CHARGE_MS).toBe(2500);
    expect(powerAt(0)).toBe(0);
    expect(powerAt(1250)).toBe(50);
    expect(powerAt(2500)).toBe(100);
    expect(powerAt(4000)).toBe(100);
  });

  test('the ramp is linear and does not loop', () => {
    expect(powerAt(500)).toBeCloseTo(20);
    expect(powerAt(2000)).toBeCloseTo(80);
    expect(powerAt(2500 * 3 + 10)).toBe(100);
    expect(powerAt(-50)).toBe(0);
  });

  test('chargeCrouch at 0, 0.5, 1', () => {
    const out: [number, number] = [0, 0];
    expect(chargeCrouch(0, out)).toBe(out);
    expect(out).toEqual([1, 1]);
    chargeCrouch(0.5, out);
    expect(out[0]).toBeCloseTo(1.02, 9);
    expect(out[1]).toBeCloseTo(0.975, 9);
    chargeCrouch(1, out);
    expect(out[0]).toBeCloseTo(1.04, 9);
    expect(out[1]).toBeCloseTo(0.95, 9);
  });

  test('GlintGate fires once on reaching full, re-arms below 0.95', () => {
    const g = new GlintGate();
    const seq = [0.5, 1, 1, 0.97, 1, 0.9, 1].map((c) => g.update(c));
    expect(seq).toEqual([false, true, false, false, false, false, true]);
  });
});
