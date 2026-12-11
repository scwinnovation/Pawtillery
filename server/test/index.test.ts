import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { legacyDbNotice, optionsFromEnv } from '../src/index';

describe('server index', () => {
  it('legacyDbNotice reports an old database beside the one the server opens', () => {
    const msg = legacyDbNotice('/d/game.db', (p) => p === '/d/pawtillery.db');
    expect(msg).toContain('/d/pawtillery.db');
    expect(msg).toContain('can be deleted');
    expect(legacyDbNotice('/d/game.db', () => false)).toBeNull();
  });

  it('the server opens game.db', () => {
    expect(optionsFromEnv({ DATA_DIR: '/tmp/game-index-test' }).dataFile).toBe('/tmp/game-index-test/game.db');
  });

  it('the notice looks in the data directory the options open', () => {
    const dir = mkdtempSync(join(tmpdir(), 'game-index-'));
    try {
      const seen: string[] = [];
      legacyDbNotice(optionsFromEnv({ DATA_DIR: dir }).dataFile, (p) => (seen.push(p), false));
      expect(seen).toEqual([join(dir, 'pawtillery.db')]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
