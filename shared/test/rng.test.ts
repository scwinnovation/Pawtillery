import { expect, test } from 'vitest';
import { createRng, randInt } from '../src/index';

test('same seed gives same sequence', () => {
  const a = createRng(42), b = createRng(42);
  expect([a(), a(), a()]).toEqual([b(), b(), b()]);
});
test('values in [0,1) and randInt inclusive', () => {
  const r = createRng(7);
  const vals = Array.from({ length: 2000 }, () => r());
  expect(vals.every((v) => v >= 0 && v < 1)).toBe(true);
  const r2 = createRng(7);
  const ints = Array.from({ length: 2000 }, () => randInt(r2, 0, 12));
  expect(Math.min(...ints)).toBe(0); expect(Math.max(...ints)).toBe(12);
});
