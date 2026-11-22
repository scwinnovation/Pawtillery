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
}

export class PlayerRegistry {
  private sessions = new Map<string, Session>(); // by player id
  private byToken = new Map<string, Session>();
  private bySocketId = new Map<string, Session>();

  constructor(private graceMs: number, private maxSessions = 5000) {}

  hello(socketId: string, payload: unknown, now: number): HelloResult {
    if (typeof payload !== 'object' || payload === null) return { ok: false, error: 'bad-request' };
    const p = payload as Record<string, unknown>;
    if (this.bySocketId.has(socketId)) return { ok: false, error: 'bad-request' };
    if (p.token !== undefined && typeof p.token !== 'string') return { ok: false, error: 'bad-request' };

    const existing = typeof p.token === 'string' ? this.byToken.get(p.token) : undefined;
    if (existing) {
      const replacedSocketId = existing.socketId;
      if (replacedSocketId) this.bySocketId.delete(replacedSocketId);
      existing.socketId = socketId;
      existing.disconnectedAt = null;
      this.bySocketId.set(socketId, existing);
      return { ok: true, profile: existing.profile, token: existing.token, resume: 'lobby', resumed: true, replacedSocketId };
    }

    if (this.sessions.size >= this.maxSessions) return { ok: false, error: 'rate-limited' };
    const nickname = validateNickname(p.nickname);
    if (nickname === null) return { ok: false, error: 'nickname-invalid' };
    if (!isValidLook(p.look)) return { ok: false, error: 'bad-request' };
    const lower = nickname.toLowerCase();
    for (const s of this.sessions.values()) {
      if (s.profile.nickname.toLowerCase() === lower) return { ok: false, error: 'nickname-taken' };
    }

    const session: Session = {
      profile: createPlayerProfile(nickname, p.look),
      token: randomUUID(),
      socketId,
      disconnectedAt: null,
    };
    this.sessions.set(session.profile.id, session);
    this.byToken.set(session.token, session);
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
        this.sessions.delete(s.profile.id);
        this.byToken.delete(s.token);
        out.push(s.profile);
      }
    }
    return out;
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
