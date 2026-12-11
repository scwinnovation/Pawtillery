import { createServer, type IncomingMessage } from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Server, type Socket } from 'socket.io';
import {
  PAIR_WINDOW_MS,
  RateLimiter,
  type Ack,
  type ClientToServer,
  type MapId,
  type PlayerProfile,
  type ServerToClient,
  type WelcomeMessage,
} from '@game/shared';
import { PlayerRegistry, type Resume } from './players';
import { createLobby, type Lobby } from './lobby';
import { createStaticHandler } from './static';
import type { Room } from './room';
import { createMatches, type Matches } from './matches';
import { openDb } from './db/index';
import { Store, type AccountRow, type PendingIdentity } from './db/store';
import { createAuthRouter, hashSessionId, requestOrigin, sessionIdFrom } from './auth/router';
import { accountProfile, createAccounts } from './accounts';
import type { ProviderConfig } from './auth/providers';

export interface Timing { turnMs: number; graceMs: number; walkTickMs: number; resultsMs: number }
export const DEFAULT_TIMING: Timing = { turnMs: 20000, graceMs: 60000, walkTickMs: 50, resultsMs: 8000 };

/** How often the sweep deletes expired auth sessions and ranked pairs outside the pair window. */
const SESSION_PURGE_MS = 60_000;
/** How often the sweep trims match history (a scan of the whole table, so rarely). */
const HISTORY_PRUNE_MS = 60 * 60_000;
/** Match history rows kept per account (profiles show the newest `PROFILE_HISTORY`). */
export const HISTORY_KEEP = 50;

/** The Vite dev server's origin: outside production it may also bring a `game_sid` cookie to a socket. */
const VITE_DEV_ORIGIN = 'http://localhost:5173';

/** Running matches allowed at once (each holds a full terrain array). */
export const DEFAULT_MAX_MATCHES = 300;

export type GameIo = Server<ClientToServer, ServerToClient>;
export type GameSocket = Socket<ClientToServer, ServerToClient>;

export interface HandleOptions {
  /** Count against the per-player intent rate limiter (20 burst, 10/s). */
  intent?: boolean;
}

/** Shared state handed to every feature module (lobby now, rooms and matches later). */
export interface Ctx {
  io: GameIo;
  registry: PlayerRegistry;
  timing: Timing;
  /** Maps accepted in room.create and room.settings beyond MAP_IDS (the e2e map in e2e mode). */
  extraMaps: readonly MapId[];
  seed: () => number;
  now: () => number;
  chatLimiter: RateLimiter;
  intentLimiter: RateLimiter;
  /** Per-IP limiter for `hello` that would start a new session. */
  helloLimiter: RateLimiter;
  /** Per-IP limiter for `hello` with a known token (roomier, so a mass reconnect gets through). */
  resumeLimiter: RateLimiter;
  /** room.start refuses while this many matches are running. */
  maxMatches: number;
  /** Run when a session's grace period lapses (modules add cleanup here). Each runs isolated. */
  onExpire: Array<(player: PlayerProfile) => void>;
  /** Run after a successful hello (fresh or resumed), once the socket has been placed. */
  onHello: Array<(socket: GameSocket, player: PlayerProfile, info: HelloInfo) => void>;
  /** Run when a player's current socket disconnects (grace period starts). */
  onDisconnect: Array<(socket: GameSocket, player: PlayerProfile) => void>;
  /** Decides where a hello'd player lands. Only 'lobby' joins the lobby room. Later tasks replace this. */
  resolveResume: (player: PlayerProfile) => Resume;
  /** Set by the match runner (Task 14): called by room.start before the room flips to 'playing'. */
  startMatch?: (room: Room) => void;
  /** Run from the lobby when a member leaves, is kicked or expires, before an emptied room is deleted. */
  onRoomMemberRemoved: Array<(room: Room, playerId: string, reason: 'leave' | 'kick' | 'expire') => void>;
  /** Run when an emptied room is deleted. */
  onRoomClosed: Array<(room: Room) => void>;
  /** The lobby/rooms module (set once createLobby runs). */
  lobby?: Lobby;
  /** The match runners (set once createMatches runs). */
  matches?: Matches;
  /** Accounts, identities, sessions and history. */
  store: Store;
  /**
   * The signed-in account of a socket. Its `game_sid` session is resolved at connection (only from
   * a trusted Origin) and re-validated on every call: when that session was deleted (logout,
   * expiry, account deletion) or now points to another account, the socket is disconnected (on the
   * next tick, so an ack sent now still goes out) and this returns null. Null for guests and
   * pending signups. Call it for every account-dependent action.
   */
  sessionAccount(socket: GameSocket): AccountRow | null;
  /**
   * For read-only views (`profile.get`, `leaderboard.get`): the socket's account if its session is
   * still valid, else null (treat it as a guest). Never disconnects.
   */
  peekAccount(socket: GameSocket): AccountRow | null;
  /**
   * Pushes an account's current nickname, look and rank onto its live session (if any): the
   * registry profile, its room seat (room.state broadcast) and `account.state` to its socket.
   * Call after changing the account in the store (e.g. match rewards).
   */
  syncAccount(accountId: string): void;
  /** The pending signup of a socket's `game_sid` session, or null. Re-validated like `sessionAccount`. */
  pendingOfSocket(socket: GameSocket): PendingIdentity | null;
  /** The sha256 of the `game_sid` the socket connected with (Origin-checked), or null for guests. */
  sessionHashOf(socket: GameSocket): string | null;
  /** The socket's session was just signed in to `accountId` (a finished signup attached it). */
  setSocketAccount(socket: GameSocket, accountId: string): void;
  /** Ends a player's session now, the way a lapsed grace period would (leave or forfeit, free its keys). */
  endSession(playerId: string): void;
  /** Run when a sign-in turns a live guest into a new account: `(guest player id, account)`. Each runs isolated. */
  onAccountBound: Array<(playerId: string, account: AccountRow) => void>;
  /**
   * Register a client event that needs a session. Guards a missing ack, resolves the player,
   * applies the intent limiter and never lets a handler throw.
   */
  handle(
    socket: GameSocket,
    event: Exclude<keyof ClientToServer, 'hello'>,
    fn: (player: PlayerProfile, payload: unknown, ack: Ack, socket: GameSocket) => void,
    opts?: HandleOptions,
  ): void;
}

export interface HelloInfo { resumed: boolean; replacedSocketId: string | null; resume: Resume }

export interface GameServer { port: number; ctx: Ctx; close(): Promise<void> }

export interface GameServerOptions {
  port?: number;
  staticDir?: string;
  timing?: Partial<Timing>;
  seed?: () => number;
  now?: () => number;
  /** Per-IP token bucket for a hello that would start a new session. Default 5 burst, 0.5/s. */
  helloLimit?: { capacity: number; refillPerSec: number };
  /** Per-IP token bucket for a hello that resumes a known token. Default 30 burst, 5/s. */
  resumeLimit?: { capacity: number; refillPerSec: number };
  /** Cap on live plus in-grace sessions. Default 5000. */
  maxSessions?: number;
  /** Cap on live plus in-grace sessions created from one IP. Default 8. */
  maxSessionsPerIp?: number;
  /** Cap on matches running at once. Default DEFAULT_MAX_MATCHES. */
  maxMatches?: number;
  /**
   * Behind a reverse proxy: key the per-IP limits on the first `X-Forwarded-For` address.
   * Only turn on when a proxy you control sets that header. Default false.
   */
  trustProxy?: boolean;
  /** Maps selectable beyond MAP_IDS. Default none. */
  extraMaps?: readonly MapId[];
  /** The SQLite database file. Default ':memory:'. */
  dataFile?: string;
  /** The public origin, e.g. `https://game.example`. An `https:` URL makes every auth cookie Secure. */
  publicUrl?: string;
  /** Signs the OAuth state cookie. Default: random per process. */
  sessionSecret?: string;
  /** Enables the local-only dev sign-in provider. Never in production. Default false. */
  devAuth?: boolean;
  /** Real OAuth sign-in providers (Google). They need `publicUrl`. Default none. */
  providers?: ProviderConfig[];
  /** Talks to the providers' token and userinfo endpoints (tests stub it). Default the global fetch. */
  fetchImpl?: typeof fetch;
}

/** The origin of an http(s) URL that is just an origin (a trailing `/` is fine), else null. */
export function publicOrigin(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const bare = url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
  return (url.protocol === 'http:' || url.protocol === 'https:') && bare ? url.origin : null;
}

export async function createGameServer(opts: GameServerOptions = {}): Promise<GameServer> {
  // Defence in depth: optionsFromEnv already refuses GAME_DEV_AUTH in production.
  if (opts.devAuth && process.env.NODE_ENV === 'production') {
    throw new Error('devAuth is not allowed with NODE_ENV=production: the dev provider signs anyone in as anyone');
  }
  const publicUrl = opts.publicUrl === undefined ? undefined : publicOrigin(opts.publicUrl);
  if (publicUrl === null) throw new Error(`publicUrl must be an http(s) origin such as https://game.example, got ${JSON.stringify(opts.publicUrl)}`);
  const providers = opts.providers ?? [];
  if (providers.some((p) => p.id === 'dev')) throw new Error('the dev provider is enabled with devAuth, not providers');
  if (providers.length > 0 && !publicUrl) {
    throw new Error(`publicUrl is required for sign-in with ${providers.map((p) => p.id).join(', ')}: it builds the redirect_uri`);
  }
  const timing: Timing = { ...DEFAULT_TIMING, ...opts.timing };
  const now = opts.now ?? Date.now;

  const db = openDb(opts.dataFile ?? ':memory:');
  const store = new Store(db);

  /** The client's address for the per-IP limits. */
  const clientIp = (headers: IncomingMessage['headers'], address: string): string => {
    if (opts.trustProxy) {
      const xff = headers['x-forwarded-for'];
      const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
      if (first) return first;
    }
    return address;
  };

  const staticHandler =
    opts.staticDir && existsSync(join(opts.staticDir, 'index.html')) ? createStaticHandler(opts.staticDir) : null;
  // Set once ctx exists (below); requests only arrive after listen.
  let authRouter: ReturnType<typeof createAuthRouter> | null = null;
  const http = createServer((req, res) => {
    if (authRouter?.handle(req, res)) return;
    if (staticHandler) return staticHandler(req, res);
    res.writeHead(404).end();
  });
  const io: GameIo = new Server(http, {
    cors: { origin: 'http://localhost:5173' },
    maxHttpBufferSize: 16 * 1024,
  });

  const registry = new PlayerRegistry(timing.graceMs, opts.maxSessions ?? 5000, opts.maxSessionsPerIp ?? 8);
  /** Each socket's `game_sid` session as resolved at connection: its hash and the account it was for. */
  const socketSessions = new WeakMap<GameSocket, { idHash: string; accountId: string | null }>();
  /** Origins whose sockets may bring a `game_sid` cookie, besides the request's own. */
  const trustedOrigins = new Set([
    ...(publicUrl ? [publicUrl] : []),
    ...(process.env.NODE_ENV !== 'production' ? [VITE_DEV_ORIGIN] : []),
  ]);
  /**
   * The socket's session re-read from the store: null for guests, 'revoked' (and the socket hears
   * `session.revoked`, then is dropped) when it was deleted, expired or switched to another account
   * since the socket connected.
   */
  const authOf = (socket: GameSocket, revoke = true) => {
    const s = socketSessions.get(socket);
    if (!s) return null;
    const row = store.getSession(s.idHash, now());
    const account = row?.accountId ? store.getAccount(row.accountId) : null;
    if (!row || row.accountId !== s.accountId || (row.accountId && !account)) {
      if (!revoke) return 'revoked' as const;
      socketSessions.delete(socket);
      // Tell the client why first, so it says "signed out" rather than "open in another tab".
      socket.emit('session.revoked', { reason: 'signed-out' });
      setImmediate(() => socket.disconnect(true));
      return 'revoked' as const;
    }
    return { account, pending: row.pending };
  };
  const ctx: Ctx = {
    io,
    registry,
    timing,
    extraMaps: opts.extraMaps ?? [],
    // A match seed: a uint32 (the engine's RNG truncates to one).
    seed: opts.seed ?? (() => Math.floor(Math.random() * 0x1_0000_0000)),
    now,
    chatLimiter: new RateLimiter(3, 1),
    intentLimiter: new RateLimiter(20, 10),
    helloLimiter: new RateLimiter(opts.helloLimit?.capacity ?? 5, opts.helloLimit?.refillPerSec ?? 0.5),
    resumeLimiter: new RateLimiter(opts.resumeLimit?.capacity ?? 30, opts.resumeLimit?.refillPerSec ?? 5),
    maxMatches: opts.maxMatches ?? DEFAULT_MAX_MATCHES,
    onExpire: [],
    onHello: [],
    onDisconnect: [],
    onRoomMemberRemoved: [],
    onRoomClosed: [],
    resolveResume: () => 'lobby',
    store,
    sessionAccount(socket) {
      const auth = authOf(socket);
      return auth && auth !== 'revoked' ? auth.account : null;
    },
    peekAccount(socket) {
      const auth = authOf(socket, false);
      return auth && auth !== 'revoked' ? auth.account : null;
    },
    syncAccount: (accountId) => accounts.syncAccount(accountId),
    pendingOfSocket(socket) {
      const auth = authOf(socket);
      return auth && auth !== 'revoked' ? auth.pending : null;
    },
    sessionHashOf: (socket) => socketSessions.get(socket)?.idHash ?? null,
    setSocketAccount(socket, accountId) {
      const s = socketSessions.get(socket);
      if (s) s.accountId = accountId;
    },
    endSession(playerId) {
      const ended = registry.end(playerId);
      if (ended) expireSession(ended);
      lobby.scheduleState();
    },
    onAccountBound: [],
    handle(socket, event, fn, hopts = {}) {
      (socket as unknown as Socket).on(event, (payload: unknown, ack: unknown) => {
        if (typeof ack !== 'function') return;
        const reply = ack as Ack;
        try {
          const player = registry.bySocket(socket.id);
          if (!player) return reply({ ok: false, error: 'bad-request' });
          if (hopts.intent && !ctx.intentLimiter.take(player.id, now())) {
            return reply({ ok: false, error: 'rate-limited' });
          }
          fn(player, payload, reply, socket);
        } catch {
          reply({ ok: false, error: 'bad-request' });
        }
      });
    },
  };

  const lobby = createLobby(ctx);
  ctx.lobby = lobby;
  const matches = createMatches(ctx);
  ctx.matches = matches;
  const accounts = createAccounts(ctx);

  authRouter = createAuthRouter(ctx, {
    publicUrl,
    sessionSecret: opts.sessionSecret ?? randomBytes(32).toString('base64url'),
    devAuth: opts.devAuth ?? false,
    providers,
    fetchImpl: opts.fetchImpl ?? fetch,
    trustProxy: opts.trustProxy ?? false,
    clientIp: (req) => clientIp(req.headers, req.socket.remoteAddress ?? ''),
  });

  /** A session is gone for good (grace lapsed, or session.end): free its keys and run the cleanup hooks. */
  const expireSession = (player: PlayerProfile) => {
    ctx.chatLimiter.delete(player.id);
    ctx.intentLimiter.delete(player.id);
    for (const fn of ctx.onExpire) {
      try {
        fn(player);
      } catch (err) {
        console.error('onExpire hook failed', err);
      }
    }
  };

  /**
   * A cookie only counts from this site's own pages: an Origin equal to the request's own, the
   * public one, or Vite's in dev. Browsers send same-origin polling GETs without an Origin; those
   * count when `Sec-Fetch-Site` (set by the browser, never by a page) says `same-origin`.
   */
  const originTrusted = (socket: GameSocket) => {
    const { origin, 'sec-fetch-site': fetchSite } = socket.handshake.headers;
    if (origin === undefined) return fetchSite === 'same-origin';
    return origin === requestOrigin(socket.request, opts.trustProxy ?? false) || trustedOrigins.has(origin);
  };

  io.on('connection', (socket) => {
    const sid = sessionIdFrom(socket.handshake.headers.cookie);
    if (sid && originTrusted(socket)) {
      const idHash = hashSessionId(sid);
      const session = store.getSession(idHash, now());
      if (session) socketSessions.set(socket, { idHash, accountId: session.accountId });
    }

    (socket as unknown as Socket).on('hello', (payload: unknown, ack: unknown) => {
      if (typeof ack !== 'function') return;
      const reply = ack as Ack;
      try {
        const auth = authOf(socket);
        // Signed out (or switched) since connecting: the socket is being dropped, so it reconnects afresh.
        if (auth === 'revoked') return reply({ ok: false, error: 'session-expired' });
        const account = auth?.account ?? null;
        const ip = clientIp(socket.handshake.headers, socket.handshake.address);
        const resuming = account
          ? registry.hasAccount(account.id)
          : registry.hasToken((payload as { token?: unknown } | null)?.token);
        if (!(resuming ? ctx.resumeLimiter : ctx.helloLimiter).take(ip, now())) {
          return reply({ ok: false, error: 'rate-limited' });
        }
        const r = registry.hello(
          socket.id,
          payload,
          now(),
          ip,
          account ? { account: accountProfile(account) } : { reserved: (nickname) => store.isNicknameTaken(nickname) },
        );
        if (!r.ok) return reply(r);
        if (r.replacedSocketId) io.sockets.sockets.get(r.replacedSocketId)?.disconnect(true);
        const resume = ctx.resolveResume(r.profile);
        if (resume === 'lobby') lobby.join(socket);
        const welcome: WelcomeMessage = { token: r.token, you: r.profile, resume };
        socket.emit('welcome', welcome);
        reply({ ok: true, value: welcome });
        if (resume === 'lobby') lobby.sendState(socket);
        lobby.scheduleState();
        const info: HelloInfo = { resumed: r.resumed, replacedSocketId: r.replacedSocketId, resume };
        for (const fn of ctx.onHello) {
          try {
            fn(socket, r.profile, info);
          } catch (err) {
            console.error('onHello hook failed', err);
          }
        }
      } catch {
        reply({ ok: false, error: 'bad-request' });
      }
    });

    // Ends the session now, the way a lapsed grace period would, then drops the socket.
    ctx.handle(socket, 'session.end', (player, _payload, ack, sock) => {
      ctx.endSession(player.id);
      ack({ ok: true });
      sock.disconnect(true);
    });
    lobby.register(socket);
    matches.register(socket);
    accounts.register(socket);

    socket.on('disconnect', () => {
      const player = registry.onDisconnect(socket.id, now());
      if (!player) return;
      for (const fn of ctx.onDisconnect) {
        try {
          fn(socket, player);
        } catch (err) {
          console.error('onDisconnect hook failed', err);
        }
      }
      lobby.scheduleState();
    });
  });

  let lastPurge = -Infinity;
  let lastHistoryPrune = -Infinity;
  const sweep = setInterval(() => {
    const t = now();
    if (t - lastPurge >= SESSION_PURGE_MS) {
      lastPurge = t;
      try {
        store.purgeExpiredSessions(t);
        store.pruneRankedPairs(t - PAIR_WINDOW_MS);
      } catch (err) {
        console.error('session or ranked pair purge failed', err);
      }
      authRouter?.prune(t);
    }
    if (t - lastHistoryPrune >= HISTORY_PRUNE_MS) {
      lastHistoryPrune = t;
      try {
        store.pruneHistory(HISTORY_KEEP);
      } catch (err) {
        console.error('match history prune failed', err);
      }
    }
    for (const player of registry.expire(t)) expireSession(player);
    // Full buckets carry no state: dropping them keeps the per-IP maps from growing forever.
    ctx.helloLimiter.prune(t);
    ctx.resumeLimiter.prune(t);
  }, Math.min(1000, timing.graceMs / 2));
  sweep.unref();

  try {
    await new Promise<void>((res, rej) => {
      http.once('error', rej);
      http.listen(opts.port ?? 3000, () => res());
    });
  } catch (err) {
    clearInterval(sweep);
    db.close();
    throw err;
  }
  const addr = http.address();
  const port = typeof addr === 'object' && addr ? addr.port : (opts.port ?? 3000);

  return {
    port,
    ctx,
    async close() {
      clearInterval(sweep);
      matches.close();
      lobby.close();
      await new Promise<void>((res) => void io.close(() => res()));
      db.close();
    },
  };
}
