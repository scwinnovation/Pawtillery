import { describe, expect, test } from 'vitest';
import { CHARGE_MS, powerAt } from '../src/battle/charge';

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
});
