import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { Server, type Socket } from 'socket.io';
import {
  RateLimiter,
  type Ack,
  type ClientToServer,
  type PlayerProfile,
  type ServerToClient,
  type WelcomeMessage,
} from '@paw/shared';
import { PlayerRegistry } from './players';
import { createLobby } from './lobby';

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
  seed: () => number;
  now: () => number;
  chatLimiter: RateLimiter;
  intentLimiter: RateLimiter;
  /** Run when a session's grace period lapses (modules add cleanup here). */
  onExpire: Array<(player: PlayerProfile) => void>;
  /**
   * Register a client event that needs a session. Guards a missing ack, resolves the player,
   * applies the intent limiter and never lets a handler throw.
   */
  handle(
    socket: GameSocket,
    event: Exclude<keyof ClientToServer, 'hello'>,
    fn: (player: PlayerProfile, payload: unknown, ack: Ack) => void,
    opts?: HandleOptions,
  ): void;
}

export interface GameServer { port: number; close(): Promise<void> }

export interface GameServerOptions {
  port?: number;
  staticDir?: string;
  timing?: Partial<Timing>;
  seed?: () => number;
  now?: () => number;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function serveStatic(root: string) {
  const rootDir = resolve(root);
  const send = (res: ServerResponse, file: string, head: boolean) => {
    const body = readFileSync(file);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': body.length,
    });
    res.end(head ? undefined : body);
  };
  return (req: IncomingMessage, res: ServerResponse) => {
    const head = req.method === 'HEAD';
    if (req.method !== 'GET' && !head) {
      res.writeHead(405).end();
      return;
    }
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (pathname.includes('\0')) {
      res.writeHead(400).end();
      return;
    }
    const file = resolve(join(rootDir, normalize(pathname)));
    if (file !== rootDir && !file.startsWith(rootDir + sep)) {
      res.writeHead(403).end();
      return;
    }
    if (existsSync(file) && statSync(file).isFile()) return send(res, file, head);
    // SPA fallback for route-like paths; missing assets stay 404.
    if (extname(pathname) === '') return send(res, join(rootDir, 'index.html'), head);
    res.writeHead(404).end();
  };
}

export async function createGameServer(opts: GameServerOptions = {}): Promise<GameServer> {
  const timing: Timing = { ...DEFAULT_TIMING, ...opts.timing };
  const now = opts.now ?? Date.now;

  const staticHandler =
    opts.staticDir && existsSync(join(opts.staticDir, 'index.html')) ? serveStatic(opts.staticDir) : null;
  const http = createServer((req, res) => {
    if (staticHandler) return staticHandler(req, res);
    res.writeHead(404).end();
  });
  const io: GameIo = new Server(http, { cors: { origin: 'http://localhost:5173' } });

  const registry = new PlayerRegistry(timing.graceMs);
  const ctx: Ctx = {
    io,
    registry,
    timing,
    seed: opts.seed ?? Math.random,
    now,
    chatLimiter: new RateLimiter(3, 1),
    intentLimiter: new RateLimiter(20, 10),
    onExpire: [],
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
          fn(player, payload, reply);
        } catch {
          reply({ ok: false, error: 'bad-request' });
        }
      });
    },
  };

  const lobby = createLobby(ctx);

  io.on('connection', (socket) => {
    (socket as unknown as Socket).on('hello', (payload: unknown, ack: unknown) => {
      if (typeof ack !== 'function') return;
      const reply = ack as Ack;
      try {
        const r = registry.hello(socket.id, payload, now());
        if (!r.ok) return reply(r);
        if (r.replacedSocketId) io.sockets.sockets.get(r.replacedSocketId)?.disconnect(true);
        lobby.join(socket);
        const welcome: WelcomeMessage = { token: r.token, you: r.profile, resume: r.resume };
        socket.emit('welcome', welcome);
        reply({ ok: true, value: welcome });
        lobby.sendState(socket);
        lobby.scheduleState();
      } catch {
        reply({ ok: false, error: 'bad-request' });
      }
    });

    lobby.register(socket);

    socket.on('disconnect', () => {
      if (registry.onDisconnect(socket.id, now())) lobby.scheduleState();
    });
  });

  const sweep = setInterval(() => {
    for (const player of registry.expire(now())) {
      ctx.chatLimiter.delete(player.id);
      ctx.intentLimiter.delete(player.id);
      for (const fn of ctx.onExpire) fn(player);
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
    async close() {
      clearInterval(sweep);
      lobby.close();
      await new Promise<void>((res) => void io.close(() => res()));
    },
  };
}
