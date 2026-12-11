import { describe, expect, test } from 'vitest';
import { CHARACTERS, isValidLook } from '../src/look';

describe('isValidLook', () => {
  test.each(CHARACTERS)('accepts { character: %s }', (character) => {
    expect(isValidLook({ character })).toBe(true);
  });

  test('rejects the old build look', () => {
    expect(isValidLook({ coat: 'orange', scarf: 'red' })).toBe(false);
  });

  test('rejects an unknown character', () => {
    expect(isValidLook({ character: 'cat' })).toBe(false);
  });

  test('rejects extra keys', () => {
    expect(isValidLook({ character: 'tomato', scarf: 'red' })).toBe(false);
  });

  test('rejects non-objects', () => {
    expect(isValidLook(null)).toBe(false);
    expect(isValidLook('tomato')).toBe(false);
    expect(isValidLook(undefined)).toBe(false);
  });
});
