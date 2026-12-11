import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import {
  RENAME_COOLDOWN_MS,
  type AccountSummary,
  type AckResult,
  type Look,
  type LeaderboardView,
  type ProfileView,
  type RoomState,
  type WelcomeMessage,
} from '@game/shared';
import type { GameServerOptions } from '../src/app';
import { emptyStats, type AccountRow } from '../src/db/store';
import { PENDING_TTL_MS, SESSION_TTL_MS } from '../src/auth/router';
import {
  closeAllClients, connectClient, connectRaw, cookieJar, devSignIn, startTestServer, TEST_LOOK,
  type CookieJar, type RawClient, type TestServer,
} from './helpers';

const LOOK_B: Look = { character: 'mushroom' };

let server: TestServer | null = null;
let clock = 1_700_000_000_000;
afterEach(async () => {
  closeAllClients();
  await server?.close();
  server = null;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** A dev-auth server on a controllable clock. */
async function start(extra: Omit<GameServerOptions, 'port' | 'timing'> = {}): Promise<TestServer> {
  clock = 1_700_000_000_000;
  server = await startTestServer(undefined, { devAuth: true, now: () => clock, ...extra });
  return server;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** An account for dev user `user`, and a browser (cookie jar) signed in to it. */
async function signedIn(s: TestServer, user: string, nickname: string, look: Look = TEST_LOOK): Promise<{ account: AccountRow; jar: CookieJar }> {
  const store = s.game.ctx.store;
  const account = store.createAccount({ nickname, look }, clock - 1000);
  store.linkIdentity('dev', user, account.id);
  const jar = cookieJar(s.url);
  expect(await devSignIn(jar, user)).toBe('/');
  return { account, jar };
}

/** A socket carrying the jar's cookies from `origin` (default: the server's own origin). */
const connectWith = (s: TestServer, jar: CookieJar, origin: string | null = s.url) =>
  connectRaw(s.url, { cookie: jar.header(), ...(origin ? { origin } : {}) });

/** The profile a successful hello ack carries. */
const youOf = (res: AckResult) => (res as { value: WelcomeMessage }).value.you;

const disconnected = (c: Pick<RawClient, 'socket'>) =>
  new Promise<string>((r) => (c.socket.disconnected ? r('already') : c.socket.once('disconnect', (reason) => r(reason))));

/** What a socket hears until it is dropped: `session.revoked` (with its reason), then the disconnect reason. */
const endOf = (c: Pick<RawClient, 'socket'>) =>
  new Promise<string[]>((r) => {
    const heard: string[] = [];
    (c.socket as unknown as { on(e: string, fn: (p: { reason: string }) => void): void })
      .on('session.revoked', (p) => heard.push(`revoked:${p.reason}`));
    c.socket.once('disconnect', (reason) => r([...heard, reason]));
  });

/** Connects with the jar and says hello (the nickname is ignored for accounts). */
async function helloWith(s: TestServer, jar: CookieJar, nickname = 'Ignored') {
  const c = await connectWith(s, jar);
  const state = c.next<AccountSummary>('account.state');
  const res = await c.hello(nickname);
  if (!res.ok) throw new Error(`hello failed: ${res.error}`);
  return { c, welcome: res.value as WelcomeMessage, state: await state };
}

describe('accounts on the socket', () => {
  it('hello with account cookie uses account nickname/look and sets accountId', async () => {
    const s = await start();
    const { account, jar } = await signedIn(s, 'alice', 'Mochi', LOOK_B);
    clock += 5000;

    const { welcome, state } = await helloWith(s, jar, 'SomethingElse');
    expect(welcome.you).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      accountId: account.id,
      nickname: 'Mochi',
      look: LOOK_B,
      rank: { tier: 'sprout', unranked: true },
    });
    expect(welcome.you.id).not.toBe(account.id);
    expect(state).toMatchObject({ id: account.id, nickname: 'Mochi', look: LOOK_B, rating: 1000, providers: ['dev'], renameAvailableAt: null });
    // last_seen_at moves on a signed-in hello.
    expect(s.game.ctx.store.getAccount(account.id)!.lastSeenAt).toBe(clock);

    // A guest hello gets no account fields and no account.state.
    const guest = await connectRaw(s.url);
    let gotState = false;
    guest.socket.on('account.state', () => {
      gotState = true;
    });
    const g = await guest.hello('Basil');
    expect(youOf(g)).toEqual({ id: expect.any(String), nickname: 'Basil', look: TEST_LOOK });
    await guest.emit('leaderboard.get', {}); // a round trip, so any account.state would have arrived
    expect(gotState).toBe(false);
  });

  it('one live session per account', async () => {
    const s = await start();
    const { jar } = await signedIn(s, 'alice', 'Mochi');
    const first = await helloWith(s, jar);
    const room = await first.c.emit<RoomState>('room.create', { name: 'Den', teamSize: 1, mapId: 'random' });
    expect(room.ok).toBe(true);
    const guest = await connectClient(s.url, 'Basil');
    expect((await guest.emit('room.join', { id: room.value!.id })).ok).toBe(true);

    // A second device (its own browser session) signs in to the same account.
    const other = cookieJar(s.url);
    expect(await devSignIn(other, 'alice')).toBe('/');
    const gone = endOf(first.c);
    const second = await helloWith(s, other);
    // A takeover, not a sign-out: no session.revoked.
    expect(await gone).toEqual(['io server disconnect']);
    expect(second.welcome.you.id).toBe(first.welcome.you.id);
    expect(second.welcome.token).toBe(first.welcome.token);
    expect(second.welcome.resume).toBe('room');
    const members = s.game.ctx.lobby!.roomById(room.value!.id)!.members;
    expect(members.map((m) => m.playerId)).toEqual([first.welcome.you.id, guest.welcome.you.id]);
    expect(members[0]!.connected).toBe(true);

    // It also takes over a session in its grace period.
    const leaving = disconnected(second.c);
    second.c.close();
    await leaving;
    await vi.waitFor(() => expect(s.game.ctx.lobby!.roomById(room.value!.id)!.members[0]!.connected).toBe(false));
    const third = await helloWith(s, jar);
    expect(third.welcome.you.id).toBe(first.welcome.you.id);
    expect(third.welcome.resume).toBe('room');
  });

  it('an account session cannot be resumed by its token without the account', async () => {
    const s = await start();
    const { jar } = await signedIn(s, 'alice', 'Mochi');
    const { welcome } = await helloWith(s, jar);
    // A guest socket (no cookie) presenting the account session's token.
    const guest = await connectRaw(s.url);
    expect(await guest.hello('Mochi', welcome.token)).toEqual({ ok: false, error: 'session-expired' });
  });

  it('guest cannot use a reserved nickname', async () => {
    const s = await start();
    s.game.ctx.store.createAccount({ nickname: 'Mochi', look: TEST_LOOK }, clock);
    const guest = await connectRaw(s.url);
    expect(await guest.hello('mOCHI')).toEqual({ ok: false, error: 'nickname-reserved' });
    expect(await guest.hello('ab')).toEqual({ ok: false, error: 'nickname-invalid' });
    expect((await guest.hello('Basil')).ok).toBe(true);
  });

  it('finishSignup creates account and binds the live player', async () => {
    const s = await start();
    const store = s.game.ctx.store;
    store.createAccount({ nickname: 'Taken', look: TEST_LOOK }, clock);
    const jar = cookieJar(s.url);
    expect(await devSignIn(jar, 'bob')).toBe('/?signup=1');
    const hash = sha256(jar.get('game_sid')!);

    // The pending browser plays as a guest meanwhile, in a room with someone.
    const c = await connectWith(s, jar);
    const hello = await c.hello('Basil');
    const me = youOf(hello);
    expect(me.accountId).toBeUndefined();
    const room = await c.emit<RoomState>('room.create', { name: 'Den', teamSize: 1, mapId: 'random' });
    const friend = await connectClient(s.url, 'Friend');
    await friend.emit('room.join', { id: room.value!.id });

    expect(await c.emit('account.rename', { nickname: 'Other' })).toEqual({ ok: false, error: 'not-signed-in' });
    expect(await c.emit('account.finishSignup', { nickname: 'x', look: TEST_LOOK })).toEqual({ ok: false, error: 'nickname-invalid' });
    expect(await c.emit('account.finishSignup', { nickname: 'Radish', look: { character: 'cat' } })).toEqual({ ok: false, error: 'bad-request' });
    expect(await c.emit('account.finishSignup', { nickname: 'TAKEN', look: TEST_LOOK })).toEqual({ ok: false, error: 'nickname-reserved' });
    expect(await c.emit('account.finishSignup', { nickname: 'Friend', look: TEST_LOOK })).toEqual({ ok: false, error: 'nickname-taken' });

    const state = c.next<AccountSummary>('account.state');
    const seen = friend.next<RoomState>('room.state');
    clock += 1000;
    const res = await c.emit<AccountSummary>('account.finishSignup', { nickname: 'Radish', look: LOOK_B });
    expect(res.ok).toBe(true);
    const account = store.getAccount(store.findIdentity('dev', 'bob')!)!;
    expect(res.value).toEqual({
      id: account.id, nickname: 'Radish', look: LOOK_B, rating: 1000, rankedPlayed: 0,
      rank: { tier: 'sprout', unranked: true }, gold: 0, providers: ['dev'], renameAvailableAt: null,
    });
    expect(await state).toEqual(res.value);
    // Same seat, now with the account's nickname and look.
    const st = await seen;
    expect(st.members.find((m) => m.playerId === me.id)).toMatchObject({ nickname: 'Radish', look: LOOK_B });
    expect(s.game.ctx.registry.byId(me.id)).toMatchObject({ accountId: account.id, nickname: 'Radish', rank: { tier: 'sprout' } });

    // The browser session is signed in now, still on the pending hour until the client's /auth/me
    // slides it to 30 days and hands the browser the matching cookie.
    const session = store.getSession(hash, clock)!;
    expect(session).toMatchObject({ accountId: account.id, pending: null });
    expect(session.expiresAt).toBeLessThanOrEqual(clock + PENDING_TTL_MS);
    expect((await jar.fetch('/auth/me')).status).toBe(200);
    expect(jar.lastSetCookies.find((l) => l.startsWith('game_sid='))).toMatch(/Max-Age=2592000/);
    expect(store.getSession(hash, clock)!.expiresAt).toBe(clock + SESSION_TTL_MS);
    // The socket is signed in too: account events work, a second finishSignup doesn't.
    expect((await c.emit('account.setLook', { look: TEST_LOOK })).ok).toBe(true);
    expect(await c.emit('account.finishSignup', { nickname: 'Again', look: TEST_LOOK })).toEqual({ ok: false, error: 'not-signed-in' });

    // A guest without a pending signup can't finish one.
    expect(await friend.emit('account.finishSignup', { nickname: 'Friendo', look: TEST_LOOK })).toEqual({ ok: false, error: 'not-signed-in' });
  });

  it('finishSignup rolls back when the session can no longer be attached', async () => {
    const s = await start();
    const store = s.game.ctx.store;
    const jar = cookieJar(s.url);
    await devSignIn(jar, 'bob');
    const c = await connectWith(s, jar);
    await c.hello('Basil');
    vi.spyOn(store, 'attachSession').mockReturnValueOnce(false);
    expect(await c.emit('account.finishSignup', { nickname: 'Radish', look: TEST_LOOK })).toEqual({ ok: false, error: 'not-signed-in' });
    expect(store.isNicknameTaken('Radish')).toBe(false);
    expect(store.findIdentity('dev', 'bob')).toBeNull();
  });

  it('guest upgrade updates the room member in place', async () => {
    const s = await start();
    const guest = await connectClient(s.url, 'Mochi');
    const room = await guest.emit<RoomState>('room.create', { name: 'Den', teamSize: 1, mapId: 'random' });
    const friend = await connectClient(s.url, 'Friend');
    await friend.emit('room.join', { id: room.value!.id });

    const state = guest.next<AccountSummary>('account.state');
    const seen = friend.next<RoomState>('room.state');
    const jar = cookieJar(s.url);
    expect(await devSignIn(jar, 'alice', guest.welcome.token)).toBe('/?saved=1');
    const accountId = s.game.ctx.store.findIdentity('dev', 'alice')!;
    expect(await state).toMatchObject({ id: accountId, nickname: 'Mochi' });
    const st = await seen;
    expect(st.members.map((m) => [m.playerId, m.nickname])).toEqual([
      [guest.welcome.you.id, 'Mochi'],
      [friend.welcome.you.id, 'Friend'],
    ]);
    expect(s.game.ctx.registry.byId(guest.welcome.you.id)).toMatchObject({ accountId, nickname: 'Mochi' });

    // The page comes back from the redirect with the cookie: same player, same seat.
    const gone = disconnected(guest);
    const back = await helloWith(s, jar);
    await gone;
    expect(back.welcome.you).toMatchObject({ id: guest.welcome.you.id, accountId });
    expect(back.welcome.resume).toBe('room');
  });

  it('a seated guest who saves progress from the room keeps its seat and team, now with the account name and badge', async () => {
    const s = await start();
    const store = s.game.ctx.store;
    const host = await connectClient(s.url, 'Host');
    const room = await host.emit<RoomState>('room.create', { name: 'Den', teamSize: 2, mapId: 'random' });
    const id = room.value!.id;
    const seat = async (nickname: string) => {
      const c = await connectClient(s.url, nickname);
      expect((await c.emit('room.join', { id })).ok).toBe(true);
      expect((await c.emit('room.update', { team: 'B', vehicle: 'pod-launcher' })).ok).toBe(true);
      return c;
    };
    /** The next room.state the host sees in which `playerId`'s seat is signed in. */
    const signedInSeat = (playerId: string) =>
      new Promise<RoomState>((resolve) => {
        const on = (st: RoomState | null) => {
          if (!st?.members.find((m) => m.playerId === playerId)?.accountId) return;
          host.socket.off('room.state', on);
          resolve(st);
        };
        host.socket.on('room.state', on);
      });
    const seatOf = (st: RoomState, playerId: string) => st.members.find((m) => m.playerId === playerId);

    // A free nickname: the account is made at once and takes the seat in place.
    const guest = await seat('Mochi');
    let seen = signedInSeat(guest.welcome.you.id);
    expect(await devSignIn(cookieJar(s.url), 'alice', guest.welcome.token)).toBe('/?saved=1');
    let st = await seen;
    expect(st.members.map((m) => m.playerId)).toEqual([host.welcome.you.id, guest.welcome.you.id]);
    expect(seatOf(st, guest.welcome.you.id)).toMatchObject({
      team: 'B', vehicle: 'pod-launcher', nickname: 'Mochi',
      accountId: store.findIdentity('dev', 'alice')!, rank: { tier: 'sprout', unranked: true },
    });

    // A nickname an account took meanwhile: the signup step picks another, and the seat takes that.
    const other = await seat('Basil');
    store.createAccount({ nickname: 'basil', look: TEST_LOOK }, clock);
    const jar = cookieJar(s.url);
    expect(await devSignIn(jar, 'bob', other.welcome.token)).toBe('/?signup=1');
    const back = await connectWith(s, jar);
    expect((await back.hello('Basil', other.welcome.token)).ok).toBe(true);
    seen = signedInSeat(other.welcome.you.id);
    expect((await back.emit('account.finishSignup', { nickname: 'Radish', look: LOOK_B })).ok).toBe(true);
    st = await seen;
    expect(st.members.map((m) => m.playerId)).toEqual([host.welcome.you.id, guest.welcome.you.id, other.welcome.you.id]);
    expect(seatOf(st, other.welcome.you.id)).toMatchObject({
      team: 'B', vehicle: 'pod-launcher', nickname: 'Radish', look: LOOK_B,
      accountId: store.findIdentity('dev', 'bob')!, rank: { tier: 'sprout', unranked: true },
    });
  });

  it('a guest upgrade never turns a signed-in session into a second account', async () => {
    const s = await start();
    const store = s.game.ctx.store;
    const { account, jar } = await signedIn(s, 'alice', 'Mochi');
    const { welcome } = await helloWith(s, jar);
    const bound = vi.fn();
    s.game.ctx.onAccountBound.push(bound);
    // The account session's token sent as the guest token of a new identity's sign-in.
    store.rename(account.id, 'Renamed', clock); // its live nickname is now free in the accounts table
    expect(await devSignIn(cookieJar(s.url), 'mallory', welcome.token)).toBe('/?signup=1');
    expect(bound).not.toHaveBeenCalled();
    expect(store.findIdentity('dev', 'mallory')).toBeNull();
    expect(store.isNicknameTaken('Mochi')).toBe(false);
  });

  it('rename cooldown', async () => {
    const s = await start();
    s.game.ctx.store.createAccount({ nickname: 'Taken', look: TEST_LOOK }, clock);
    const { account, jar } = await signedIn(s, 'alice', 'Mochi');
    const { c, welcome } = await helloWith(s, jar);
    const room = await c.emit<RoomState>('room.create', { name: 'Den', teamSize: 1, mapId: 'random' });
    expect(room.ok).toBe(true);
    await connectClient(s.url, 'Livesprout');

    expect(await c.emit('account.rename', { nickname: '!!' })).toEqual({ ok: false, error: 'nickname-invalid' });
    expect(await c.emit('account.rename', { nickname: 'taken' })).toEqual({ ok: false, error: 'nickname-reserved' });
    expect(await c.emit('account.rename', { nickname: 'livesprout' })).toEqual({ ok: false, error: 'nickname-taken' });

    // Never renamed: the first rename is allowed at once.
    const state = c.next<AccountSummary>('account.state');
    const roomState = c.next<RoomState>('room.state');
    const res = await c.emit<AccountSummary>('account.rename', { nickname: 'Parsley' });
    expect(res.ok).toBe(true);
    expect(res.value).toMatchObject({ nickname: 'Parsley', renameAvailableAt: clock + RENAME_COOLDOWN_MS });
    expect(await state).toEqual(res.value);
    expect((await roomState).members[0]).toMatchObject({ playerId: welcome.you.id, nickname: 'Parsley' });
    expect(s.game.ctx.registry.byId(welcome.you.id)!.nickname).toBe('Parsley');
    expect(s.game.ctx.store.getAccount(account.id)).toMatchObject({ nickname: 'Parsley', renamedAt: clock });
    expect(s.game.ctx.store.isNicknameTaken('Mochi')).toBe(false);

    clock += RENAME_COOLDOWN_MS - 1;
    expect(await c.emit('account.rename', { nickname: 'Basil' })).toEqual({ ok: false, error: 'rename-too-soon' });
    expect((await jar.fetch('/auth/me')).status).toBe(200); // the session slides (it lasts 30 days too)
    clock += 1;
    expect((await c.emit<AccountSummary>('account.rename', { nickname: 'Basil' })).value).toMatchObject({ nickname: 'Basil' });
  });

  it('setLook persists', async () => {
    const s = await start();
    const { account, jar } = await signedIn(s, 'alice', 'Mochi');
    const { c, welcome } = await helloWith(s, jar);
    await c.emit('room.create', { name: 'Den', teamSize: 1, mapId: 'random' });

    // A stale old-build tab sends the old look: the look error, and the session keeps working below.
    expect(await c.emit('account.setLook', { look: { coat: 'orange', scarf: 'red' } })).toEqual({ ok: false, error: 'bad-request' });
    expect(await c.emit('account.setLook', { look: { character: 'cat' } })).toEqual({ ok: false, error: 'bad-request' });
    expect(await c.emit('account.setLook', { look: { ...LOOK_B, extra: 'x' } })).toEqual({ ok: false, error: 'bad-request' });
    const roomState = c.next<RoomState>('room.state');
    const state = c.next<AccountSummary>('account.state');
    const res = await c.emit<AccountSummary>('account.setLook', { look: LOOK_B });
    expect(res.value).toMatchObject({ look: LOOK_B });
    expect(Object.keys(res.value!.look)).toEqual(['character']);
    expect((await state).look).toEqual(LOOK_B);
    expect((await roomState).members[0]!.look).toEqual(LOOK_B);
    expect(s.game.ctx.store.getAccount(account.id)!.look).toEqual(LOOK_B);
    expect(s.game.ctx.registry.byId(welcome.you.id)!.look).toEqual(LOOK_B);

    // It survives a new session.
    c.close();
    const again = await helloWith(s, jar);
    expect(again.welcome.you.look).toEqual(LOOK_B);

    const guest = await connectClient(s.url, 'Basil');
    expect(await guest.emit('account.setLook', { look: LOOK_B })).toEqual({ ok: false, error: 'not-signed-in' });
  });

  it('delete account removes data and ends session', async () => {
    const s = await start();
    const { ctx } = s.game;
    const { account, jar } = await signedIn(s, 'alice', 'Mochi');
    const hash = sha256(jar.get('game_sid')!);
    // A second browser session of the same account.
    const other = cookieJar(s.url);
    await devSignIn(other, 'alice');
    const { c, welcome } = await helloWith(s, jar);
    const room = await c.emit<RoomState>('room.create', { name: 'Den', teamSize: 1, mapId: 'random' });
    const friend = await connectClient(s.url, 'Friend');
    await friend.emit('room.join', { id: room.value!.id });

    expect(await c.emit('account.delete', { confirm: 'delete' })).toEqual({ ok: false, error: 'bad-request' });
    expect(await c.emit('account.delete', {})).toEqual({ ok: false, error: 'bad-request' });
    expect(ctx.store.getAccount(account.id)).not.toBeNull();

    const seen = friend.next<RoomState>('room.state');
    const gone = disconnected(c);
    expect(await c.emit('account.delete', { confirm: 'DELETE' })).toEqual({ ok: true });
    expect(await gone).toBe('io server disconnect');
    expect((await seen).members.map((m) => m.playerId)).toEqual([friend.welcome.you.id]);
    expect(ctx.registry.byId(welcome.you.id)).toBeNull();
    expect(ctx.registry.byToken(welcome.token)).toBeNull();
    expect(ctx.store.getAccount(account.id)).toBeNull();
    expect(ctx.store.findIdentity('dev', 'alice')).toBeNull();
    expect(ctx.store.getSession(hash, clock)).toBeNull();
    expect(ctx.store.getSession(sha256(other.get('game_sid')!), clock)).toBeNull();
    expect(ctx.store.isNicknameTaken('Mochi')).toBe(false);
    // Its limiter keys are gone, as after session.end.
    expect(ctx.intentLimiter.size).toBe(1); // only the friend's

    // Coming back with the dead cookie is a plain guest.
    const back = await connectWith(s, jar);
    const res = await back.hello('Newbie');
    expect(youOf(res).accountId).toBeUndefined();
  });

  it('cookie ignored from a foreign Origin', async () => {
    const s = await start({ publicUrl: 'https://game.example' });
    const { account, jar } = await signedIn(s, 'alice', 'Mochi');
    const helloFrom = async (origin: string | null, nickname: string) => {
      const c = await connectWith(s, jar, origin);
      const res = await c.hello(nickname);
      c.close();
      return youOf(res);
    };
    expect((await helloFrom('https://evil.example', 'Guest1')).accountId).toBeUndefined();
    expect((await helloFrom(`${s.url}.evil.example`, 'Guest2')).accountId).toBeUndefined();
    expect((await helloFrom('null', 'Guest3')).accountId).toBeUndefined();
    expect((await helloFrom(null, 'Guest4')).accountId).toBeUndefined();
    expect((await helloFrom('https://game.example', 'x')).accountId).toBe(account.id);
    expect((await helloFrom(s.url, 'x')).accountId).toBe(account.id);
    // The Vite dev server, outside production.
    expect((await helloFrom('http://localhost:5173', 'x')).accountId).toBe(account.id);
  });

  it('a polling handshake without Origin counts only with Sec-Fetch-Site: same-origin', async () => {
    const s = await start();
    const { account, jar } = await signedIn(s, 'alice', 'Mochi');
    const helloOver = async (headers: Record<string, string>, nickname: string) => {
      const c = await connectRaw(s.url, { cookie: jar.header(), ...headers }, ['polling']);
      const res = await c.hello(nickname);
      c.close();
      return youOf(res);
    };
    // What a browser sends for the same-origin long-polling GET: no Origin, Sec-Fetch-Site same-origin.
    expect((await helloOver({ 'sec-fetch-site': 'same-origin' }, 'x')).accountId).toBe(account.id);
    expect((await helloOver({}, 'Guest1')).accountId).toBeUndefined();
    expect((await helloOver({ 'sec-fetch-site': 'cross-site' }, 'Guest2')).accountId).toBeUndefined();
    expect((await helloOver({ 'sec-fetch-site': 'same-site' }, 'Guest3')).accountId).toBeUndefined();
    // A present Origin still has to match, whatever Sec-Fetch-Site says.
    expect((await helloOver({ origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' }, 'Guest4')).accountId).toBeUndefined();
  });

  it('the Vite dev origin is not trusted in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    clock = 1_700_000_000_000;
    server = await startTestServer(undefined, { now: () => clock });
    const s = server;
    const store = s.game.ctx.store;
    const account = store.createAccount({ nickname: 'Mochi', look: TEST_LOOK }, clock);
    const sid = randomBytes(32).toString('base64url');
    store.createSession(sha256(sid), account.id, null, clock, SESSION_TTL_MS);
    const helloFrom = async (origin: string, nickname: string) => {
      const c = await connectRaw(s.url, { cookie: `game_sid=${sid}`, origin });
      const res = await c.hello(nickname);
      c.close();
      return youOf(res);
    };
    expect((await helloFrom('http://localhost:5173', 'Guest1')).accountId).toBeUndefined();
    expect((await helloFrom(s.url, 'x')).accountId).toBe(account.id);
  });

  it('an open socket loses its account on logout or a session switch', async () => {
    const s = await start();
    const { jar } = await signedIn(s, 'alice', 'Mochi');

    // Logout in the same browser: the next account action drops the socket.
    const first = await helloWith(s, jar);
    const res = await jar.fetch('/auth/logout', { method: 'POST', headers: { origin: s.url } });
    expect(res.status).toBe(204);
    let gone = endOf(first.c);
    await first.c.emit('account.setLook', { look: LOOK_B }).catch(() => {});
    // The socket hears why before it is dropped (so the client shows "signed out", not a takeover).
    expect(await gone).toEqual(['revoked:signed-out', 'io server disconnect']);
    expect(s.game.ctx.store.getAccount(first.state.id)!.look).toEqual(TEST_LOOK);

    // Signing in to another identity in the same browser replaces the session row.
    await devSignIn(jar, 'alice');
    const second = await helloWith(s, jar);
    expect(await devSignIn(jar, 'bob')).toBe('/?signup=1');
    gone = endOf(second.c);
    void second.c.emit('account.rename', { nickname: 'Hijack' });
    expect(await gone).toEqual(['revoked:signed-out', 'io server disconnect']);
    expect(s.game.ctx.store.getAccount(first.state.id)!.nickname).toBe('Mochi');
  });

  it('an open socket whose session expired hears session.revoked before it is dropped', async () => {
    const s = await start();
    const { jar } = await signedIn(s, 'alice', 'Mochi');
    const { c } = await helloWith(s, jar);
    clock += SESSION_TTL_MS;
    const gone = endOf(c);
    void c.emit('account.setLook', { look: LOOK_B });
    expect(await gone).toEqual(['revoked:signed-out', 'io server disconnect']);
  });

  it('profile.get hides rating for others', async () => {
    const s = await start();
    const store = s.game.ctx.store;
    const a = await signedIn(s, 'alice', 'Mochi');
    const b = await signedIn(s, 'bob', 'Radish', LOOK_B);
    const stats = { ...emptyStats(), matches: 6, wins: 4, losses: 2, rankedMatches: 6, rankedWins: 4, rankedLosses: 2 };
    store.updateAfterMatch(b.account.id, { rating: 1234, rankedPlayed: 6, gold: 50, goldDay: null, goldToday: 0, stats, lastSeenAt: clock });
    store.addHistory({
      accountId: b.account.id, at: clock, mapId: 'sunny-isles', ranked: true, team: 'A', result: 'win',
      ratingDelta: 18, gold: 45, damage: 300, kills: 1, vehicle: 'crate-tank',
    });
    store.addHistory({
      accountId: a.account.id, at: clock, mapId: 'sunny-isles', ranked: true, team: 'B', result: 'loss',
      ratingDelta: -18, gold: 20, damage: 100, kills: 0, vehicle: 'crate-tank',
    });
    const { c } = await helloWith(s, a.jar);

    // Others' rating deltas are hidden too: from a start of 1000 they would add up to the rating.
    const other = await c.emit<ProfileView>('profile.get', { accountId: b.account.id });
    expect(other).toEqual({
      ok: true,
      value: {
        accountId: b.account.id, nickname: 'Radish', look: LOOK_B, rank: { tier: 'sapling', unranked: false },
        stats, history: [{ ...store.history(b.account.id, 20)[0]!, ratingDelta: null }], position: 1, isSelf: false,
      },
    });
    expect(other.value).not.toHaveProperty('rating');

    const self = await c.emit<ProfileView>('profile.get', { accountId: a.account.id });
    expect(self.value).toMatchObject({ accountId: a.account.id, nickname: 'Mochi', isSelf: true, rating: 1000, position: null });
    expect(self.value!.history.map((h) => h.ratingDelta)).toEqual([-18]);

    // Guests can look too, but never see a rating.
    const guest = await connectClient(s.url, 'Basil');
    const seen = await guest.emit<ProfileView>('profile.get', { accountId: b.account.id });
    expect(seen.value).toMatchObject({ nickname: 'Radish', isSelf: false });
    expect(seen.value).not.toHaveProperty('rating');
    expect(seen.value!.history.map((h) => h.ratingDelta)).toEqual([null]);

    expect(await guest.emit('profile.get', { accountId: 'nope' })).toEqual({ ok: false, error: 'bad-request' });
    expect(await guest.emit('profile.get', { accountId: 42 })).toEqual({ ok: false, error: 'bad-request' });
  });

  it('leaderboard.get shows only your own rating and caches for 30 s', async () => {
    const s = await start();
    const store = s.game.ctx.store;
    const rate = (id: string, rating: number) =>
      store.updateAfterMatch(id, { rating, rankedPlayed: 5, gold: 0, goldDay: null, goldToday: 0, stats: emptyStats(), lastSeenAt: clock });
    const a = await signedIn(s, 'alice', 'Mochi');
    const b = await signedIn(s, 'bob', 'Radish', LOOK_B);
    await signedIn(s, 'carol', 'Newbie'); // unranked: not listed
    rate(a.account.id, 1100);
    rate(b.account.id, 1400);
    const { c } = await helloWith(s, a.jar);

    const res = await c.emit<LeaderboardView>('leaderboard.get', {});
    expect(res.value).toEqual({
      top: [
        { accountId: b.account.id, nickname: 'Radish', look: LOOK_B, rank: { tier: 'bloom', unranked: false } },
        { accountId: a.account.id, nickname: 'Mochi', look: TEST_LOOK, rank: { tier: 'seedling', unranked: false }, rating: 1100 },
      ],
      me: { position: 2, rating: 1100 },
    });

    const guest = await connectClient(s.url, 'Basil');
    const g = await guest.emit<LeaderboardView>('leaderboard.get', {});
    expect(g.value!.me).toBeNull();
    expect(g.value!.top.every((r) => !('rating' in r))).toBe(true);

    // Cached: a change shows after 30 s. Your own row always carries your current rating, as `me` does.
    rate(a.account.id, 1500);
    const mine = (await c.emit<LeaderboardView>('leaderboard.get', {})).value!;
    expect(mine.top[1]).toEqual({
      accountId: a.account.id, nickname: 'Mochi', look: TEST_LOOK, rank: { tier: 'harvest', unranked: false }, rating: 1500,
    });
    expect(mine.top[0]!.rank).toEqual({ tier: 'bloom', unranked: false });
    expect(mine.me).toEqual({ position: 2, rating: 1500 });
    clock += 29_999;
    expect((await guest.emit<LeaderboardView>('leaderboard.get', {})).value!.top[0]!.accountId).toBe(b.account.id);
    clock += 1;
    expect((await guest.emit<LeaderboardView>('leaderboard.get', {})).value!.top[0]!.accountId).toBe(a.account.id);

    // An unranked account sees itself with no position.
    const n = await helloWith(s, (await signedIn(s, 'dave', 'Unranked')).jar);
    expect((await n.c.emit<LeaderboardView>('leaderboard.get', {})).value!.me).toEqual({ position: null, rating: 1000 });
  });

  it('read-only events never disconnect a socket whose session lapsed', async () => {
    const s = await start();
    const { account, jar } = await signedIn(s, 'alice', 'Mochi');

    // A pending-signup browser plays as a guest for over an hour (the pending session expires).
    const pendingJar = cookieJar(s.url);
    expect(await devSignIn(pendingJar, 'bob')).toBe('/?signup=1');
    const p = await connectWith(s, pendingJar);
    expect((await p.hello('Basil')).ok).toBe(true);
    clock += 60 * 60_000 + 1;
    let dropped = false;
    p.socket.on('disconnect', () => {
      dropped = true;
    });
    expect((await p.emit<LeaderboardView>('leaderboard.get', {})).value!.me).toBeNull();
    expect((await p.emit<ProfileView>('profile.get', { accountId: account.id })).value!.isSelf).toBe(false);

    // A signed-in socket after logout: no longer "you", but still connected.
    const { c } = await helloWith(s, jar);
    await jar.fetch('/auth/logout', { method: 'POST', headers: { origin: s.url } });
    let droppedC = false;
    c.socket.on('disconnect', () => {
      droppedC = true;
    });
    const self = (await c.emit<ProfileView>('profile.get', { accountId: account.id })).value!;
    expect(self.isSelf).toBe(false);
    expect(self).not.toHaveProperty('rating');
    expect((await c.emit<LeaderboardView>('leaderboard.get', {})).value!.me).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(dropped).toBe(false);
    expect(droppedC).toBe(false);

    // Account events still drop the socket so it reconnects afresh.
    const gone = disconnected(p);
    expect(await p.emit('account.finishSignup', { nickname: 'Radish', look: TEST_LOOK })).toEqual({ ok: false, error: 'not-signed-in' });
    await gone;
  });

  it('a hello on a session revoked since connecting → session-expired, and the socket drops', async () => {
    const s = await start();
    const { jar } = await signedIn(s, 'alice', 'Mochi');
    const c = await connectWith(s, jar);
    await jar.fetch('/auth/logout', { method: 'POST', headers: { origin: s.url } });
    const gone = endOf(c);
    expect(await c.hello('Mochi')).toEqual({ ok: false, error: 'session-expired' });
    expect(await gone).toEqual(['revoked:signed-out', 'io server disconnect']);
  });

  it('syncAccount pushes a changed account to its live session, seat and socket', async () => {
    const s = await start();
    const { ctx } = s.game;
    const { account, jar } = await signedIn(s, 'alice', 'Mochi');
    const { c, welcome } = await helloWith(s, jar);
    const room = await c.emit<RoomState>('room.create', { name: 'Den', teamSize: 1, mapId: 'random' });
    const friend = await connectClient(s.url, 'Friend');
    await friend.emit('room.join', { id: room.value!.id });

    ctx.store.updateAfterMatch(account.id, {
      rating: 1400, rankedPlayed: 5, gold: 60, goldDay: null, goldToday: 0, stats: emptyStats(), lastSeenAt: clock,
    });
    const state = c.next<AccountSummary>('account.state');
    const seen = friend.next<RoomState>('room.state');
    ctx.syncAccount(account.id);
    expect(await state).toMatchObject({ rating: 1400, gold: 60, rank: { tier: 'bloom', unranked: false } });
    expect((await seen).members.map((m) => m.playerId)).toContain(welcome.you.id);
    expect(ctx.registry.byId(welcome.you.id)!.rank).toEqual({ tier: 'bloom', unranked: false });

    // No live session: nothing to do.
    const other = ctx.store.createAccount({ nickname: 'Offline', look: TEST_LOOK }, clock);
    expect(() => ctx.syncAccount(other.id)).not.toThrow();
    expect(ctx.registry.byAccount(other.id)).toBeNull();
  });

  it('rename and setLook are refused while seated in a running match', async () => {
    const s = await start();
    const { jar } = await signedIn(s, 'alice', 'Mochi');
    const { c, welcome } = await helloWith(s, jar);
    await c.emit('room.create', { name: 'Den', teamSize: 1, mapId: 'random' });
    s.game.ctx.lobby!.roomOf(welcome.you.id)!.status = 'playing';
    expect(await c.emit('account.rename', { nickname: 'Parsley' })).toEqual({ ok: false, error: 'bad-request' });
    expect(await c.emit('account.setLook', { look: LOOK_B })).toEqual({ ok: false, error: 'bad-request' });
    s.game.ctx.lobby!.roomOf(welcome.you.id)!.status = 'waiting';
    expect((await c.emit('account.setLook', { look: LOOK_B })).ok).toBe(true);
  });

  it('account events go through the intent limiter', async () => {
    const s = await start();
    const { jar } = await signedIn(s, 'alice', 'Mochi');
    const { c } = await helloWith(s, jar);
    const results = await Promise.all(Array.from({ length: 25 }, () => c.emit('leaderboard.get', {})));
    expect(results.filter((r) => !r.ok).map((r) => !r.ok && r.error)).toContain('rate-limited');
  });
});
