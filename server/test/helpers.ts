import { io, type Socket } from 'socket.io-client';
import type { AckResult, ClientToServer, ServerToClient, WelcomeMessage, CatLook } from '@paw/shared';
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

/** `headers` are sent with the handshake (e.g. X-Forwarded-For). */
export async function connectRaw(url: string, headers?: Record<string, string>): Promise<RawClient> {
  const socket: Socket<ServerToClient, ClientToServer> = io(url, { transports: ['websocket'], forceNew: true, extraHeaders: headers });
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
