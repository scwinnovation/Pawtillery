import { describe, expect, test } from 'vitest';
import { CHARGE_EASE_MS, CHARGE_MS, ChargeEase, GlintGate, chargeCrouch, powerAt } from '../src/battle/charge';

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

  test('ChargeEase follows a rising charge at once and eases a released one out to 0 over 150 ms', () => {
    expect(CHARGE_EASE_MS).toBe(150);
    const e = new ChargeEase();
    expect(e.update(0, 1000)).toBe(0);
    expect(e.update(0.3, 1016)).toBe(0.3);
    expect(e.update(0.8, 1032)).toBe(0.8);
    // Released at 0.8: it eases out (fast first, then gently), down every frame, at 0 by 150 ms.
    const seen: number[] = [];
    for (let ms = 1048; ms <= 1048 + 160; ms += 16) seen.push(e.update(0, ms));
    expect(seen[0]).toBeCloseTo(0.8, 9);
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]!).toBeLessThanOrEqual(seen[i - 1]!);
      if (seen[i - 1]! > 0) expect(seen[i]!).toBeLessThan(seen[i - 1]!);
    }
    expect(seen[0]! - seen[1]!).toBeGreaterThan(seen[seen.length - 3]! - seen[seen.length - 2]!);
    expect(seen.at(-1)).toBe(0);
    const g = new ChargeEase();
    g.update(0.8, 0);
    g.update(0, 16); // released
    expect(g.update(0, 16 + 75)).toBeCloseTo(0.8 * 0.25, 9); // (1 − ½)² at half way
    expect(g.update(0, 16 + CHARGE_EASE_MS)).toBe(0);
    // A new charge mid-ease takes over at once.
    const f = new ChargeEase();
    f.update(1, 0);
    f.update(0, 16);
    expect(f.update(0, 66)).toBeGreaterThan(0);
    expect(f.update(0.9, 82)).toBe(0.9);
    // A lower held power eases down to it, not past it.
    expect(f.update(0.4, 98)).toBeCloseTo(0.9, 9);
    expect(f.update(0.4, 98 + CHARGE_EASE_MS)).toBe(0.4);
    expect(f.update(0.4, 400)).toBe(0.4);
  });

  test('GlintGate fires once on reaching full, re-arms below 0.95', () => {
    const g = new GlintGate();
    const seq = [0.5, 1, 1, 0.97, 1, 0.9, 1].map((c) => g.update(c));
    expect(seq).toEqual([false, true, false, false, false, false, true]);
  });
});
