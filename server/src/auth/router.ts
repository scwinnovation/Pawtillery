import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { TLSSocket } from 'node:tls';
import { rankBadge, RENAME_COOLDOWN_MS, type AccountSummary } from '@game/shared';
import type { Ctx } from '../app';
import { IdentityTakenError, NicknameTakenError, type AccountRow, type PendingIdentity, type Store } from '../db/store';
import { parseCookies, serializeCookie, sign, unsign } from './cookies';
import { MAX_PROVIDER_USER_ID, type ProviderConfig } from './providers';

export const SESSION_COOKIE = 'paw_sid';
export const STATE_COOKIE = 'paw_oauth';
/** Sliding: `/auth/me` pushes the expiry out again (see `SESSION_SLIDE_MS`). */
export const SESSION_TTL_MS = 30 * 86_400_000;
/**
 * `/auth/me` slides a session (a DB write and a fresh cookie) only once it has lost this much of a
 * fresh `SESSION_TTL_MS`, so a burst of calls costs no writes.
 */
export const SESSION_SLIDE_MS = 86_400_000;
/** A pending signup has this long, from the callback, to pick a nickname. It doesn't slide. */
export const PENDING_TTL_MS = 60 * 60_000;
export const STATE_TTL_MS = 10 * 60_000;
/** Each request to a provider's token or userinfo endpoint gets this long. */
export const PROVIDER_TIMEOUT_MS = 10_000;

/** A dev provider user id (`?user=`, then the callback's `code`). */
const DEV_USER = /^[A-Za-z0-9_-]{1,40}$/;
/** 32 random bytes in base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** Registry tokens are UUIDs; anything much longer is not one. */
const MAX_GUEST_TOKEN = 128;
/** A start form holds at most `user` and `guest`. */
const MAX_FORM_BYTES = 2048;
/** Authorization codes are short (Google's are ~75 characters); refuse anything absurd. */
const MAX_CODE = 2048;
/** Token and userinfo bodies are a few hundred bytes; read at most this much. */
export const MAX_PROVIDER_BODY = 64 * 1024;
/** Google's access tokens are a few hundred characters. */
const MAX_ACCESS_TOKEN = 4096;
/** An OAuth `?error=` code worth logging (anything else is logged without its value). */
const OAUTH_ERROR_CODE = /^[a-z_]{1,64}$/;

export interface AuthConfig {
  /** The public origin (`https://host`), if configured. */
  publicUrl?: string;
  /** Signs the short-lived state cookie. */
  sessionSecret: string;
  /** Enables the local-only dev provider. */
  devAuth: boolean;
  /** Real OAuth providers. Needs `publicUrl` (their `redirect_uri`); `createGameServer` checks that. */
  providers: readonly ProviderConfig[];
  /** Talks to the providers' token and userinfo endpoints. */
  fetchImpl: typeof fetch;
  /** Trust `X-Forwarded-Proto` (and `X-Forwarded-For`, via `clientIp`). */
  trustProxy: boolean;
  /** The client's address for the per-IP limits. */
  clientIp(req: IncomingMessage): string;
}

/** The short-lived signed `paw_oauth` cookie's payload. */
interface OAuthState {
  state: string;
  verifier: string;
  provider: string;
  guest: string | null;
  exp: number;
}

const randomToken = () => randomBytes(32).toString('base64url');

/** A new raw session id (the cookie value). */
export const newSessionId = randomToken;

/** What the sessions table stores for a raw session id. */
export function hashSessionId(sid: string): string {
  return createHash('sha256').update(sid).digest('hex');
}

/** The well-formed `paw_sid` from a `Cookie` header, or null. */
export function sessionIdFrom(cookieHeader: string | undefined): string | null {
  const sid = parseCookies(cookieHeader)[SESSION_COOKIE];
  return sid !== undefined && TOKEN.test(sid) ? sid : null;
}

export function toAccountSummary(store: Store, a: AccountRow, now: number): AccountSummary {
  const renameAt = a.renamedAt === null ? null : a.renamedAt + RENAME_COOLDOWN_MS;
  return {
    id: a.id,
    nickname: a.nickname,
    look: { coat: a.look.coat, scarf: a.look.scarf },
    rating: a.rating,
    rankedPlayed: a.rankedPlayed,
    rank: rankBadge(a.rating, a.rankedPlayed),
    gold: a.gold,
    providers: store.identitiesOf(a.id),
    renameAvailableAt: renameAt !== null && renameAt > now ? renameAt : null,
  };
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const firstHeader = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.split(',')[0]?.trim();

/** The request itself came over HTTPS (TLS here, or a trusted proxy's `X-Forwarded-Proto` said so). */
export function isHttpsRequest(req: IncomingMessage, trustProxy: boolean): boolean {
  return (
    (req.socket as TLSSocket).encrypted === true ||
    (trustProxy && firstHeader(req.headers['x-forwarded-proto'])?.toLowerCase() === 'https')
  );
}

/** The origin the request was sent to (`http(s)://host`, from its Host header), or null without one. */
export function requestOrigin(req: IncomingMessage, trustProxy: boolean): string | null {
  const host = req.headers.host;
  return host ? `${isHttpsRequest(req, trustProxy) ? 'https' : 'http'}://${host.toLowerCase()}` : null;
}

function respond(res: ServerResponse, status: number, opts: { location?: string; json?: unknown; allow?: string } = {}): void {
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  if (opts.location) headers.Location = opts.location;
  if (opts.allow) headers.Allow = opts.allow;
  if (opts.json === undefined) return void res.writeHead(status, headers).end();
  const body = JSON.stringify(opts.json);
  headers['Content-Type'] = 'application/json; charset=utf-8';
  res.writeHead(status, headers).end(body);
}

const redirect = (res: ServerResponse, location: string) => respond(res, 302, { location });

const s256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

/** A provider round trip failed: its message is logged, the browser gets `auth_error=provider`. */
class ProviderError extends Error {}

/**
 * States that already reached a callback, kept (as sha256) until their cookie expires anyway, so a
 * client that ignores the clearing `Set-Cookie` can't replay its cookie and state with fresh codes.
 */
export class ConsumedStates {
  private readonly expiries = new Map<string, number>();

  /** Records `state` as used until `exp`. False when it was already used. */
  consume(state: string, exp: number): boolean {
    const key = createHash('sha256').update(state).digest('hex');
    if (this.expiries.has(key)) return false;
    this.expiries.set(key, exp);
    return true;
  }

  /** Forgets states whose cookie has expired (the expiry check refuses those by itself). */
  prune(now: number): void {
    for (const [key, exp] of this.expiries) if (exp <= now) this.expiries.delete(key);
  }

  get size(): number {
    return this.expiries.size;
  }
}

export interface AuthRouter {
  /** Handles `/auth` and `/auth/*`. False (having done nothing) for any other path. */
  handle(req: IncomingMessage, res: ServerResponse): boolean;
  /** Drops expired single-use state records. Run from the sweep. */
  prune(now: number): void;
}

/** A provider's JSON body, reading at most `MAX_PROVIDER_BODY` bytes. */
async function readCappedJson(r: Response, what: string): Promise<unknown> {
  if (Number(r.headers.get('content-length')) > MAX_PROVIDER_BODY) {
    await r.body?.cancel().catch(() => {});
    throw new ProviderError(`${what} body is over ${MAX_PROVIDER_BODY} bytes`);
  }
  const chunks: Uint8Array[] = [];
  if (r.body) {
    const reader = r.body.getReader();
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_PROVIDER_BODY) {
          await reader.cancel().catch(() => {});
          throw new ProviderError(`${what} body is over ${MAX_PROVIDER_BODY} bytes`);
        }
        chunks.push(value);
      }
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      throw new ProviderError(`${what} body read failed: ${err instanceof Error ? err.name : 'error'}`);
    }
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ProviderError(`${what} sent a non-JSON body`);
  }
}

/** Reads a small `application/x-www-form-urlencoded` body, or returns the HTTP status to refuse it with. */
async function readForm(req: IncomingMessage): Promise<URLSearchParams | 413 | 415> {
  const type = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  if (type !== undefined && type !== 'application/x-www-form-urlencoded') return 415;
  if (Number(req.headers['content-length'] ?? 0) > MAX_FORM_BYTES) return 413;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_FORM_BYTES) return 413;
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

/**
 * The HTTP handler for `/auth` and `/auth/*`. Its `handle` returns false (and does nothing) for any
 * other path, so the caller can fall through to the static handler.
 */
export function createAuthRouter(ctx: Ctx, cfg: AuthConfig): AuthRouter {
  const { store } = ctx;
  const publicOrigin = cfg.publicUrl ? new URL(cfg.publicUrl).origin : null;
  if (cfg.providers.length > 0 && !publicOrigin) throw new Error('OAuth providers need publicUrl: it builds their redirect_uri');
  const consumed = new ConsumedStates();

  const oauth = new Map(cfg.providers.map((p) => [p.id, p]));
  /** Enabled provider ids: dev with devAuth, then the configured OAuth providers. */
  const providers: string[] = [...(cfg.devAuth ? ['dev'] : []), ...oauth.keys()];

  const requestIsHttps = (req: IncomingMessage) => isHttpsRequest(req, cfg.trustProxy);

  const cookie = (req: IncomingMessage, name: string, value: string, maxAgeMs: number) =>
    serializeCookie(name, value, {
      maxAgeSec: maxAgeMs / 1000,
      httpOnly: true,
      secure: requestIsHttps(req) || !!cfg.publicUrl?.startsWith('https:'),
      sameSite: 'Lax',
      path: '/',
    });

  /**
   * Same-origin or the public origin. `allowAbsent`: no Origin at all (a non-browser client) also
   * passes. Only logout allows that; sign-in start needs a browser form from this site.
   */
  const originAllowed = (req: IncomingMessage, allowAbsent: boolean) => {
    const origin = req.headers.origin;
    if (origin === undefined) return allowAbsent;
    return origin === requestOrigin(req, cfg.trustProxy) || origin === publicOrigin;
  };

  /** Sets the signed state cookie for a sign-in that is starting. */
  const beginSignIn = (req: IncomingMessage, res: ServerResponse, provider: string, guest: string | null): OAuthState => {
    const st: OAuthState = { state: randomToken(), verifier: randomToken(), provider, guest, exp: ctx.now() + STATE_TTL_MS };
    const value = sign(Buffer.from(JSON.stringify(st)).toString('base64url'), cfg.sessionSecret);
    res.appendHeader('Set-Cookie', cookie(req, STATE_COOKIE, value, STATE_TTL_MS));
    return st;
  };

  /** The state cookie, if it is signed, unexpired, for `provider` and matches `state`. */
  const readState = (req: IncomingMessage, provider: string, state: string | null): OAuthState | null => {
    const raw = parseCookies(req.headers.cookie)[STATE_COOKIE];
    const value = raw === undefined ? null : unsign(raw, cfg.sessionSecret);
    if (value === null || state === null) return null;
    let p: Partial<OAuthState>;
    try {
      p = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<OAuthState>;
    } catch {
      return null;
    }
    if (typeof p !== 'object' || p === null) return null;
    if (typeof p.state !== 'string' || typeof p.verifier !== 'string' || typeof p.provider !== 'string') return null;
    if ((p.guest !== null && typeof p.guest !== 'string') || typeof p.exp !== 'number') return null;
    if (p.exp <= ctx.now() || p.provider !== provider || !safeEqual(p.state, state)) return null;
    return p as OAuthState;
  };

  /**
   * The end of every provider's callback, once the provider vouched for `providerUserId`.
   * Always replaces the browser's current session (its row is deleted):
   * - a linked identity signs in to its account → `/`
   * - a new identity with a live guest (not signed in) whose nickname no account holds becomes an
   *   account seeded from that guest, and `onAccountBound` runs → `/?saved=1`
   * - otherwise a pending signup session → `/?signup=1`
   */
  const completeSignIn = (
    provider: string,
    providerUserId: string,
    req: IncomingMessage,
    res: ServerResponse,
    guestToken: string | null,
  ): void => {
    const now = ctx.now();
    const replaceSession = (accountId: string | null, pending: PendingIdentity | null) => {
      const old = sessionIdFrom(req.headers.cookie);
      if (old) store.deleteSession(hashSessionId(old));
      const sid = newSessionId();
      const ttl = accountId ? SESSION_TTL_MS : PENDING_TTL_MS;
      store.createSession(hashSessionId(sid), accountId, pending, now, ttl);
      res.appendHeader('Set-Cookie', cookie(req, SESSION_COOKIE, sid, ttl));
    };

    /** Signs in to the identity's account, if it has one. */
    const signInLinked = (): boolean => {
      const linked = store.findIdentity(provider, providerUserId);
      if (!linked) return false;
      replaceSession(linked, null);
      redirect(res, '/');
      return true;
    };
    if (signInLinked()) return;

    // A signed-in session is no guest: seeding a second account from it would let one token make two.
    const live = guestToken ? ctx.registry.byToken(guestToken) : null;
    const guest = live && live.accountId === undefined ? live : null;
    let account: AccountRow | null = null;
    if (guest && !store.isNicknameTaken(guest.nickname)) {
      try {
        account = store.transaction(() => {
          const a = store.createAccount({ nickname: guest.nickname, look: { coat: guest.look.coat, scarf: guest.look.scarf } }, now);
          store.linkIdentity(provider, providerUserId, a.id);
          return a;
        });
      } catch (err) {
        // Lost a race: the identity got linked (sign in to it) or the nickname got taken (signup step).
        if (err instanceof IdentityTakenError) {
          if (signInLinked()) return;
        } else if (!(err instanceof NicknameTakenError)) {
          throw err;
        }
      }
    }
    if (guest && account) {
      replaceSession(account.id, null);
      for (const fn of ctx.onAccountBound) {
        try {
          fn(guest.id, account);
        } catch (err) {
          console.error('onAccountBound hook failed', err);
        }
      }
      return redirect(res, '/?saved=1');
    }

    replaceSession(null, { provider, userId: providerUserId });
    redirect(res, '/?signup=1');
  };

  /**
   * A POSTed form (`guest`, plus `user` for dev) from this site only: the guest token seeds the new
   * account, so a cross-site page must not be able to choose it (and it stays out of URLs and logs).
   */
  const start = async (req: IncomingMessage, res: ServerResponse, provider: string) => {
    if (!originAllowed(req, false)) return respond(res, 403);
    if (!ctx.helloLimiter.take(`auth:${cfg.clientIp(req)}`, ctx.now())) return respond(res, 429);
    const form = await readForm(req);
    if (typeof form === 'number') return respond(res, form);
    const guestField = form.get('guest');
    const guest = guestField && guestField.length <= MAX_GUEST_TOKEN ? guestField : null;

    const p = oauth.get(provider as ProviderConfig['id']);
    if (!p) {
      // dev: straight back to the callback, with the user id as the code.
      const user = form.get('user');
      if (user === null || !DEV_USER.test(user)) return respond(res, 400);
      const st = beginSignIn(req, res, provider, guest);
      return respond(res, 303, { location: `/auth/dev/callback?${new URLSearchParams({ code: user, state: st.state })}` });
    }
    const st = beginSignIn(req, res, provider, guest);
    const authorize = new URL(p.authorizeUrl);
    const params = {
      response_type: 'code',
      client_id: p.clientId,
      redirect_uri: redirectUri(p),
      scope: p.scope,
      state: st.state,
      code_challenge: s256(st.verifier),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    };
    for (const [k, v] of Object.entries(params)) authorize.searchParams.set(k, v);
    respond(res, 303, { location: authorize.href });
  };

  /** Where the provider sends the browser back to (`publicOrigin` is set whenever a provider is). */
  const redirectUri = (p: ProviderConfig) => `${publicOrigin}/auth/${p.id}/callback`;

  /** `fetchImpl` within the timeout, no redirects, expecting a 2xx JSON answer of bounded size. */
  const fetchJson = async (what: string, url: string, init: RequestInit): Promise<unknown> => {
    let r: Response;
    try {
      r = await cfg.fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
    } catch (err) {
      throw new ProviderError(`${what} request failed: ${err instanceof Error ? err.name : 'error'}`);
    }
    if (!r.ok) {
      await r.body?.cancel().catch(() => {});
      throw new ProviderError(`${what} returned HTTP ${r.status}`);
    }
    return readCappedJson(r, what);
  };

  /** Code → access token (with the PKCE verifier) → userinfo → the provider's user id. */
  const providerUserId = async (p: ProviderConfig, code: string, verifier: string): Promise<string> => {
    const token = await fetchJson('token endpoint', p.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri(p),
        client_id: p.clientId,
        client_secret: p.clientSecret,
        code_verifier: verifier,
      }),
    });
    const t = (typeof token === 'object' && token !== null ? token : {}) as { access_token?: unknown; token_type?: unknown };
    const accessToken = t.access_token;
    if (typeof accessToken !== 'string' || accessToken === '' || accessToken.length > MAX_ACCESS_TOKEN) {
      throw new ProviderError('token response has no usable access_token');
    }
    if (typeof t.token_type !== 'string' || t.token_type.toLowerCase() !== 'bearer') throw new ProviderError('token_type is not Bearer');
    const user = await fetchJson('userinfo endpoint', p.userUrl, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    let id: unknown;
    try {
      id = p.userIdFrom(user);
    } catch {
      throw new ProviderError('userinfo has no valid user id');
    }
    if (typeof id !== 'string' || id === '' || id.length > MAX_PROVIDER_USER_ID) throw new ProviderError('userinfo has no valid user id');
    return id;
  };

  const callback = async (req: IncomingMessage, res: ServerResponse, url: URL, provider: string) => {
    // Single use: whatever happens next, the state cookie goes.
    res.appendHeader('Set-Cookie', cookie(req, STATE_COOKIE, '', 0));
    const st = readState(req, provider, url.searchParams.get('state'));
    // Single use on the server too: a client may ignore the clearing Set-Cookie.
    if (!st || !consumed.consume(st.state, st.exp)) return redirect(res, '/?auth_error=state');
    const code = url.searchParams.get('code');

    const p = oauth.get(provider as ProviderConfig['id']);
    if (!p) {
      // dev: the code is the user id.
      if (code === null || !DEV_USER.test(code)) return redirect(res, '/?auth_error=provider');
      return completeSignIn(provider, code, req, res, st.guest);
    }
    // The user said no at the provider (`access_denied`), or it refused us (worth a log line).
    const error = url.searchParams.get('error');
    if (error !== null) {
      if (error !== 'access_denied') {
        console.warn(`${p.id} sign-in refused by the provider: ${OAUTH_ERROR_CODE.test(error) ? error : '(unprintable error code)'}`);
      }
      return redirect(res, '/?auth_error=cancelled');
    }
    let userId: string;
    try {
      if (!code || code.length > MAX_CODE) throw new ProviderError('callback has no code');
      // Each callback costs a round trip carrying our client secret: limit it like start.
      if (!ctx.helloLimiter.take(`auth:${cfg.clientIp(req)}`, ctx.now())) return redirect(res, '/?auth_error=rate');
      userId = await providerUserId(p, code, st.verifier);
    } catch (err) {
      if (!(err instanceof ProviderError)) throw err;
      console.warn(`${p.id} sign-in failed: ${err.message}`);
      return redirect(res, '/?auth_error=provider');
    }
    completeSignIn(provider, userId, req, res, st.guest);
  };

  /** `/auth/me` and `/auth/logout` share one per-IP bucket (apart from hello resumes, which use their own). */
  const sessionRouteAllowed = (req: IncomingMessage) => ctx.resumeLimiter.take(`auth-session:${cfg.clientIp(req)}`, ctx.now());

  const me = (req: IncomingMessage, res: ServerResponse) => {
    if (!sessionRouteAllowed(req)) return respond(res, 429);
    const now = ctx.now();
    const sid = sessionIdFrom(req.headers.cookie);
    const unauthorized = () => {
      if (parseCookies(req.headers.cookie)[SESSION_COOKIE] !== undefined) {
        res.appendHeader('Set-Cookie', cookie(req, SESSION_COOKIE, '', 0));
      }
      respond(res, 401, { json: { providers } });
    };
    if (!sid) return unauthorized();
    const hash = hashSessionId(sid);
    const session = store.getSession(hash, now);
    const account = session?.accountId ? store.getAccount(session.accountId) : null;
    if (!session || (!account && !session.pending)) {
      if (session) store.deleteSession(hash);
      return unauthorized();
    }
    if (account && session.expiresAt < now + SESSION_TTL_MS - SESSION_SLIDE_MS) {
      // Signed-in sessions slide (once they've lost a day); a pending signup keeps its fixed hour.
      store.touchSession(hash, now, SESSION_TTL_MS);
      res.appendHeader('Set-Cookie', cookie(req, SESSION_COOKIE, sid, SESSION_TTL_MS));
    }
    const body = account
      ? { account: toAccountSummary(store, account, now), providers }
      : { pendingSignup: { provider: session.pending!.provider }, providers };
    respond(res, 200, { json: body });
  };

  const logout = (req: IncomingMessage, res: ServerResponse) => {
    if (!originAllowed(req, true)) return respond(res, 403);
    if (!sessionRouteAllowed(req)) return respond(res, 429);
    const sid = sessionIdFrom(req.headers.cookie);
    if (sid) store.deleteSession(hashSessionId(sid));
    res.appendHeader('Set-Cookie', cookie(req, SESSION_COOKIE, '', 0));
    respond(res, 204);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> => {
    const path = url.pathname;
    const method = req.method ?? 'GET';
    const parts = path.split('/'); // ['', 'auth', provider, action]
    if (parts.length === 4 && (parts[3] === 'start' || parts[3] === 'callback')) {
      const provider = parts[2]!;
      // Disabled or unknown providers (dev without devAuth) don't exist, whatever the method.
      if (!providers.includes(provider)) return respond(res, 404);
      // Start is a same-origin form POST; providers redirect the browser back to the callback with a GET.
      const allow = parts[3] === 'start' ? 'POST' : 'GET';
      if (method !== allow) return respond(res, 405, { allow });
      return parts[3] === 'start' ? start(req, res, provider) : callback(req, res, url, provider);
    }
    if (path === '/auth/logout') return method === 'POST' ? logout(req, res) : respond(res, 405, { allow: 'POST' });
    if (method !== 'GET') return respond(res, 405, { allow: 'GET' });
    if (path === '/auth/me') return me(req, res);
    respond(res, 404);
  };

  const handleRequest = (req: IncomingMessage, res: ServerResponse): boolean => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://x');
    } catch {
      return false;
    }
    if (url.pathname !== '/auth' && !url.pathname.startsWith('/auth/')) return false;
    // Every route, sync or async (the provider round trip), ends here: nothing escapes as a rejection.
    handle(req, res, url).catch((err: unknown) => {
      try {
        console.error('auth route failed', err);
        if (res.headersSent) res.destroy();
        else respond(res, 500);
      } catch {
        res.destroy();
      }
    });
    return true;
  };

  return { handle: handleRequest, prune: (now) => consumed.prune(now) };
}
