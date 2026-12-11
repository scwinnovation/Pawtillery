import { describe, it, expect, beforeEach } from 'vitest';
import type { Database } from 'better-sqlite3';
import { openDb } from '../src/db/index.js';
import { MIGRATIONS, runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';

let db: Database;
beforeEach(() => {
  db = openDb(':memory:');
});

const columns = (table: string) => (db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);
const version = () => (db.prepare('SELECT MAX(version) AS v FROM migrations').get() as { v: number }).v;

describe('schema', () => {
  it('a fresh database is at schema version 1, from a single migration', () => {
    expect(MIGRATIONS).toHaveLength(1);
    expect(version()).toBe(1);
    runMigrations(db); // running again must not re-apply
    expect((db.prepare('SELECT COUNT(*) c FROM migrations').get() as { c: number }).c).toBe(1);
  });

  it('has the expected tables', () => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[])
      .map((r) => r.name);
    expect(tables).toEqual(['accounts', 'identities', 'match_history', 'migrations', 'ranked_pairs', 'sessions']);
  });

  it('accounts has a character column and no coat or scarf', () => {
    const cols = columns('accounts');
    expect(cols).toEqual([
      'id', 'nickname', 'nickname_key', 'character', 'rating', 'ranked_played', 'gold', 'gold_day', 'gold_today',
      'renamed_at', 'created_at', 'last_seen_at', 'stats',
    ]);
    const character = (db.pragma('table_info(accounts)') as { name: string; type: string; notnull: number }[])
      .find((c) => c.name === 'character')!;
    expect(character).toMatchObject({ type: 'TEXT', notnull: 1 });
  });

  it('the other tables keep their columns', () => {
    expect(columns('identities')).toEqual(['provider', 'provider_user_id', 'account_id']);
    expect(columns('sessions')).toEqual(['id_hash', 'account_id', 'pending_provider', 'pending_user_id', 'created_at', 'expires_at']);
    expect(columns('match_history')).toEqual([
      'id', 'account_id', 'at', 'map_id', 'ranked', 'team', 'result', 'rating_delta', 'gold', 'damage', 'kills', 'vehicle',
    ]);
    expect(columns('ranked_pairs')).toEqual(['a', 'b', 'at']);
  });

  it('has the ladder, identities, sessions and history indexes', () => {
    const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[])
      .map((r) => r.name);
    expect(indexes).toEqual(['accounts_ladder', 'identities_account', 'match_history_account_at', 'sessions_account']);
  });

  it('refuses a database newer than the code', () => {
    db.prepare('INSERT INTO migrations (version, applied_at) VALUES (?, 0)').run(2);
    expect(() => runMigrations(db)).toThrow(/newer/);
  });

  it('a table-rebuild migration keeps child rows', () => {
    const store = new Store(db);
    const a = store.createAccount({ nickname: 'Mochi', look: { character: 'corn' } }, 1);
    store.linkIdentity('google', 'g1', a.id);
    store.addHistory({
      accountId: a.id, at: 1, mapId: 'sunny-isles', ranked: true, team: 'A', result: 'win', ratingDelta: 12, gold: 50, damage: 300, kills: 2, vehicle: 'crate-tank',
    });
    const orig = [...MIGRATIONS];
    MIGRATIONS.push(`
      CREATE TABLE accounts_new (id TEXT PRIMARY KEY, nickname TEXT NOT NULL, nickname_key TEXT NOT NULL UNIQUE,
        character TEXT NOT NULL, rating INTEGER NOT NULL DEFAULT 1000,
        ranked_played INTEGER NOT NULL DEFAULT 0, gold INTEGER NOT NULL DEFAULT 0, gold_day TEXT,
        gold_today INTEGER NOT NULL DEFAULT 0, renamed_at INTEGER, created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL, stats TEXT NOT NULL, extra INTEGER NOT NULL DEFAULT 0);
      INSERT INTO accounts_new (id, nickname, nickname_key, character, rating, ranked_played, gold, gold_day,
        gold_today, renamed_at, created_at, last_seen_at, stats)
        SELECT id, nickname, nickname_key, character, rating, ranked_played, gold, gold_day,
        gold_today, renamed_at, created_at, last_seen_at, stats FROM accounts;
      DROP TABLE accounts;
      ALTER TABLE accounts_new RENAME TO accounts;`);
    try {
      runMigrations(db);
    } finally {
      MIGRATIONS.length = 0;
      MIGRATIONS.push(...orig);
    }
    expect(store.findIdentity('google', 'g1')).toBe(a.id);
    expect(store.history(a.id)).toHaveLength(1);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });
});
