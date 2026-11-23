import { describe, it, expect, beforeEach } from 'vitest';
import type { Database } from 'better-sqlite3';
import { openDb } from '../src/db/index.js';
import { MIGRATIONS, runMigrations } from '../src/db/migrations.js';
import { Store, NicknameTakenError, type HistoryRow } from '../src/db/store.js';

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
  accountId, at, mapId: 'sunny-isles', ranked: true, team: 'A', result: 'win', ratingDelta: 12, gold: 50, damage: 300, kills: 2, vehicle: 'tank' as never,
});

describe('store', () => {
  it('migrations apply once', () => {
    const n = () => (db.prepare('SELECT COUNT(*) c FROM migrations').get() as { c: number }).c;
    expect(n()).toBe(MIGRATIONS.length);
    runMigrations(db); // running again must not re-apply
    expect(n()).toBe(MIGRATIONS.length);
    expect(n()).toBe(1);
  });

  it('account create/get round-trips stats JSON', () => {
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    expect(a.rating).toBe(1000);
    expect(a.look).toEqual(look);
    expect(a.stats.matches).toBe(0);
    expect(a.stats.vehicles).toEqual({});
    const stats = { ...a.stats, matches: 3, wins: 2, vehicles: { tank: 3 } as never };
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
    expect(s.vehicles).toEqual({});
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
    store.linkIdentity('discord', 'd1', a.id);
    expect(store.findIdentity('google', 'g1')).toBe(a.id);
    expect(store.identitiesOf(a.id).sort()).toEqual(['discord', 'google']);
  });

  it('session pending -> attach', () => {
    store.createSession('h1', null, { provider: 'google', userId: 'g1' }, T0, 1000);
    expect(store.getSession('h1', T0 + 1)).toEqual({ accountId: null, pending: { provider: 'google', userId: 'g1' } });
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    store.attachSession('h1', a.id);
    expect(store.getSession('h1', T0 + 2)).toEqual({ accountId: a.id, pending: null });
    store.touchSession('h1', T0 + 900, 1000);
    expect(store.getSession('h1', T0 + 1500)).not.toBeNull();
    store.deleteSession('h1');
    expect(store.getSession('h1', T0 + 1)).toBeNull();
  });

  it('expired session returns null and is deleted', () => {
    store.createSession('h2', null, null, T0, 1000);
    expect(store.getSession('h2', T0 + 1000)).toBeNull();
    expect(db.prepare('SELECT COUNT(*) c FROM sessions').get()).toEqual({ c: 0 });
  });

  it('deleteAccount cascades identities, sessions and history', () => {
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    store.linkIdentity('google', 'g1', a.id);
    store.createSession('h3', a.id, null, T0, 1000);
    store.addHistory(histRow(a.id, T0));
    store.deleteAccount(a.id);
    for (const t of ['accounts', 'identities', 'sessions', 'match_history']) {
      expect(db.prepare(`SELECT COUNT(*) c FROM ${t}`).get()).toEqual({ c: 0 });
    }
  });

  it('history returns newest first, mapped, limited', () => {
    const a = store.createAccount({ nickname: 'Mochi', look }, T0);
    store.addHistory(histRow(a.id, 1));
    store.addHistory({ ...histRow(a.id, 2), ranked: false, ratingDelta: null });
    store.addHistory(histRow(a.id, 3));
    const h = store.history(a.id, 2);
    expect(h.map((r) => r.at)).toEqual([3, 2]);
    expect(h[1]).toEqual({ at: 2, mapId: 'sunny-isles', ranked: false, team: 'A', result: 'win', ratingDelta: null, gold: 50, damage: 300, kills: 2, vehicle: 'tank' });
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
