import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PAIR_WINDOW_MS, type AccountSummary } from '@game/shared';
import type { GameServerOptions } from '../src/app';
import type { AccountRow } from '../src/db/store';
import { parseCookies, serializeCookie, sign, unsign } from '../src/auth/cookies';
import { createGameServer } from '../src/app';
import { optionsFromEnv } from '../src/index';
import {
  closeAllClients, connectClient, connectRaw, cookieJar, devSignIn, startTestServer, TEST_LOOK, type TestServer,
} from './helpers';

const SECRET = 'test-secret';
const DAY = 86_400_000;

let server: TestServer | null = null;
afterEach(async () => {
  closeAllClients();
  await server?.close();
  server = null;
});

async function start(extra: Omit<GameServerOptions, 'port' | 'timing'> = {}): Promise<TestServer> {
  server = await startTestServer(undefined, { devAuth: true, sessionSecret: SECRET, ...extra });
  return server;
}

/** The `Set-Cookie` line for `name` in `lines`. */
const setCookie = (lines: string[], name: string) => lines.find((l) => l.startsWith(`${name}=`));
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const me = (jar: ReturnType<typeof cookieJar>) => jar.fetch('/auth/me');

describe('cookies', () => {
  it('parses a Cookie header, first value wins, bad pairs ignored', () => {
    expect(parseCookies(undefined)).toEqual({});
    expect(parseCookies('a=1; b = two ; junk; a=3; c=x%20y')).toEqual({ a: '1', b: 'two', c: 'x y' });
  });

  it('serializes with the attributes asked for', () => {
    const opts = { maxAgeSec: 60, httpOnly: true, secure: false, sameSite: 'Lax', path: '/' } as const;
    expect(serializeCookie('n', 'v', opts)).toBe('n=v; Max-Age=60; Path=/; HttpOnly; SameSite=Lax');
    expect(serializeCookie('n', 'v', { ...opts, httpOnly: false, secure: true })).toBe('n=v; Max-Age=60; Path=/; Secure; SameSite=Lax');
  });

  it('sign/unsign round-trips and rejects tampering or a different secret', () => {
    const s = sign('hello', 'k1');
    expect(unsign(s, 'k1')).toBe('hello');
    expect(unsign(s, 'k2')).toBeNull();
    expect(unsign(`hellp${s.slice(5)}`, 'k1')).toBeNull();
    expect(unsign(`${s.slice(0, -1)}${s.endsWith('A') ? 'B' : 'A'}`, 'k1')).toBeNull();
    expect(unsign('no-dot', 'k1')).toBeNull();
  });
});

describe('auth routes', () => {
  it('GET /auth/me without cookie → 401', async () => {
    const s = await start();
    const res = await fetch(`${s.url}/auth/me`);
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ providers: ['dev'] });
  });

  it('dev sign-in of a new identity without guest → pending signup cookie and /?signup=1 redirect', async () => {
    const s = await start();
    const jar = cookieJar(s.url);

    const startRes = await jar.startSignIn('/auth/dev/start', { user: 'alice' });
    expect(startRes.status).toBe(303);
    const loc = new URL(startRes.headers.get('location')!, s.url);
    expect(loc.pathname).toBe('/auth/dev/callback');
    expect(loc.searchParams.get('code')).toBe('alice');
    expect(loc.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const oauth = setCookie(jar.lastSetCookies, 'game_oauth')!;
    expect(oauth).toMatch(/; Max-Age=600; Path=\/; HttpOnly; SameSite=Lax$/);

    const cb = await jar.fetch(`${loc.pathname}${loc.search}`);
    expect(cb.status).toBe(302);
    expect(cb.headers.get('location')).toBe('/?signup=1');
    expect(setCookie(jar.lastSetCookies, 'game_oauth')).toMatch(/Max-Age=0/);
    expect(jar.get('game_oauth')).toBeUndefined();
    const sid = jar.get('game_sid')!;
    expect(sid).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The DB holds only the hash.
    expect(s.game.ctx.store.getSession(sha256(sid), Date.now())).toMatchObject({
      accountId: null, pending: { provider: 'dev', userId: 'alice' },
    });
    expect(s.game.ctx.store.getSession(sid, Date.now())).toBeNull();

    const res = await me(jar);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ pendingSignup: { provider: 'dev' }, providers: ['dev'] });
  });

  it('dev sign-in with a live guest saves the guest as an account and runs onAccountBound', async () => {
    const s = await start();
    const bound: Array<[string, AccountRow]> = [];
    s.game.ctx.onAccountBound.push((playerId, account) => bound.push([playerId, account]));
    const guest = await connectClient(s.url, 'Mochi');
    const jar = cookieJar(s.url);

    expect(await devSignIn(jar, 'alice', guest.welcome.token)).toBe('/?saved=1');
    expect(bound).toHaveLength(1);
    expect(bound[0]![0]).toBe(guest.welcome.you.id);
    expect(bound[0]![1]).toMatchObject({ nickname: 'Mochi', look: TEST_LOOK });

    const res = await me(jar);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { account: AccountSummary; providers: string[] };
    expect(body).toEqual({
      account: {
        id: bound[0]![1].id, nickname: 'Mochi', look: TEST_LOOK, rating: 1000, rankedPlayed: 0,
        rank: { tier: 'sprout', unranked: true }, gold: 0, providers: ['dev'], renameAvailableAt: null,
      },
      providers: ['dev'],
    });
    expect(s.game.ctx.store.findIdentity('dev', 'alice')).toBe(bound[0]![1].id);
  });

  it('a linked identity signs in to its account and replaces the current session', async () => {
    const s = await start();
    const guest = await connectClient(s.url, 'Mochi');
    const first = cookieJar(s.url);
    await devSignIn(first, 'alice', guest.welcome.token);
    const accountId = s.game.ctx.store.findIdentity('dev', 'alice');

    // Another browser: straight in, no signup.
    const other = cookieJar(s.url);
    expect(await devSignIn(other, 'alice')).toBe('/');
    expect(((await (await me(other)).json()) as { account: AccountSummary }).account.id).toBe(accountId);

    // The same browser, already signed in, signs in as a new identity: the old session row is gone.
    const oldSid = first.get('game_sid')!;
    expect(await devSignIn(first, 'bob')).toBe('/?signup=1');
    expect(first.get('game_sid')).not.toBe(oldSid);
    expect(s.game.ctx.store.getSession(sha256(oldSid), Date.now())).toBeNull();
    const stale = await fetch(`${s.url}/auth/me`, { headers: { cookie: `game_sid=${oldSid}` } });
    expect(stale.status).toBe(401);
  });

  it('a guest whose nickname an account holds, or an unknown guest token, gets a pending signup', async () => {
    const s = await start();
    const bound = vi.fn();
    s.game.ctx.onAccountBound.push(bound);
    // The guest took the name before an account reserved it (guests can't take reserved names).
    const guest = await connectClient(s.url, 'mochi');
    s.game.ctx.store.createAccount({ nickname: 'Mochi', look: TEST_LOOK }, Date.now());

    expect(await devSignIn(cookieJar(s.url), 'alice', guest.welcome.token)).toBe('/?signup=1');
    expect(await devSignIn(cookieJar(s.url), 'bob', 'not-a-token')).toBe('/?signup=1');
    expect(bound).not.toHaveBeenCalled();
    expect(s.game.ctx.store.findIdentity('dev', 'alice')).toBeNull();
  });

  it('start only accepts a same-origin form: a cross-site page cannot plant a guest token', async () => {
    const s = await start({ publicUrl: 'https://game.example' });
    const bound = vi.fn();
    s.game.ctx.onAccountBound.push(bound);
    const attacker = await connectClient(s.url, 'Attacker');
    const victim = cookieJar(s.url);
    const form = { user: 'victim', guest: attacker.welcome.token };

    // A cross-site form POST, an opaque origin, and a request with no Origin are all refused.
    for (const origin of ['https://evil.example', 'null', undefined]) {
      const res = await victim.fetch('/auth/dev/start', {
        method: 'POST', body: new URLSearchParams(form), headers: origin ? { origin } : {},
      });
      expect(res.status, String(origin)).toBe(403);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    // The cross-site attempt left nothing behind, so the victim's own sign-in is a plain signup.
    expect(await devSignIn(victim, 'victim')).toBe('/?signup=1');
    expect(bound).not.toHaveBeenCalled();
    expect(s.game.ctx.store.findIdentity('dev', 'victim')).toBeNull();

    // The public origin may start a sign-in (and its guest token counts).
    const own = cookieJar(s.url);
    const res = await own.startSignIn('/auth/dev/start', form, { origin: 'https://game.example' });
    expect(res.status).toBe(303);
    expect((await own.follow(res.headers.get('location')!)).headers.get('location')).toBe('/?saved=1');
    expect(bound).toHaveBeenCalledWith(attacker.welcome.you.id, expect.objectContaining({ nickname: 'Attacker' }));
  });

  it('a lost race in the guest upgrade degrades instead of failing', async () => {
    const s = await start();
    const store = s.game.ctx.store;
    const bound = vi.fn();
    s.game.ctx.onAccountBound.push(bound);

    // The nickname gets taken between the check and the insert → pending signup.
    const g1 = await connectClient(s.url, 'Mochi');
    store.createAccount({ nickname: 'Mochi', look: TEST_LOOK }, Date.now());
    const taken = vi.spyOn(store, 'isNicknameTaken').mockReturnValueOnce(false);
    expect(await devSignIn(cookieJar(s.url), 'alice', g1.welcome.token)).toBe('/?signup=1');
    expect(taken).toHaveBeenCalled();

    // The identity gets linked between the lookup and the link → signs in to the linked account,
    // and the half-made account rolls back.
    const linked = store.createAccount({ nickname: 'Radish', look: TEST_LOOK }, Date.now());
    store.linkIdentity('dev', 'bob', linked.id);
    const g2 = await connectClient(s.url, 'Basil');
    vi.spyOn(store, 'findIdentity').mockReturnValueOnce(null);
    const jar = cookieJar(s.url);
    expect(await devSignIn(jar, 'bob', g2.welcome.token)).toBe('/');
    expect(((await (await me(jar)).json()) as { account: AccountSummary }).account.id).toBe(linked.id);
    expect(store.isNicknameTaken('Basil')).toBe(false);
    expect(bound).not.toHaveBeenCalled();
  });

  it('logout clears session', async () => {
    const s = await start();
    const jar = cookieJar(s.url);
    await devSignIn(jar, 'alice');
    const sid = jar.get('game_sid')!;

    const res = await jar.fetch('/auth/logout', { method: 'POST' });
    expect(res.status).toBe(204);
    expect(setCookie(jar.lastSetCookies, 'game_sid')).toMatch(/^game_sid=; Max-Age=0; Path=\/; HttpOnly; SameSite=Lax$/);
    expect(jar.get('game_sid')).toBeUndefined();
    expect(s.game.ctx.store.getSession(sha256(sid), Date.now())).toBeNull();
    expect((await fetch(`${s.url}/auth/me`, { headers: { cookie: `game_sid=${sid}` } })).status).toBe(401);
    // Logging out again (no cookie) is still fine.
    expect((await jar.fetch('/auth/logout', { method: 'POST' })).status).toBe(204);
  });

  it('logout refuses a cross-site Origin', async () => {
    const s = await start({ publicUrl: 'https://game.example' });
    const jar = cookieJar(s.url);
    await devSignIn(jar, 'alice');

    const evil = await jar.fetch('/auth/logout', { method: 'POST', headers: { origin: 'https://evil.example' } });
    expect(evil.status).toBe(403);
    expect((await jar.fetch('/auth/logout', { method: 'POST', headers: { origin: 'null' } })).status).toBe(403);
    expect((await me(jar)).status).toBe(200);

    // The public origin and the request's own origin are both fine.
    expect((await jar.fetch('/auth/logout', { method: 'POST', headers: { origin: 'https://game.example' } })).status).toBe(204);
    await devSignIn(jar, 'alice');
    const own = await jar.fetch('/auth/logout', { method: 'POST', headers: { origin: s.url } });
    expect(own.status).toBe(204);
    expect((await me(jar)).status).toBe(401);
  });

  it('wrong methods on /auth/* → 405', async () => {
    const s = await start();
    expect((await fetch(`${s.url}/auth/logout`)).status).toBe(405);
    expect((await fetch(`${s.url}/auth/me`, { method: 'POST' })).status).toBe(405);
    // Start is POST-only: a GET (a plain cross-site link) is refused, and sets no state cookie.
    const get = await fetch(`${s.url}/auth/dev/start?user=a`, { redirect: 'manual' });
    expect(get.status).toBe(405);
    expect(get.headers.get('allow')).toBe('POST');
    expect(get.headers.getSetCookie()).toEqual([]);
    expect((await fetch(`${s.url}/auth/dev/callback?code=a&state=b`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${s.url}/auth/nope`, { method: 'DELETE' })).status).toBe(405);
    expect((await fetch(`${s.url}/auth/nope`)).status).toBe(404);
  });

  it('cookie is httpOnly and SameSite=Lax; Secure only with trustProxy/https', async () => {
    let clock = Date.now();
    const plain = await start({ now: () => clock });
    const jar = cookieJar(plain.url);
    const guest = await connectClient(plain.url, 'Mochi');
    expect(await devSignIn(jar, 'alice', guest.welcome.token)).toBe('/?saved=1');
    const sidLine = setCookie(jar.lastSetCookies, 'game_sid')!;
    expect(sidLine).toMatch(/^game_sid=[A-Za-z0-9_-]{43}; Max-Age=2592000; Path=\/; HttpOnly; SameSite=Lax$/);

    // X-Forwarded-Proto is ignored without trustProxy (two days on, so /auth/me re-sets the cookie).
    clock += 2 * DAY;
    const spoofed = await jar.fetch('/auth/me', { headers: { 'x-forwarded-proto': 'https' } });
    expect(spoofed.status).toBe(200);
    expect(setCookie(jar.lastSetCookies, 'game_sid')).toBeDefined();
    expect(setCookie(jar.lastSetCookies, 'game_sid')).not.toMatch(/Secure/);
    await plain.close();

    server = await startTestServer(undefined, { devAuth: true, trustProxy: true });
    const proxied = cookieJar(server.url);
    const host = new URL(server.url).host;
    await proxied.startSignIn('/auth/dev/start', { user: 'alice' }, { 'x-forwarded-proto': 'https', origin: `https://${host}` });
    expect(setCookie(proxied.lastSetCookies, 'game_oauth')).toMatch(/; Secure; SameSite=Lax$/);
    await proxied.startSignIn('/auth/dev/start', { user: 'alice' }, { 'x-forwarded-proto': 'http', origin: `http://${host}` });
    expect(setCookie(proxied.lastSetCookies, 'game_oauth')).not.toMatch(/Secure/);
    await server.close();

    server = await startTestServer(undefined, { devAuth: true, publicUrl: 'https://game.example' });
    const pub = cookieJar(server.url);
    await devSignIn(pub, 'alice');
    expect(setCookie(pub.lastSetCookies, 'game_sid')).toMatch(/; HttpOnly; Secure; SameSite=Lax$/);
  });

  it('dev routes 404 without devAuth', async () => {
    const s = await start({ devAuth: false });
    expect((await cookieJar(s.url).startSignIn('/auth/dev/start', { user: 'alice' })).status).toBe(404);
    expect((await fetch(`${s.url}/auth/dev/callback?code=alice&state=x`, { redirect: 'manual' })).status).toBe(404);
    expect((await fetch(`${s.url}/auth/dev/start?user=alice`, { redirect: 'manual' })).status).toBe(404);
    const res = await fetch(`${s.url}/auth/me`);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ providers: [] });
  });

  it('dev start validates the user id', async () => {
    const s = await start();
    const jar = cookieJar(s.url);
    for (const user of ['', 'a'.repeat(41), 'a b', 'ä', 'a.b']) {
      const res = await jar.startSignIn('/auth/dev/start', { user });
      expect(res.status, user).toBe(400);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    expect((await jar.startSignIn('/auth/dev/start', {})).status).toBe(400);
    // The user goes in the form body, not the query.
    expect((await jar.startSignIn('/auth/dev/start?user=alice', {})).status).toBe(400);
    expect((await jar.startSignIn('/auth/dev/start', { user: 'a'.repeat(40) })).status).toBe(303);
    expect((await jar.startSignIn('/auth/dev/start', { user: 'A-z_9' })).status).toBe(303);
    // Only urlencoded forms, and small ones.
    const origin = new URL(s.url).origin;
    const json = await fetch(`${s.url}/auth/dev/start`, {
      method: 'POST', redirect: 'manual', headers: { origin, 'content-type': 'application/json' }, body: '{"user":"alice"}',
    });
    expect(json.status).toBe(415);
    expect((await jar.startSignIn('/auth/dev/start', { user: 'alice', pad: 'x'.repeat(4096) })).status).toBe(413);
  });

  it('callback rejects a missing, bad-signature, expired, wrong-state or wrong-provider state cookie', async () => {
    let clock = 1_000_000_000_000;
    const s = await start({ now: () => clock });
    const ctxStore = s.game.ctx.store;

    /** Runs start and returns the jar plus the callback path, without calling it. */
    const begin = async () => {
      const jar = cookieJar(s.url);
      const res = await jar.startSignIn('/auth/dev/start', { user: 'alice' });
      return { jar, callback: res.headers.get('location')! };
    };
    const expectRejected = async (jar: ReturnType<typeof cookieJar>, path: string) => {
      const res = await jar.fetch(path);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/?auth_error=state');
      expect(setCookie(jar.lastSetCookies, 'game_oauth')).toMatch(/^game_oauth=; Max-Age=0/);
      expect(setCookie(jar.lastSetCookies, 'game_sid')).toBeUndefined();
      expect(jar.get('game_sid')).toBeUndefined();
    };

    // Missing cookie.
    const missing = await begin();
    await expectRejected(cookieJar(s.url), missing.callback);

    // Bad signature.
    const bad = await begin();
    const raw = bad.jar.get('game_oauth')!;
    bad.jar.set('game_oauth', `${raw.slice(0, -2)}${raw.endsWith('AA') ? 'BB' : 'AA'}`);
    await expectRejected(bad.jar, bad.callback);

    // Expired (10 minutes).
    const old = await begin();
    clock += 10 * 60_000 + 1;
    await expectRejected(old.jar, old.callback);

    // Wrong state.
    const wrong = await begin();
    await expectRejected(wrong.jar, wrong.callback.replace(/state=[^&]+/, `state=${'x'.repeat(43)}`));

    // Wrong provider: a validly signed cookie minted for another provider.
    const other = await begin();
    const payload = other.jar.get('game_oauth')!.split('.')[0]!;
    const state = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>;
    expect(state).toMatchObject({ provider: 'dev', guest: null });
    expect(state.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const forged = Buffer.from(JSON.stringify({ ...state, provider: 'google' })).toString('base64url');
    other.jar.set('game_oauth', sign(forged, SECRET));
    await expectRejected(other.jar, other.callback);

    // The cookie is single-use: replaying a callback after success fails too.
    const ok = await begin();
    expect((await ok.jar.fetch(ok.callback)).headers.get('location')).toBe('/?signup=1');
    const replay = await ok.jar.fetch(ok.callback);
    expect(replay.headers.get('location')).toBe('/?auth_error=state');

    // Only the one good callback made a session.
    expect(ctxStore.purgeExpiredSessions(clock + 31 * DAY)).toBe(1);
  });

  it('rate-limits /auth/*/start per IP with 429', async () => {
    const s = await start({ helloLimit: { capacity: 2, refillPerSec: 0.0001 } });
    const go = () => cookieJar(s.url).startSignIn('/auth/dev/start', { user: 'alice' });
    expect((await go()).status).toBe(303);
    expect((await go()).status).toBe(303);
    expect((await go()).status).toBe(429);
    // /auth/me has its own bucket.
    expect((await fetch(`${s.url}/auth/me`)).status).toBe(401);
  });

  it('rate-limits GET /auth/me and POST /auth/logout per IP with 429, apart from hello resumes', async () => {
    const s = await start({ resumeLimit: { capacity: 3, refillPerSec: 0.0001 } });
    expect((await fetch(`${s.url}/auth/me`)).status).toBe(401);
    expect((await fetch(`${s.url}/auth/logout`, { method: 'POST' })).status).toBe(204);
    expect((await fetch(`${s.url}/auth/me`)).status).toBe(401);
    expect((await fetch(`${s.url}/auth/me`)).status).toBe(429);
    expect((await fetch(`${s.url}/auth/logout`, { method: 'POST' })).status).toBe(429);
    // A resuming hello from the same address draws on its own bucket.
    const c = await connectClient(s.url, 'Mochi');
    c.close();
    const again = await connectRaw(s.url);
    expect((await again.hello('Mochi', c.welcome.token)).ok).toBe(true);
  });

  it('a rate-limited /auth/me leaves the session and cookie alone', async () => {
    let clock = 1_000_000_000_000;
    const s = await start({ now: () => clock, resumeLimit: { capacity: 1, refillPerSec: 0.0001 } });
    const account = s.game.ctx.store.createAccount({ nickname: 'Mochi', look: TEST_LOOK }, clock);
    s.game.ctx.store.linkIdentity('dev', 'alice', account.id);
    const jar = cookieJar(s.url);
    await devSignIn(jar, 'alice');
    const touch = vi.spyOn(s.game.ctx.store, 'touchSession');
    clock += 20 * DAY;
    expect((await me(jar)).status).toBe(200);
    expect((await me(jar)).status).toBe(429);
    expect(setCookie(jar.lastSetCookies, 'game_sid')).toBeUndefined();
    expect(touch).toHaveBeenCalledTimes(1);
  });

  it('/auth/me slides the session only once it has lost about a day', async () => {
    let clock = 1_000_000_000_000;
    const s = await start({ now: () => clock });
    const account = s.game.ctx.store.createAccount({ nickname: 'Mochi', look: TEST_LOOK }, clock);
    s.game.ctx.store.linkIdentity('dev', 'alice', account.id);
    const jar = cookieJar(s.url);
    await devSignIn(jar, 'alice');
    const signedInAt = clock;
    const hash = sha256(jar.get('game_sid')!);
    const touch = vi.spyOn(s.game.ctx.store, 'touchSession');

    clock += DAY - 60_000; // not quite a day: no write, no new cookie
    expect((await me(jar)).status).toBe(200);
    expect(setCookie(jar.lastSetCookies, 'game_sid')).toBeUndefined();
    expect(touch).not.toHaveBeenCalled();
    expect(s.game.ctx.store.getSession(hash, clock)!.expiresAt).toBe(signedInAt + 30 * DAY);

    clock += 2 * 60_000; // a day and a minute: it slides
    expect((await me(jar)).status).toBe(200);
    expect(setCookie(jar.lastSetCookies, 'game_sid')).toMatch(/Max-Age=2592000/);
    expect(touch).toHaveBeenCalledTimes(1);
    expect(s.game.ctx.store.getSession(hash, clock)!.expiresAt).toBe(clock + 30 * DAY);
  });

  it('sessions slide: /auth/me refreshes the 30-day expiry and re-sets the cookie', async () => {
    let clock = 1_000_000_000_000;
    const s = await start({ now: () => clock });
    const account = s.game.ctx.store.createAccount({ nickname: 'Mochi', look: TEST_LOOK }, clock);
    s.game.ctx.store.linkIdentity('dev', 'alice', account.id);
    const jar = cookieJar(s.url);
    expect(await devSignIn(jar, 'alice')).toBe('/');
    expect(setCookie(jar.lastSetCookies, 'game_sid')).toMatch(/Max-Age=2592000/);

    clock += 20 * DAY;
    expect((await me(jar)).status).toBe(200);
    expect(setCookie(jar.lastSetCookies, 'game_sid')).toMatch(/Max-Age=2592000/);
    clock += 20 * DAY; // 40 days after sign-in, 20 after the refresh
    expect((await me(jar)).status).toBe(200);
    clock += 30 * DAY;
    const res = await me(jar);
    expect(res.status).toBe(401);
    expect(setCookie(jar.lastSetCookies, 'game_sid')).toMatch(/Max-Age=0/);
  });

  it('a session whose account was deleted → 401', async () => {
    const s = await start();
    const guest = await connectClient(s.url, 'Mochi');
    const jar = cookieJar(s.url);
    await devSignIn(jar, 'alice', guest.welcome.token);
    s.game.ctx.store.deleteAccount(s.game.ctx.store.findIdentity('dev', 'alice')!);
    expect((await me(jar)).status).toBe(401);
  });

  it('resolves the account or pending signup of a socket from its game_sid cookie (same-origin) at connection', async () => {
    const s = await start();
    const guest = await connectClient(s.url, 'Mochi');
    const signedIn = cookieJar(s.url);
    await devSignIn(signedIn, 'alice', guest.welcome.token);
    const pending = cookieJar(s.url);
    await devSignIn(pending, 'bob');

    const serverSocket = (id: string) => s.game.ctx.io.sockets.sockets.get(id)!;
    const a = await connectRaw(s.url, { cookie: signedIn.header(), origin: s.url });
    expect(s.game.ctx.sessionAccount(serverSocket(a.socket.id!))).toMatchObject({ nickname: 'Mochi' });
    expect(s.game.ctx.pendingOfSocket(serverSocket(a.socket.id!))).toBeNull();

    const b = await connectRaw(s.url, { cookie: pending.header(), origin: s.url });
    expect(s.game.ctx.sessionAccount(serverSocket(b.socket.id!))).toBeNull();
    expect(s.game.ctx.pendingOfSocket(serverSocket(b.socket.id!))).toEqual({ provider: 'dev', userId: 'bob' });

    const c = await connectRaw(s.url, { cookie: 'game_sid=garbage', origin: s.url });
    expect(s.game.ctx.sessionAccount(serverSocket(c.socket.id!))).toBeNull();
    expect(s.game.ctx.pendingOfSocket(serverSocket(c.socket.id!))).toBeNull();
  });

  it('the sweep purges expired sessions', async () => {
    let clock = 1_000_000_000_000;
    server = await startTestServer({ graceMs: 100 }, { devAuth: true, now: () => clock });
    const purge = vi.spyOn(server.game.ctx.store, 'purgeExpiredSessions');
    clock += 31 * DAY;
    await vi.waitFor(() => expect(purge).toHaveBeenCalledWith(clock), { timeout: 2000 });
  });

  it('the sweep drops ranked pairs older than the pair window and keeps 50 history rows per account', async () => {
    let clock = 1_000_000_000_000;
    server = await startTestServer({ graceMs: 100 }, { devAuth: true, now: () => clock });
    const { store } = server.game.ctx;
    const a = store.createAccount({ nickname: 'Mochi', look: TEST_LOOK }, clock);
    for (let i = 0; i < 55; i++) {
      store.addHistory({
        accountId: a.id, at: clock + i, mapId: 'sunny-isles', ranked: false, team: 'A', result: 'win',
        ratingDelta: null, gold: 20, damage: 0, kills: 0, vehicle: 'crate-tank',
      });
    }
    store.recordPair('x', 'y', clock - PAIR_WINDOW_MS - 1);
    store.recordPair('x', 'z', clock - PAIR_WINDOW_MS + 1000);
    await vi.waitFor(() => expect(store.history(a.id, 100)).toHaveLength(50), { timeout: 2000 });
    expect(store.history(a.id, 100).at(-1)!.at).toBe(clock + 5);
    expect(store.pairCountedSince('x', 'y', 0)).toBe(false);
    expect(store.pairCountedSince('x', 'z', 0)).toBe(true);
  });
});

describe('createGameServer', () => {
  it('refuses devAuth when NODE_ENV=production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    try {
      await expect(createGameServer({ port: 0, devAuth: true })).rejects.toThrow(/devAuth.*production/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('optionsFromEnv', () => {
  it('warns when SESSION_SECRET is unset in production', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      optionsFromEnv({ NODE_ENV: 'production', SESSION_SECRET: 'x', DATA_DIR: tmp() });
      optionsFromEnv({ DATA_DIR: tmp() });
      expect(warn).not.toHaveBeenCalled();
      optionsFromEnv({ NODE_ENV: 'production', DATA_DIR: tmp() });
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/SESSION_SECRET/));
    } finally {
      warn.mockRestore();
    }
  });

  it('index refuses GAME_DEV_AUTH with NODE_ENV=production', () => {
    expect(() => optionsFromEnv({ GAME_DEV_AUTH: '1', NODE_ENV: 'production', DATA_DIR: tmp() })).toThrow(/GAME_DEV_AUTH.*production/);
    expect(optionsFromEnv({ GAME_DEV_AUTH: '1', NODE_ENV: 'development', DATA_DIR: tmp() }).devAuth).toBe(true);
    expect(optionsFromEnv({ NODE_ENV: 'production', SESSION_SECRET: 'x', DATA_DIR: tmp() }).devAuth).toBe(false);
  });

  it('maps env to options and creates the data directory', () => {
    const dir = join(tmp(), 'nested', 'data');
    const opts = optionsFromEnv({
      DATA_DIR: dir, PUBLIC_URL: 'https://game.example/', SESSION_SECRET: 's3cret', PORT: '4321', TRUST_PROXY: '1',
    });
    expect(existsSync(dir)).toBe(true);
    expect(opts).toMatchObject({
      dataFile: `${dir}/game.db`, publicUrl: 'https://game.example', sessionSecret: 's3cret', port: 4321, trustProxy: true, devAuth: false,
    });
    const bare = optionsFromEnv({ DATA_DIR: dir });
    expect(bare).toMatchObject({ port: 3000, trustProxy: false, publicUrl: undefined, sessionSecret: undefined });
    expect(optionsFromEnv({ DATA_DIR: dir, GAME_E2E: '1' }).extraMaps).toEqual(['e2e-flat']);
  });

  it('rejects a PUBLIC_URL that is not an http(s) origin', () => {
    expect(() => optionsFromEnv({ DATA_DIR: tmp(), PUBLIC_URL: 'game.example' })).toThrow(/PUBLIC_URL/);
    expect(() => optionsFromEnv({ DATA_DIR: tmp(), PUBLIC_URL: 'ftp://game.example' })).toThrow(/PUBLIC_URL/);
  });
});

const tmpDirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'game-env-'));
  tmpDirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
