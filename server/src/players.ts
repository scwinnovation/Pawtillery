import { randomUUID } from 'node:crypto';
import { isValidLook, validateNickname, type CatLook, type ErrorCode, type PlayerProfile } from '@paw/shared';

/** Single place phase 2 swaps for real accounts. */
export function createPlayerProfile(nickname: string, look: CatLook): PlayerProfile {
  return { id: randomUUID(), nickname, look };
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
  /** Live plus in-grace sessions per creating IP. */
  private perIp = new Map<string, number>();

  constructor(private graceMs: number, private maxSessions = 5000, private maxSessionsPerIp = 8) {}

  /** `ip` keys the per-IP session cap; resumes don't count against it. */
  hello(socketId: string, payload: unknown, now: number, ip = ''): HelloResult {
    if (typeof payload !== 'object' || payload === null) return { ok: false, error: 'bad-request' };
    const p = payload as Record<string, unknown>;
    if (this.bySocketId.has(socketId)) return { ok: false, error: 'bad-request' };
    if (p.token !== undefined && typeof p.token !== 'string') return { ok: false, error: 'bad-request' };

    if (typeof p.token === 'string') {
      const existing = this.byTokenMap.get(p.token);
      // Never turn a dead token into a fresh session: the client lets the player pick again.
      if (!existing) return { ok: false, error: 'session-expired' };
      const replacedSocketId = existing.socketId;
      if (replacedSocketId) this.bySocketId.delete(replacedSocketId);
      existing.socketId = socketId;
      existing.disconnectedAt = null;
      this.bySocketId.set(socketId, existing);
      return { ok: true, profile: existing.profile, token: existing.token, resume: 'lobby', resumed: true, replacedSocketId };
    }

    if (this.sessions.size >= this.maxSessions) return { ok: false, error: 'rate-limited' };
    if ((this.perIp.get(ip) ?? 0) >= this.maxSessionsPerIp) return { ok: false, error: 'rate-limited' };
    const nickname = validateNickname(p.nickname);
    if (nickname === null) return { ok: false, error: 'nickname-invalid' };
    if (!isValidLook(p.look)) return { ok: false, error: 'bad-request' };
    const lower = nickname.toLowerCase();
    for (const s of this.sessions.values()) {
      if (s.profile.nickname.toLowerCase() === lower) return { ok: false, error: 'nickname-taken' };
    }

    const session: Session = {
      // Only the known fields: anything else the client sent would be rebroadcast to everyone.
      profile: createPlayerProfile(nickname, { coat: p.look.coat, scarf: p.look.scarf }),
      token: randomUUID(),
      socketId,
      disconnectedAt: null,
      ip,
    };
    this.perIp.set(ip, (this.perIp.get(ip) ?? 0) + 1);
    this.sessions.set(session.profile.id, session);
    this.byTokenMap.set(session.token, session);
    this.bySocketId.set(socketId, session);
    return { ok: true, profile: session.profile, token: session.token, resume: 'lobby', resumed: false, replacedSocketId: null };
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
