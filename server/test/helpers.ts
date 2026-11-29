import { io, type Socket } from 'socket.io-client';
import type { AckResult, ClientToServer, ServerToClient, WelcomeMessage, CatLook } from '@game/shared';
import { createGameServer, type GameServer, type GameServerOptions } from '../src/app';
import type { Timing } from '../src/app';

export interface TestServer { url: string; port: number; game: GameServer; close(): Promise<void> }

/** Tests open many clients from one IP, so the hello limiter and per-IP session cap default to effectively off. */
export async function startTestServer(
  timing?: Partial<Timing>,
  extra: Omit<GameServerOptions, 'port' | 'timing'> = {},
): Promise<TestServer> {
  const game = await createGameServer({
    port: 0,
    timing,
    helloLimit: { capacity: 10000, refillPerSec: 10000 },
    maxSessionsPerIp: 10000,
    ...extra,
  });
  return { url: `http://localhost:${game.port}`, port: game.port, game, close: () => game.close() };
}

export const TEST_LOOK = { coat: 'orange', scarf: 'red' } as unknown as CatLook;

export interface TestClient {
  socket: Socket<ServerToClient, ClientToServer>;
  /** Present when hello succeeded (always for connectClient). */
  welcome: WelcomeMessage;
  emit<T = unknown>(event: string, payload?: unknown): Promise<AckResult & { value?: T }>;
  next<T = unknown>(event: string): Promise<T>;
  close(): void;
}

export interface RawClient extends Omit<TestClient, 'welcome'> {
  hello(nickname: string, token?: string): Promise<AckResult>;
}

const open: Array<{ close(): void }> = [];

/** Close every client created by these helpers. Call from afterEach. */
export function closeAllClients(): void {
  for (const c of open.splice(0)) c.close();
}

/**
 * `headers` are sent with the handshake (e.g. X-Forwarded-For). WebSocket only by default;
 * `['polling']` handshakes over HTTP long-polling, as browsers do by default.
 */
export async function connectRaw(
  url: string,
  headers?: Record<string, string>,
  transports: Array<'websocket' | 'polling'> = ['websocket'],
): Promise<RawClient> {
  const socket: Socket<ServerToClient, ClientToServer> = io(url, { transports, forceNew: true, extraHeaders: headers });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  const anySocket = socket as unknown as Socket;
  const client: RawClient = {
    socket,
    emit: (event, payload) =>
      new Promise((resolve) => anySocket.emit(event, payload, (res: AckResult) => resolve(res))) as never,
    next: (event) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          anySocket.off(event, handler);
          reject(new Error(`timeout waiting for ${event}`));
        }, 2000);
        const handler = (payload: unknown) => {
          clearTimeout(timer);
          resolve(payload as never);
        };
        anySocket.once(event, handler);
      }),
    hello: (nickname, token) => client.emit('hello', { nickname, look: TEST_LOOK, token }),
    close: () => {
      socket.disconnect();
    },
  };
  open.push(client);
  return client;
}

export async function connectClient(url: string, nickname: string, token?: string): Promise<TestClient> {
  const raw = await connectRaw(url);
  const res = await raw.hello(nickname, token);
  if (!res.ok) throw new Error(`hello failed: ${res.error}`);
  return { ...raw, welcome: res.value as WelcomeMessage };
}

/**
 * A tiny cookie jar around `fetch` for the HTTP auth routes. Never follows redirects (read
 * `location` yourself, or use `follow`). Keeps every cookie regardless of Secure/Path; drops a
 * cookie the server clears with `Max-Age=0`.
 */
export interface CookieJar {
  fetch(path: string, init?: RequestInit): Promise<Response>;
  /** Fetches `path` (with `init`), then each relative `/auth/...` redirect, and returns the last response. */
  follow(path: string, init?: RequestInit): Promise<Response>;
  /** POSTs `form` to a sign-in start route as this site's own page would (same-origin `Origin`). */
  startSignIn(path: string, form: Record<string, string>, headers?: Record<string, string>): Promise<Response>;
  get(name: string): string | undefined;
  set(name: string, value: string): void;
  /** The `Cookie` request header for the jar's current cookies ('' when empty). */
  header(): string;
  /** The raw `Set-Cookie` lines of the last response. */
  lastSetCookies: string[];
}

export function cookieJar(baseUrl: string): CookieJar {
  const cookies = new Map<string, string>();
  const jar: CookieJar = {
    lastSetCookies: [],
    async fetch(path, init = {}) {
      const headers = new Headers(init.headers);
      if (cookies.size && !headers.has('cookie')) headers.set('cookie', jar.header());
      const res = await fetch(new URL(path, baseUrl), { ...init, headers, redirect: 'manual' });
      jar.lastSetCookies = res.headers.getSetCookie();
      for (const line of jar.lastSetCookies) {
        const [pair = '', ...attrs] = line.split(';');
        const eq = pair.indexOf('=');
        const name = pair.slice(0, eq).trim();
        const cleared = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a));
        if (cleared) cookies.delete(name);
        else cookies.set(name, pair.slice(eq + 1).trim());
      }
      return res;
    },
    async follow(path, init) {
      let res = await jar.fetch(path, init);
      for (let hops = 0; hops < 5; hops++) {
        const loc = res.headers.get('location');
        if (!loc?.startsWith('/auth/')) break;
        res = await jar.fetch(loc);
      }
      return res;
    },
    startSignIn: (path, form, headers = {}) =>
      jar.fetch(path, { method: 'POST', body: new URLSearchParams(form), headers: { origin: new URL(baseUrl).origin, ...headers } }),
    get: (name) => cookies.get(name),
    set: (name, value) => void cookies.set(name, value),
    header: () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
  };
  return jar;
}

/** Signs `jar` in through the dev provider. Resolves to the final redirect's location (e.g. '/?signup=1'). */
export async function devSignIn(jar: CookieJar, user: string, guestToken?: string): Promise<string | null> {
  let res = await jar.startSignIn('/auth/dev/start', { user, ...(guestToken ? { guest: guestToken } : {}) });
  const loc = res.headers.get('location');
  if (loc?.startsWith('/auth/')) res = await jar.follow(loc);
  return res.headers.get('location');
}
