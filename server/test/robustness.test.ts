import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AckResult, LobbyStateMessage, PlayerProfile, WelcomeMessage } from '@game/shared';
import { closeAllClients, connectClient, connectRaw, startTestServer, type TestServer } from './helpers';
import { DEFAULT_MAX_MATCHES, type GameSocket } from '../src/app';

/** A session event no module registers, so these tests own its handler. */
const TEST_EVENT = 'test.event' as never;

let server: TestServer | null = null;

afterEach(async () => {
  closeAllClients();
  await server?.close();
  server = null;
  vi.restoreAllMocks();
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('handler guards', () => {
  test('missing ack and malformed payloads are survived and never throw', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    // No callback at all, for both hello and a session event.
    (a.socket as unknown as { emit(e: string, p: unknown): void }).emit('lobby.chat', { text: 'no ack' });
    (a.socket as unknown as { emit(e: string, p: unknown): void }).emit('hello', null);
    expect(await a.emit('lobby.chat', null)).toEqual({ ok: false, error: 'bad-request' });
    expect(await a.emit('lobby.chat', { text: { x: 1 } })).toEqual({ ok: false, error: 'bad-request' });
    expect(await a.emit('hello', { nickname: 'Alice', look: {} })).toEqual({ ok: false, error: 'bad-request' });
    expect((await a.emit('lobby.chat', { text: 'still alive' })).ok).toBe(true);
  });

  test('a throwing handler gets bad-request and the server keeps going', async () => {
    server = await startTestServer();
    server.game.ctx.io.on('connection', (socket) =>
      server!.game.ctx.handle(socket, TEST_EVENT, () => {
        throw new Error('boom');
      }),
    );
    const a = await connectClient(server.url, 'Alice');
    expect(await a.emit(TEST_EVENT, { dir: 1 })).toEqual({ ok: false, error: 'bad-request' });
    expect((await a.emit('lobby.chat', { text: 'fine' })).ok).toBe(true);
  });

  test('intent limiter rate-limits the 21st rapid intent, per player', async () => {
    server = await startTestServer();
    server.game.ctx.io.on('connection', (socket) =>
      server!.game.ctx.handle(socket, TEST_EVENT, (_p, _payload, ack) => ack({ ok: true }), { intent: true }),
    );
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const results: AckResult[] = await Promise.all(Array.from({ length: 21 }, () => a.emit(TEST_EVENT, { dir: 1 })));
    expect(results.slice(0, 20).every((r) => r.ok)).toBe(true);
    expect(results[20]).toEqual({ ok: false, error: 'rate-limited' });
    expect((await b.emit(TEST_EVENT, { dir: 1 })).ok).toBe(true);
  });

  test('handle passes the socket to the callback', async () => {
    server = await startTestServer();
    let seen: GameSocket | null = null;
    server.game.ctx.io.on('connection', (socket) =>
      server!.game.ctx.handle(socket, TEST_EVENT, (_p, _x, ack, s) => {
        seen = s;
        ack({ ok: true });
      }),
    );
    const a = await connectClient(server.url, 'Alice');
    await a.emit(TEST_EVENT, {});
    expect((seen as GameSocket | null)?.id).toBeTruthy();
  });
});

describe('lobby.state throttle', () => {
  test('a burst of joins produces few broadcasts and a correct trailing state', async () => {
    server = await startTestServer();
    const observer = await connectClient(server.url, 'Observer');
    await sleep(350); // let the observer's own join settle
    const states: LobbyStateMessage[] = [];
    observer.socket.on('lobby.state', (s) => states.push(s));
    await Promise.all(
      Array.from({ length: 8 }, async (_, i) => {
        await connectClient(server!.url, `Joiner${i}`);
      }),
    );
    await sleep(450);
    expect(states.length).toBeGreaterThanOrEqual(1);
    expect(states.length).toBeLessThanOrEqual(3);
    expect(states[states.length - 1]?.online).toBe(9);
  });
});

describe('expiry', () => {
  test('onExpire hooks all run even if one throws, and limiter buckets are cleared', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    server = await startTestServer({ graceMs: 200 });
    const expired: PlayerProfile[] = [];
    server.game.ctx.onExpire.push(() => {
      throw new Error('bad hook');
    });
    server.game.ctx.onExpire.push((p) => expired.push(p));
    const a = await connectClient(server.url, 'Alice');
    for (let i = 0; i < 4; i++) await a.emit('lobby.chat', { text: `m${i}` });
    const id = a.welcome.you.id;
    expect(server.game.ctx.chatLimiter.take(id, Date.now())).toBe(false);
    a.close();
    const deadline = Date.now() + 2000;
    while (expired.length === 0 && Date.now() < deadline) await sleep(25);
    expect(expired.map((p) => p.id)).toEqual([id]);
    expect(errors).toHaveBeenCalled();
    expect(server.game.ctx.chatLimiter.take(id, Date.now())).toBe(true);
  });
});

describe('abuse limits', () => {
  test('hello is rate-limited per IP', async () => {
    server = await startTestServer(undefined, { helloLimit: { capacity: 2, refillPerSec: 0.0001 } });
    expect((await (await connectRaw(server.url)).hello('Alpha')).ok).toBe(true);
    expect((await (await connectRaw(server.url)).hello('Bravo')).ok).toBe(true);
    const third = await connectRaw(server.url);
    expect(await third.hello('Carol')).toEqual({ ok: false, error: 'rate-limited' });
  });

  test('session cap rejects new sessions but not token resumes', async () => {
    server = await startTestServer(undefined, { maxSessions: 2 });
    const a = await connectClient(server.url, 'Alice');
    await connectClient(server.url, 'Bobby');
    const c = await connectRaw(server.url);
    expect(await c.hello('Carol')).toEqual({ ok: false, error: 'rate-limited' });
    const resumed = await connectRaw(server.url);
    expect((await resumed.hello('Alice', a.welcome.token)).ok).toBe(true);
  });
});

describe('per-IP limits', () => {
  test('at most maxSessionsPerIp live or in-grace sessions per IP; resumes do not count', async () => {
    server = await startTestServer({ graceMs: 300 }, { maxSessionsPerIp: 2 });
    const a = await connectClient(server.url, 'Alpha');
    const b = await connectClient(server.url, 'Bravo');
    const c = await connectRaw(server.url);
    expect(await c.hello('Carol')).toEqual({ ok: false, error: 'rate-limited' });
    // A resume is not a new session.
    const back = await connectClient(server.url, 'Alpha', a.welcome.token);
    expect(back.welcome.you.id).toBe(a.welcome.you.id);
    // An in-grace session still counts...
    b.close();
    await sleep(50);
    expect(await c.hello('Carol')).toEqual({ ok: false, error: 'rate-limited' });
    // ...until it expires.
    let res = await c.hello('Carol');
    const deadline = Date.now() + 2000;
    while (!res.ok && Date.now() < deadline) {
      await sleep(50);
      res = await c.hello('Carol');
    }
    expect(res.ok).toBe(true);
  });

  test('maxSessionsPerIp defaults to 8', async () => {
    server = await startTestServer(undefined, { maxSessionsPerIp: undefined });
    for (let i = 0; i < 8; i++) await connectClient(server.url, `Cat${i}`);
    expect(await (await connectRaw(server.url)).hello('Cat8')).toEqual({ ok: false, error: 'rate-limited' });
  });

  test('without trustProxy, X-Forwarded-For is ignored', async () => {
    server = await startTestServer(undefined, { helloLimit: { capacity: 1, refillPerSec: 0.0001 } });
    const one = await connectRaw(server.url, { 'x-forwarded-for': '203.0.113.1' });
    expect((await one.hello('Alpha')).ok).toBe(true);
    const two = await connectRaw(server.url, { 'x-forwarded-for': '203.0.113.2' });
    expect(await two.hello('Bravo')).toEqual({ ok: false, error: 'rate-limited' });
  });

  test('with trustProxy, IP limits key on the first X-Forwarded-For address', async () => {
    server = await startTestServer(undefined, {
      trustProxy: true, helloLimit: { capacity: 1, refillPerSec: 0.0001 }, maxSessionsPerIp: 1,
    });
    const one = await connectRaw(server.url, { 'x-forwarded-for': '203.0.113.1, 10.0.0.1' });
    expect((await one.hello('Alpha')).ok).toBe(true);
    const two = await connectRaw(server.url, { 'x-forwarded-for': '203.0.113.2' });
    expect((await two.hello('Bravo')).ok).toBe(true); // its own hello bucket and session count
    const three = await connectRaw(server.url, { 'x-forwarded-for': ' 203.0.113.1 , 10.0.0.9' });
    expect(await three.hello('Carol')).toEqual({ ok: false, error: 'rate-limited' });
    // No header: falls back to the socket address (a third bucket).
    const four = await connectRaw(server.url);
    expect((await four.hello('Delta')).ok).toBe(true);
  });

  test('with trustProxy, the per-IP session cap keys on X-Forwarded-For too', async () => {
    server = await startTestServer(undefined, { trustProxy: true, maxSessionsPerIp: 1 });
    expect((await (await connectRaw(server.url, { 'x-forwarded-for': '203.0.113.1' })).hello('Alpha')).ok).toBe(true);
    expect((await (await connectRaw(server.url, { 'x-forwarded-for': '203.0.113.2' })).hello('Bravo')).ok).toBe(true);
    expect(await (await connectRaw(server.url, { 'x-forwarded-for': '203.0.113.1' })).hello('Carol'))
      .toEqual({ ok: false, error: 'rate-limited' });
  });

  test('token resumes have their own roomier bucket', async () => {
    server = await startTestServer(undefined, { helloLimit: { capacity: 1, refillPerSec: 0.0001 } });
    const a = await connectClient(server.url, 'Alpha');
    expect(await (await connectRaw(server.url)).hello('Bravo')).toEqual({ ok: false, error: 'rate-limited' });
    // A mass reconnect: many resumes in a row from the same IP still get through (30 burst).
    let token = a.welcome.token;
    for (let i = 0; i < 10; i++) {
      const res = await (await connectRaw(server.url)).hello('Alpha', token);
      if (!res.ok) throw new Error(`resume ${i} failed: ${res.error}`);
      token = (res.value as WelcomeMessage).token;
    }
    // An unknown token is not a resume: it spends the ordinary hello bucket.
    expect(await (await connectRaw(server.url)).hello('Alpha', 'stale-token')).toEqual({ ok: false, error: 'rate-limited' });
  });

  test('the resume bucket is a limit too', async () => {
    server = await startTestServer(undefined, { resumeLimit: { capacity: 2, refillPerSec: 0.0001 } });
    const a = await connectClient(server.url, 'Alpha');
    expect((await (await connectRaw(server.url)).hello('Alpha', a.welcome.token)).ok).toBe(true);
    expect((await (await connectRaw(server.url)).hello('Alpha', a.welcome.token)).ok).toBe(true);
    expect(await (await connectRaw(server.url)).hello('Alpha', a.welcome.token)).toEqual({ ok: false, error: 'rate-limited' });
  });

  test('the sweep prunes full, idle hello buckets', async () => {
    server = await startTestServer({ graceMs: 200 }, { helloLimit: { capacity: 2, refillPerSec: 20 } });
    const limiter = server.game.ctx.helloLimiter;
    await connectClient(server.url, 'Alpha');
    expect(limiter.size).toBe(1);
    const deadline = Date.now() + 2000;
    while (limiter.size > 0 && Date.now() < deadline) await sleep(25);
    expect(limiter.size).toBe(0);
  });
});

describe('match cap', () => {
  test('room.start is refused while maxMatches matches run', async () => {
    server = await startTestServer(undefined, { maxMatches: 1 });
    const pair = async (host: string, guest: string) => {
      const h = await connectClient(server!.url, host);
      const g = await connectClient(server!.url, guest);
      const id = (await h.emit<{ id: string }>('room.create', { name: host, teamSize: 1, mapId: 'random' })).value!.id;
      await g.emit('room.join', { id });
      await g.emit('room.update', { ready: true });
      return { h, g };
    };
    const one = await pair('Alpha', 'Bravo');
    const two = await pair('Carol', 'Delta');
    expect(await one.h.emit('room.start', {})).toEqual({ ok: true });
    expect(await two.h.emit('room.start', {})).toEqual({ ok: false, error: 'cannot-start' });
    // The first match's room empties: its runner is gone and the second can start.
    await one.g.emit('room.leave', {});
    await one.h.emit('room.leave', {});
    expect(server.game.ctx.matches!.count()).toBe(0);
    expect(await two.h.emit('room.start', {})).toEqual({ ok: true });
  });

  test('maxMatches defaults to 300', () => {
    expect(DEFAULT_MAX_MATCHES).toBe(300);
  });
});

describe('resume hooks', () => {
  test('resolveResume decides placement; non-lobby players are not in the lobby room', async () => {
    server = await startTestServer();
    const hellos: Array<{ id: string; resumed: boolean; resume: string }> = [];
    server.game.ctx.onHello.push((_s, p, info) => hellos.push({ id: p.id, resumed: info.resumed, resume: info.resume }));
    server.game.ctx.resolveResume = (p) => (p.nickname === 'Roomy' ? 'room' : 'lobby');
    const roomy = await connectClient(server.url, 'Roomy');
    expect(roomy.welcome.resume).toBe('room');
    expect(await roomy.emit('lobby.chat', { text: 'hi' })).toEqual({ ok: false, error: 'bad-request' });
    const lobbyer = await connectClient(server.url, 'Lobbyer');
    expect(lobbyer.welcome.resume).toBe('lobby');
    expect((await lobbyer.emit('lobby.chat', { text: 'hi' })).ok).toBe(true);
    expect(hellos.map((h) => h.resume)).toEqual(['room', 'lobby']);
  });

  test('takeover re-places the new socket and fires hooks with resumed info', async () => {
    server = await startTestServer();
    const calls: Array<{ resumed: boolean; replaced: string | null }> = [];
    server.game.ctx.onHello.push((_s, _p, info) => calls.push({ resumed: info.resumed, replaced: info.replacedSocketId }));
    const first = await connectClient(server.url, 'Alice');
    const second = await connectClient(server.url, 'Alice', first.welcome.token);
    expect(calls[0]).toEqual({ resumed: false, replaced: null });
    expect(calls[1]?.resumed).toBe(true);
    expect(calls[1]?.replaced).toBeTruthy();
    expect((await second.emit('lobby.chat', { text: 'back' })).ok).toBe(true);
  });

  test('onDisconnect hook fires for the current socket only', async () => {
    server = await startTestServer();
    const gone: string[] = [];
    server.game.ctx.onDisconnect.push((_s, p) => gone.push(p.nickname));
    const a = await connectClient(server.url, 'Alice');
    a.close();
    const deadline = Date.now() + 2000;
    while (gone.length === 0 && Date.now() < deadline) await sleep(25);
    expect(gone).toEqual(['Alice']);
  });
});
