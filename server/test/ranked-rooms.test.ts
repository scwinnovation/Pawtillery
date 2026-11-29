import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CatLook, LobbyStateMessage, RoomState, WelcomeMessage } from '@game/shared';
import { emptyStats, type AccountRow } from '../src/db/store';
import {
  closeAllClients, connectClient, connectRaw, cookieJar, devSignIn, startTestServer, TEST_LOOK,
  type CookieJar, type RawClient, type TestServer,
} from './helpers';

let server: TestServer | null = null;
afterEach(async () => {
  closeAllClients();
  await server?.close();
  server = null;
});

async function start(): Promise<TestServer> {
  server = await startTestServer(undefined, { devAuth: true });
  return server;
}

/** A signed-in player: an account for dev user `user`, its browser (cookie jar) and a hello'd socket. */
interface Member { c: RawClient; you: WelcomeMessage['you']; account: AccountRow; jar: CookieJar }

async function signedIn(s: TestServer, user: string, nickname: string, look: CatLook = TEST_LOOK): Promise<Member> {
  const store = s.game.ctx.store;
  const account = store.createAccount({ nickname, look }, Date.now());
  store.linkIdentity('dev', user, account.id);
  const jar = cookieJar(s.url);
  expect(await devSignIn(jar, user)).toBe('/');
  const c = await connectRaw(s.url, { cookie: jar.header(), origin: s.url });
  const res = await c.hello(nickname);
  if (!res.ok) throw new Error(`hello failed: ${res.error}`);
  const you = (res.value as WelcomeMessage).you;
  expect(you.accountId).toBe(account.id);
  return { c, you, account, jar };
}

const create = (c: Pick<RawClient, 'emit'>, extra: object = {}) =>
  c.emit<RoomState>('room.create', { name: 'Den', teamSize: 1, mapId: 'random', ...extra });

const roomOf = (s: TestServer, playerId: string) => s.game.ctx.lobby!.roomOf(playerId)!;

const logout = (s: TestServer, jar: CookieJar) => jar.fetch('/auth/logout', { method: 'POST', headers: { origin: s.url } });

/** Resolves true if the socket is dropped within `ms`. */
const droppedWithin = (c: RawClient, ms = 50) =>
  new Promise<boolean>((r) => {
    if (c.socket.disconnected) return r(true);
    c.socket.once('disconnect', () => r(true));
    setTimeout(() => r(false), ms);
  });

describe('ranked rooms', () => {
  it('host can enable ranked when all signed in', async () => {
    const s = await start();
    const a = await signedIn(s, 'alice', 'Mochi');
    const b = await signedIn(s, 'bob', 'Bobcat');
    const room = await create(a.c);
    expect(room.value).toMatchObject({ ranked: false });
    const id = room.value!.id;
    expect((await b.c.emit('room.join', { id })).ok).toBe(true);
    expect((await b.c.emit('room.update', { ready: true })).ok).toBe(true);
    const watcher = await connectClient(s.url, 'Watcher');

    expect(await b.c.emit('room.settings', { ranked: true })).toEqual({ ok: false, error: 'not-host' });
    expect(await a.c.emit('room.settings', { ranked: 'yes' })).toEqual({ ok: false, error: 'bad-request' });
    expect(await a.c.emit('room.settings', { ranked: 1 })).toEqual({ ok: false, error: 'bad-request' });
    expect(roomOf(s, a.you.id).ranked).toBe(false);

    const seen = b.c.next<RoomState>('room.state');
    const listed = vi.waitFor(async () => {
      const lobby = await watcher.next<LobbyStateMessage>('lobby.state');
      expect(lobby.rooms.find((r) => r.id === id)).toMatchObject({ ranked: true });
    });
    expect(await a.c.emit('room.settings', { ranked: true })).toEqual({ ok: true });
    const st = await seen;
    expect(st.ranked).toBe(true);
    // Turning ranked on resets every ready, as other settings changes do.
    expect(st.members.map((m) => m.ready)).toEqual([false, false]);
    await listed;

    // Turning it off is always allowed, guests present or not.
    const g = await connectClient(s.url, 'Tabby');
    expect(await g.emit('room.join', { id })).toEqual({ ok: false, error: 'ranked-requires-account' });
    expect(await a.c.emit('room.settings', { ranked: false })).toEqual({ ok: true });
    expect(roomOf(s, a.you.id).summary().ranked).toBe(false);
    expect(await g.emit('room.join', { id })).toEqual({ ok: false, error: 'room-full' });
  });

  it('ranked refused with a guest present', async () => {
    const s = await start();
    const a = await signedIn(s, 'alice', 'Mochi');
    const id = (await create(a.c, { teamSize: 2 })).value!.id;
    const g = await connectClient(s.url, 'Tabby');
    expect((await g.emit('room.join', { id })).ok).toBe(true);
    expect(await a.c.emit('room.settings', { ranked: true })).toEqual({ ok: false, error: 'ranked-requires-account' });
    expect(roomOf(s, a.you.id).ranked).toBe(false);
    // A refused toggle changes nothing else in the same request either.
    expect(await a.c.emit('room.settings', { ranked: true, name: 'Renamed' })).toEqual({ ok: false, error: 'ranked-requires-account' });
    expect(roomOf(s, a.you.id).name).toBe('Den');

    expect((await g.emit('room.leave', {})).ok).toBe(true);
    expect((await a.c.emit('room.settings', { ranked: true })).ok).toBe(true);
  });

  it('a guest cannot create a ranked room', async () => {
    const s = await start();
    const g = await connectClient(s.url, 'Tabby');
    expect(await create(g, { ranked: true })).toEqual({ ok: false, error: 'ranked-requires-account' });
    expect(await create(g, { ranked: 'yes' })).toEqual({ ok: false, error: 'bad-request' });
    expect(s.game.ctx.lobby!.roomOf(g.welcome.you.id)).toBeUndefined();
    expect((await create(g, { ranked: false })).value).toMatchObject({ ranked: false });

    const a = await signedIn(s, 'alice', 'Mochi');
    expect((await create(a.c, { ranked: true })).value).toMatchObject({ ranked: true });
  });

  it('guest cannot join ranked room', async () => {
    const s = await start();
    const a = await signedIn(s, 'alice', 'Mochi');
    const id = (await create(a.c, { teamSize: 2, ranked: true })).value!.id;
    const g = await connectClient(s.url, 'Tabby');
    expect(await g.emit('room.join', { id })).toEqual({ ok: false, error: 'ranked-requires-account' });
    expect(s.game.ctx.lobby!.roomOf(g.welcome.you.id)).toBeUndefined();
    const b = await signedIn(s, 'bob', 'Bobcat');
    expect((await b.c.emit('room.join', { id })).value).toMatchObject({ ranked: true });
    expect(roomOf(s, a.you.id).members.map((m) => m.playerId)).toEqual([a.you.id, b.you.id]);
  });

  it('members whose session is stale or in grace do not count as signed in', async () => {
    const s = await start();
    const a = await signedIn(s, 'alice', 'Mochi');
    const id = (await create(a.c, { teamSize: 2 })).value!.id;

    // Signed out in another tab: the profile still carries the account, the session doesn't.
    const b = await signedIn(s, 'bob', 'Bobcat');
    expect((await b.c.emit('room.join', { id })).ok).toBe(true);
    await logout(s, b.jar);
    expect(s.game.ctx.registry.byId(b.you.id)!.accountId).toBe(b.account.id);
    const bDropped = droppedWithin(b.c);
    expect(await a.c.emit('room.settings', { ranked: true })).toEqual({ ok: false, error: 'ranked-requires-account' });
    expect(await bDropped).toBe(false); // checking another member never drops its socket
    expect((await b.c.emit('room.leave', {})).ok).toBe(true);

    // A guest saved to an account: bound to the account, but its socket has no session until it reloads.
    const g = await connectClient(s.url, 'Tabby');
    expect((await g.emit('room.join', { id })).ok).toBe(true);
    const bound = g.next<RoomState>('room.state');
    expect(await devSignIn(cookieJar(s.url), 'carol', g.welcome.token)).toBe('/?saved=1');
    const carol = s.game.ctx.store.findIdentity('dev', 'carol')!;
    expect((await bound).members[1]).toMatchObject({ accountId: carol, rank: { tier: 'alley-cat', unranked: true } });
    expect(await a.c.emit('room.settings', { ranked: true })).toEqual({ ok: false, error: 'ranked-requires-account' });
    expect((await g.emit('room.leave', {})).ok).toBe(true);

    // Disconnected (in grace).
    const d = await signedIn(s, 'dave', 'Dave');
    expect((await d.c.emit('room.join', { id })).ok).toBe(true);
    d.c.close();
    await vi.waitFor(() => expect(roomOf(s, a.you.id).member(d.you.id)!.connected).toBe(false));
    expect(await a.c.emit('room.settings', { ranked: true })).toEqual({ ok: false, error: 'ranked-requires-account' });

    // Back with the cookie: signed in again.
    const back = await connectRaw(s.url, { cookie: d.jar.header(), origin: s.url });
    expect((await back.hello('Dave')).ok).toBe(true);
    expect((await a.c.emit('room.settings', { ranked: true })).ok).toBe(true);
  });

  it('a signed-out socket cannot join a ranked room', async () => {
    const s = await start();
    const a = await signedIn(s, 'alice', 'Mochi');
    const id = (await create(a.c, { teamSize: 2, ranked: true })).value!.id;
    const b = await signedIn(s, 'bob', 'Bobcat');
    await logout(s, b.jar);
    // Joining is the player's own account-dependent action: its lapsed session also drops the socket.
    const bDropped = droppedWithin(b.c);
    expect(await b.c.emit('room.join', { id })).toEqual({ ok: false, error: 'ranked-requires-account' });
    expect(await bDropped).toBe(true);
    expect(roomOf(s, a.you.id).members.map((m) => m.playerId)).toEqual([a.you.id]);
  });

  it('ranked start requires equal teams', async () => {
    const s = await start();
    const [a, b, c] = [
      await signedIn(s, 'alice', 'Mochi'),
      await signedIn(s, 'bob', 'Bobcat'),
      await signedIn(s, 'carol', 'Carol'),
    ];
    const id = (await create(a.c, { teamSize: 2, ranked: true })).value!.id;
    for (const m of [b, c]) {
      expect((await m.c.emit('room.join', { id })).ok).toBe(true);
      expect((await m.c.emit('room.update', { ready: true })).ok).toBe(true);
    }
    const room = roomOf(s, a.you.id);
    expect([room.count('A'), room.count('B')]).toEqual([2, 1]);
    expect(await a.c.emit('room.start', {})).toEqual({ ok: false, error: 'cannot-start' });

    // Even teams: it starts, and the room records who played on which account.
    const d = await signedIn(s, 'dave', 'Dave');
    expect((await d.c.emit('room.join', { id })).ok).toBe(true);
    expect((await d.c.emit('room.update', { ready: true })).ok).toBe(true);
    expect(await a.c.emit('room.start', {})).toEqual({ ok: true });
    expect(room.status).toBe('playing');
    expect(room.startSnapshot).toEqual({
      ranked: true,
      accountIds: new Map([a, b, c, d].map((m) => [m.you.id, m.account.id])),
    });
  });

  it('uneven casual rooms still start, and the snapshot lists only live signed-in members', async () => {
    const s = await start();
    const a = await signedIn(s, 'alice', 'Mochi');
    const b = await signedIn(s, 'bob', 'Bobcat');
    const id = (await create(a.c, { teamSize: 2 })).value!.id;
    const g = await connectClient(s.url, 'Tabby');
    for (const m of [b.c, g]) {
      expect((await m.emit('room.join', { id })).ok).toBe(true);
      expect((await m.emit('room.update', { ready: true })).ok).toBe(true);
    }
    await logout(s, b.jar);
    expect(await a.c.emit('room.start', {})).toEqual({ ok: true });
    expect(roomOf(s, a.you.id).startSnapshot).toEqual({ ranked: false, accountIds: new Map([[a.you.id, a.account.id]]) });
  });

  it('ranked start rechecks that every member is still signed in', async () => {
    const s = await start();
    const a = await signedIn(s, 'alice', 'Mochi');
    const b = await signedIn(s, 'bob', 'Bobcat');
    const id = (await create(a.c, { ranked: true })).value!.id;
    expect((await b.c.emit('room.join', { id })).ok).toBe(true);
    expect((await b.c.emit('room.update', { ready: true })).ok).toBe(true);
    await logout(s, b.jar);
    const bDropped = droppedWithin(b.c);
    expect(await a.c.emit('room.start', {})).toEqual({ ok: false, error: 'cannot-start' });
    expect(await bDropped).toBe(false);
    const room = roomOf(s, a.you.id);
    expect(room.status).toBe('waiting');
    expect(room.startSnapshot).toBeNull();
    expect(s.game.ctx.matches!.count()).toBe(0);
  });

  it('member rank badge shown in room.state', async () => {
    const s = await start();
    const { store } = s.game.ctx;
    const a = await signedIn(s, 'alice', 'Mochi');
    const rate = (rating: number) =>
      store.updateAfterMatch(a.account.id, { rating, rankedPlayed: 6, gold: 0, goldDay: null, goldToday: 0, stats: emptyStats(), lastSeenAt: Date.now() });
    rate(1400);
    s.game.ctx.syncAccount(a.account.id);
    const id = (await create(a.c)).value!.id;
    const g = await connectClient(s.url, 'Tabby');
    const joined = await g.emit<RoomState>('room.join', { id });
    const [host, guest] = joined.value!.members;
    expect(host).toMatchObject({ playerId: a.you.id, accountId: a.account.id, rank: { tier: 'prowler', unranked: false } });
    // Others see the tier only, never the rating.
    expect(Object.keys(host!.rank!).sort()).toEqual(['tier', 'unranked']);
    expect(JSON.stringify(joined.value)).not.toContain('rating');
    expect(guest).not.toHaveProperty('accountId');
    expect(guest).not.toHaveProperty('rank');

    // A rating change (syncAccount, as match rewards will do) refreshes the badge.
    rate(1600);
    let seen = g.next<RoomState>('room.state');
    s.game.ctx.syncAccount(a.account.id);
    expect((await seen).members[0]!.rank).toEqual({ tier: 'night-hunter', unranked: false });

    // So does a look change (account.setLook refreshes the whole seat).
    rate(1750);
    seen = g.next<RoomState>('room.state');
    expect((await a.c.emit('account.setLook', { look: { coat: 'tuxedo', scarf: 'green' } })).ok).toBe(true);
    expect((await seen).members[0]).toMatchObject({ look: { coat: 'tuxedo', scarf: 'green' }, rank: { tier: 'big-cat', unranked: false } });
  });

  it('quickJoin skips ranked rooms for guests', async () => {
    const s = await start();
    const a = await signedIn(s, 'alice', 'Mochi');
    const c = await signedIn(s, 'carol', 'Carol');
    const ranked = (await create(a.c, { teamSize: 4, ranked: true })).value!.id;
    expect((await c.c.emit('room.join', { id: ranked })).ok).toBe(true);

    // The ranked room is the fullest open room, but a guest gets a fresh casual room.
    const g = await connectClient(s.url, 'Tabby');
    const mine = await g.emit<RoomState>('room.quickJoin', {});
    expect(mine.value).toMatchObject({ ranked: false, hostId: g.welcome.you.id });
    expect(mine.value!.id).not.toBe(ranked);

    // A signed-in player may land in the ranked room.
    const b = await signedIn(s, 'bob', 'Bobcat');
    expect((await b.c.emit<RoomState>('room.quickJoin', {})).value).toMatchObject({ id: ranked, ranked: true });

    // Another guest joins the casual one.
    const h = await connectClient(s.url, 'Henry');
    expect((await h.emit<RoomState>('room.quickJoin', {})).value!.id).toBe(mine.value!.id);
  });
});
