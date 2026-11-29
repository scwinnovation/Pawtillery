import { randomUUID } from 'node:crypto';
import { isValidLook, validateNickname, type CatLook, type ErrorCode, type PlayerProfile, type RankBadge } from '@game/shared';

/** What a signed-in session's profile takes from its account. */
export interface AccountProfile { accountId: string; nickname: string; look: CatLook; rank: RankBadge }

/** A new session's profile: a guest's, or (with `account`) a signed-in player's. */
export function createPlayerProfile(nickname: string, look: CatLook, account?: Pick<AccountProfile, 'accountId' | 'rank'>): PlayerProfile {
  const profile: PlayerProfile = { id: randomUUID(), nickname, look: { coat: look.coat, scarf: look.scarf } };
  if (account) {
    profile.accountId = account.accountId;
    profile.rank = { tier: account.rank.tier, unranked: account.rank.unranked };
  }
  return profile;
}

/** The profile of session `id` signed in to `a` (only the known fields are copied). */
const signedInProfile = (id: string, a: AccountProfile): PlayerProfile => ({
  id,
  accountId: a.accountId,
  nickname: a.nickname,
  look: { coat: a.look.coat, scarf: a.look.scarf },
  rank: { tier: a.rank.tier, unranked: a.rank.unranked },
});

export interface HelloOptions {
  /**
   * The socket is signed in to this account: its nickname and look replace the payload's, the
   * token is ignored, and the account's live or in-grace session (if any) is taken over.
   */
  account?: AccountProfile;
  /** Guests only: true when an account holds `nickname` (→ `nickname-reserved`). */
  reserved?: (nickname: string) => boolean;
}

export type Resume = 'lobby' | 'room' | 'match';

export type HelloResult =
  | { ok: true; profile: PlayerProfile; token: string; resume: Resume; resumed: boolean; replacedSocketId: string | null }
  | { ok: false; error: ErrorCode };

interface Session {
  profile: PlayerProfile;
  token: string;
  socketId: string | null;
  disconnectedAt: number | null;
  /** The client address the session was created from (per-IP cap). */
  ip: string;
}

export class PlayerRegistry {
  private sessions = new Map<string, Session>(); // by player id
  private byTokenMap = new Map<string, Session>();
  private bySocketId = new Map<string, Session>();
  /** Signed-in sessions: at most one per account. */
  private byAccountMap = new Map<string, Session>();
  /** Live plus in-grace sessions per creating IP. */
  private perIp = new Map<string, number>();

  constructor(private graceMs: number, private maxSessions = 5000, private maxSessionsPerIp = 8) {}

  /**
   * `ip` keys the per-IP session cap; resumes don't count against it. Guest sessions resume by
   * token; signed-in sessions only by their account (`opts.account`), never by token alone.
   */
  hello(socketId: string, payload: unknown, now: number, ip = '', opts: HelloOptions = {}): HelloResult {
    if (typeof payload !== 'object' || payload === null) return { ok: false, error: 'bad-request' };
    const p = payload as Record<string, unknown>;
    if (this.bySocketId.has(socketId)) return { ok: false, error: 'bad-request' };
    if (p.token !== undefined && typeof p.token !== 'string') return { ok: false, error: 'bad-request' };

    const { account } = opts;
    if (account) {
      const existing = this.byAccountMap.get(account.accountId);
      if (existing) {
        existing.profile = signedInProfile(existing.profile.id, account);
        return this.takeOver(existing, socketId);
      }
    } else if (typeof p.token === 'string') {
      const existing = this.byTokenMap.get(p.token);
      // Never turn a dead token into a fresh session: the client lets the player pick again.
      // A signed-in session's token is dead to a socket without that account (signed out).
      if (!existing || existing.profile.accountId !== undefined) return { ok: false, error: 'session-expired' };
      return this.takeOver(existing, socketId);
    }

    if (this.sessions.size >= this.maxSessions) return { ok: false, error: 'rate-limited' };
    if ((this.perIp.get(ip) ?? 0) >= this.maxSessionsPerIp) return { ok: false, error: 'rate-limited' };
    let profile: PlayerProfile;
    if (account) {
      // The account owns its nickname: a guest holding it meanwhile doesn't block it.
      profile = createPlayerProfile(account.nickname, account.look, account);
    } else {
      const nickname = validateNickname(p.nickname);
      if (nickname === null) return { ok: false, error: 'nickname-invalid' };
      if (!isValidLook(p.look)) return { ok: false, error: 'bad-request' };
      if (opts.reserved?.(nickname)) return { ok: false, error: 'nickname-reserved' };
      if (this.nicknameInUse(nickname)) return { ok: false, error: 'nickname-taken' };
      // Only the known fields: anything else the client sent would be rebroadcast to everyone.
      profile = createPlayerProfile(nickname, p.look);
    }

    const session: Session = { profile, token: randomUUID(), socketId, disconnectedAt: null, ip };
    this.perIp.set(ip, (this.perIp.get(ip) ?? 0) + 1);
    this.sessions.set(profile.id, session);
    this.byTokenMap.set(session.token, session);
    this.bySocketId.set(socketId, session);
    if (account) this.byAccountMap.set(account.accountId, session);
    return { ok: true, profile, token: session.token, resume: 'lobby', resumed: false, replacedSocketId: null };
  }

  /** Moves a live or in-grace session onto `socketId` (its old socket, if any, is the caller's to drop). */
  private takeOver(s: Session, socketId: string): HelloResult {
    const replacedSocketId = s.socketId;
    if (replacedSocketId) this.bySocketId.delete(replacedSocketId);
    s.socketId = socketId;
    s.disconnectedAt = null;
    this.bySocketId.set(socketId, s);
    return { ok: true, profile: s.profile, token: s.token, resume: 'lobby', resumed: true, replacedSocketId };
  }

  /** True when a live or in-grace session other than `exceptPlayerId` goes by `nickname` (any case). */
  nicknameInUse(nickname: string, exceptPlayerId?: string): boolean {
    const lower = nickname.toLowerCase();
    for (const s of this.sessions.values()) {
      if (s.profile.id !== exceptPlayerId && s.profile.nickname.toLowerCase() === lower) return true;
    }
    return false;
  }

  /**
   * Signs session `playerId` in to an account, or refreshes its account fields (rename, look).
   * False when there is no such session, it belongs to another account, or the account already
   * has another session.
   */
  bindAccount(playerId: string, account: AccountProfile): boolean {
    const s = this.sessions.get(playerId);
    if (!s) return false;
    if (s.profile.accountId !== undefined && s.profile.accountId !== account.accountId) return false;
    const holder = this.byAccountMap.get(account.accountId);
    if (holder && holder !== s) return false;
    s.profile = signedInProfile(s.profile.id, account);
    this.byAccountMap.set(account.accountId, s);
    return true;
  }

  /** True if the account has a live or in-grace session. */
  hasAccount(accountId: string): boolean {
    return this.byAccountMap.has(accountId);
  }

  /** The profile of the account's live or in-grace session, if it has one. */
  byAccount(accountId: string): PlayerProfile | null {
    return this.byAccountMap.get(accountId)?.profile ?? null;
  }

  /** Starts the grace period. Returns null if the socket had no (current) session. */
  onDisconnect(socketId: string, now: number): PlayerProfile | null {
    const s = this.bySocketId.get(socketId);
    if (!s) return null;
    this.bySocketId.delete(socketId);
    s.socketId = null;
    s.disconnectedAt = now;
    return s.profile;
  }

  /** Removes and returns sessions that have been disconnected longer than the grace period. */
  expire(now: number): PlayerProfile[] {
    const out: PlayerProfile[] = [];
    for (const s of [...this.sessions.values()]) {
      if (s.disconnectedAt !== null && now - s.disconnectedAt > this.graceMs) {
        this.drop(s);
        out.push(s.profile);
      }
    }
    return out;
  }

  /** Removes a session at once, connected or not (`session.end`). Returns null if there was none. */
  end(playerId: string): PlayerProfile | null {
    const s = this.sessions.get(playerId);
    if (!s) return null;
    this.drop(s);
    return s.profile;
  }

  /** True if `token` resumes a live or in-grace session. */
  hasToken(token: unknown): boolean {
    return typeof token === 'string' && this.byTokenMap.has(token);
  }

  /** The profile of the live or in-grace session `token` resumes, without touching it. */
  byToken(token: string): PlayerProfile | null {
    return this.byTokenMap.get(token)?.profile ?? null;
  }

  private drop(s: Session): void {
    this.sessions.delete(s.profile.id);
    this.byTokenMap.delete(s.token);
    if (s.socketId !== null) this.bySocketId.delete(s.socketId);
    if (s.profile.accountId !== undefined) this.byAccountMap.delete(s.profile.accountId);
    const n = (this.perIp.get(s.ip) ?? 0) - 1;
    if (n > 0) this.perIp.set(s.ip, n);
    else this.perIp.delete(s.ip);
  }

  bySocket(socketId: string): PlayerProfile | null {
    return this.bySocketId.get(socketId)?.profile ?? null;
  }

  byId(playerId: string): PlayerProfile | null {
    return this.sessions.get(playerId)?.profile ?? null;
  }

  socketOf(playerId: string): string | null {
    return this.sessions.get(playerId)?.socketId ?? null;
  }

  onlineCount(): number {
    return this.bySocketId.size;
  }
}
