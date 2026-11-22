import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Server, type Socket } from 'socket.io';
import {
  RateLimiter,
  type Ack,
  type ClientToServer,
  type MapId,
  type PlayerProfile,
  type ServerToClient,
  type WelcomeMessage,
} from '@paw/shared';
import { PlayerRegistry, type Resume } from './players';
import { createLobby, type Lobby } from './lobby';
import { createStaticHandler } from './static';
import type { Room } from './room';
import { createMatches, type Matches } from './matches';

export interface Timing { turnMs: number; graceMs: number; walkTickMs: number; resultsMs: number }
export const DEFAULT_TIMING: Timing = { turnMs: 20000, graceMs: 60000, walkTickMs: 50, resultsMs: 8000 };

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
  /** Per-IP limiter for `hello`. */
  helloLimiter: RateLimiter;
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
  /** Per-IP token bucket for hello. Default 5 burst, 0.5/s. */
  helloLimit?: { capacity: number; refillPerSec: number };
  /** Cap on live plus in-grace sessions. Default 5000. */
  maxSessions?: number;
  /** Maps selectable beyond MAP_IDS. Default none. */
  extraMaps?: readonly MapId[];
}

export async function createGameServer(opts: GameServerOptions = {}): Promise<GameServer> {
  const timing: Timing = { ...DEFAULT_TIMING, ...opts.timing };
  const now = opts.now ?? Date.now;

  const staticHandler =
    opts.staticDir && existsSync(join(opts.staticDir, 'index.html')) ? createStaticHandler(opts.staticDir) : null;
  const http = createServer((req, res) => {
    if (staticHandler) return staticHandler(req, res);
    res.writeHead(404).end();
  });
  const io: GameIo = new Server(http, {
    cors: { origin: 'http://localhost:5173' },
    maxHttpBufferSize: 16 * 1024,
  });

  const registry = new PlayerRegistry(timing.graceMs, opts.maxSessions ?? 5000);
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
    onExpire: [],
    onHello: [],
    onDisconnect: [],
    onRoomMemberRemoved: [],
    onRoomClosed: [],
    resolveResume: () => 'lobby',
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

  io.on('connection', (socket) => {
    (socket as unknown as Socket).on('hello', (payload: unknown, ack: unknown) => {
      if (typeof ack !== 'function') return;
      const reply = ack as Ack;
      try {
        if (!ctx.helloLimiter.take(socket.handshake.address, now())) {
          return reply({ ok: false, error: 'rate-limited' });
        }
        const r = registry.hello(socket.id, payload, now());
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

    lobby.register(socket);
    matches.register(socket);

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

  const sweep = setInterval(() => {
    for (const player of registry.expire(now())) {
      ctx.chatLimiter.delete(player.id);
      ctx.intentLimiter.delete(player.id);
      for (const fn of ctx.onExpire) {
        try {
          fn(player);
        } catch (err) {
          console.error('onExpire hook failed', err);
        }
      }
    }
  }, Math.min(1000, timing.graceMs / 2));
  sweep.unref();

  await new Promise<void>((res, rej) => {
    http.once('error', rej);
    http.listen(opts.port ?? 3000, () => res());
  });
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
    },
  };
}
