import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PAIR_WINDOW_MS,
  type AccountSummary, type CatLook, type MatchResult, type MatchRewardsMessage, type MatchTurnMessage,
  type ProfileView, type RoomState, type TeamId, type VehicleId, type WelcomeMessage,
} from '@game/shared';
import type { GameServerOptions, Timing } from '../src/app';
import { openDb } from '../src/db/index';
import { Store, type AccountRow } from '../src/db/store';
import type { MatchRunner } from '../src/match-runner';
import { RewardsService, type RewardsInput } from '../src/rewards';
import {
  closeAllClients, connectClient, connectRaw, cookieJar, devSignIn, startTestServer, TEST_LOOK,
  type CookieJar, type RawClient, type TestServer,
} from './helpers';

let server: TestServer | null = null;
const tempDirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  closeAllClients();
  await server?.close();
  server = null;
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const TIMING: Timing = { turnMs: 400, graceMs: 300, walkTickMs: 20, resultsMs: 100 };
/** Turns that time out fast, to reach turn 3 (the gold minimum) without anyone shooting. */
const FAST: Timing = { ...TIMING, turnMs: 60 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --- event recording ------------------------------------------------------------------------------

interface Entry { event: string; payload: unknown }
type Rec = Entry[];

function record(socket: RawClient['socket']): Rec {
  const rec: Rec = [];
  socket.onAny((event: string, payload: unknown) => rec.push({ event, payload }));
  return rec;
}

const all = <T>(rec: Rec, event: string): T[] => rec.filter((e) => e.event === event).map((e) => e.payload as T);

async function waitEvent<T>(
  rec: Rec, event: string, pred: (p: T) => boolean = () => true, since = 0,
): Promise<{ payload: T; index: number }> {
  const deadline = Date.now() + 3000;
  for (;;) {
    for (let i = since; i < rec.length; i++) {
      const e = rec[i]!;
      if (e.event === event && pred(e.payload as T)) return { payload: e.payload as T, index: i };
    }
    if (Date.now() > deadline) throw new Error(`timeout waiting for ${event}`);
    await sleep(5);
  }
}

// --- players and matches ----------------------------------------------------------------------------

/** A seat: a signed-in player (with its account and browser) or a guest. */
interface P { c: Pick<RawClient, 'emit' | 'socket'>; id: string; rec: Rec; account?: AccountRow; jar?: CookieJar }

async function start(o: { timing?: Timing; extra?: Omit<GameServerOptions, 'port' | 'timing'> } = {}): Promise<TestServer> {
  server = await startTestServer(o.timing ?? TIMING, { devAuth: true, ...o.extra });
  return server;
}

async function signedIn(s: TestServer, nickname: string): Promise<P> {
  const store = s.game.ctx.store;
  const account = store.createAccount({ nickname, look: TEST_LOOK }, Date.now());
  store.linkIdentity('dev', nickname.toLowerCase(), account.id);
  const jar = cookieJar(s.url);
  expect(await devSignIn(jar, nickname.toLowerCase())).toBe('/');
  const c = await connectRaw(s.url, { cookie: jar.header(), origin: s.url });
  const rec = record(c.socket);
  const res = await c.hello(nickname);
  if (!res.ok) throw new Error(`hello failed: ${res.error}`);
  const you = (res.value as WelcomeMessage).you;
  expect(you.accountId).toBe(account.id);
  return { c, id: you.id, rec, account, jar };
}

async function guest(s: TestServer, nickname: string): Promise<P> {
  const c = await connectClient(s.url, nickname);
  return { c, id: c.welcome.you.id, rec: record(c.socket) };
}

/** The host creates the room; the others join in order (teams alternate A, B, A, B) and ready up. */
async function startMatch(
  s: TestServer, ps: P[], o: { ranked?: boolean; teamSize?: 1 | 2; vehicles?: VehicleId[] } = {},
): Promise<{ id: string; runner: MatchRunner }> {
  const [host, ...rest] = ps as [P, ...P[]];
  const created = await host.c.emit<RoomState>('room.create', {
    name: 'Den', teamSize: o.teamSize ?? 1, mapId: 'sunny-isles', ranked: o.ranked ?? false,
  });
  const id = created.value!.id;
  for (const p of rest) expect((await p.c.emit('room.join', { id })).ok).toBe(true);
  return { id, runner: await restart(s, id, ps, o.vehicles) };
}

/** Everyone readies (and picks a vehicle) and the host starts the room's next match. */
async function restart(s: TestServer, id: string, ps: P[], vehicles: VehicleId[] = []): Promise<MatchRunner> {
  for (const [i, p] of ps.entries()) {
    const patch = { ...(i > 0 ? { ready: true } : {}), ...(vehicles[i] ? { vehicle: vehicles[i] } : {}) };
    if (Object.keys(patch).length) expect((await p.c.emit('room.update', patch)).ok).toBe(true);
  }
  const since = ps[0]!.rec.length;
  expect(await ps[0]!.c.emit('room.start', {})).toEqual({ ok: true });
  await waitEvent(ps[0]!.rec, 'match.start', undefined, since);
  return s.game.ctx.matches!.runnerOf(id)!;
}

type Line = Partial<Pick<MatchResult['players'][number], 'damageDealt' | 'kills' | 'shotsFired'>>;

/**
 * Ends the match with the current player's next shot. A real result needs a kill, so the engine's
 * `fire` is stubbed for that one shot to return a final TurnEnd; the runner's end flow is real.
 */
async function finishWith(
  runner: MatchRunner, ps: P[], winner: TeamId | 'draw', turns: number, lines: Record<string, Line> = {},
): Promise<MatchResult> {
  const snap = runner.match.snapshot();
  const result: MatchResult = {
    winner,
    turns,
    players: snap.units.map((c) => ({
      playerId: c.playerId, nickname: c.nickname, team: c.team,
      damageDealt: 0, kills: 0, shotsFired: 0, ...lines[c.playerId],
    })),
  };
  vi.spyOn(runner.match, 'fire').mockReturnValueOnce({ ok: true, value: { events: [], durationMs: 0, next: null, result } });
  const shooter = ps.find((p) => p.id === snap.turn!.unitId)!;
  expect(await shooter.c.emit('match.fire', { power: 50 })).toEqual({ ok: true });
  return result;
}

const waitTurn = (p: P, n: number) => waitEvent<MatchTurnMessage>(p.rec, 'match.turn', (t) => t.turnNumber >= n);
const waitRewards = (p: P) => waitEvent<MatchRewardsMessage>(p.rec, 'match.rewards');
const waitWaiting = (p: P, since = 0) => waitEvent<RoomState>(p.rec, 'room.state', (st) => st?.status === 'waiting', since);

const UNRANKED_SPROUT = { tier: 'sprout', unranked: true } as const;

/** Every field whose key mentions "rating", anywhere in `value`, as [dotted path, value] pairs. */
function ratingFields(value: unknown, at = ''): [string, unknown][] {
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([k, v]) => {
    const path = at ? `${at}.${k}` : k;
    return [...(/rating/i.test(k) ? [[path, v] as [string, unknown]] : []), ...ratingFields(v, path)];
  });
}

describe('rewards through the server', () => {
  it('ranked win: winner +Δ, loser −Δ, both get history and gold', async () => {
    const s = await start();
    const store = s.game.ctx.store;
    const a = await signedIn(s, 'Mochi');
    const b = await signedIn(s, 'Bobcat');
    const { runner } = await startMatch(s, [a, b], { ranked: true, vehicles: ['crate-tank', 'pod-launcher'] });
    await finishWith(runner, [a, b], 'A', 6, {
      [a.id]: { damageDealt: 450, kills: 1, shotsFired: 4 },
      [b.id]: { damageDealt: 120, kills: 0, shotsFired: 3 },
    });

    const perPlayer = [
      { playerId: a.id, gold: 20 + 30 + 4 + 5, rankBefore: UNRANKED_SPROUT, rankAfter: UNRANKED_SPROUT },
      { playerId: b.id, gold: 20 + 1, rankBefore: UNRANKED_SPROUT, rankAfter: UNRANKED_SPROUT },
    ];
    const ra = await waitRewards(a);
    const rb = await waitRewards(b);
    // Each socket sees everyone's gold and tiers, and only its own exact rating.
    expect(ra.payload).toEqual({ perPlayer, mine: { ratingBefore: 1000, ratingAfter: 1020 } });
    expect(rb.payload).toEqual({ perPlayer, mine: { ratingBefore: 1000, ratingAfter: 980 } });
    // Privacy: no rating field anywhere in A's payload carries B's exact rating, and the shared
    // perPlayer rows carry no rating fields at all. (Checked by field, not by text: the payload's
    // random player ids can contain "980".)
    expect(ratingFields(ra.payload).map(([, v]) => v)).not.toContain(980);
    expect(ratingFields(ra.payload).filter(([k]) => k.startsWith('perPlayer'))).toEqual([]);

    // match.end first, then the rewards, then the refreshed account.
    for (const [p, r, rating] of [[a, ra, 1020], [b, rb, 980]] as const) {
      const end = await waitEvent(p.rec, 'match.end');
      expect(end.index).toBeLessThan(r.index);
      const state = await waitEvent<AccountSummary>(p.rec, 'account.state', (x) => x.rating === rating);
      expect(state.index).toBeGreaterThan(r.index);
    }

    const accA = store.getAccount(a.account!.id)!;
    const accB = store.getAccount(b.account!.id)!;
    expect(accA).toMatchObject({ rating: 1020, rankedPlayed: 1, gold: 59 });
    expect(accB).toMatchObject({ rating: 980, rankedPlayed: 1, gold: 21 });
    expect(accA.stats).toMatchObject({
      matches: 1, wins: 1, losses: 0, draws: 0, rankedMatches: 1, rankedWins: 1, rankedLosses: 0, rankedDraws: 0,
      kills: 1, damage: 450, shots: 4, vehicles: { 'crate-tank': 1, 'pod-launcher': 0 },
    });
    expect(accB.stats).toMatchObject({
      matches: 1, wins: 0, losses: 1, rankedMatches: 1, rankedWins: 0, rankedLosses: 1,
      kills: 0, damage: 120, shots: 3, vehicles: { 'crate-tank': 0, 'pod-launcher': 1 },
    });
    expect(store.history(a.account!.id)).toEqual([{
      at: expect.any(Number), mapId: 'sunny-isles', ranked: true, team: 'A', result: 'win',
      ratingDelta: 20, gold: 59, damage: 450, kills: 1, vehicle: 'crate-tank',
    }]);
    expect(store.history(b.account!.id)).toEqual([{
      at: expect.any(Number), mapId: 'sunny-isles', ranked: true, team: 'B', result: 'loss',
      ratingDelta: -20, gold: 21, damage: 120, kills: 0, vehicle: 'pod-launcher',
    }]);
    expect(store.pairCountedSince(a.account!.id, b.account!.id, Date.now() - 1000)).toBe(true);
    // Room badges follow (syncAccount): still unranked after one game.
    const room = s.game.ctx.lobby!.roomOf(a.id)!;
    expect(room.member(a.id)!.rank).toEqual(UNRANKED_SPROUT);
  });

  it('casual match: stats and gold only', async () => {
    const s = await start();
    const store = s.game.ctx.store;
    const a = await signedIn(s, 'Mochi');
    const g = await guest(s, 'Tabby');
    const { runner } = await startMatch(s, [a, g]);
    await finishWith(runner, [a, g], 'B', 4, { [a.id]: { damageDealt: 230, kills: 0, shotsFired: 2 } });

    // The guest is left out, and nothing about ratings is sent.
    const expected = { perPlayer: [{ playerId: a.id, gold: 22 }] };
    expect((await waitRewards(a)).payload).toEqual(expected);
    expect((await waitRewards(g)).payload).toEqual(expected);

    const acc = store.getAccount(a.account!.id)!;
    expect(acc).toMatchObject({ rating: 1000, rankedPlayed: 0, gold: 22 });
    expect(acc.stats).toMatchObject({
      matches: 1, wins: 0, losses: 1, rankedMatches: 0, rankedLosses: 0, damage: 230, shots: 2, vehicles: { 'crate-tank': 1 },
    });
    expect(store.history(a.account!.id)).toEqual([expect.objectContaining({ ranked: false, result: 'loss', ratingDelta: null, gold: 22 })]);
  });

  it('a match of guests only writes and sends nothing', async () => {
    const s = await start();
    const g = await guest(s, 'Tabby');
    const h = await guest(s, 'Henry');
    const { runner } = await startMatch(s, [g, h]);
    await finishWith(runner, [g, h], 'A', 5);
    await waitWaiting(g, (await waitEvent(g.rec, 'match.end')).index);
    expect(all(g.rec, 'match.rewards')).toEqual([]);
    expect(all(h.rec, 'match.rewards')).toEqual([]);
  });

  it('forfeit counts as loss and earns 0 gold', async () => {
    const s = await start({ timing: FAST });
    const store = s.game.ctx.store;
    const a = await signedIn(s, 'Mochi');
    const b = await signedIn(s, 'Bobcat');
    await startMatch(s, [a, b], { ranked: true });
    await waitTurn(a, 3);
    expect(await b.c.emit('room.leave', {})).toEqual({ ok: true });

    const end = await waitEvent<MatchResult>(a.rec, 'match.end');
    expect(end.payload).toMatchObject({ winner: 'A' });
    expect(end.payload.turns).toBeGreaterThanOrEqual(3);
    expect((await waitRewards(a)).payload).toEqual({
      perPlayer: [
        { playerId: a.id, gold: 50, rankBefore: UNRANKED_SPROUT, rankAfter: UNRANKED_SPROUT },
        { playerId: b.id, gold: 0, rankBefore: UNRANKED_SPROUT, rankAfter: UNRANKED_SPROUT },
      ],
      mine: { ratingBefore: 1000, ratingAfter: 1020 },
    });
    // The leaver is out of the room: no rewards message, but its account is refreshed.
    await waitEvent<AccountSummary>(b.rec, 'account.state', (x) => x.rating === 980);
    expect(all(b.rec, 'match.rewards')).toEqual([]);

    expect(store.getAccount(b.account!.id)).toMatchObject({ rating: 980, rankedPlayed: 1, gold: 0 });
    expect(store.getAccount(b.account!.id)!.stats).toMatchObject({ matches: 1, losses: 1, rankedLosses: 1 });
    expect(store.history(b.account!.id)).toEqual([expect.objectContaining({ result: 'loss', ratingDelta: -20, gold: 0 })]);
    expect(store.getAccount(a.account!.id)).toMatchObject({ rating: 1020, gold: 50 });
  });

  it('delete account mid-match forfeits, and the others still record the match', async () => {
    const s = await start({ timing: FAST });
    const store = s.game.ctx.store;
    const [a, b, c, d] = [
      await signedIn(s, 'Mochi'), await signedIn(s, 'Bobcat'), await signedIn(s, 'Carol'), await signedIn(s, 'Dave'),
    ];
    await startMatch(s, [a, b, c, d], { ranked: true, teamSize: 2 });
    await waitTurn(a, 3);
    // Bobcat (B) deletes the account: a forfeit, and the match goes on.
    expect(await b.c.emit('account.delete', { confirm: 'DELETE' })).toEqual({ ok: true });
    expect(store.getAccount(b.account!.id)).toBeNull();
    await sleep(30);
    expect(all(a.rec, 'match.end')).toEqual([]);
    // The last of team B leaves: team A wins. Bobcat's account is gone and is skipped.
    expect(await d.c.emit('room.leave', {})).toEqual({ ok: true });

    const rewards = (await waitRewards(a)).payload;
    expect(rewards.perPlayer.map((p) => [p.playerId, p.gold])).toEqual([[a.id, 50], [c.id, 50], [d.id, 0]]);
    expect(rewards.mine).toEqual({ ratingBefore: 1000, ratingAfter: 1020 });
    for (const [p, delta, result] of [[a, 20, 'win'], [c, 20, 'win'], [d, -20, 'loss']] as const) {
      expect(store.getAccount(p.account!.id)).toMatchObject({ rating: 1000 + delta, rankedPlayed: 1 });
      expect(store.history(p.account!.id)).toEqual([expect.objectContaining({ result, ratingDelta: delta })]);
    }
  });

  it('deleting the account that ends the match still records the winner', async () => {
    const s = await start({ timing: FAST });
    const store = s.game.ctx.store;
    const a = await signedIn(s, 'Mochi');
    const b = await signedIn(s, 'Bobcat');
    await startMatch(s, [a, b], { ranked: true });
    await waitTurn(a, 3);
    expect(await b.c.emit('account.delete', { confirm: 'DELETE' })).toEqual({ ok: true });
    expect((await waitRewards(a)).payload.mine).toEqual({ ratingBefore: 1000, ratingAfter: 1020 });
    expect(store.getAccount(b.account!.id)).toBeNull();
    expect(store.history(a.account!.id)).toEqual([expect.objectContaining({ result: 'win', ratingDelta: 20, gold: 50 })]);
  });

  it('instant forfeit pays no gold', async () => {
    const s = await start();
    const store = s.game.ctx.store;
    const a = await signedIn(s, 'Mochi');
    const b = await signedIn(s, 'Bobcat');
    await startMatch(s, [a, b], { ranked: true });
    expect(await b.c.emit('room.leave', {})).toEqual({ ok: true });

    const rewards = (await waitRewards(a)).payload;
    expect(rewards.perPlayer.map((p) => [p.playerId, p.gold])).toEqual([[a.id, 0], [b.id, 0]]);
    // Rating still moves: only gold needs 3 turns.
    expect(rewards.mine).toEqual({ ratingBefore: 1000, ratingAfter: 1020 });
    expect(store.getAccount(a.account!.id)).toMatchObject({ gold: 0, rating: 1020 });
    expect(store.history(a.account!.id)).toEqual([expect.objectContaining({ result: 'win', gold: 0 })]);
  });

  it('disposed runner writes nothing', async () => {
    const s = await start();
    const store = s.game.ctx.store;
    const a = await signedIn(s, 'Mochi');
    const b = await signedIn(s, 'Bobcat');
    const { runner } = await startMatch(s, [a, b], { ranked: true });
    runner.dispose();
    // Even a result reached after dispose (here: a forfeit) is never rewarded.
    runner.forfeit(b.id);
    await sleep(TIMING.resultsMs + 50);
    expect(all(a.rec, 'match.rewards')).toEqual([]);
    for (const p of [a, b]) {
      expect(store.getAccount(p.account!.id)).toMatchObject({ rating: 1000, rankedPlayed: 0, gold: 0, stats: { matches: 0 } });
      expect(store.history(p.account!.id)).toEqual([]);
    }
  });

  it('failure in applyMatch rolls back and the match still ends', async () => {
    const s = await start();
    const store = s.game.ctx.store;
    const a = await signedIn(s, 'Mochi');
    const b = await signedIn(s, 'Bobcat');
    const { id, runner } = await startMatch(s, [a, b], { ranked: true });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // The first player's writes go through; the second history row fails.
    const addHistory = store.addHistory.bind(store);
    let calls = 0;
    vi.spyOn(store, 'addHistory').mockImplementation((row) => {
      if (++calls === 2) throw new Error('disk full');
      addHistory(row);
    });
    await finishWith(runner, [a, b], 'A', 5);

    const end = await waitEvent(a.rec, 'match.end');
    await waitWaiting(a, end.index);
    expect(calls).toBe(2);
    expect(errSpy).toHaveBeenCalledWith('match rewards failed', expect.objectContaining({ message: 'disk full' }));
    for (const p of [a, b]) {
      expect(all(p.rec, 'match.rewards')).toEqual([]);
      expect(store.getAccount(p.account!.id)).toMatchObject({ rating: 1000, rankedPlayed: 0, gold: 0, stats: { matches: 0 } });
      expect(store.history(p.account!.id)).toEqual([]);
    }
    expect(store.pairCountedSince(a.account!.id, b.account!.id, 0)).toBe(false);
    expect(s.game.ctx.matches!.runnerOf(id)).toBeUndefined();
  });

  it('persists across a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'paw-rewards-'));
    tempDirs.push(dir);
    const dataFile = join(dir, 'paw.db');
    let offset = 0;
    const now = () => Date.now() + offset;
    const s = await start({ extra: { dataFile, now } });
    const a = await signedIn(s, 'Mochi');
    const b = await signedIn(s, 'Bobcat');
    const { id, runner } = await startMatch(s, [a, b], { ranked: true });
    await finishWith(runner, [a, b], 'A', 5);
    await waitRewards(a);
    await waitWaiting(a, (await waitEvent(a.rec, 'match.end')).index);

    // Past the pair window, the same pair counts again.
    offset += PAIR_WINDOW_MS + 1000;
    const since = a.rec.length;
    const second = await restart(s, id, [a, b]);
    await finishWith(second, [a, b], 'A', 5);
    const r2 = await waitEvent<MatchRewardsMessage>(a.rec, 'match.rewards', undefined, since);
    // 1020 vs 980: expected 0.5573, so +17.7.
    expect(r2.payload.mine).toEqual({ ratingBefore: 1020, ratingAfter: 1038 });

    closeAllClients();
    await server!.close();
    server = null;

    const s2 = await start({ extra: { dataFile } });
    // The same browser, now talking to the new server.
    const jar = cookieJar(s2.url);
    jar.set('paw_sid', a.jar!.get('paw_sid')!);
    const me = await jar.fetch('/auth/me');
    expect(me.status).toBe(200);
    expect(((await me.json()) as { account: AccountSummary }).account).toMatchObject({
      id: a.account!.id, rating: 1038, rankedPlayed: 2, gold: 100, rank: UNRANKED_SPROUT,
    });

    const sock = await connectRaw(s2.url, { cookie: jar.header(), origin: s2.url });
    expect((await sock.hello('Mochi')).ok).toBe(true);
    const profile = (await sock.emit<ProfileView>('profile.get', { accountId: a.account!.id })).value!;
    expect(profile).toMatchObject({ isSelf: true, rating: 1038, stats: { matches: 2, wins: 2, rankedMatches: 2, rankedWins: 2 } });
    expect(profile.history.map((h) => [h.result, h.ratingDelta, h.gold])).toEqual([['win', 18, 50], ['win', 20, 50]]);
    const bobView = (await sock.emit<ProfileView>('profile.get', { accountId: b.account!.id })).value!;
    expect(bobView.stats).toMatchObject({ matches: 2, losses: 2 });
    expect(bobView).not.toHaveProperty('rating');
  });
});

// --- RewardsService maths ---------------------------------------------------------------------------

const T0 = 1_700_000_000_000;
const LOOK = TEST_LOOK as CatLook;

function memStore(): Store {
  return new Store(openDb(':memory:'));
}

function account(store: Store, nickname: string, rating = 1000, rankedPlayed = 0): string {
  const a = store.createAccount({ nickname, look: LOOK }, T0);
  store.updateAfterMatch(a.id, { rating, rankedPlayed, gold: 0, goldDay: null, goldToday: 0, stats: a.stats, lastSeenAt: T0 });
  return a.id;
}

interface Seat { playerId: string; accountId?: string; team: TeamId; vehicle?: VehicleId; line?: Line }

function input(seats: Seat[], o: { winner: TeamId | 'draw'; turns?: number; ranked?: boolean; forfeited?: string[] }): RewardsInput {
  return {
    result: {
      winner: o.winner,
      turns: o.turns ?? 8,
      players: seats.map((p) => ({
        playerId: p.playerId, nickname: p.playerId, team: p.team, damageDealt: 0, kills: 0, shotsFired: 0, ...p.line,
      })),
    },
    ranked: o.ranked ?? true,
    mapId: 'garden-fence',
    players: seats.map((p) => ({
      playerId: p.playerId, team: p.team, vehicle: p.vehicle ?? 'crate-tank', ...(p.accountId ? { accountId: p.accountId } : {}),
    })),
    forfeited: new Set(o.forfeited ?? []),
  };
}

describe('RewardsService', () => {
  it('ranked team maths: mean team ratings, K by games played, a forfeiter on the winning side loses', () => {
    const store = memStore();
    const ids = {
      a1: account(store, 'A1', 1200, 12), a2: account(store, 'A2', 1000, 0),
      b1: account(store, 'B1', 1100, 3), b2: account(store, 'B2', 900, 20),
    };
    const out = new RewardsService(store, () => T0).applyMatch(input([
      { playerId: 'a1', accountId: ids.a1, team: 'A', line: { damageDealt: 350, kills: 1, shotsFired: 5 } },
      { playerId: 'b1', accountId: ids.b1, team: 'B', line: { damageDealt: 99 } },
      { playerId: 'a2', accountId: ids.a2, team: 'A', line: { damageDealt: 800, kills: 2 } },
      { playerId: 'b2', accountId: ids.b2, team: 'B', vehicle: 'chili-blaster', line: { damageDealt: 1000, kills: 2 } },
    ], { winner: 'A', forfeited: ['a2'] }));

    // Team A 1100 vs team B 1000: A expects 0.6401.
    expect(out.perPlayer).toEqual([
      { playerId: 'a1', accountId: ids.a1, gold: 58, ratingBefore: 1200, ratingAfter: 1209,
        rankBefore: { tier: 'sapling', unranked: false }, rankAfter: { tier: 'sapling', unranked: false } },
      { playerId: 'b1', accountId: ids.b1, gold: 20, ratingBefore: 1100, ratingAfter: 1086,
        rankBefore: { tier: 'seedling', unranked: true }, rankAfter: { tier: 'seedling', unranked: true } },
      { playerId: 'a2', accountId: ids.a2, gold: 0, ratingBefore: 1000, ratingAfter: 974,
        rankBefore: { tier: 'sprout', unranked: true }, rankAfter: { tier: 'sprout', unranked: true } },
      { playerId: 'b2', accountId: ids.b2, gold: 40, ratingBefore: 900, ratingAfter: 891,
        rankBefore: { tier: 'sprout', unranked: false }, rankAfter: { tier: 'seed', unranked: false } },
    ]);
    expect(store.getAccount(ids.a2)).toMatchObject({ rating: 974, rankedPlayed: 1, gold: 0 });
    expect(store.getAccount(ids.a2)!.stats).toMatchObject({ matches: 1, wins: 0, losses: 1, rankedLosses: 1, damage: 800, kills: 2 });
    expect(store.getAccount(ids.b2)).toMatchObject({ rating: 891, rankedPlayed: 21, gold: 40 });
    expect(store.getAccount(ids.b2)!.stats.vehicles['chili-blaster']).toBe(1);
    expect(store.history(ids.a1)).toEqual([{
      at: T0, mapId: 'garden-fence', ranked: true, team: 'A', result: 'win', ratingDelta: 9, gold: 58, damage: 350, kills: 1, vehicle: 'crate-tank',
    }]);
    expect(store.history(ids.a2)[0]).toMatchObject({ result: 'loss', ratingDelta: -26, gold: 0 });
  });

  it('a draw scores half, a computed 0 still counts, and ratings floor at 0', () => {
    const store = memStore();
    const a = account(store, 'A');
    const b = account(store, 'B');
    const svc = new RewardsService(store, () => T0);
    const out = svc.applyMatch(input([{ playerId: 'a', accountId: a, team: 'A' }, { playerId: 'b', accountId: b, team: 'B' }], { winner: 'draw' }));
    expect(out.perPlayer.map((p) => [p.gold, p.ratingBefore, p.ratingAfter])).toEqual([[35, 1000, 1000], [35, 1000, 1000]]);
    expect(store.getAccount(a)).toMatchObject({ rating: 1000, rankedPlayed: 1 });
    expect(store.getAccount(a)!.stats).toMatchObject({ draws: 1, rankedDraws: 1 });
    expect(store.history(a)[0]).toMatchObject({ result: 'draw', ratingDelta: 0 });

    const low = account(store, 'Low', 5);
    const peer = account(store, 'Peer', 5);
    const svc2 = new RewardsService(store, () => T0 + 1);
    svc2.applyMatch(input([{ playerId: 'l', accountId: low, team: 'A' }, { playerId: 'p', accountId: peer, team: 'B' }], { winner: 'B' }));
    expect(store.getAccount(low)).toMatchObject({ rating: 0 });
    expect(store.history(low)[0]).toMatchObject({ ratingDelta: -5 });
  });

  it('skips guests and deleted accounts; a ranked team with no account left changes no rating', () => {
    const store = memStore();
    const a = account(store, 'A');
    const b = account(store, 'B');
    const c = account(store, 'C');
    store.deleteAccount(b);
    const svc = new RewardsService(store, () => T0);
    const out = svc.applyMatch(input([
      { playerId: 'a', accountId: a, team: 'A' },
      { playerId: 'b', accountId: b, team: 'B' },
      { playerId: 'g', team: 'B' },
    ], { winner: 'A' }));
    expect(out.perPlayer).toEqual([{
      playerId: 'a', accountId: a, gold: 50, ratingBefore: 1000, ratingAfter: 1000,
      rankBefore: { tier: 'sprout', unranked: true }, rankAfter: { tier: 'sprout', unranked: true },
    }]);
    expect(store.getAccount(a)).toMatchObject({ rating: 1000, rankedPlayed: 0, gold: 50 });
    expect(store.getAccount(a)!.stats).toMatchObject({ matches: 1, wins: 1, rankedMatches: 1, rankedWins: 1 });
    expect(store.history(a)).toEqual([expect.objectContaining({ result: 'win', ratingDelta: null, gold: 50 })]);
    expect(store.history(b)).toEqual([]);

    // Casual: a guest and a deleted account beside a signed-in player.
    const casual = svc.applyMatch(input([
      { playerId: 'c', accountId: c, team: 'A' }, { playerId: 'b', accountId: b, team: 'B' }, { playerId: 'g', team: 'B' },
    ], { winner: 'B', ranked: false }));
    expect(casual.perPlayer).toEqual([{ playerId: 'c', accountId: c, gold: 20 }]);
    expect(store.history(c)).toEqual([expect.objectContaining({ ranked: false, result: 'loss', ratingDelta: null })]);
  });

  it('pair anti-farm window: three matches of one pair, the window runs from the last counted one', () => {
    const store = memStore();
    const a = account(store, 'A');
    const b = account(store, 'B');
    let now = T0;
    const svc = new RewardsService(store, () => now);
    const duel = () => svc.applyMatch(input([{ playerId: 'a', accountId: a, team: 'A' }, { playerId: 'b', accountId: b, team: 'B' }], { winner: 'A' }));

    // t = 0: counts.
    expect(duel().perPlayer.map((p) => p.ratingAfter)).toEqual([1020, 980]);
    // t = +5 min: skipped. Rating stays, ranked play is not counted, gold and stats still are.
    now = T0 + 5 * 60_000;
    expect(duel().perPlayer.map((p) => [p.ratingBefore, p.ratingAfter, p.gold])).toEqual([[1020, 1020, 50], [980, 980, 20]]);
    expect(store.getAccount(a)).toMatchObject({ rating: 1020, rankedPlayed: 1, gold: 100 });
    expect(store.getAccount(a)!.stats).toMatchObject({ matches: 2, rankedMatches: 2, rankedWins: 2 });
    expect(store.history(a).map((h) => h.ratingDelta)).toEqual([null, 20]);
    // The skipped match did not refresh the pair: it still dates from t = 0.
    expect(store.pairCountedSince(a, b, T0 + 1)).toBe(false);
    // t = +11 min: more than 10 minutes after the last counted match, so it counts again.
    now = T0 + 11 * 60_000;
    expect(duel().perPlayer.map((p) => p.ratingAfter)).toEqual([1038, 962]);
    expect(store.getAccount(a)).toMatchObject({ rating: 1038, rankedPlayed: 2 });
    expect(store.history(a).map((h) => h.ratingDelta)).toEqual([18, null, 20]);
    expect(store.pairCountedSince(a, b, now)).toBe(true);
  });

  it('pair anti-farm window in a 2v2: only players with a recent pair are skipped', () => {
    const store = memStore();
    const now = T0;
    const svc = new RewardsService(store, () => now);
    const [c, d, e, f] = ['C', 'D', 'E', 'F'].map((n) => account(store, n)) as [string, string, string, string];
    store.recordPair(c, d, now - 1000);
    const out = svc.applyMatch(input([
      { playerId: 'c', accountId: c, team: 'A' }, { playerId: 'd', accountId: d, team: 'B' },
      { playerId: 'e', accountId: e, team: 'A' }, { playerId: 'f', accountId: f, team: 'B' },
    ], { winner: 'A' }));
    expect(out.perPlayer.map((p) => [p.playerId, p.ratingAfter])).toEqual([['c', 1000], ['d', 1000], ['e', 1020], ['f', 980]]);
    expect(store.getAccount(c)!.rankedPlayed).toBe(0);
    expect(store.getAccount(e)!.rankedPlayed).toBe(1);
    // Only the pair whose ratings both moved is recorded: c-d keeps its old time, c-f and e-d stay unrecorded.
    expect(store.pairCountedSince(e, f, now)).toBe(true);
    expect(store.pairCountedSince(c, d, now)).toBe(false);
    expect(store.pairCountedSince(c, d, now - 1000)).toBe(true);
    for (const [x, y] of [[c, f], [e, d], [c, e]] as const) expect(store.pairCountedSince(x, y, 0)).toBe(false);
  });
});
