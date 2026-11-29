import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  MAP_IDS, MOVE_GAUGE, createRng, randInt,
  type ChatMessage, type MatchEventsMessage, type MatchItemMessage, type MatchResult, type MatchShotMessage,
  type MatchSnapshotMessage, type MatchStartMessage, type MatchTurnMessage, type MatchWalkMessage,
  type RoomState, type TerrainChange, type WelcomeMessage,
} from '@game/shared';
import type { Timing } from '../src/app';
import {
  TEST_LOOK, closeAllClients, connectClient, connectRaw, startTestServer,
  type TestClient, type TestServer,
} from './helpers';
import type { GameServerOptions } from '../src/app';
import { E2E_OPTIONS, E2E_SEED } from '../src/e2e';

let server: TestServer | null = null;

afterEach(async () => {
  closeAllClients();
  await server?.close();
  server = null;
});

const TIMING: Timing = { turnMs: 400, graceMs: 300, walkTickMs: 20, resultsMs: 100 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Entry { event: string; payload: unknown; at: number }
type Rec = Entry[];

/** Records every server event a socket receives, in order. */
function record(c: Pick<TestClient, 'socket'>): Rec {
  const rec: Rec = [];
  c.socket.onAny((event: string, payload: unknown) => rec.push({ event, payload, at: Date.now() }));
  return rec;
}

const all = <T>(rec: Rec, event: string): T[] => rec.filter((e) => e.event === event).map((e) => e.payload as T);

/** Waits for the first `event` at index >= `since` matching `pred`; returns it with its index. */
async function waitEvent<T>(
  rec: Rec, event: string, pred: (p: T) => boolean = () => true, opts: { since?: number; timeout?: number } = {},
): Promise<{ payload: T; index: number; at: number }> {
  const deadline = Date.now() + (opts.timeout ?? 2000);
  for (;;) {
    for (let i = opts.since ?? 0; i < rec.length; i++) {
      const e = rec[i]!;
      if (e.event === event && pred(e.payload as T)) return { payload: e.payload as T, index: i, at: e.at };
    }
    if (Date.now() > deadline) throw new Error(`timeout waiting for ${event}`);
    await sleep(5);
  }
}

const NAMES = ['Alice', 'Bobby', 'Carol', 'Dave'];

interface Setup {
  id: string;
  /** Alice (A, host), Bobby (B), then Carol (A), Dave (B) for 2v2. */
  clients: TestClient[];
  recs: Rec[];
  start: MatchStartMessage;
  turn: MatchTurnMessage;
  /** Look up a client by player id. */
  of(playerId: string): TestClient;
  recOf(c: TestClient): Rec;
}

async function setupMatch(o: {
  teamSize?: 1 | 2; mapId?: string; timing?: Partial<Timing>; extra?: Omit<GameServerOptions, 'port' | 'timing'>;
} = {}): Promise<Setup> {
  const teamSize = o.teamSize ?? 1;
  server = await startTestServer(o.timing ?? TIMING, o.extra);
  const clients: TestClient[] = [];
  for (const n of NAMES.slice(0, teamSize * 2)) clients.push(await connectClient(server.url, n));
  const [host, ...rest] = clients as [TestClient, ...TestClient[]];
  const created = await host.emit<RoomState>('room.create', { name: 'Match', teamSize, mapId: o.mapId ?? 'sunny-isles' });
  const id = created.value!.id;
  for (const c of rest) {
    expect((await c.emit('room.join', { id })).ok).toBe(true);
    expect((await c.emit('room.update', { ready: true })).ok).toBe(true);
  }
  const recs = clients.map(record);
  expect(await host.emit('room.start', {})).toEqual({ ok: true });
  const start = (await waitEvent<MatchStartMessage>(recs[0]!, 'match.start')).payload;
  const turn = (await waitEvent<MatchTurnMessage>(recs[0]!, 'match.turn')).payload;
  return {
    id, clients, recs, start, turn,
    of: (pid) => clients.find((c) => c.welcome.you.id === pid)!,
    recOf: (c) => recs[clients.indexOf(c)]!,
  };
}

const terrainOf = (events: MatchShotMessage['events']): TerrainChange[] =>
  events.flatMap((e) => (e.type === 'terrain' ? [e.change] : []));

describe('e2e mode', () => {
  test('plays on the e2e map with a fixed seed', async () => {
    const { start } = await setupMatch({ mapId: 'e2e-flat', extra: E2E_OPTIONS });
    expect(start.snapshot.mapId).toBe('e2e-flat');
    expect(start.snapshot.units.map((c) => [c.team, c.x, c.y])).toEqual([['A', 1050, 800], ['B', 1350, 800]]);
    expect([server!.game.ctx.seed(), server!.game.ctx.seed()]).toEqual([E2E_SEED, E2E_SEED]);
  });
});

describe('match runner', () => {
  test('start broadcasts match.start and match.turn to both players', async () => {
    const seed = 12345;
    const s = await setupMatch({ mapId: 'random', extra: { seed: () => seed } });
    const [a, b] = s.clients as [TestClient, TestClient];
    const startB = (await waitEvent<MatchStartMessage>(s.recs[1]!, 'match.start')).payload;
    const turnB = (await waitEvent<MatchTurnMessage>(s.recs[1]!, 'match.turn')).payload;
    expect(startB).toEqual(s.start);
    expect(turnB).toEqual(s.turn);

    // 'random' picks a map from MAP_IDS with the seed.
    const snap = s.start.snapshot;
    expect(snap.mapId).toBe(MAP_IDS[randInt(createRng(seed), 0, MAP_IDS.length - 1)]);
    expect(snap.units.map((c) => [c.playerId, c.nickname, c.team, c.vehicle, c.items, c.look])).toEqual([
      [a.welcome.you.id, 'Alice', 'A', 'crate-tank', ['herb-heal', 'power-spice', 'teleport', 'team-heal'], TEST_LOOK],
      [b.welcome.you.id, 'Bobby', 'B', 'crate-tank', ['herb-heal', 'power-spice', 'teleport', 'team-heal'], TEST_LOOK],
    ]);
    expect(snap).toMatchObject({ terrainChanges: [], moveLeft: MOVE_GAUGE, result: null });
    expect(typeof s.start.serverNow).toBe('number');
    expect(snap.turn!.startsAt).toBeLessThanOrEqual(s.start.serverNow);

    // match.turn is the snapshot's turn plus the server clock; the deadline uses timing.turnMs.
    expect(s.turn).toEqual({ ...snap.turn, serverNow: s.start.serverNow });
    expect(s.turn.deadline - s.turn.startsAt).toBe(TIMING.turnMs);
    expect(s.turn.turnNumber).toBe(1);

    for (const rec of s.recs) {
      const events = rec.map((e) => e.event);
      expect(events.indexOf('match.start')).toBeLessThan(events.indexOf('match.turn'));
      await waitEvent<RoomState>(rec, 'room.state', (st) => st.status === 'playing');
    }
  });

  test('match intents check room membership, payloads and pass engine errors through', async () => {
    const s = await setupMatch({ timing: { ...TIMING, turnMs: 2000 } });
    const cur = s.of(s.turn.unitId);
    const oth = s.clients.find((c) => c !== cur)!;

    const outsider = await connectClient(server!.url, 'Ozzie');
    expect(await outsider.emit('match.fire', { power: 10 })).toEqual({ ok: false, error: 'not-in-room' });
    expect(await outsider.emit('match.chat', { channel: 'all', text: 'hi' })).toEqual({ ok: false, error: 'not-in-room' });
    expect((await outsider.emit('room.create', { name: 'Other', teamSize: 1, mapId: 'random' })).ok).toBe(true);
    expect(await outsider.emit('match.fire', { power: 10 })).toEqual({ ok: false, error: 'bad-request' });

    const bad = { ok: false, error: 'bad-request' };
    expect(await cur.emit('match.fire', { power: 'x' })).toEqual(bad);
    expect(await cur.emit('match.fire', null)).toEqual(bad);
    expect(await cur.emit('match.move', { dir: 2 })).toEqual(bad);
    expect(await cur.emit('match.angle', { deg: 'up' })).toEqual(bad);
    expect(await cur.emit('match.selectShot', { slot: 'zz' })).toEqual(bad);
    expect(await cur.emit('match.useItem', { item: 'nope' })).toEqual(bad);
    expect(await cur.emit('match.chat', { channel: 'x', text: 'hi' })).toEqual(bad);
    expect(await cur.emit('match.chat', { channel: 'all', text: '   ' })).toEqual(bad);

    expect(await cur.emit('match.fire', { power: 150 })).toEqual({ ok: false, error: 'bad-power' });
    expect(await cur.emit('match.selectShot', { slot: 'ss' })).toEqual({ ok: false, error: 'ss-not-ready' });
    expect(await cur.emit('match.useItem', { item: 'double-shot' })).toEqual({ ok: false, error: 'item-unavailable' });
    expect(await oth.emit('match.move', { dir: 1 })).toEqual({ ok: false, error: 'not-your-turn' });
    expect(await oth.emit('match.useItem', { item: 'teleport' })).toEqual({ ok: false, error: 'not-your-turn' });
  });

  test('only the current player can fire; both receive match.shot', async () => {
    const s = await setupMatch();
    const cur = s.of(s.turn.unitId);
    const oth = s.clients.find((c) => c !== cur)!;
    const curId = cur.welcome.you.id;

    expect(await oth.emit('match.fire', { power: 10 })).toEqual({ ok: false, error: 'not-your-turn' });
    expect(await oth.emit('match.angle', { deg: 10 })).toEqual({ ok: false, error: 'not-your-turn' });

    // Angle, shot slot and items are mirrored to the room.
    const angle = oth.next('match.angle');
    expect(await cur.emit('match.angle', { deg: 30 })).toEqual({ ok: true, value: 30 });
    expect(await angle).toEqual({ unitId: curId, deg: 30 });
    const slot = oth.next('match.selectShot');
    expect(await cur.emit('match.selectShot', { slot: 's2' })).toEqual({ ok: true, value: 's2' });
    expect(await slot).toEqual({ unitId: curId, slot: 's2' });
    const item = oth.next<MatchItemMessage>('match.item');
    expect((await cur.emit('match.useItem', { item: 'power-spice' })).ok).toBe(true);
    expect(await item).toEqual({ unitId: curId, item: 'power-spice', events: [] });

    const shotCur = cur.next<MatchShotMessage>('match.shot');
    const shotOth = oth.next<MatchShotMessage>('match.shot');
    expect((await cur.emit('match.fire', { power: 0 })).ok).toBe(true);
    const shot = await shotOth;
    expect(await shotCur).toEqual(shot);
    expect(shot).toMatchObject({
      unitId: curId, slot: 's2', angle: 30, power: 0,
      next: { unitId: oth.welcome.you.id, turnNumber: 2 },
    });
    expect(shot.events.length).toBeGreaterThan(0);
    expect(shot.next!.startsAt - shot.serverNow).toBe(shot.durationMs);
    expect(shot.next!.deadline - shot.next!.startsAt).toBe(TIMING.turnMs);

    // The turn is over for the shooter, and the shot's `next` replaces a separate match.turn.
    expect(await cur.emit('match.fire', { power: 0 })).toEqual({ ok: false, error: 'not-your-turn' });
    await sleep(30);
    expect(all(s.recOf(oth), 'match.turn')).toHaveLength(1);
  });

  test('turn timeout passes the turn', async () => {
    const s = await setupMatch();
    const cur = s.of(s.turn.unitId);
    const oth = s.clients.find((c) => c !== cur)!;
    const curId = cur.welcome.you.id;
    const dir = s.start.snapshot.units.find((c) => c.id === curId)!.team === 'A' ? 1 : -1;
    // Hold a walk direction through the timeout: it must not carry into the next turn.
    expect(await cur.emit('match.move', { dir })).toEqual({ ok: true });

    const rec = s.recOf(oth);
    const { payload: t2, index } = await waitEvent<MatchTurnMessage>(rec, 'match.turn', (t) => t.turnNumber === 2);
    expect(t2).toMatchObject({ unitId: oth.welcome.you.id, turnNumber: 2 });
    expect(t2.startsAt).toBeGreaterThanOrEqual(s.turn.deadline);
    expect(t2.startsAt - s.turn.deadline).toBeLessThan(100);
    expect(t2.deadline).toBe(t2.startsAt + TIMING.turnMs);
    expect(t2.serverNow).toBeGreaterThanOrEqual(t2.startsAt);
    expect(all(rec, 'match.shot')).toEqual([]);

    const walksBefore = rec.slice(0, index).filter((e) => e.event === 'match.walk').length;
    expect(walksBefore).toBeGreaterThan(0);
    await sleep(80);
    const walksAfter = rec.slice(index).filter((e) => e.event === 'match.walk');
    expect(walksAfter).toEqual([]);
    expect(await cur.emit('match.move', { dir })).toEqual({ ok: false, error: 'not-your-turn' });
  });

  test('walking broadcasts positions and stops at gauge end', { timeout: 10000 }, async () => {
    // Walking the whole gauge takes 2 s at 60 units/s, so this test needs a longer turn.
    const s = await setupMatch({ timing: { ...TIMING, turnMs: 5000 } });
    const cur = s.of(s.turn.unitId);
    const oth = s.clients.find((c) => c !== cur)!;
    const curId = cur.welcome.you.id;
    const me = s.start.snapshot.units.find((c) => c.id === curId)!;
    const dir = me.team === 'A' ? 1 : -1;
    // The walker's own socket gets the broadcasts in order with its acks.
    const rec = s.recOf(cur);
    const walks = () => all<MatchWalkMessage>(rec, 'match.walk');

    expect(await oth.emit('match.move', { dir: 1 })).toEqual({ ok: false, error: 'not-your-turn' });
    expect(await cur.emit('match.move', { dir })).toEqual({ ok: true });
    await sleep(150);
    expect(await cur.emit('match.move', { dir: 0 })).toEqual({ ok: true });
    // Stopping broadcasts the final position at once (it arrives before the ack).
    const stopped = walks();
    expect(stopped.length).toBeGreaterThanOrEqual(3);
    const last = stopped.at(-1)!;
    expect(last.moveLeft).toBeGreaterThan(0);
    expect(last.moveLeft).toBeLessThan(MOVE_GAUGE);
    expect(last).toMatchObject({ unitId: curId, facing: dir, x: me.x + dir * (MOVE_GAUGE - last.moveLeft) });
    await sleep(60);
    expect(walks()).toHaveLength(stopped.length);

    // Walk on until the gauge runs out: positions every 2nd tick (2.4 units), then it stops by itself.
    expect(await cur.emit('match.move', { dir })).toEqual({ ok: true });
    await waitEvent<MatchWalkMessage>(rec, 'match.walk', (w) => w.moveLeft === 0, { timeout: 4000 });
    await sleep(60);
    const full = walks();
    const end = full.at(-1)!;
    expect(end).toMatchObject({ unitId: curId, x: me.x + dir * MOVE_GAUGE, moveLeft: 0, facing: dir });
    const steps = full.slice(stopped.length, -1).map((w, i, arr) => (i === 0 ? null : arr[i - 1]!.moveLeft - w.moveLeft));
    for (const d of steps.slice(1)) expect([2, 3]).toContain(d);
    expect(full.filter((w) => w.moveLeft === 0)).toHaveLength(1);

    // With the gauge empty the unit can still turn around.
    expect(await cur.emit('match.move', { dir: -dir })).toEqual({ ok: true });
    const turned = await waitEvent<MatchWalkMessage>(rec, 'match.walk', (w) => w.facing === -dir);
    expect(turned.payload).toMatchObject({ x: end.x, moveLeft: 0 });
    await sleep(60);
    expect(walks()).toHaveLength(full.length + 1);
    // The rest of the room saw the same positions.
    expect(all<MatchWalkMessage>(s.recOf(oth), 'match.walk')).toEqual(walks());
  });

  test('a quick tap turns the unit in place without walking (spec 5.7)', async () => {
    // Ticks far apart: the tap's move and stop both land before any walking happens.
    const s = await setupMatch({ timing: { ...TIMING, turnMs: 5000, walkTickMs: 1000 } });
    const cur = s.of(s.turn.unitId);
    const curId = cur.welcome.you.id;
    const me = s.start.snapshot.units.find((c) => c.id === curId)!;
    const rec = s.recOf(cur);
    const [a, b] = await Promise.all([cur.emit('match.move', { dir: -me.facing }), cur.emit('match.move', { dir: 0 })]);
    expect([a, b]).toEqual([{ ok: true }, { ok: true }]);
    const walks = all<MatchWalkMessage>(rec, 'match.walk');
    expect(walks).toEqual([{ unitId: curId, x: me.x, y: me.y, facing: -me.facing, moveLeft: MOVE_GAUGE }]);
    // The shot leaves on the new side.
    expect(await cur.emit('match.fire', { power: 50 })).toEqual({ ok: true });
    const { payload: shot } = await waitEvent<MatchShotMessage>(rec, 'match.shot');
    const launch = shot.events.find((e) => e.type === 'projectile')!;
    const path = launch.type === 'projectile' ? launch.path : [];
    expect(Math.sign(path[1]![0] - path[0]![0])).toBe(-me.facing);
  });

  test('team chat reaches teammates only', async () => {
    const s = await setupMatch({ teamSize: 2, timing: { ...TIMING, graceMs: 5000 } });
    const [a, b, c, d] = s.clients as [TestClient, TestClient, TestClient, TestClient];
    const [ra, rb, rc, rd] = s.recs as [Rec, Rec, Rec, Rec];
    expect(s.start.snapshot.units.map((x) => x.team)).toEqual(['A', 'B', 'A', 'B']);

    expect(await a.emit('match.chat', { channel: 'team', text: 'flank left' })).toEqual({ ok: true });
    const msg = await waitEvent<ChatMessage>(rc, 'chat.message');
    expect(msg.payload).toMatchObject({ channel: 'team', from: 'Alice', text: 'flank left' });
    expect(all(ra, 'chat.message')).toHaveLength(1);

    expect(await b.emit('match.chat', { channel: 'all', text: 'gg shit' })).toEqual({ ok: true });
    for (const r of [ra, rb, rc, rd]) {
      await waitEvent<ChatMessage>(r, 'chat.message', (m) => m.channel === 'all' && m.text === 'gg ***' && m.from === 'Bobby');
    }
    await sleep(30);
    expect(all(rb, 'chat.message')).toHaveLength(1);
    expect(all(rd, 'chat.message')).toHaveLength(1);

    // A resumed teammate is back in the team channel.
    c.close();
    await waitEvent<RoomState>(ra, 'room.state', (st) => st.members.some((m) => m.nickname === 'Carol' && !m.connected));
    const c2 = await connectRaw(server!.url);
    const rc2 = record(c2);
    expect((await c2.hello('Carol', c.welcome.token)).ok).toBe(true);
    await waitEvent(rc2, 'match.snapshot');
    expect(await a.emit('match.chat', { channel: 'team', text: 'welcome back' })).toEqual({ ok: true });
    expect((await waitEvent<ChatMessage>(rc2, 'chat.message')).payload).toMatchObject({ channel: 'team', text: 'welcome back' });
    await sleep(30);
    expect(all(rb, 'chat.message')).toHaveLength(1);
    expect(all(rd, 'chat.message')).toHaveLength(1);
    void d;
  });

  test('reconnect restores seat and terrain', async () => {
    const s = await setupMatch();
    const cur = s.of(s.turn.unitId);
    const oth = s.clients.find((c) => c !== cur)!;
    const othId = oth.welcome.you.id;
    const rCur = s.recOf(cur);

    // Fire once: the crater is part of the shooter's view.
    expect((await cur.emit('match.fire', { power: 0 })).ok).toBe(true);
    const shot = (await waitEvent<MatchShotMessage>(rCur, 'match.shot')).payload;
    const shooterView = [...s.start.snapshot.terrainChanges, ...terrainOf(shot.events)];
    expect(shooterView.length).toBeGreaterThan(0);

    oth.close();
    await waitEvent<RoomState>(rCur, 'room.state', (st) => st.members.some((m) => m.playerId === othId && !m.connected));

    const raw = await connectRaw(server!.url);
    const rRaw = record(raw);
    expect((await raw.hello('Bobby', oth.welcome.token)).ok).toBe(true);
    const welcome = (await waitEvent<WelcomeMessage>(rRaw, 'welcome')).payload;
    expect(welcome.resume).toBe('match');
    expect(welcome.you.id).toBe(othId);
    const room = (await waitEvent<RoomState>(rRaw, 'room.state')).payload;
    expect(room).toMatchObject({ id: s.id, status: 'playing' });
    expect(room.members.every((m) => m.connected)).toBe(true);
    const { payload: snap } = await waitEvent<MatchSnapshotMessage>(rRaw, 'match.snapshot');
    expect(snap.snapshot.terrainChanges).toEqual(shooterView);
    expect(snap.snapshot.units.map((c) => c.id)).toEqual(s.start.snapshot.units.map((c) => c.id));
    expect(snap.snapshot.result).toBeNull();
    expect(typeof snap.serverNow).toBe('number');
    const events = rRaw.map((e) => e.event);
    expect(events.indexOf('room.state')).toBeLessThan(events.indexOf('match.snapshot'));

    // The seat is back: on its next turn the resumed player acts and the room sees it.
    const myTurn = await waitEvent<MatchTurnMessage>(rRaw, 'match.turn', (t) => t.unitId === othId, { timeout: 3000 });
    expect(myTurn.payload.deadline - myTurn.payload.startsAt).toBe(TIMING.turnMs);
    const angle = cur.next('match.angle');
    expect(await raw.emit('match.angle', { deg: 20 })).toEqual({ ok: true, value: 20 });
    expect(await angle).toEqual({ unitId: othId, deg: 20 });
  });

  test("a disconnected player's turns are skipped", async () => {
    const s = await setupMatch({ timing: { ...TIMING, graceMs: 5000 } });
    const a = s.clients[0]!;
    const b = s.clients[1]!;
    const bId = b.welcome.you.id;
    const rec = s.recOf(a);
    b.close();
    await waitEvent<MatchTurnMessage>(rec, 'match.turn', (t) => t.turnNumber >= 7, { timeout: 4000 });
    const turns = all<MatchTurnMessage>(rec, 'match.turn');
    const skipped = turns.filter((t, i) => t.unitId === bId && t.turnNumber >= 2 && turns[i + 1]);
    expect(skipped.length).toBeGreaterThanOrEqual(2);
    for (const t of skipped) {
      const after = turns[turns.indexOf(t) + 1]!;
      expect(after.unitId).toBe(a.welcome.you.id);
      expect(after.startsAt - t.startsAt).toBeLessThan(50);
    }
    // Alice's own turns still run their full time.
    const aliceTurn = turns.find((t, i) => t.unitId === a.welcome.you.id && t.turnNumber >= 2 && turns[i + 1])!;
    const afterAlice = turns[turns.indexOf(aliceTurn) + 1]!;
    expect(afterAlice.startsAt).toBeGreaterThanOrEqual(aliceTurn.deadline);
  });

  test('with every player disconnected, turns time out at the normal pace', async () => {
    const turnMs = 100;
    const s = await setupMatch({ timing: { ...TIMING, turnMs, graceMs: 5000 } });
    const runner = server!.game.ctx.matches!.runnerOf(s.id)!;
    const turnNumber = () => runner.match.snapshot().turn!.turnNumber;
    for (const c of s.clients) c.close();
    // Both disconnects have landed once each unit shows offline.
    for (let i = 0; i < 40 && runner.match.snapshot().units.some((c) => c.connected); i++) await sleep(5);
    const t0 = Date.now();
    const n0 = turnNumber();
    await sleep(600);
    const elapsed = Date.now() - t0;
    const advanced = turnNumber() - n0;
    expect(advanced).toBeGreaterThanOrEqual(1);
    expect(advanced).toBeLessThanOrEqual(Math.floor(elapsed / turnMs) + 1);
  });

  test('a failing turn timer is logged and hands the room back', async () => {
    const s = await setupMatch();
    const [a] = s.clients as [TestClient, TestClient];
    const runner = server!.game.ctx.matches!.runnerOf(s.id)!;
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(runner.match, 'timeout').mockImplementation(() => {
      throw new Error('engine bug');
    });
    try {
      const waiting = await waitEvent<RoomState>(s.recs[0]!, 'room.state', (st) => st.status === 'waiting');
      expect(waiting.payload.members.every((m) => !m.ready)).toBe(true);
      expect(errSpy).toHaveBeenCalledWith('match turn timer failed', expect.objectContaining({ message: 'engine bug' }));
      expect(server!.game.ctx.matches!.runnerOf(s.id)).toBeUndefined();
      // The server keeps going.
      expect(await a.emit('match.fire', { power: 10 })).toEqual({ ok: false, error: 'bad-request' });
      expect(await a.emit('room.chat', { text: 'still here' })).toEqual({ ok: true });
    } finally {
      errSpy.mockRestore();
    }
  });

  test('all of one team gone past grace ends the match', async () => {
    const s = await setupMatch();
    const [a, b] = s.clients as [TestClient, TestClient];
    const ra = s.recs[0]!;
    const t0 = Date.now();
    b.close();
    const end = await waitEvent<MatchResult>(ra, 'match.end');
    expect(end.at - t0).toBeGreaterThanOrEqual(TIMING.graceMs);
    expect(end.payload.winner).toBe('A');
    expect(end.payload.players.map((p) => [p.nickname, p.team])).toEqual([['Alice', 'A'], ['Bobby', 'B']]);
    const death = await waitEvent<MatchEventsMessage>(ra, 'match.events');
    expect(death.index).toBeLessThan(end.index);
    expect(death.payload.events).toEqual([{ t: 0, type: 'death', unitId: b.welcome.you.id, cause: 'forfeit' }]);

    const waiting = await waitEvent<RoomState>(ra, 'room.state', (st) => st.status === 'waiting', { since: end.index });
    expect(waiting.at - end.at).toBeGreaterThanOrEqual(TIMING.resultsMs - 10);
    expect(waiting.payload.members.map((m) => m.nickname)).toEqual(['Alice']);
    expect(server!.game.ctx.matches!.runnerOf(s.id)).toBeUndefined();
    expect(await a.emit('match.fire', { power: 10 })).toEqual({ ok: false, error: 'bad-request' });
  });

  test('kick is refused mid-match', async () => {
    const s = await setupMatch();
    const [a, b] = s.clients as [TestClient, TestClient];
    const bId = b.welcome.you.id;
    expect(await a.emit('room.kick', { playerId: bId })).toEqual({ ok: false, error: 'bad-request' });
    await sleep(50);
    for (const r of s.recs) {
      expect(all(r, 'kicked')).toEqual([]);
      expect(all(r, 'match.end')).toEqual([]);
      expect(all(r, 'match.events')).toEqual([]);
    }
    const room = server!.game.ctx.lobby!.roomById(s.id)!;
    expect(room.status).toBe('playing');
    expect(room.member(bId)).toBeDefined();
    expect(server!.game.ctx.matches!.runnerOf(s.id)?.has(bId)).toBe(true);
    // The match goes on: the current player can still act.
    const cur = s.of(s.turn.unitId);
    expect(await cur.emit('match.angle', { deg: 30 })).toEqual({ ok: true, value: 30 });
  });

  test('session.end mid-match forfeits at once', async () => {
    const s = await setupMatch();
    const [a, b] = s.clients as [TestClient, TestClient];
    const t0 = Date.now();
    expect(await b.emit('session.end', {})).toEqual({ ok: true });
    const end = await waitEvent<MatchResult>(s.recs[0]!, 'match.end');
    expect(end.payload.winner).toBe('A');
    expect(end.at - t0).toBeLessThan(TIMING.graceMs); // no grace period
    expect(server!.game.ctx.lobby!.roomOf(b.welcome.you.id)).toBeUndefined();
    expect(a.socket.connected).toBe(true);
  });

  test('forfeit on your own turn passes the turn', async () => {
    const s = await setupMatch({ teamSize: 2 });
    const leaver = s.of(s.turn.unitId);
    const leaverId = leaver.welcome.you.id;
    const stay = s.clients.filter((c) => c !== leaver);
    expect(await leaver.emit('room.leave', {})).toEqual({ ok: true });
    for (const c of stay) {
      const r = s.recOf(c);
      const ev = await waitEvent<MatchEventsMessage>(r, 'match.events');
      expect(ev.payload.events).toEqual([{ t: 0, type: 'death', unitId: leaverId, cause: 'forfeit' }]);
      const t = await waitEvent<MatchTurnMessage>(r, 'match.turn', (x) => x.turnNumber === 2, { since: ev.index });
      expect(t.payload.unitId).not.toBe(leaverId);
      expect(t.payload.deadline - t.payload.startsAt).toBe(TIMING.turnMs);
    }
    // The leaver is out of the match channels: the next timeout reaches the others only.
    await waitEvent(s.recOf(stay[0]!), 'match.turn', (x: MatchTurnMessage) => x.turnNumber === 3);
    expect(all<MatchTurnMessage>(s.recOf(leaver), 'match.turn').map((t) => t.turnNumber)).toEqual([1]);
  });

  test('match end returns the room to waiting with ready reset', async () => {
    const s = await setupMatch({ teamSize: 2 });
    const [a, b, c, d] = s.clients as [TestClient, TestClient, TestClient, TestClient];
    const [ra, , rc] = s.recs as [Rec, Rec, Rec, Rec];
    // First a team-B player leaves off-turn: a lone death event, the match goes on.
    const [first, second] = s.turn.unitId === b.welcome.you.id ? [d, b] : [b, d];
    expect(await first.emit('room.leave', {})).toEqual({ ok: true });
    const ev1 = await waitEvent<MatchEventsMessage>(ra, 'match.events');
    expect(ev1.payload.events).toEqual([{ t: 0, type: 'death', unitId: first.welcome.you.id, cause: 'forfeit' }]);
    expect(all(ra, 'match.end')).toEqual([]);

    // The last of team B leaves: team A wins.
    expect(await second.emit('room.leave', {})).toEqual({ ok: true });
    for (const r of [ra, rc]) {
      const end = await waitEvent<MatchResult>(r, 'match.end');
      expect(end.payload.winner).toBe('A');
      const ev2 = await waitEvent<MatchEventsMessage>(r, 'match.events', (e) => e.events.some((x) => x.type === 'death' && x.unitId === second.welcome.you.id));
      expect(ev2.index).toBeLessThan(end.index);
      const st = await waitEvent<RoomState>(r, 'room.state', (x) => x.status === 'waiting', { since: end.index });
      expect(st.payload.members.map((m) => [m.nickname, m.ready])).toEqual([['Alice', false], ['Carol', false]]);
    }
    // Team channels are gone and match intents are closed.
    expect(await a.emit('match.chat', { channel: 'team', text: 'x' })).toEqual({ ok: false, error: 'bad-request' });

    // The room can start a fresh match (Carol moves over so both teams have a player).
    expect((await c.emit('room.update', { team: 'B', ready: true })).ok).toBe(true);
    const since = rc.length;
    expect(await a.emit('room.start', {})).toEqual({ ok: true });
    const again = await waitEvent<MatchStartMessage>(rc, 'match.start', undefined, { since });
    expect(again.payload.snapshot.units.map((x) => x.nickname)).toEqual(['Alice', 'Carol']);
    expect(again.payload.snapshot.terrainChanges).toEqual([]);
  });

  test('closing the room or the server disposes the runner', async () => {
    const s = await setupMatch();
    const [a, b] = s.clients as [TestClient, TestClient];
    const ctx = server!.game.ctx;
    const finish = vi.spyOn(ctx.lobby!, 'finishMatch');
    const runner = ctx.matches!.runnerOf(s.id)!;
    expect(runner).toBeDefined();
    // b leaves (match over), a leaves before the results delay: the room closes at once.
    expect(await b.emit('room.leave', {})).toEqual({ ok: true });
    await waitEvent(s.recs[0]!, 'match.end');
    expect(await a.emit('room.leave', {})).toEqual({ ok: true });
    expect(ctx.matches!.runnerOf(s.id)).toBeUndefined();
    await sleep(TIMING.resultsMs + 50);
    expect(finish).not.toHaveBeenCalled();
    runner.dispose(); // idempotent
    closeAllClients();
    await server!.close();

    // A running match is disposed with the server.
    const s2 = await setupMatch();
    const ctx2 = server!.game.ctx;
    const runner2 = ctx2.matches!.runnerOf(s2.id)!;
    expect(runner2).toBeDefined();
    closeAllClients();
    await server!.close();
    server = null;
    expect(ctx2.matches!.runnerOf(s2.id)).toBeUndefined();
    runner2.dispose();
  });
});
