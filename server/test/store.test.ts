import { describe, it, expect, beforeEach } from 'vitest';
import BetterSqlite3, { type Database } from 'better-sqlite3';
import { VEHICLE_IDS } from '@game/shared';
import { openDb } from '../src/db/index.js';
import { MIGRATIONS, runMigrations } from '../src/db/migrations.js';
import {
  Store, NicknameTakenError, IdentityTakenError, LEADERBOARD_SQL, POSITION_SQL, type HistoryRow,
} from '../src/db/store.js';

const look = { coat: 'orange', scarf: 'red' } as const;
const T0 = 1_000_000;

let db: Database;
let store: Store;
beforeEach(() => {
  db = openDb(':memory:');
  store = new Store(db);
});

function ranked(id: string, rating: number, played: number, now: number) {
  store.updateAfterMatch(id, {
    rating, rankedPlayed: played, gold: 0, goldDay: null, goldToday: 0, stats: store.getAccount(id)!.stats, lastSeenAt: now,
  });
}

const histRow = (accountId: string, at: number): HistoryRow & { accountId: string } => ({
  accountId, at, mapId: 'sunny-isles', ranked: true, team: 'A', result: 'win', ratingDelta: 12, gold: 50, damage: 300, kills: 2, vehicle: 'crate-tank',
});

describe('store', () => {
  it('migrations apply once', () => {
    const n = () => (db.prepare('SELECT COUNT(*) c FROM migrations').get() as { c: number }).c;
    expect(n()).toBe(MIGRATIONS.length);
    runMigrations(db); // running again must not re-apply
    expect(n()).toBe(MIGRATIONS.length);
  });

  it('a database at version 1 is brought up to the latest version', () => {
    const old = new BetterSqlite3(':memory:');
    old.exec('CREATE TABLE migrations (version INTEGER PRIMARY KEY, applied_at INTEGER)');
    old.exec(MIGRATIONS[0]!);
    old.prepare('INSERT INTO migrations (version, applied_at) VALUES (1, 0)').run();
    runMigrations(old);
    const versions = (old.prepare('SELECT version FROM migrations ORDER BY version').all() as { version: number }[]).map((r) => r.version);
    expect(versions).toEqual(MIGRATIONS.map((_, i) => i + 1));
    expect(old.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'accounts_ladder'").get()).toBeDefined();
    old.close();
  });

  it('the leaderboard and positionOf queries walk the ladder index, with no sort step', () => {
    const plan = (sql: string, ...args: unknown[]) =>
      (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[]).map((r) => r.detail).join('\n');
    const board = plan(LEADERBOARD_SQL, 5, 100);
    expect(board).toMatch(/USING (COVERING )?INDEX accounts_ladder/);
    expect(board).not.toMatch(/TEMP B-TREE/);
    expect(plan(POSITION_SQL, 5, 1000, 1000, 5, 5, 0, 0, 'x')).toMatch(/USING (COVERING )?INDEX accounts_ladder/);
  });

  it('rejects a database newer than the code', () => {
    db.prepare('INSERT INTO migrations (version, applied_at) VALUES (?, 0)').run(MIGRATIONS.length + 1);
    expect(() => runMigrations(db)).toThrow(/newer/);
  });

  it('a table-rebuild migration keeps child rows', () => {
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    store.linkIdentity('google', 'g1', a.id);
    store.addHistory(histRow(a.id, T0));
    const orig = [...MIGRATIONS];
    MIGRATIONS.push(`
      CREATE TABLE accounts_new (id TEXT PRIMARY KEY, nickname TEXT NOT NULL, nickname_key TEXT NOT NULL UNIQUE,
        coat TEXT NOT NULL, scarf TEXT NOT NULL, rating INTEGER NOT NULL DEFAULT 1000,
        ranked_played INTEGER NOT NULL DEFAULT 0, gold INTEGER NOT NULL DEFAULT 0, gold_day TEXT,
        gold_today INTEGER NOT NULL DEFAULT 0, renamed_at INTEGER, created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL, stats TEXT NOT NULL, extra INTEGER NOT NULL DEFAULT 0);
      INSERT INTO accounts_new (id, nickname, nickname_key, coat, scarf, rating, ranked_played, gold, gold_day,
        gold_today, renamed_at, created_at, last_seen_at, stats)
        SELECT id, nickname, nickname_key, coat, scarf, rating, ranked_played, gold, gold_day,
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

  it('account create/get round-trips stats JSON', () => {
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    expect(a.rating).toBe(1000);
    expect(a.look).toEqual(look);
    expect(a.stats.matches).toBe(0);
    expect(a.stats.vehicles['crate-tank']).toBe(0);
    expect(Object.keys(a.stats.vehicles)).toHaveLength(VEHICLE_IDS.length);
    const stats = { ...a.stats, matches: 3, wins: 2, vehicles: { ...a.stats.vehicles, 'crate-tank': 3 } };
    store.updateAfterMatch(a.id, { gold: 40, goldDay: '2026-11-23', goldToday: 40, stats, lastSeenAt: T0 + 5 });
    const b = store.getAccount(a.id)!;
    expect(b.stats).toEqual(stats);
    expect(b.gold).toBe(40);
    expect(b.goldDay).toBe('2026-11-23');
    expect(b.lastSeenAt).toBe(T0 + 5);
    expect(store.getAccount('nope')).toBeNull();
  });

  it('fills missing stats keys with zeros', () => {
    const a = store.createAccount({ nickname: 'Old', look }, T0);
    db.prepare('UPDATE accounts SET stats = ? WHERE id = ?').run('{"matches":4}', a.id);
    const s = store.getAccount(a.id)!.stats;
    expect(s.matches).toBe(4);
    expect(s.rankedWins).toBe(0);
    expect(s.vehicles['chili-blaster']).toBe(0);
  });

  it('nickname uniqueness is case-insensitive', () => {
    store.createAccount({ nickname: 'Mochi', look }, T0);
    expect(() => store.createAccount({ nickname: 'mochi', look }, T0)).toThrow(NicknameTakenError);
    expect(store.isNicknameTaken('MOCHI')).toBe(true);
    expect(store.isNicknameTaken('Other')).toBe(false);
  });

  it('rename and setLook', () => {
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    store.createAccount({ nickname: 'Taken', look }, T0);
    store.rename(a.id, 'Mochi2', T0 + 9);
    const r = store.getAccount(a.id)!;
    expect(r.nickname).toBe('Mochi2');
    expect(r.renamedAt).toBe(T0 + 9);
    expect(() => store.rename(a.id, 'taken', T0 + 10)).toThrow(NicknameTakenError);
    store.setLook(a.id, { coat: 'grey', scarf: 'blue' });
    expect(store.getAccount(a.id)!.look).toEqual({ coat: 'grey', scarf: 'blue' });
  });

  it('identity link and lookup', () => {
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    expect(store.findIdentity('google', 'g1')).toBeNull();
    store.linkIdentity('google', 'g1', a.id);
    store.linkIdentity('dev', 'd1', a.id);
    expect(store.findIdentity('google', 'g1')).toBe(a.id);
    expect(() => store.linkIdentity('google', 'g1', a.id)).toThrow(IdentityTakenError);
    expect(store.identitiesOf(a.id).sort()).toEqual(['dev', 'google']);
  });

  it('session pending -> attach', () => {
    store.createSession('h1', null, { provider: 'google', userId: 'g1' }, T0, 1000);
    expect(store.getSession('h1', T0 + 1)).toMatchObject({ accountId: null, pending: { provider: 'google', userId: 'g1' } });
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    expect(store.attachSession('h1', a.id, T0 + 2)).toBe(true);
    expect(store.attachSession('h1', a.id, T0 + 2)).toBe(false); // no longer pending
    expect(store.getSession('h1', T0 + 2)).toMatchObject({ accountId: a.id, pending: null });
    store.touchSession('h1', T0 + 900, 1000);
    expect(store.getSession('h1', T0 + 1500)).not.toBeNull();
    expect(store.touchSession('nope', T0, 1000)).toBeUndefined();
    store.deleteSession('h1');
    expect(store.getSession('h1', T0 + 1)).toBeNull();
  });

  it('expired session returns null and is deleted', () => {
    store.createSession('h2', null, null, T0, 1000);
    expect(store.getSession('h2', T0 + 1000)).toBeNull();
    expect(db.prepare('SELECT COUNT(*) c FROM sessions').get()).toEqual({ c: 0 });
  });

  it('purgeExpiredSessions deletes only expired rows and returns the count', () => {
    store.createSession('p1', null, null, T0, 1000);
    store.createSession('p2', null, null, T0, 2000);
    store.createSession('p3', null, null, T0, 3000);
    expect(store.purgeExpiredSessions(T0 + 2000)).toBe(2);
    expect(db.prepare('SELECT id_hash FROM sessions').all()).toEqual([{ id_hash: 'p3' }]);
    expect(store.purgeExpiredSessions(T0 + 2000)).toBe(0);
  });

  it('attach and touch ignore expired sessions', () => {
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    store.createSession('h4', null, { provider: 'google', userId: 'g1' }, T0, 1000);
    expect(store.attachSession('h4', a.id, T0 + 1000)).toBe(false);
    store.touchSession('h4', T0 + 1000, 5000);
    expect(store.getSession('h4', T0 + 1001)).toBeNull();
  });

  it('deleteAccount cascades identities, sessions and history', () => {
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    store.linkIdentity('google', 'g1', a.id);
    store.createSession('h3', a.id, null, T0, 1000);
    store.addHistory(histRow(a.id, T0));
    const b = store.createAccount({ nickname: 'Other', look }, T0);
    store.recordPair(a.id, b.id, T0);
    store.deleteAccount(a.id);
    expect(store.pairCountedSince(a.id, b.id, 0)).toBe(false);
    for (const t of ['identities', 'sessions', 'match_history', 'ranked_pairs']) {
      expect(db.prepare(`SELECT COUNT(*) c FROM ${t}`).get()).toEqual({ c: 0 });
    }
  });

  it('touchAccount moves last_seen_at only', () => {
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    store.touchAccount(a.id, T0 + 5000);
    expect(store.getAccount(a.id)).toEqual({ ...a, lastSeenAt: T0 + 5000 });
  });

  it('history returns newest first, mapped, limited', () => {
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    store.addHistory(histRow(a.id, 1));
    store.addHistory({ ...histRow(a.id, 2), ranked: false, ratingDelta: null });
    store.addHistory(histRow(a.id, 3));
    const h = store.history(a.id, 2);
    expect(h.map((r) => r.at)).toEqual([3, 2]);
    expect(h[1]).toEqual({ at: 2, mapId: 'sunny-isles', ranked: false, team: 'A', result: 'win', ratingDelta: null, gold: 50, damage: 300, kills: 2, vehicle: 'crate-tank' });
  });

  it('leaderboard orders by rating desc, ties by ranked_played desc then created_at asc, excludes < 5 ranked', () => {
    const mk = (n: string, rating: number, played: number, created: number) => {
      const a = store.createAccount({ nickname: n, look }, created);
      ranked(a.id, rating, played, created);
      return a.id;
    };
    const low = mk('Low', 900, 10, 10);
    const top = mk('Top', 1500, 5, 20);
    const tieMoreGames = mk('TieMore', 1200, 9, 30);
    const tieOlder = mk('TieOlder', 1200, 6, 5);
    const tieNewer = mk('TieNewer', 1200, 6, 40);
    mk('Newbie', 2000, 4, 1);
    const lb = store.leaderboard();
    expect(lb.map((r) => r.id)).toEqual([top, tieMoreGames, tieOlder, tieNewer, low]);
    expect(lb[0]).toEqual({ id: top, nickname: 'Top', look, rating: 1500, rankedPlayed: 5 });
    expect(store.leaderboard(2)).toHaveLength(2);
  });

  it('ties with equal created_at are ordered by id in both leaderboard and positionOf', () => {
    for (const n of ['T1', 'T2', 'T3']) {
      const a = store.createAccount({ nickname: n, look }, 7);
      ranked(a.id, 1300, 6, 7);
    }
    const lb = store.leaderboard();
    expect(lb.map((r) => r.id)).toEqual(lb.map((r) => r.id).sort());
    lb.forEach((r, i) => expect(store.positionOf(r.id)).toBe(i + 1));
  });

  it('positionOf matches leaderboard order', () => {
    const ids = ['A', 'B', 'C'].map((n, i) => {
      const a = store.createAccount({ nickname: n, look }, i);
      ranked(a.id, 1100 + i * 10, 5, i);
      return a.id;
    });
    const unranked = store.createAccount({ nickname: 'U', look }, 9);
    const lb = store.leaderboard();
    lb.forEach((r, i) => expect(store.positionOf(r.id)).toBe(i + 1));
    expect(store.positionOf(ids[2]!)).toBe(1);
    expect(store.positionOf(unranked.id)).toBeNull();
    expect(store.positionOf('missing')).toBeNull();
  });

  it('pair window', () => {
    expect(store.pairCountedSince('a', 'b', 0)).toBe(false);
    store.recordPair('b', 'a', 500);
    expect(store.pairCountedSince('a', 'b', 400)).toBe(true);
    expect(store.pairCountedSince('b', 'a', 501)).toBe(false);
    store.recordPair('a', 'b', 900);
    expect(store.pairCountedSince('a', 'b', 800)).toBe(true);
  });

  it('pruneRankedPairs deletes only pairs recorded before the cutoff', () => {
    store.recordPair('a', 'b', 100);
    store.recordPair('a', 'c', 499);
    store.recordPair('b', 'c', 500);
    expect(store.pruneRankedPairs(500)).toBe(2);
    expect(store.pairCountedSince('a', 'b', 0)).toBe(false);
    expect(store.pairCountedSince('a', 'c', 0)).toBe(false);
    expect(store.pairCountedSince('b', 'c', 0)).toBe(true);
    expect(store.pruneRankedPairs(500)).toBe(0);
  });

  it('pruneHistory keeps only the newest rows of each account', () => {
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    const b = store.createAccount({ nickname: 'Tofu', look }, T0);
    for (let at = 1; at <= 6; at++) store.addHistory(histRow(a.id, at));
    store.addHistory(histRow(a.id, 6)); // same time: the later row is the newer one
    for (let at = 1; at <= 2; at++) store.addHistory(histRow(b.id, at));
    expect(store.pruneHistory(3)).toBe(4);
    const kept = (db.prepare('SELECT id, at FROM match_history WHERE account_id = ? ORDER BY id').all(a.id) as { id: number; at: number }[]);
    expect(kept.map((r) => r.at)).toEqual([5, 6, 6]);
    expect(store.history(b.id)).toHaveLength(2);
    expect(store.pruneHistory(3)).toBe(0);
    // Ties at the cutoff go by id, as history() orders them: the older of two equal-time rows goes.
    expect(store.pruneHistory(1)).toBe(3);
    expect((db.prepare('SELECT id FROM match_history WHERE account_id = ?').all(a.id) as { id: number }[]).map((r) => r.id))
      .toEqual([kept[2]!.id]);
  });

  it('transaction rolls back on throw', () => {
    expect(() =>
      store.transaction(() => {
        store.createAccount({ nickname: 'Rollback', look }, T0);
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(store.isNicknameTaken('Rollback')).toBe(false);
    expect(store.transaction(() => 7)).toBe(7);
  });
});
