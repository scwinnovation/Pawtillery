import { describe, expect, it } from 'vitest';
import { clearLegacyStorage } from '../src/legacy-storage';

function fakeStorage(entries: Record<string, string>): Storage {
  const m = new Map(Object.entries(entries));
  return {
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
}

describe('clearLegacyStorage', () => {
  it('removes only pawtillery.* keys', () => {
    const s = fakeStorage({ 'pawtillery.token': 'a', 'pawtillery.profile': 'b', 'game.token': 'c' });
    expect(clearLegacyStorage(s)).toBe(2);
    expect(s.getItem('game.token')).toBe('c');
    expect(s.getItem('pawtillery.token')).toBeNull();
  });

  it('never throws', () => {
    const s = fakeStorage({ 'pawtillery.token': 'a' });
    s.removeItem = () => { throw new Error('denied'); };
    expect(clearLegacyStorage(s)).toBe(0);
  });
});
