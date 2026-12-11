import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AccountSummary } from '@game/shared';
import { createGameServer, type GameServerOptions } from '../src/app';
import type { AccountRow } from '../src/db/store';
import { sign } from '../src/auth/cookies';
import { googleProvider, providersFromEnv, type ProviderConfig } from '../src/auth/providers';
import { ConsumedStates, createAuthRouter, MAX_PROVIDER_BODY, PENDING_TTL_MS } from '../src/auth/router';
import type { Ctx } from '../src/app';
import { optionsFromEnv } from '../src/index';
import { closeAllClients, connectClient, cookieJar, devSignIn, startTestServer, TEST_LOOK, type TestServer } from './helpers';

const SECRET = 'test-secret';
const PUBLIC_URL = 'https://game.example';
const REDIRECT_URI = `${PUBLIC_URL}/auth/google/callback`;
const IDP = 'https://idp.test';
const CLIENT_ID = 'client-123';
const CLIENT_SECRET = 'shh-456';

/** Google's config with its endpoints pointed at the fake IdP. */
const fakeGoogle: ProviderConfig = {
  ...googleProvider(CLIENT_ID, CLIENT_SECRET),
  authorizeUrl: `${IDP}/authorize`,
  tokenUrl: `${IDP}/token`,
  userUrl: `${IDP}/userinfo`,
};

type Jar = ReturnType<typeof cookieJar>;
/** An endpoint: the request, plus the signal the server passed (its timeout). */
type Handler = (req: Request, signal: AbortSignal) => Response | Promise<Response>;

const base64url = (b: Buffer) => b.toString('base64url');
const s256 = (verifier: string) => base64url(createHash('sha256').update(verifier).digest());
const sha256hex = (s: string) => createHash('sha256').update(s).digest('hex');
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * A fake Google: `consent` plays the browser at the authorize URL and returns the callback path;
 * the token and userinfo endpoints check what a real IdP checks (client, redirect_uri, PKCE, single-use code).
 * `token` / `user` replace an endpoint's handler for one test.
 */
function fakeIdp() {
  const codes = new Map<string, { sub: string; challenge: string; redirectUri: string; clientId: string }>();
  const tokens = new Map<string, string>();
  const idp = {
    tokenRequests: [] as URLSearchParams[],
    userRequests: [] as Request[],
    token: null as Handler | null,
    user: null as Handler | null,
    fetch: vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const req = new Request(input, init);
      const signal = init?.signal;
      if (!(signal instanceof AbortSignal)) throw new Error('no timeout signal');
      if (init?.redirect !== 'error') throw new Error('provider fetches must not follow redirects');
      if (req.url === `${IDP}/token`) {
        idp.tokenRequests.push(new URLSearchParams(await req.clone().text()));
        return idp.token ? idp.token(req, signal) : tokenEndpoint(req);
      }
      if (req.url === `${IDP}/userinfo`) {
        idp.userRequests.push(req);
        return idp.user ? idp.user(req, signal) : userEndpoint(req);
      }
      throw new Error(`unexpected fetch ${req.url}`);
    }),
    /** The user picks `sub` at Google's authorize page; returns the path Google redirects back to. */
    consent(authorizeLocation: string, sub: string): string {
      const u = new URL(authorizeLocation);
      const code = base64url(randomBytes(12));
      codes.set(code, {
        sub,
        challenge: u.searchParams.get('code_challenge')!,
        redirectUri: u.searchParams.get('redirect_uri')!,
        clientId: u.searchParams.get('client_id')!,
      });
      const back = new URL(u.searchParams.get('redirect_uri')!);
      return `${back.pathname}?${new URLSearchParams({ code, state: u.searchParams.get('state')!, scope: 'openid' })}`;
    },
  };
  async function tokenEndpoint(req: Request): Promise<Response> {
    const f = new URLSearchParams(await req.text());
    if (req.method !== 'POST' || !req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) {
      return json({ error: 'invalid_request' }, 400);
    }
    if (f.get('client_id') !== CLIENT_ID || f.get('client_secret') !== CLIENT_SECRET) return json({ error: 'invalid_client' }, 401);
    const grant = codes.get(f.get('code') ?? '');
    codes.delete(f.get('code') ?? '');
    if (
      f.get('grant_type') !== 'authorization_code' || !grant || grant.redirectUri !== f.get('redirect_uri') ||
      grant.clientId !== CLIENT_ID || s256(f.get('code_verifier') ?? '') !== grant.challenge
    ) {
      return json({ error: 'invalid_grant' }, 400);
    }
    const accessToken = base64url(randomBytes(16));
    tokens.set(accessToken, grant.sub);
    return json({ access_token: accessToken, token_type: 'Bearer', expires_in: 3599, scope: 'openid', id_token: 'x.y.z' });
  }
  function userEndpoint(req: Request): Response {
    const sub = tokens.get(req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '');
    return sub ? json({ sub }) : json({ error: 'invalid_token' }, 401);
  }
  return idp;
}

let server: TestServer | null = null;
afterEach(async () => {
  closeAllClients();
  vi.restoreAllMocks();
  await server?.close();
  server = null;
});

async function start(idp: ReturnType<typeof fakeIdp>, extra: Omit<GameServerOptions, 'port' | 'timing'> = {}) {
  server = await startTestServer(undefined, {
    sessionSecret: SECRET, publicUrl: PUBLIC_URL, providers: [fakeGoogle], fetchImpl: idp.fetch as typeof fetch, ...extra,
  });
  return server;
}

/** POSTs the start form; returns the authorize URL Google would be sent to. */
async function startGoogle(jar: Jar, guest?: string): Promise<string> {
  const res = await jar.startSignIn('/auth/google/start', guest ? { guest } : {});
  expect(res.status).toBe(303);
  return res.headers.get('location')!;
}

/** A full Google sign-in as `sub`; resolves to where the callback sends the browser. */
async function googleSignIn(idp: ReturnType<typeof fakeIdp>, jar: Jar, sub: string, guest?: string): Promise<string | null> {
  const res = await jar.fetch(idp.consent(await startGoogle(jar, guest), sub));
  expect(res.status).toBe(302);
  return res.headers.get('location');
}

const setCookie = (lines: string[], name: string) => lines.find((l) => l.startsWith(`${name}=`));
const me = async (jar: Jar) => (await jar.fetch('/auth/me')).json() as Promise<{ account?: AccountSummary; pendingSignup?: unknown; providers: string[] }>;
const stateOf = (jar: Jar) =>
  JSON.parse(Buffer.from(jar.get('game_oauth')!.split('.')[0]!, 'base64url').toString()) as {
    state: string; verifier: string; provider: string; guest: string | null; exp: number;
  };

/** Expects a callback to fail with `error`, set no session and clear the state cookie. */
async function expectAuthError(jar: Jar, path: string, error: string) {
  const sidBefore = jar.get('game_sid');
  const res = await jar.fetch(path);
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe(`/?auth_error=${error}`);
  expect(setCookie(jar.lastSetCookies, 'game_oauth')).toMatch(/^game_oauth=; Max-Age=0/);
  expect(setCookie(jar.lastSetCookies, 'game_sid')).toBeUndefined();
  expect(jar.get('game_sid')).toBe(sidBefore);
}

describe('google oauth', () => {
  it('start redirects with S256 challenge and state cookie', async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    const guest = await connectClient(s.url, 'Mochi');
    const jar = cookieJar(s.url);

    const loc = new URL(await startGoogle(jar, guest.welcome.token));
    expect(`${loc.origin}${loc.pathname}`).toBe(`${IDP}/authorize`);
    const st = stateOf(jar);
    expect(st).toMatchObject({ provider: 'google', guest: guest.welcome.token });
    expect(st.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(st.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Object.fromEntries(loc.searchParams)).toEqual({
      response_type: 'code',
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      scope: 'openid',
      state: st.state,
      code_challenge: s256(st.verifier),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    expect(setCookie(jar.lastSetCookies, 'game_oauth')).toMatch(/; Max-Age=600; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    // Start talks to nobody; only the callback does.
    expect(idp.fetch).not.toHaveBeenCalled();
  });

  it('the token request sends the PKCE verifier matching the challenge sent at start', async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    const jar = cookieJar(s.url);

    const authorize = new URL(await startGoogle(jar));
    const { verifier } = stateOf(jar);
    const back = idp.consent(authorize.href, 'sub-1');
    expect((await jar.fetch(back)).headers.get('location')).toBe('/?signup=1');

    expect(idp.tokenRequests).toHaveLength(1);
    const body = idp.tokenRequests[0]!;
    expect(Object.fromEntries(body)).toEqual({
      grant_type: 'authorization_code',
      code: new URL(back, s.url).searchParams.get('code'),
      redirect_uri: REDIRECT_URI,
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      code_verifier: verifier,
    });
    expect(s256(body.get('code_verifier')!)).toBe(authorize.searchParams.get('code_challenge'));
    const [tokenUrl, tokenInit] = idp.fetch.mock.calls[0]!;
    expect(String(tokenUrl)).toBe(`${IDP}/token`);
    expect(tokenInit).toMatchObject({ method: 'POST' });
    expect(new Headers(tokenInit!.headers).get('content-type')).toBe('application/x-www-form-urlencoded');

    // The userinfo GET carries the access token as a Bearer header.
    expect(idp.userRequests).toHaveLength(1);
    expect(idp.userRequests[0]!.method).toBe('GET');
    expect(idp.userRequests[0]!.headers.get('authorization')).toMatch(/^Bearer [A-Za-z0-9_-]+$/);
    expect(s.game.ctx.store.getSession(sha256hex(jar.get('game_sid')!), Date.now())).toMatchObject({
      accountId: null, pending: { provider: 'google', userId: 'sub-1' },
    });
  });

  it('callback rejects bad state', async () => {
    let clock = 1_000_000_000_000;
    const idp = fakeIdp();
    const s = await start(idp, { devAuth: true, now: () => clock });

    /** A started sign-in that Google sends back as `sub-1`. */
    const begin = async () => {
      const jar = cookieJar(s.url);
      return { jar, back: idp.consent(await startGoogle(jar), 'sub-1') };
    };

    // Missing cookie.
    const missing = await begin();
    await expectAuthError(cookieJar(s.url), missing.back, 'state');

    // Wrong state.
    const wrong = await begin();
    await expectAuthError(wrong.jar, wrong.back.replace(/state=[^&]+/, `state=${'x'.repeat(43)}`), 'state');

    // No state at all.
    const none = await begin();
    await expectAuthError(none.jar, none.back.replace(/&?state=[^&]+/, ''), 'state');

    // Expired (10 minutes).
    const old = await begin();
    clock += 10 * 60_000 + 1;
    await expectAuthError(old.jar, old.back, 'state');

    // Wrong provider: a dev state cookie (and its state) presented to the google callback.
    const devJar = cookieJar(s.url);
    const devStart = await devJar.startSignIn('/auth/dev/start', { user: 'alice' });
    const devState = new URL(devStart.headers.get('location')!, s.url).searchParams.get('state')!;
    await expectAuthError(devJar, `/auth/google/callback?code=abc&state=${devState}`, 'state');

    // Wrong provider, forged with the secret the other way round: a google cookie for the dev callback.
    const forged = await begin();
    const st = stateOf(forged.jar);
    forged.jar.set('game_oauth', sign(Buffer.from(JSON.stringify({ ...st, provider: 'dev' })).toString('base64url'), SECRET));
    await expectAuthError(forged.jar, forged.back, 'state');

    // Single use: a replay after a good callback fails too.
    const ok = await begin();
    expect((await ok.jar.fetch(ok.back)).headers.get('location')).toBe('/?signup=1');
    const sid = ok.jar.get('game_sid');
    await expectAuthError(ok.jar, ok.back, 'state');
    expect(ok.jar.get('game_sid')).toBe(sid);

    // Only the good callback ever reached the IdP.
    expect(idp.tokenRequests).toHaveLength(1);
  });

  it('a replayed state cookie is refused on the server, before any fetch', async () => {
    const idp = fakeIdp();
    const s = await start(idp, { devAuth: true });
    const jar = cookieJar(s.url);
    const back = idp.consent(await startGoogle(jar), 'sub-1');
    const stolen = jar.get('game_oauth')!;
    expect((await jar.fetch(back)).headers.get('location')).toBe('/?signup=1');
    expect(idp.tokenRequests).toHaveLength(1);

    // A client that ignores the clearing Set-Cookie re-sends the same cookie and state, with the
    // same code and with fresh ones, from this browser and from another.
    const attacker = cookieJar(s.url);
    for (const [j, path] of [
      [jar, back],
      [jar, back.replace(/code=[^&]+/, 'code=fresh-code-1')],
      [attacker, back.replace(/code=[^&]+/, 'code=fresh-code-2')],
    ] as const) {
      j.set('game_oauth', stolen);
      await expectAuthError(j, path, 'state');
    }
    expect(idp.tokenRequests).toHaveLength(1);
    expect(idp.fetch).toHaveBeenCalledTimes(2); // the one token exchange and its userinfo

    // The dev callback is single-use the same way.
    const dev = cookieJar(s.url);
    const devBack = (await dev.startSignIn('/auth/dev/start', { user: 'alice' })).headers.get('location')!;
    const devCookie = dev.get('game_oauth')!;
    expect((await dev.fetch(devBack)).headers.get('location')).toBe('/?signup=1');
    dev.set('game_oauth', devCookie);
    await expectAuthError(dev, devBack, 'state');
  });

  it('rate-limits the callback per IP before it calls the provider', async () => {
    const idp = fakeIdp();
    const s = await start(idp, { helloLimit: { capacity: 3, refillPerSec: 0.0001 } });
    const a = cookieJar(s.url);
    const b = cookieJar(s.url);
    const backA = idp.consent(await startGoogle(a), 'sub-a'); // token 1
    const backB = idp.consent(await startGoogle(b), 'sub-b'); // token 2
    expect((await a.fetch(backA)).headers.get('location')).toBe('/?signup=1'); // token 3
    await expectAuthError(b, backB, 'rate');
    expect(idp.tokenRequests).toHaveLength(1);
  });

  it('consumed states are kept until their expiry and pruned by the sweep', async () => {
    const states = new ConsumedStates();
    expect(states.consume('s1', 100)).toBe(true);
    expect(states.consume('s1', 100)).toBe(false);
    expect(states.consume('s2', 200)).toBe(true);
    states.prune(99);
    expect(states.size).toBe(2);
    states.prune(100);
    expect(states.size).toBe(1);
    expect(states.consume('s1', 300)).toBe(true);

    let clock = 1_000_000_000_000;
    const prune = vi.spyOn(ConsumedStates.prototype, 'prune');
    server = await startTestServer({ graceMs: 100 }, { devAuth: true, now: () => clock });
    clock += 11 * 60_000;
    await vi.waitFor(() => expect(prune).toHaveBeenCalledWith(clock), { timeout: 2000 });
  });

  it('callback signs in an existing identity', async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    const store = s.game.ctx.store;
    const account = store.createAccount({ nickname: 'Mochi', look: TEST_LOOK }, Date.now());
    store.linkIdentity('google', 'sub-1', account.id);
    const bound = vi.fn();
    s.game.ctx.onAccountBound.push(bound);
    const guest = await connectClient(s.url, 'Basil');
    const jar = cookieJar(s.url);

    // Even with a guest token, a linked identity just signs in.
    expect(await googleSignIn(idp, jar, 'sub-1', guest.welcome.token)).toBe('/');
    expect(setCookie(jar.lastSetCookies, 'game_sid')).toMatch(/; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    const body = await me(jar);
    expect(body.account).toMatchObject({ id: account.id, nickname: 'Mochi', providers: ['google'] });
    expect(body.providers).toEqual(['google']);
    expect(bound).not.toHaveBeenCalled();
    expect(store.isNicknameTaken('Basil')).toBe(false);
  });

  it("callback while signed in as another account switches to the Google identity's account", async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    const store = s.game.ctx.store;
    const a = store.createAccount({ nickname: 'Mochi', look: TEST_LOOK }, Date.now());
    store.linkIdentity('google', 'sub-a', a.id);
    const b = store.createAccount({ nickname: 'Radish', look: TEST_LOOK }, Date.now());
    store.linkIdentity('google', 'sub-b', b.id);
    const jar = cookieJar(s.url);

    expect(await googleSignIn(idp, jar, 'sub-a')).toBe('/');
    const sidA = jar.get('game_sid')!;
    expect((await me(jar)).account!.id).toBe(a.id);

    expect(await googleSignIn(idp, jar, 'sub-b')).toBe('/');
    expect((await me(jar)).account!.id).toBe(b.id);
    expect(jar.get('game_sid')).not.toBe(sidA);
    expect(store.getSession(sha256hex(sidA), Date.now())).toBeNull();
    // No linking: each account keeps only its own identity.
    expect(store.identitiesOf(a.id)).toEqual(['google']);
    expect(store.findIdentity('google', 'sub-a')).toBe(a.id);
    expect(store.findIdentity('google', 'sub-b')).toBe(b.id);

    // A new identity while signed in starts its own signup and also replaces the session.
    const sidB = jar.get('game_sid')!;
    expect(await googleSignIn(idp, jar, 'sub-new')).toBe('/?signup=1');
    expect(store.getSession(sha256hex(sidB), Date.now())).toBeNull();
    expect(await me(jar)).toEqual({ pendingSignup: { provider: 'google' }, providers: ['google'] });
    expect(store.findIdentity('google', 'sub-new')).toBeNull();
  });

  it('guest upgrade keeps nickname and look', async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    const bound: Array<[string, AccountRow]> = [];
    s.game.ctx.onAccountBound.push((playerId, account) => bound.push([playerId, account]));
    const guest = await connectClient(s.url, 'Mochi');
    const jar = cookieJar(s.url);

    expect(await googleSignIn(idp, jar, 'sub-1', guest.welcome.token)).toBe('/?saved=1');
    expect(bound).toHaveLength(1);
    expect(bound[0]![0]).toBe(guest.welcome.you.id);
    const body = await me(jar);
    expect(body.account).toMatchObject({ id: bound[0]![1].id, nickname: 'Mochi', look: TEST_LOOK, providers: ['google'] });
    expect(s.game.ctx.store.findIdentity('google', 'sub-1')).toBe(bound[0]![1].id);
  });

  it('guest upgrade with a reserved nickname → pending signup', async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    const bound = vi.fn();
    s.game.ctx.onAccountBound.push(bound);
    // The guest took the name before an account reserved it (guests can't take reserved names).
    const guest = await connectClient(s.url, 'MOCHI');
    s.game.ctx.store.createAccount({ nickname: 'Mochi', look: TEST_LOOK }, Date.now());
    const jar = cookieJar(s.url);

    expect(await googleSignIn(idp, jar, 'sub-1', guest.welcome.token)).toBe('/?signup=1');
    expect(bound).not.toHaveBeenCalled();
    expect(s.game.ctx.store.findIdentity('google', 'sub-1')).toBeNull();
    expect(await me(jar)).toEqual({ pendingSignup: { provider: 'google' }, providers: ['google'] });
  });

  it('pending signup sessions last 1 hour and do not slide', async () => {
    let clock = 1_000_000_000_000;
    const idp = fakeIdp();
    const s = await start(idp, { now: () => clock });
    const jar = cookieJar(s.url);

    expect(PENDING_TTL_MS).toBe(3_600_000);
    expect(await googleSignIn(idp, jar, 'sub-1')).toBe('/?signup=1');
    expect(setCookie(jar.lastSetCookies, 'game_sid')).toMatch(/; Max-Age=3600; /);
    const hash = sha256hex(jar.get('game_sid')!);
    expect(s.game.ctx.store.getSession(hash, clock + PENDING_TTL_MS - 1)).not.toBeNull();

    // /auth/me reports it but doesn't extend it.
    clock += 30 * 60_000;
    expect((await me(jar)).pendingSignup).toEqual({ provider: 'google' });
    expect(setCookie(jar.lastSetCookies, 'game_sid')).toBeUndefined();
    clock += 30 * 60_000;
    const res = await jar.fetch('/auth/me');
    expect(res.status).toBe(401);
    expect(s.game.ctx.store.getSession(hash, clock)).toBeNull();
  });

  it('?error from Google (the user cancelled) → auth_error=cancelled', async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    const jar = cookieJar(s.url);
    await startGoogle(jar);
    const { state } = stateOf(jar);
    await expectAuthError(jar, `/auth/google/callback?error=access_denied&state=${state}`, 'cancelled');
    expect(idp.fetch).not.toHaveBeenCalled();

    // A forged error without the matching state is still a state error.
    await startGoogle(jar);
    await expectAuthError(jar, `/auth/google/callback?error=access_denied&state=${'x'.repeat(43)}`, 'state');
  });

  it('a provider error other than access_denied is logged (its code only when it looks like one)', async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refuse = async (error: string) => {
      const jar = cookieJar(s.url);
      await startGoogle(jar);
      const q = new URLSearchParams({ error, state: stateOf(jar).state });
      await expectAuthError(jar, `/auth/google/callback?${q}`, 'cancelled');
    };

    await refuse('access_denied');
    expect(warn).not.toHaveBeenCalled();
    await refuse('invalid_scope');
    expect(warn).toHaveBeenLastCalledWith('google sign-in refused by the provider: invalid_scope');
    for (const odd of ['<script>alert(1)</script>', 'Invalid_Scope', 'x'.repeat(65), 'a\nforged log line']) {
      await refuse(odd);
      expect(warn).toHaveBeenLastCalledWith('google sign-in refused by the provider: (unprintable error code)');
    }
    expect(idp.fetch).not.toHaveBeenCalled();
  });

  it('token exchange failure → auth_error=provider', async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fail = async (setup: () => void) => {
      setup();
      const jar = cookieJar(s.url);
      await expectAuthError(jar, idp.consent(await startGoogle(jar), 'sub-1'), 'provider');
      idp.token = null;
      idp.user = null;
    };

    // Non-2xx from the token endpoint (and a code the IdP rejects).
    await fail(() => void (idp.token = () => json({ error: 'invalid_grant' }, 400)));
    await fail(() => void (idp.token = () => new Response('oops', { status: 500 })));
    // An error status fails even when the body looks like a good answer.
    await fail(() => {
      idp.token = () => json({ access_token: 'looks-fine' }, 502);
      idp.user = () => json({ sub: 'sub-1' });
    });
    // Network error.
    await fail(() => void (idp.token = () => Promise.reject(new TypeError('fetch failed'))));
    // Malformed token responses.
    await fail(() => void (idp.token = () => new Response('not json', { status: 200 })));
    await fail(() => void (idp.token = () => json({ token_type: 'Bearer' })));
    await fail(() => void (idp.token = () => json({ access_token: '' })));
    await fail(() => void (idp.token = () => json(['access_token'])));
    // A token that isn't a Bearer token, or an absurdly long one (userinfo would accept anything).
    for (const body of [{ access_token: 'tok' }, { access_token: 'tok', token_type: 'mac' }, { access_token: 'x'.repeat(4097), token_type: 'Bearer' }]) {
      await fail(() => {
        idp.token = () => json(body);
        idp.user = () => json({ sub: 'sub-1' });
      });
    }
    // A redirect from the token endpoint is not followed (fetch is told redirect: 'error').
    await fail(() => void (idp.token = () => Promise.reject(new TypeError('fetch failed: unexpected redirect'))));
    // No code in the callback.
    const jar = cookieJar(s.url);
    await expectAuthError(jar, idp.consent(await startGoogle(jar), 'sub-1').replace(/code=[^&]+&/, ''), 'provider');

    expect(warn).toHaveBeenCalled();
    expect(s.game.ctx.store.purgeExpiredSessions(Number.MAX_SAFE_INTEGER)).toBe(0);

    // token_type is case-insensitive, and 4 KiB of token is fine.
    idp.token = () => json({ access_token: 'x'.repeat(4096), token_type: 'bearer' });
    idp.user = () => json({ sub: 'sub-1' });
    expect(await googleSignIn(idp, cookieJar(s.url), 'sub-1')).toBe('/?signup=1');
  });

  it('an oversized provider body → auth_error=provider, without reading it all', async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    /** An endless body with no Content-Length; records how much was pulled and whether it was cancelled. */
    const flood = () => {
      const seen = { bytes: 0, cancelled: false };
      const chunk = new Uint8Array(16 * 1024).fill(0x20);
      const body = new ReadableStream<Uint8Array>({
        pull(c) {
          seen.bytes += chunk.byteLength;
          c.enqueue(chunk);
        },
        cancel() {
          seen.cancelled = true;
        },
      });
      return { seen, response: () => new Response(body, { status: 200 }) };
    };

    for (const endpoint of ['token', 'user'] as const) {
      const f = flood();
      idp[endpoint] = f.response;
      const jar = cookieJar(s.url);
      await expectAuthError(jar, idp.consent(await startGoogle(jar), 'sub-1'), 'provider');
      expect(f.seen.cancelled, endpoint).toBe(true);
      expect(f.seen.bytes, endpoint).toBeLessThan(MAX_PROVIDER_BODY + 4 * 16 * 1024);
      idp[endpoint] = null;
    }

    // A declared Content-Length over the cap is refused before reading.
    const declared = flood();
    idp.token = () => new Response(declared.response().body, { headers: { 'content-length': String(10 ** 9) } });
    const jar = cookieJar(s.url);
    await expectAuthError(jar, idp.consent(await startGoogle(jar), 'sub-1'), 'provider');
    expect(declared.seen.cancelled).toBe(true);
    expect(declared.seen.bytes).toBeLessThanOrEqual(2 * 16 * 1024); // at most what the stream buffered by itself
    idp.token = null;

    // Exactly the cap is fine.
    const head = JSON.stringify({ sub: 'sub-1', pad: '' });
    const exact = JSON.stringify({ sub: 'sub-1', pad: ' '.repeat(MAX_PROVIDER_BODY - head.length) });
    expect(Buffer.byteLength(exact)).toBe(MAX_PROVIDER_BODY);
    idp.user = () => new Response(exact, { status: 200 });
    expect(await googleSignIn(idp, cookieJar(s.url), 'sub-1')).toBe('/?signup=1');
  });

  it('a malformed or failed userinfo response → auth_error=provider', async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bodies: Array<() => Response | Promise<Response>> = [
      () => new Response('{"sub":', { status: 200 }),
      () => json({}),
      () => json({ sub: '' }),
      () => json({ sub: 12345 }),
      () => json({ sub: 'x'.repeat(256) }),
      () => json(null),
      () => json({ sub: 'sub-1' }, 401),
      () => Promise.reject(new TypeError('fetch failed')),
    ];
    for (const body of bodies) {
      idp.user = body;
      const jar = cookieJar(s.url);
      await expectAuthError(jar, idp.consent(await startGoogle(jar), 'sub-1'), 'provider');
    }
    // 255 characters is fine.
    idp.user = () => json({ sub: 'x'.repeat(255) });
    const jar = cookieJar(s.url);
    expect(await googleSignIn(idp, jar, 'sub-1')).toBe('/?signup=1');
    expect(s.game.ctx.store.getSession(sha256hex(jar.get('game_sid')!), Date.now())?.pending?.userId).toBe('x'.repeat(255));
  });

  it('a provider that hangs times out after 10 s → auth_error=provider', async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Each fetch gets its own AbortSignal.timeout(10_000); the test fires them by hand.
    const timers: AbortController[] = [];
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const c = new AbortController();
      timers.push(c);
      return c.signal;
    });
    const hang: Handler = (_req, signal) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    idp.token = hang;

    const jar = cookieJar(s.url);
    const pending = jar.fetch(idp.consent(await startGoogle(jar), 'sub-1'));
    await vi.waitFor(() => expect(timers).toHaveLength(1));
    timers[0]!.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    const res = await pending;
    expect(res.headers.get('location')).toBe('/?auth_error=provider');
    expect(timeout).toHaveBeenCalledWith(10_000);

    // The userinfo fetch has its own timeout.
    idp.token = null;
    idp.user = hang;
    const jar2 = cookieJar(s.url);
    const pending2 = jar2.fetch(idp.consent(await startGoogle(jar2), 'sub-1'));
    await vi.waitFor(() => expect(timers).toHaveLength(3));
    timers[2]!.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    expect((await pending2).headers.get('location')).toBe('/?auth_error=provider');
    expect(timeout).toHaveBeenCalledTimes(3);
    expect(timeout.mock.calls.every(([ms]) => ms === 10_000)).toBe(true);
    expect(jar2.get('game_sid')).toBeUndefined();
  });

  it('an unexpected error after the provider answered never leaves the request hanging', async () => {
    const idp = fakeIdp();
    const s = await start(idp);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      vi.spyOn(s.game.ctx.store, 'findIdentity').mockImplementation(() => {
        throw new Error('db gone');
      });
      const jar = cookieJar(s.url);
      const res = await jar.fetch(idp.consent(await startGoogle(jar), 'sub-1'));
      expect(res.status).toBe(500);
      expect(jar.get('game_sid')).toBeUndefined();
      expect(error).toHaveBeenCalledWith('auth route failed', expect.any(Error));
      await new Promise((r) => setTimeout(r, 10));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('google routes 404 unless configured; /auth/me lists the configured providers', async () => {
    const idp = fakeIdp();
    server = await startTestServer(undefined, { devAuth: true, sessionSecret: SECRET, fetchImpl: idp.fetch as typeof fetch });
    expect((await cookieJar(server.url).startSignIn('/auth/google/start', {})).status).toBe(404);
    expect((await fetch(`${server.url}/auth/google/callback?code=a&state=b`, { redirect: 'manual' })).status).toBe(404);
    expect(await (await fetch(`${server.url}/auth/me`)).json()).toEqual({ providers: ['dev'] });
    await server.close();

    const s = await start(idp, { devAuth: true });
    expect(await (await fetch(`${s.url}/auth/me`)).json()).toEqual({ providers: ['dev', 'google'] });
    // Dev still works next to google.
    expect(await devSignIn(cookieJar(s.url), 'alice')).toBe('/?signup=1');
    // Google start follows the same rules as dev: POST only, same-origin, rate-limited.
    const get = await fetch(`${s.url}/auth/google/start`, { redirect: 'manual' });
    expect(get.status).toBe(405);
    const evil = await cookieJar(s.url).startSignIn('/auth/google/start', {}, { origin: 'https://evil.example' });
    expect(evil.status).toBe(403);
    expect(evil.headers.getSetCookie()).toEqual([]);
  });

  it('rate-limits google start per IP', async () => {
    const idp = fakeIdp();
    const s = await start(idp, { helloLimit: { capacity: 1, refillPerSec: 0.0001 } });
    expect((await cookieJar(s.url).startSignIn('/auth/google/start', {})).status).toBe(303);
    expect((await cookieJar(s.url).startSignIn('/auth/google/start', {})).status).toBe(429);
  });
});

describe('createGameServer auth options', () => {
  it('requires publicUrl for google and an http(s) origin as publicUrl', async () => {
    await expect(createGameServer({ port: 0, providers: [fakeGoogle] })).rejects.toThrow(/publicUrl/);
    for (const publicUrl of ['ftp://game.example', 'javascript:alert(1)', 'game.example', 'https://game.example/app', 'https://game.example/?x=1']) {
      await expect(createGameServer({ port: 0, publicUrl }), publicUrl).rejects.toThrow(/publicUrl/);
    }
    await expect(createGameServer({ port: 0, providers: [{ ...fakeGoogle, id: 'dev' }], publicUrl: PUBLIC_URL })).rejects.toThrow(/dev/);
    // The router refuses it on its own too.
    const cfg = { sessionSecret: SECRET, devAuth: false, trustProxy: false, clientIp: () => '', fetchImpl: fetch };
    const ctx = { store: {} } as unknown as Ctx;
    expect(() => createAuthRouter(ctx, { ...cfg, providers: [fakeGoogle] })).toThrow(/publicUrl/);
    expect(() => createAuthRouter(ctx, { ...cfg, providers: [fakeGoogle], publicUrl: PUBLIC_URL })).not.toThrow();
    // A trailing slash is fine.
    server = await startTestServer(undefined, { publicUrl: 'http://localhost:9/', providers: [fakeGoogle] });
    const loc = new URL(await startGoogle(cookieJar(server.url)));
    expect(loc.searchParams.get('redirect_uri')).toBe('http://localhost:9/auth/google/callback');
  });
});

describe('providersFromEnv', () => {
  it('providersFromEnv only includes configured providers', () => {
    expect(providersFromEnv({})).toEqual([]);
    expect(providersFromEnv({ GOOGLE_CLIENT_ID: 'id' })).toEqual([]);
    expect(providersFromEnv({ GOOGLE_CLIENT_SECRET: 'secret' })).toEqual([]);
    expect(providersFromEnv({ GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: 'secret' })).toEqual([]);
    expect(providersFromEnv({ GAME_DEV_AUTH: '1' })).toEqual([]);

    const [google, ...rest] = providersFromEnv({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' });
    expect(rest).toEqual([]);
    expect(google).toMatchObject({
      id: 'google',
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      userUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
      clientId: 'id',
      clientSecret: 'secret',
      scope: 'openid',
    });
    expect(google!.userIdFrom({ sub: '1234567890', email: 'not@stored.example' })).toBe('1234567890');
    for (const bad of [null, 'sub', {}, { sub: '' }, { sub: 1 }, { sub: 'x'.repeat(256) }]) {
      expect(() => google!.userIdFrom(bad), JSON.stringify(bad)).toThrow();
    }
  });

  it('optionsFromEnv passes the configured providers through', () => {
    const dir = mkdtempSync(join(tmpdir(), 'game-oauth-env-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const opts = optionsFromEnv({ DATA_DIR: dir, PUBLIC_URL: PUBLIC_URL, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' });
    expect(opts.providers?.map((p) => p.id)).toEqual(['google']);
    expect(optionsFromEnv({ DATA_DIR: dir }).providers).toEqual([]);
  });

  it('optionsFromEnv warns when only half of the Google credentials are set', () => {
    const dir = mkdtempSync(join(tmpdir(), 'game-oauth-env-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    optionsFromEnv({ DATA_DIR: dir, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' });
    optionsFromEnv({ DATA_DIR: dir });
    expect(warn).not.toHaveBeenCalled();
    expect(optionsFromEnv({ DATA_DIR: dir, GOOGLE_CLIENT_ID: 'id' }).providers).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/));
  });
});
