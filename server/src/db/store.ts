import { randomUUID } from 'node:crypto';
import type { Database, Statement } from 'better-sqlite3';
import {
  VEHICLE_IDS, type AccountStats, type CatLook, type HistoryRow, type MapId, type TeamId, type VehicleId,
} from '@game/shared';

export type { AccountStats, HistoryRow };

export interface AccountRow {
  id: string;
  nickname: string;
  look: CatLook;
  rating: number;
  rankedPlayed: number;
  gold: number;
  goldDay: string | null;
  goldToday: number;
  renamedAt: number | null;
  createdAt: number;
  lastSeenAt: number;
  stats: AccountStats;
}

export interface LeaderboardRow {
  id: string;
  nickname: string;
  look: CatLook;
  rating: number;
  rankedPlayed: number;
}

export interface PendingIdentity {
  provider: string;
  userId: string;
}

export class NicknameTakenError extends Error {
  constructor(nickname: string) {
    super(`nickname taken: ${nickname}`);
    this.name = 'NicknameTakenError';
  }
}

export class IdentityTakenError extends Error {
  constructor(provider: string) {
    super(`identity already linked: ${provider}`);
    this.name = 'IdentityTakenError';
  }
}

export function emptyStats(): AccountStats {
  return {
    matches: 0, wins: 0, losses: 0, draws: 0,
    rankedMatches: 0, rankedWins: 0, rankedLosses: 0, rankedDraws: 0,
    kills: 0, damage: 0, shots: 0, vehicles: Object.fromEntries(VEHICLE_IDS.map((v) => [v, 0])) as Record<VehicleId, number>,
  };
}

function parseStats(json: string): AccountStats {
  const base = emptyStats();
  let raw: Partial<AccountStats> = {};
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed === 'object' && parsed !== null) raw = parsed as Partial<AccountStats>;
  } catch {
    // corrupt JSON falls back to zeros
  }
  const v = typeof raw.vehicles === 'object' && raw.vehicles !== null ? raw.vehicles : {};
  return { ...base, ...raw, vehicles: { ...base.vehicles, ...v } };
}

interface AccountDbRow {
  id: string; nickname: string; coat: string; scarf: string; rating: number; ranked_played: number;
  gold: number; gold_day: string | null; gold_today: number; renamed_at: number | null;
  created_at: number; last_seen_at: number; stats: string;
}

function toAccount(r: AccountDbRow): AccountRow {
  return {
    id: r.id,
    nickname: r.nickname,
    look: { coat: r.coat, scarf: r.scarf } as CatLook,
    rating: r.rating,
    rankedPlayed: r.ranked_played,
    gold: r.gold,
    goldDay: r.gold_day,
    goldToday: r.gold_today,
    renamedAt: r.renamed_at,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    stats: parseStats(r.stats),
  };
}

function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: string })?.code === 'SQLITE_CONSTRAINT_UNIQUE';
}

function isPrimaryKeyViolation(e: unknown): boolean {
  const code = (e as { code?: string })?.code;
  return code === 'SQLITE_CONSTRAINT_PRIMARYKEY' || code === 'SQLITE_CONSTRAINT_UNIQUE';
}

const key = (nickname: string) => nickname.toLowerCase();

/** The top of the ladder: `(minRanked, limit)`. Its order is the `accounts_ladder` index's. */
export const LEADERBOARD_SQL = `SELECT id, nickname, coat, scarf, rating, ranked_played FROM accounts WHERE ranked_played >= ?
  ORDER BY rating DESC, ranked_played DESC, created_at ASC, id ASC LIMIT ?`;

/** How many ranked accounts are ahead of one: `(minRanked, rating, rating, played, played, created, created, id)`. */
export const POSITION_SQL = `SELECT COUNT(*) AS c FROM accounts WHERE ranked_played >= ? AND (
  rating > ? OR (rating = ? AND (ranked_played > ? OR (ranked_played = ? AND (created_at < ? OR (created_at = ? AND id < ?))))))`;

export class Store {
  private readonly cache = new Map<string, Statement>();

  constructor(private readonly db: Database) {}

  private stmt(sql: string): Statement {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  // accounts

  createAccount(a: { nickname: string; look: CatLook }, now: number): AccountRow {
    const id = randomUUID();
    try {
      this.stmt(
        `INSERT INTO accounts (id, nickname, nickname_key, coat, scarf, created_at, last_seen_at, stats)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, a.nickname, key(a.nickname), a.look.coat, a.look.scarf, now, now, JSON.stringify(emptyStats()));
    } catch (e) {
      if (isUniqueViolation(e)) throw new NicknameTakenError(a.nickname);
      throw e;
    }
    return this.getAccount(id)!;
  }

  getAccount(id: string): AccountRow | null {
    const r = this.stmt('SELECT * FROM accounts WHERE id = ?').get(id) as AccountDbRow | undefined;
    return r ? toAccount(r) : null;
  }

  isNicknameTaken(nickname: string): boolean {
    return !!this.stmt('SELECT 1 FROM accounts WHERE nickname_key = ?').get(key(nickname));
  }

  rename(id: string, nickname: string, now: number): void {
    try {
      this.stmt('UPDATE accounts SET nickname = ?, nickname_key = ?, renamed_at = ? WHERE id = ?').run(nickname, key(nickname), now, id);
    } catch (e) {
      if (isUniqueViolation(e)) throw new NicknameTakenError(nickname);
      throw e;
    }
  }

  setLook(id: string, look: CatLook): void {
    this.stmt('UPDATE accounts SET coat = ?, scarf = ? WHERE id = ?').run(look.coat, look.scarf, id);
  }

  /** Records that the account was just seen (a signed-in hello). */
  touchAccount(id: string, now: number): void {
    this.stmt('UPDATE accounts SET last_seen_at = ? WHERE id = ?').run(now, id);
  }

  /** Deletes the account and all its data: identities, sessions, history and ranked pairs. */
  deleteAccount(id: string): void {
    this.transaction(() => {
      this.stmt('DELETE FROM sessions WHERE account_id = ?').run(id);
      this.stmt('DELETE FROM ranked_pairs WHERE a = ? OR b = ?').run(id, id);
      this.stmt('DELETE FROM accounts WHERE id = ?').run(id);
    });
  }

  // identities

  findIdentity(provider: string, userId: string): string | null {
    const r = this.stmt('SELECT account_id FROM identities WHERE provider = ? AND provider_user_id = ?').get(provider, userId) as
      | { account_id: string }
      | undefined;
    return r?.account_id ?? null;
  }

  linkIdentity(provider: string, userId: string, accountId: string): void {
    try {
      this.stmt('INSERT INTO identities (provider, provider_user_id, account_id) VALUES (?, ?, ?)').run(provider, userId, accountId);
    } catch (e) {
      if (isPrimaryKeyViolation(e)) throw new IdentityTakenError(provider);
      throw e;
    }
  }

  /** Provider names linked to the account. */
  identitiesOf(accountId: string): string[] {
    return (this.stmt('SELECT provider FROM identities WHERE account_id = ?').all(accountId) as { provider: string }[]).map((r) => r.provider);
  }

  // sessions

  createSession(idHash: string, accountId: string | null, pending: PendingIdentity | null, now: number, ttlMs: number): void {
    this.stmt(
      `INSERT INTO sessions (id_hash, account_id, pending_provider, pending_user_id, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(idHash, accountId, pending?.provider ?? null, pending?.userId ?? null, now, now + ttlMs);
  }

  getSession(idHash: string, now: number): { accountId: string | null; pending: PendingIdentity | null; expiresAt: number } | null {
    const r = this.stmt('SELECT account_id, pending_provider, pending_user_id, expires_at FROM sessions WHERE id_hash = ?').get(idHash) as
      | { account_id: string | null; pending_provider: string | null; pending_user_id: string | null; expires_at: number }
      | undefined;
    if (!r) return null;
    if (r.expires_at <= now) {
      this.deleteSession(idHash);
      return null;
    }
    return {
      accountId: r.account_id,
      pending: r.pending_provider !== null && r.pending_user_id !== null ? { provider: r.pending_provider, userId: r.pending_user_id } : null,
      expiresAt: r.expires_at,
    };
  }

  touchSession(idHash: string, now: number, ttlMs: number): void {
    this.stmt('UPDATE sessions SET expires_at = ? WHERE id_hash = ? AND expires_at > ?').run(now + ttlMs, idHash, now);
  }

  deleteSession(idHash: string): void {
    this.stmt('DELETE FROM sessions WHERE id_hash = ?').run(idHash);
  }

  /** Deletes every expired session. Returns how many it deleted. */
  purgeExpiredSessions(now: number): number {
    return this.stmt('DELETE FROM sessions WHERE expires_at <= ?').run(now).changes;
  }

  /** Turns a pending, unexpired signup session into a signed-in one. Returns whether it attached. */
  attachSession(idHash: string, accountId: string, now: number): boolean {
    const r = this.stmt(
      'UPDATE sessions SET account_id = ?, pending_provider = NULL, pending_user_id = NULL WHERE id_hash = ? AND account_id IS NULL AND expires_at > ?',
    ).run(accountId, idHash, now);
    return r.changes === 1;
  }

  // match results

  updateAfterMatch(
    id: string,
    patch: { rating?: number; rankedPlayed?: number; gold: number; goldDay: string | null; goldToday: number; stats: AccountStats; lastSeenAt: number },
  ): void {
    this.stmt(
      `UPDATE accounts SET rating = COALESCE(?, rating), ranked_played = COALESCE(?, ranked_played),
         gold = ?, gold_day = ?, gold_today = ?, stats = ?, last_seen_at = ? WHERE id = ?`,
    ).run(patch.rating ?? null, patch.rankedPlayed ?? null, patch.gold, patch.goldDay, patch.goldToday, JSON.stringify(patch.stats), patch.lastSeenAt, id);
  }

  addHistory(row: HistoryRow & { accountId: string }): void {
    this.stmt(
      `INSERT INTO match_history (account_id, at, map_id, ranked, team, result, rating_delta, gold, damage, kills, vehicle)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(row.accountId, row.at, row.mapId, row.ranked ? 1 : 0, row.team, row.result, row.ratingDelta, row.gold, row.damage, row.kills, row.vehicle);
  }

  /** Keeps each account's newest `keep` rows (in `history`'s order) and deletes the rest. Returns how many it deleted. */
  pruneHistory(keep: number): number {
    return this.stmt(
      `DELETE FROM match_history WHERE id IN (
         SELECT id FROM (
           SELECT id, ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY at DESC, id DESC) AS n FROM match_history
         ) WHERE n > ?)`,
    ).run(keep).changes;
  }

  history(id: string, limit = 20): HistoryRow[] {
    const rows = this.stmt('SELECT * FROM match_history WHERE account_id = ? ORDER BY at DESC, id DESC LIMIT ?').all(id, limit) as {
      at: number; map_id: MapId; ranked: number; team: TeamId; result: HistoryRow['result'];
      rating_delta: number | null; gold: number; damage: number; kills: number; vehicle: VehicleId;
    }[];
    return rows.map((r) => ({
      at: r.at, mapId: r.map_id, ranked: r.ranked === 1, team: r.team, result: r.result,
      ratingDelta: r.rating_delta, gold: r.gold, damage: r.damage, kills: r.kills, vehicle: r.vehicle,
    }));
  }

  // ladder

  leaderboard(limit = 100, minRanked = 5): LeaderboardRow[] {
    const rows = this.stmt(LEADERBOARD_SQL).all(minRanked, limit) as Pick<AccountDbRow, 'id' | 'nickname' | 'coat' | 'scarf' | 'rating' | 'ranked_played'>[];
    return rows.map((r) => ({
      id: r.id, nickname: r.nickname, look: { coat: r.coat, scarf: r.scarf } as CatLook, rating: r.rating, rankedPlayed: r.ranked_played,
    }));
  }

  /** 1-based ladder position, or null when the account is unranked. */
  positionOf(id: string, minRanked = 5): number | null {
    const me = this.stmt('SELECT rating, ranked_played, created_at, id FROM accounts WHERE id = ?').get(id) as
      | { rating: number; ranked_played: number; created_at: number; id: string }
      | undefined;
    if (!me || me.ranked_played < minRanked) return null;
    const ahead = this.stmt(POSITION_SQL).get(minRanked, me.rating, me.rating, me.ranked_played, me.ranked_played, me.created_at, me.created_at, me.id) as { c: number };
    return ahead.c + 1;
  }

  // ranked pairs (a < b)

  pairCountedSince(a: string, b: string, since: number): boolean {
    const [x, y] = a < b ? [a, b] : [b, a];
    return !!this.stmt('SELECT 1 FROM ranked_pairs WHERE a = ? AND b = ? AND at >= ?').get(x, y, since);
  }

  /** Deletes pairs last counted before `before` (outside any pair window by then). Returns how many it deleted. */
  pruneRankedPairs(before: number): number {
    return this.stmt('DELETE FROM ranked_pairs WHERE at < ?').run(before).changes;
  }

  recordPair(a: string, b: string, at: number): void {
    const [x, y] = a < b ? [a, b] : [b, a];
    this.stmt('INSERT INTO ranked_pairs (a, b, at) VALUES (?, ?, ?) ON CONFLICT(a, b) DO UPDATE SET at = excluded.at').run(x, y, at);
  }
}
