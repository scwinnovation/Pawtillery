import { describe, expect, test } from 'vitest';
import { validateNickname, filterChat, RateLimiter } from '../src/validation';

describe('validateNickname', () => {
  test('accepts valid names', () => {
    expect(validateNickname('Whiskers_01')).toBe('Whiskers_01');
    expect(validateNickname('a-b')).toBe('a-b');
  });
  test('trims spaces', () => {
    expect(validateNickname('  Tom  ')).toBe('Tom');
  });
  test('rejects too short, too long, inner spaces, unicode, non-strings', () => {
    expect(validateNickname('ab')).toBeNull();
    expect(validateNickname('a'.repeat(17))).toBeNull();
    expect(validateNickname('a'.repeat(16))).toBe('a'.repeat(16));
    expect(validateNickname('too cool')).toBeNull();
    expect(validateNickname('näme')).toBeNull();
    expect(validateNickname('猫猫猫')).toBeNull();
    expect(validateNickname(42)).toBeNull();
    expect(validateNickname(null)).toBeNull();
  });
});

describe('filterChat', () => {
  test('trims and caps at 200 chars', () => {
    expect(filterChat('  hi  ')).toBe('hi');
    expect(filterChat('x'.repeat(500))).toHaveLength(200);
  });
  test('masks whole-word profanity case-insensitively', () => {
    expect(filterChat('what the Shit is this')).toBe('what the *** is this');
    expect(filterChat('DAMN, ass!')).toBe('***, ***!');
  });
  test('leaves substrings inside other words alone', () => {
    expect(filterChat('class assassin Scunthorpe')).toBe('class assassin Scunthorpe');
  });
});

describe('RateLimiter', () => {
  test('burst of 3 passes, 4th fails', () => {
    const rl = new RateLimiter(3, 1);
    expect([0, 0, 0, 0].map(() => rl.take('a', 1000))).toEqual([true, true, true, false]);
  });
  test('refills after 1 s', () => {
    const rl = new RateLimiter(3, 1);
    for (let i = 0; i < 3; i++) rl.take('a', 1000);
    expect(rl.take('a', 1500)).toBe(false);
    expect(rl.take('a', 2000)).toBe(true);
    expect(rl.take('a', 2000)).toBe(false);
  });
  test('keys are independent and refill caps at capacity', () => {
    const rl = new RateLimiter(2, 1);
    rl.take('a', 0); rl.take('a', 0);
    expect(rl.take('b', 0)).toBe(true);
    expect(rl.take('a', 100000)).toBe(true);
    expect(rl.take('a', 100000)).toBe(true);
    expect(rl.take('a', 100000)).toBe(false);
  });
  test('delete resets a key to a full bucket', () => {
    const rl = new RateLimiter(1, 1);
    expect(rl.take('a', 0)).toBe(true);
    expect(rl.take('a', 0)).toBe(false);
    rl.delete('a');
    expect(rl.take('a', 0)).toBe(true);
  });
  test('prune drops only buckets that have refilled to full', () => {
    const rl = new RateLimiter(2, 1);
    rl.take('a', 0);
    rl.take('b', 0); rl.take('b', 0);
    expect(rl.size).toBe(2);
    rl.prune(500); // a: 1.5 tokens, b: 0.5
    expect(rl.size).toBe(2);
    rl.prune(1000); // a full, b at 1
    expect(rl.size).toBe(1);
    rl.prune(2000); // b full
    expect(rl.size).toBe(0);
    expect(rl.take('b', 2000)).toBe(true); // a pruned key starts from a full bucket
  });
});
