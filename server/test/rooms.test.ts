import { afterEach, describe, expect, test, vi } from 'vitest';
import type { ChatMessage, LobbyStateMessage, RoomState, WelcomeMessage } from '@game/shared';
import { E2E_OPTIONS } from '../src/e2e';
import { closeAllClients, connectClient, connectRaw, startTestServer, type TestClient, type TestServer } from './helpers';

let server: TestServer | null = null;

afterEach(async () => {
  closeAllClients();
  await server?.close();
  server = null;
});

const create = (c: TestClient, extra: object = {}) =>
  c.emit<RoomState>('room.create', { name: 'Fun room', teamSize: 2, mapId: 'random', ...extra });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('rooms', () => {
  test('create, join, both appear in room.state on opposite teams', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const stateA = a.next<RoomState>('room.state');
    const res = await create(a);
    expect(res.ok).toBe(true);
    const created = await stateA;
    expect(created.members).toHaveLength(1);
    expect(created.hostId).toBe(a.welcome.you.id);
    expect(created.members[0]).toMatchObject({ team: 'A', vehicle: 'crate-tank', ready: false, connected: true });
    expect(created.members[0]!.items).toEqual(['herb-heal', 'power-spice', 'teleport', 'team-heal']);

    const seenByA = a.next<RoomState>('room.state');
    const join = await b.emit('room.join', { id: created.id });
    expect(join.ok).toBe(true);
    const st = await seenByA;
    expect(st.members.map((m) => [m.nickname, m.team])).toEqual([['Alice', 'A'], ['Bobby', 'B']]);

    // lobby.state lists the room; a bystander sees it
    const c = await connectClient(server.url, 'Carol');
    const lobby = await c.next<LobbyStateMessage>('lobby.state');
    expect(lobby.rooms).toEqual([
      { id: created.id, name: 'Fun room', teamSize: 2, mapId: 'random', players: 2, max: 4, status: 'waiting', locked: false, ranked: false },
    ]);
  });

  test('create validation and double-room rejection', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    for (const bad of [
      { name: '   ' }, { name: 'x'.repeat(25) }, { teamSize: 5 }, { mapId: 'nope' }, { password: '' }, { password: 'x'.repeat(33) },
    ]) {
      expect(await create(a, bad)).toEqual({ ok: false, error: 'bad-request' });
    }
    expect((await create(a)).ok).toBe(true);
    expect(await create(a)).toEqual({ ok: false, error: 'bad-request' });
    expect(await a.emit('room.quickJoin', {})).toEqual({ ok: false, error: 'bad-request' });
    const b = await connectClient(server.url, 'Bobby');
    expect(await b.emit('room.update', { ready: true })).toEqual({ ok: false, error: 'not-in-room' });
    expect(await b.emit('room.chat', { text: 'hi' })).toEqual({ ok: false, error: 'not-in-room' });
    expect(await b.emit('room.join', { id: 'zzzz' })).toEqual({ ok: false, error: 'room-not-found' });
  });

  test('the e2e map is refused outside e2e mode', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    expect(await create(a, { mapId: 'e2e-flat' })).toEqual({ ok: false, error: 'bad-request' });
    expect((await create(a)).ok).toBe(true);
    expect(await a.emit('room.settings', { mapId: 'e2e-flat' })).toEqual({ ok: false, error: 'bad-request' });
  });

  test('e2e mode accepts the e2e map', async () => {
    server = await startTestServer(undefined, E2E_OPTIONS);
    const a = await connectClient(server.url, 'Alice');
    expect((await create(a, { mapId: 'e2e-flat' })).value).toMatchObject({ mapId: 'e2e-flat' });
    expect((await a.emit('room.settings', { mapId: 'sunny-isles' })).ok).toBe(true);
    expect((await a.emit('room.settings', { mapId: 'e2e-flat' })).ok).toBe(true);
  });

  test('room full rejects', async () => {
    server = await startTestServer();
    const [a, b, c] = [
      await connectClient(server.url, 'Alice'),
      await connectClient(server.url, 'Bobby'),
      await connectClient(server.url, 'Carol'),
    ];
    const id = ((await create(a, { teamSize: 1 })).value as RoomState).id;
    expect((await b.emit('room.join', { id })).ok).toBe(true);
    expect(await c.emit('room.join', { id })).toEqual({ ok: false, error: 'room-full' });
  });

  test('password required', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const id = ((await create(a, { password: 'secret' })).value as RoomState).id;
    expect(await b.emit('room.join', { id })).toEqual({ ok: false, error: 'wrong-password' });
    expect(await b.emit('room.join', { id, password: 'nope' })).toEqual({ ok: false, error: 'wrong-password' });
    expect(await b.emit('room.join', { id, password: 42 })).toEqual({ ok: false, error: 'wrong-password' });
    expect((await b.emit('room.join', { id, password: 'secret' })).ok).toBe(true);
    // host clears the password
    expect((await a.emit('room.settings', { password: null })).ok).toBe(true);
    const c = await connectClient(server.url, 'Carol');
    expect((await c.emit('room.join', { id })).ok).toBe(true);
    // and sets one again
    expect((await a.emit('room.settings', { password: 'again' })).ok).toBe(true);
    const d = await connectClient(server.url, 'Dave');
    expect(await d.emit('room.join', { id, password: 'secret' })).toEqual({ ok: false, error: 'wrong-password' });
    expect((await d.emit('room.join', { id, password: 'again' })).ok).toBe(true);
  });

  test('host leaves → oldest member becomes host; empty room deleted', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const c = await connectClient(server.url, 'Carol');
    const id = ((await create(a)).value as RoomState).id;
    await b.emit('room.join', { id });
    await c.emit('room.join', { id });
    const seen = b.next<RoomState>('room.state');
    const leftState = a.next<RoomState | null>('room.state');
    const lobbyAgain = a.next<LobbyStateMessage>('lobby.state');
    expect((await a.emit('room.leave', {})).ok).toBe(true);
    expect(await leftState).toBeNull();
    expect((await lobbyAgain).rooms[0]!.players).toBe(2);
    const st = await seen;
    expect(st.hostId).toBe(b.welcome.you.id);
    expect(st.members.map((m) => m.nickname)).toEqual(['Bobby', 'Carol']);
    // leaver is back in the lobby: lobby chat works
    expect((await a.emit('lobby.chat', { text: 'back' })).ok).toBe(true);

    await b.emit('room.leave', {});
    await c.emit('room.leave', {});
    const d = await connectClient(server.url, 'Dave');
    expect((await d.next<LobbyStateMessage>('lobby.state')).rooms).toEqual([]);
  });

  test('start requires non-host ready and both teams', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const id = ((await create(a)).value as RoomState).id;
    expect(await a.emit('room.start', {})).toEqual({ ok: false, error: 'cannot-start' }); // one team only
    await b.emit('room.join', { id });
    expect(await a.emit('room.start', {})).toEqual({ ok: false, error: 'cannot-start' }); // not ready
    expect(await b.emit('room.start', {})).toEqual({ ok: false, error: 'not-host' });
    await b.emit('room.update', { ready: true });
    // changing settings resets ready
    await a.emit('room.settings', { mapId: 'garden-fence' });
    expect(await a.emit('room.start', {})).toEqual({ ok: false, error: 'cannot-start' });
    await b.emit('room.update', { ready: true });
    const started = b.next<RoomState>('room.state');
    expect(await a.emit('room.start', {})).toEqual({ ok: true });
    expect((await started).status).toBe('playing');
    expect(await b.emit('room.update', { ready: false })).toEqual({ ok: false, error: 'bad-request' });
    // a playing room appears in the lobby as playing and can't be joined
    const c = await connectClient(server.url, 'Carol');
    expect((await c.next<LobbyStateMessage>('lobby.state')).rooms[0]!.status).toBe('playing');
    expect(await c.emit('room.join', { id })).toEqual({ ok: false, error: 'bad-request' });
  });

  test('start is refused while a member is disconnected', async () => {
    server = await startTestServer({ graceMs: 5000 });
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const id = ((await create(a)).value as RoomState).id;
    await b.emit('room.join', { id });
    await b.emit('room.update', { ready: true });
    const off = a.next<RoomState>('room.state');
    b.close();
    expect((await off).members.find((m) => m.nickname === 'Bobby')!.connected).toBe(false);
    expect(await a.emit('room.start', {})).toEqual({ ok: false, error: 'cannot-start' });
    // Bobby comes back (still ready): now it starts.
    const back = await connectClient(server.url, 'Bobby', b.welcome.token);
    expect(back.welcome.resume).toBe('room');
    expect(await a.emit('room.start', {})).toEqual({ ok: true });
  });

  test('start calls the startMatch hook before flipping status', async () => {
    server = await startTestServer();
    const seen: string[] = [];
    server.game.ctx.startMatch = (room) => seen.push(room.status);
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const id = ((await create(a)).value as RoomState).id;
    await b.emit('room.join', { id });
    await b.emit('room.update', { ready: true });
    expect(await a.emit('room.start', {})).toEqual({ ok: true });
    expect(seen).toEqual(['waiting']);
  });

  test('kick by host only', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const id = ((await create(a)).value as RoomState).id;
    await b.emit('room.join', { id });
    expect(await b.emit('room.kick', { playerId: a.welcome.you.id })).toEqual({ ok: false, error: 'not-host' });
    expect(await a.emit('room.kick', { playerId: 'nobody' })).toEqual({ ok: false, error: 'bad-request' });
    const kicked = b.next('kicked');
    const nullState = b.next<RoomState | null>('room.state');
    expect(await a.emit('room.kick', { playerId: b.welcome.you.id })).toEqual({ ok: true });
    await kicked;
    expect(await nullState).toBeNull();
    expect((await b.emit('lobby.chat', { text: 'free' })).ok).toBe(true);
  });

  test('quick join picks fullest waiting room or creates one', async () => {
    server = await startTestServer();
    const [a, b, c, d, e] = [
      await connectClient(server.url, 'Alice'),
      await connectClient(server.url, 'Bobby'),
      await connectClient(server.url, 'Carol'),
      await connectClient(server.url, 'Dave'),
      await connectClient(server.url, 'Erin'),
    ];
    // none exist: creates a 1v1 room
    const first = await e.emit<RoomState>('room.quickJoin', {});
    expect(first.ok).toBe(true);
    expect(first.value).toMatchObject({ name: "Erin's room", teamSize: 1, mapId: 'random' });
    await e.emit('room.leave', {});

    await create(a, { name: 'small' });
    const big = ((await create(b, { name: 'big' })).value as RoomState).id;
    const locked = ((await create(c, { name: 'locked', password: 'x' })).value as RoomState).id;
    await d.emit('room.join', { id: big });
    await e.emit('room.join', { id: locked, password: 'x' });
    const f = await connectClient(server.url, 'Fred');
    const res = await f.emit<RoomState>('room.quickJoin', {});
    expect(res.value!.id).toBe(big);
  });

  test('invalid loadout is rejected', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    await create(a);
    expect(await a.emit('room.update', { items: ['nope'] })).toEqual({ ok: false, error: 'bad-request' });
    expect(await a.emit('room.update', { items: Array(20).fill('teleport') })).toEqual({ ok: false, error: 'bad-request' });
    expect(await a.emit('room.update', { vehicle: 'tank9000' })).toEqual({ ok: false, error: 'bad-request' });
    expect(await a.emit('room.update', { team: 'C' })).toEqual({ ok: false, error: 'bad-request' });
    expect(await a.emit('room.update', { items: ['teleport'], vehicle: 'crate-tank', ready: true })).toEqual({ ok: true });
  });

  test('team switch needs space; settings host-only', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const id = ((await create(a, { teamSize: 1 })).value as RoomState).id;
    await b.emit('room.join', { id });
    expect(await b.emit('room.update', { team: 'A' })).toEqual({ ok: false, error: 'room-full' });
    expect(await b.emit('room.settings', { name: 'x' })).toEqual({ ok: false, error: 'not-host' });
    expect(await a.emit('room.settings', { teamSize: 1, name: '' })).toEqual({ ok: false, error: 'bad-request' });
  });

  test('room chat reaches members only', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const c = await connectClient(server.url, 'Carol');
    const id = ((await create(a)).value as RoomState).id;
    await b.emit('room.join', { id });
    let leaked = 0;
    c.socket.on('chat.message', () => leaked++);
    const got = b.next<ChatMessage>('chat.message');
    expect((await a.emit('room.chat', { text: 'hi shit' })).ok).toBe(true);
    const msg = await got;
    expect(msg).toMatchObject({ channel: 'room', from: 'Alice', text: 'hi ***' });
    expect(await a.emit('room.chat', { text: '   ' })).toEqual({ ok: false, error: 'bad-request' });
    await sleep(50);
    expect(leaked).toBe(0);
    // lobby chat is closed to room members
    expect(await a.emit('lobby.chat', { text: 'x' })).toEqual({ ok: false, error: 'bad-request' });
  });

  test('disconnect marks member offline; token reconnect resumes into the room', async () => {
    server = await startTestServer({ graceMs: 5000 });
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const id = ((await create(a)).value as RoomState).id;
    await b.emit('room.join', { id });

    const off = b.next<RoomState>('room.state');
    a.close();
    const st = await off;
    expect(st.members.find((m) => m.nickname === 'Alice')!.connected).toBe(false);

    const back = b.next<RoomState>('room.state');
    const raw = await connectRaw(server.url);
    const welcomeP = raw.next<WelcomeMessage>('welcome');
    const roomP = raw.next<RoomState>('room.state');
    const res = await raw.hello('Alice', a.welcome.token);
    expect(res.ok).toBe(true);
    expect((await welcomeP).resume).toBe('room');
    const mine = await roomP;
    expect(mine.id).toBe(id);
    expect(mine.members.every((m) => m.connected)).toBe(true);
    expect((await back).members.find((m) => m.nickname === 'Alice')!.connected).toBe(true);
    // resumed socket is in the room channel, not the lobby
    expect(await raw.emit('lobby.chat', { text: 'x' })).toEqual({ ok: false, error: 'bad-request' });
    const chat = b.next<ChatMessage>('chat.message');
    expect((await raw.emit('room.chat', { text: 'yo' })).ok).toBe(true);
    expect((await chat).text).toBe('yo');
  });

  test('session expiry removes the member and transfers host', async () => {
    server = await startTestServer({ graceMs: 200 });
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const id = ((await create(a)).value as RoomState).id;
    await b.emit('room.join', { id });
    let st: RoomState | null = null;
    b.socket.on('room.state', (s) => (st = s));
    a.close();
    for (let i = 0; i < 40 && (st as RoomState | null)?.members.length !== 1; i++) await sleep(50);
    expect(st).toMatchObject({ hostId: b.welcome.you.id });
    expect((st as unknown as RoomState).members).toHaveLength(1);
  });

  test('member removal works while playing', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const id = ((await create(a)).value as RoomState).id;
    await b.emit('room.join', { id });
    await b.emit('room.update', { ready: true });
    await a.emit('room.start', {});
    await sleep(50); // let the start broadcast land first
    const seen = b.next<RoomState>('room.state');
    expect((await a.emit('room.leave', {})).ok).toBe(true);
    const st = await seen;
    expect(st.hostId).toBe(b.welcome.you.id);
    expect(st.status).toBe('playing');
    expect(st.members).toHaveLength(1);
  });

  test('room lifetime hooks fire with reasons; throwing hook does not break removal', async () => {
    server = await startTestServer({ graceMs: 200 });
    const ctx = server.game.ctx;
    const removed: Array<[string, string, boolean]> = [];
    const closed: string[] = [];
    const baseHooks = ctx.onRoomMemberRemoved.length;
    ctx.onRoomMemberRemoved.push(() => {
      throw new Error('boom');
    });
    ctx.onRoomMemberRemoved.push((room, pid, reason) => removed.push([pid, reason, ctx.registry.byId(pid) !== null && !!room.id]));
    ctx.onRoomClosed.push((room) => closed.push(room.id));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const [a, b, c, d] = [
      await connectClient(server.url, 'Alice'),
      await connectClient(server.url, 'Bobby'),
      await connectClient(server.url, 'Carol'),
      await connectClient(server.url, 'Dave'),
    ];
    const id = ((await create(a, { teamSize: 4 })).value as RoomState).id;
    for (const x of [b, c, d]) await x.emit('room.join', { id });
    await d.emit('room.leave', {});
    await a.emit('room.kick', { playerId: c.welcome.you.id });
    b.close();
    for (let i = 0; i < 40 && removed.length < 3; i++) await sleep(50);
    expect(removed.map(([p, r]) => [p, r])).toEqual([
      [d.welcome.you.id, 'leave'],
      [c.welcome.you.id, 'kick'],
      [b.welcome.you.id, 'expire'],
    ]);
    expect(closed).toEqual([]);
    await a.emit('room.leave', {});
    expect(closed).toEqual([id]);
    expect(server.game.ctx.onRoomMemberRemoved.length).toBe(baseHooks + 2);
    errSpy.mockRestore();
  });

  test('finishMatch resets status and ready and broadcasts', async () => {
    server = await startTestServer();
    const a = await connectClient(server.url, 'Alice');
    const b = await connectClient(server.url, 'Bobby');
    const id = ((await create(a)).value as RoomState).id;
    await b.emit('room.join', { id });
    await b.emit('room.update', { ready: true });
    await a.emit('room.start', {});
    await sleep(50);
    const room = server.game.ctx.lobby!.roomById(id)!;
    expect(room.status).toBe('playing');
    const seen = b.next<RoomState>('room.state');
    server.game.ctx.lobby!.finishMatch(room);
    const st = await seen;
    expect(st.status).toBe('waiting');
    expect(st.members.every((m) => !m.ready)).toBe(true);
    expect(server.game.ctx.lobby!.roomOf(b.welcome.you.id)).toBe(room);
  });
});
