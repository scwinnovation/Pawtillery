import { afterEach, describe, expect, test } from 'vitest';
import type { ChatMessage, LobbyStateMessage, RoomState, WelcomeMessage } from '@paw/shared';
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

  test('only coat and scarf of the look are kept; extra fields are dropped', async () => {
    server = await startTestServer();
    const raw = await connectRaw(server.url);
    const res = await raw.emit('hello', { nickname: 'Whiskers', look: { ...TEST_LOOK, junk: 'x'.repeat(1000), hat: { a: 1 } } });
    expect(res.ok).toBe(true);
    const welcome = res.value as WelcomeMessage;
    expect(welcome.you.look).toEqual(TEST_LOOK);
    expect(Object.keys(welcome.you.look).sort()).toEqual(['coat', 'scarf']);
    const room = await raw.emit<RoomState>('room.create', { name: 'Den', teamSize: 1, mapId: 'random' });
    expect(Object.keys(room.value!.members[0]!.look).sort()).toEqual(['coat', 'scarf']);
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
    // The expired session's token no longer restores it.
    const stale = await connectRaw(server.url);
    const staleRes = await stale.hello('Other', first.welcome.token);
    expect(staleRes.ok && (staleRes.value as WelcomeMessage).you.id).not.toBe(first.welcome.you.id);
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
