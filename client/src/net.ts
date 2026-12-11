import { io, type ManagerOptions, type Socket, type SocketOptions } from 'socket.io-client';
import {
  isValidLook,
  type AckResult,
  type Look,
  type ClientToServer,
  type ErrorCode,
  type ServerToClient,
} from '@game/shared';

export type GameSocket = Socket<ServerToClient, ClientToServer>;

/** Client-side failure when the server never answers an ack. */
export type TimeoutResult = { ok: false; error: 'timeout' };
export type RequestResult = AckResult | TimeoutResult;

export const ACK_TIMEOUT_MS = 8000;

/**
 * WebSocket first: its handshake carries an Origin, which the server needs before it trusts the
 * session cookie. Polling is the fallback for networks that block WebSockets (its same-origin GETs
 * rely on Sec-Fetch-Site); engine.io only falls back after a failure with `tryAllTransports`.
 */
export const SOCKET_OPTIONS = {
  autoConnect: true,
  transports: ['websocket', 'polling'],
  tryAllTransports: true,
} satisfies Partial<ManagerOptions & SocketOptions>;

/** Connects to the same origin (Vite proxies /socket.io to the game server in dev). */
export function connect(): GameSocket {
  return io(SOCKET_OPTIONS);
}

/**
 * Emits a client intent and resolves with the server's ack. Never rejects: a lost ack
 * resolves as `{ ok: false, error: 'timeout' }`.
 */
export function request<E extends keyof ClientToServer>(
  sock: GameSocket,
  event: E,
  payload: Parameters<ClientToServer[E]>[0],
): Promise<RequestResult> {
  return new Promise((resolve) => {
    // The generic event name defeats socket.io's per-event typing; the map above keeps callers typed.
    const emitter = sock.timeout(ACK_TIMEOUT_MS) as unknown as {
      emit(ev: string, payload: unknown, cb: (err: Error | null, res: AckResult) => void): void;
    };
    emitter.emit(event, payload, (err, res) => resolve(err ? { ok: false, error: 'timeout' } : res));
  });
}

/** Subscribes to a server event and returns the matching unsubscribe. */
export function listen<E extends keyof ServerToClient>(sock: GameSocket, event: E, fn: ServerToClient[E]): () => void {
  // Same per-event typing limitation as `request`.
  const s = sock as unknown as { on(ev: string, fn: unknown): void; off(ev: string, fn: unknown): void };
  s.on(event, fn);
  return () => s.off(event, fn);
}

const ERROR_TEXT: Record<ErrorCode | 'timeout', string> = {
  'nickname-invalid': 'Names are 3–16 letters, digits, _ or -.',
  'nickname-taken': 'That name is taken — try another!',
  'bad-request': "That didn't work. Please try again.",
  'room-not-found': 'That room is gone.',
  'room-full': "That's full — no room in the garden!",
  'wrong-password': 'Wrong password.',
  'not-host': 'Only the host can do that.',
  'cannot-start': 'Everyone needs to be ready, with a player on each team.',
  'rate-limited': 'Whoa, slow down a little!',
  'not-in-room': "You're not in a room any more.",
  'session-expired': 'Welcome back! Pick your character and jump in.',
  'not-signed-in': 'Sign in first to do that.',
  'nickname-reserved': 'That name belongs to a saved player — try another!',
  'rename-too-soon': 'You can only rename once every 30 days.',
  'ranked-requires-account': 'Ranked rooms are for signed-in players.',
  'not-your-turn': "It's not your turn.",
  'match-over': 'The match is over.',
  'bad-angle': "That angle won't work.",
  'bad-power': "That power won't work.",
  'ss-not-ready': 'Your special shot is not charged yet.',
  'item-unavailable': "You don't have that item.",
  'item-already-used': 'You already used an item this turn.',
  'item-not-allowed': "That item can't be used right now.",
  'no-move-left': 'Out of moves this turn.',
  timeout: "The server didn't answer. Check your connection.",
};

/** A friendly message for a server error code. */
export function errorText(code: ErrorCode | 'timeout'): string {
  return ERROR_TEXT[code] ?? ERROR_TEXT['bad-request'];
}

// ---- localStorage ----

const TOKEN_KEY = 'game.token';
const PROFILE_KEY = 'game.profile';

export interface SavedProfile { nickname: string; look: Look }

export function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage blocked (private mode): the game still works, it just won't remember.
  }
}

/**
 * The saved nickname and character, or null. A profile whose look is not exactly a known character
 * (an old build's look, a character since removed) counts as none: nothing is pre-selected.
 */
export function loadProfile(): SavedProfile | null {
  const raw = read(PROFILE_KEY);
  if (raw === null) return null;
  try {
    const p = JSON.parse(raw) as unknown;
    if (typeof p !== 'object' || p === null) return null;
    const { nickname, look } = p as Record<string, unknown>;
    if (typeof nickname !== 'string' || !isValidLook(look)) return null;
    return { nickname, look: { character: look.character } };
  } catch {
    return null;
  }
}

export function saveProfile(p: SavedProfile): void {
  write(PROFILE_KEY, JSON.stringify({ nickname: p.nickname, look: p.look }));
}

/** Forgets the saved nickname and look (a deleted account leaves nothing behind). */
export function clearProfile(): void {
  write(PROFILE_KEY, null);
}

export function loadToken(): string | null {
  return read(TOKEN_KEY);
}

/** `null` forgets the token. */
export function saveToken(t: string | null): void {
  write(TOKEN_KEY, t);
}
