import { afterEach, describe, expect, test } from 'vitest';
import type { ChatMessage, LobbyStateMessage, RoomState, WelcomeMessage } from '@game/shared';
import { closeAllClients, connectClient, connectRaw, startTestServer, TEST_LOOK, type TestServer } from './helpers';

let server: TestServer | null = null;

afterEach(async () => {
  closeAllClients();
  await server?.close();
  server = null;
});

describe('players', () => {
  test('hello with valid nickname returns welcome and token', async () => {
    server = await startTestServer();
    const raw = await connectRaw(server.url);
    const welcomeEvent = raw.next<WelcomeMessage>('welcome');
    const lobbyEvent = raw.next<LobbyStateMessage>('lobby.state');
    const res = await raw.hello('Whiskers');
    expect(res.ok).toBe(true);
    const welcome = await welcomeEvent;
    expect(res.ok && res.value).toEqual(welcome);
    expect(welcome.you.nickname).toBe('Whiskers');
    expect(welcome.you.look).toEqual(TEST_LOOK);
    expect(welcome.you.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(welcome.token.length).toBeGreaterThan(10);
    expect(welcome.resume).toBe('lobby');
    expect(await lobbyEvent).toEqual({ rooms: [], online: 1 });
  });

  test('a look with extra keys is refused with bad-request', async () => {
    server = await startTestServer();
    const raw = await connectRaw(server.url);
    const res = await raw.emit('hello', { nickname: 'Whiskers', look: { ...TEST_LOOK, junk: 'x'.repeat(1000), hat: { a: 1 } } });
    expect(res).toEqual({ ok: false, error: 'bad-request' });
    const ok = await raw.emit('hello', { nickname: 'Whiskers', look: TEST_LOOK });
    expect(ok.ok).toBe(true);
    expect(Object.keys((ok.value as WelcomeMessage).you.look)).toEqual(['character']);
  });

  test('a stale client sending the old { coat, scarf } look gets bad-request, and the server keeps serving', async () => {
    server = await startTestServer();
    const stale = await connectRaw(server.url);
    expect(await stale.emit('hello', { nickname: 'Whiskers', look: { coat: 'orange', scarf: 'red' } })).toEqual({ ok: false, error: 'bad-request' });
    const fresh = await connectClient(server.url, 'Fresh');
    const room = await fresh.emit<RoomState>('room.create', { name: 'Den', teamSize: 1, mapId: 'random' });
    expect(room.ok).toBe(true);
    expect(room.value!.members[0]!.look).toEqual(TEST_LOOK);
  });

  test('malformed hello and sessionless events get bad-request', async () => {
    server = await startTestServer();
    const raw = await connectRaw(server.url);
    expect(await raw.emit('hello', { nickname: 'ab', look: TEST_LOOK })).toEqual({ ok: false, error: 'nickname-invalid' });
    expect(await raw.emit('hello', { nickname: 'Valid', look: 42 })).toEqual({ ok: false, error: 'bad-request' });
    expect(await raw.emit('hello', 'nope')).toEqual({ ok: false, error: 'bad-request' });
    expect(await raw.emit('lobby.chat', { text: 'hi' })).toEqual({ ok: false, error: 'bad-request' });
  });

  test('duplicate nickname is rejected while first is connected', async () => {
    server = await startTestServer();
    await connectClient(server.url, 'Whiskers');
    const other = await connectRaw(server.url);
    expect(await other.hello('Whiskers')).toEqual({ ok: false, error: 'nickname-taken' });
    expect(await other.hello('wHISKERS')).toEqual({ ok: false, error: 'nickname-taken' });
    expect((await other.hello('Mittens')).ok).toBe(true);
  });

  test('reconnect with token within grace restores same profile', async () => {
    server = await startTestServer();
    const first = await connectClient(server.url, 'Whiskers');
    first.close();
    const again = await connectRaw(server.url);
    // Name is held during grace, so a fresh session cannot take it.
    expect(await again.hello('Whiskers')).toEqual({ ok: false, error: 'nickname-taken' });
    const res = await again.hello('Whiskers', first.welcome.token);
    expect(res.ok).toBe(true);
    const welcome = res.ok ? (res.value as WelcomeMessage) : null;
    expect(welcome?.you).toEqual(first.welcome.you);
    expect(welcome?.token).toBe(first.welcome.token);
  });

  test('reconnect with token takes over a still-connected socket', async () => {
    server = await startTestServer();
    const first = await connectClient(server.url, 'Whiskers');
    const disconnected = new Promise<void>((r) => first.socket.once('disconnect', () => r()));
    const second = await connectClient(server.url, 'Whiskers', first.welcome.token);
    await disconnected;
    expect(second.welcome.you).toEqual(first.welcome.you);
    expect((await second.emit('lobby.chat', { text: 'still me' })).ok).toBe(true);
  });

  test('nickname frees after grace expires', async () => {
    server = await startTestServer({ graceMs: 200 });
    const first = await connectClient(server.url, 'Whiskers');
    first.close();
    const other = await connectRaw(server.url);
    let res = await other.hello('Whiskers');
    expect(res).toEqual({ ok: false, error: 'nickname-taken' });
    const deadline = Date.now() + 2000;
    while (!res.ok && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
      res = await other.hello('Whiskers');
    }
    expect(res.ok).toBe(true);
    // The expired session's token no longer restores it, and no fresh session is made from it.
    const stale = await connectRaw(server.url);
    expect(await stale.hello('Other', first.welcome.token)).toEqual({ ok: false, error: 'session-expired' });
    expect((await stale.hello('Other')).ok).toBe(true);
  });

  test('a token the server does not know gets session-expired, not a fresh session', async () => {
    server = await startTestServer();
    const raw = await connectRaw(server.url);
    expect(await raw.hello('Whiskers', 'from-before-a-restart')).toEqual({ ok: false, error: 'session-expired' });
    // Nothing was created: the name is free and the socket can still say hello.
    expect(server.game.ctx.registry.onlineCount()).toBe(0);
    expect((await raw.hello('Whiskers')).ok).toBe(true);
  });
});

describe('session.end', () => {
  test('ends the session at once: leaves the room, frees the nickname, disconnects', async () => {
    server = await startTestServer({ graceMs: 60000 });
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const id = (await a.emit<RoomState>('room.create', { name: 'Den', teamSize: 1, mapId: 'random' })).value!.id;
    expect((await b.emit('room.join', { id })).ok).toBe(true);
    for (let i = 0; i < 4; i++) await a.emit('room.chat', { text: `m${i}` }); // drains Alice's chat bucket
    const aliceId = a.welcome.you.id;
    const left = b.next<RoomState>('room.state');
    const disconnected = new Promise<string>((r) => a.socket.once('disconnect', (reason) => r(reason)));
    expect(await a.emit('session.end', {})).toEqual({ ok: true });
    expect(await disconnected).toBe('io server disconnect');
    const st = await left;
    expect(st.members.map((m) => m.nickname)).toEqual(['Bobby']);
    expect(st.hostId).toBe(b.welcome.you.id);
    expect(server.game.ctx.registry.byId(aliceId)).toBeNull();
    expect(server.game.ctx.lobby!.roomOf(aliceId)).toBeUndefined();
    // Limiter keys are gone: the drained bucket is full again.
    expect(server.game.ctx.chatLimiter.take(aliceId, Date.now())).toBe(true);
    // The nickname is free right away (no grace period), and the old token is dead.
    const again = await connectRaw(server.url);
    expect(await again.hello('Alice', a.welcome.token)).toEqual({ ok: false, error: 'session-expired' });
    const fresh = await again.hello('Alice');
    expect(fresh.ok && (fresh.value as WelcomeMessage).you.id).not.toBe(aliceId);
  });

  test('needs an ack and a session', async () => {
    server = await startTestServer();
    const raw = await connectRaw(server.url);
    expect(await raw.emit('session.end', {})).toEqual({ ok: false, error: 'bad-request' });
    const a = await connectClient(server.url, 'Alice');
    (a.socket as unknown as { emit(e: string, p: unknown): void }).emit('session.end', {});
    await new Promise((r) => setTimeout(r, 50));
    expect(a.socket.connected).toBe(true);
    expect(server.game.ctx.registry.byId(a.welcome.you.id)).not.toBeNull();
  });
});

describe('lobby chat', () => {
  test('lobby chat is filtered and delivered to others', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const toB = b.next<ChatMessage>('chat.message');
    const toA = a.next<ChatMessage>('chat.message');
    const res = await a.emit('lobby.chat', { text: '  well shit, hello  ' });
    expect(res).toEqual({ ok: true });
    for (const msg of [await toB, await toA]) {
      expect(msg.channel).toBe('lobby');
      expect(msg.from).toBe('Alice');
      expect(msg.text).toBe('well ***, hello');
      expect(typeof msg.at).toBe('number');
    }
  });

  test('empty or malformed chat is bad-request', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    expect(await a.emit('lobby.chat', { text: '   ' })).toEqual({ ok: false, error: 'bad-request' });
    expect(await a.emit('lobby.chat', { text: 5 })).toEqual({ ok: false, error: 'bad-request' });
    expect(await a.emit('lobby.chat', undefined)).toEqual({ ok: false, error: 'bad-request' });
  });

  test('chat flood is rate-limited', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await a.emit('lobby.chat', { text: `msg ${i}` }));
    expect(results.slice(0, 3).every((r) => r.ok)).toBe(true);
    expect(results.slice(3).some((r) => !r.ok && r.error === 'rate-limited')).toBe(true);
  });

  test('lobby.state is pushed when someone joins', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    const update = a.next<LobbyStateMessage>('lobby.state');
    await connectClient(server.url, 'Bobby');
    expect((await update).online).toBe(2);
  });
});
