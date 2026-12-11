import { describe, expect, test } from 'vitest';
import { DIRECT_TRAUMA, MAX_SHAKE_PX, TRAUMA, Trauma } from '../src/battle/shake';

const out = () => ({ x: 9, y: 9, rot: 9 });

describe('Trauma', () => {
  test('reach bounds the offset on either axis', () => {
    const t = new Trauma();
    expect(t.reach(1)).toBe(0);
    t.add(0.8);
    expect(t.reach(0.7)).toBeCloseTo(MAX_SHAKE_PX * 0.64 * 0.7, 9);
    const out = { x: 0, y: 0, rot: 0 };
    for (let s = 0; s < 2; s += 0.013) {
      t.offset(s, 0.7, false, out);
      expect(Math.abs(out.x)).toBeLessThanOrEqual(t.reach(0.7) + 1e-9);
      expect(Math.abs(out.y)).toBeLessThanOrEqual(t.reach(0.7) + 1e-9);
    }
  });

  test('constants', () => {
    expect(TRAUMA).toEqual({ s1: 0.3, s2: 0.45, ss: 0.8 });
    expect(DIRECT_TRAUMA).toBe(0.25);
  });
  test('add caps at 1', () => {
    const t = new Trauma();
    t.add(0.8);
    t.add(0.8);
    expect(t.value).toBe(1);
  });
  test('decays linearly at 1.5/s and clamps at 0', () => {
    const t = new Trauma();
    t.add(1);
    t.update(0.2);
    expect(t.value).toBeCloseTo(0.7, 10);
    t.update(1);
    expect(t.value).toBe(0);
  });
  test('offset stays within the shake budget', () => {
    const t = new Trauma();
    t.add(0.5);
    const o = out();
    for (let i = 0; i < 400; i++) {
      t.offset(i * 0.013, 1, true, o);
      expect(Math.abs(o.x)).toBeLessThanOrEqual(MAX_SHAKE_PX * 0.25 + 1e-9);
      expect(Math.abs(o.y)).toBeLessThanOrEqual(MAX_SHAKE_PX * 0.25 + 1e-9);
      expect(Math.abs(o.rot)).toBeLessThanOrEqual(1.2 * 0.25 + 1e-9);
    }
  });
  test('no roll, zero scale and zero trauma', () => {
    const t = new Trauma();
    t.add(1);
    const o = out();
    t.offset(0.37, 1, false, o);
    expect(o.rot).toBe(0);
    t.offset(0.37, 0, true, o);
    expect(o).toEqual({ x: 0, y: 0, rot: 0 });
    t.value = 0;
    t.offset(0.37, 1, true, o);
    expect(o).toEqual({ x: 0, y: 0, rot: 0 });
  });
  test('deterministic, writes into out, and actually moves', () => {
    const t = new Trauma();
    t.add(1);
    const a = out();
    const b = out();
    t.offset(1.234, 1, true, a);
    t.offset(1.234, 1, true, b);
    expect(a).toEqual(b);
    const c = out();
    t.offset(1.3, 1, true, c);
    expect(c).not.toEqual(a);
    expect(t.offset(1, 1, true, a)).toBeUndefined();
  });
});
