import { describe, expect, it } from 'vitest';
import { legacyDbNotice, optionsFromEnv } from '../src/index';

describe('server index', () => {
  it('legacyDbNotice reports an old database', () => {
    const msg = legacyDbNotice('/d', (p) => p === '/d/pawtillery.db');
    expect(msg).toContain('pawtillery.db');
    expect(msg).toContain('can be deleted');
    expect(legacyDbNotice('/d', () => false)).toBeNull();
  });

  it('the server opens game.db', () => {
    expect(optionsFromEnv({ DATA_DIR: '/tmp/game-index-test' }).dataFile).toBe('/tmp/game-index-test/game.db');
  });
});
