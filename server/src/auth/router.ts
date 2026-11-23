import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { TLSSocket } from 'node:tls';
import { rankBadge, RENAME_COOLDOWN_MS, type AccountSummary } from '@paw/shared';
import type { Ctx } from '../app';
import type { AccountRow, PendingIdentity, Store } from '../db/store';
import { parseCookies, serializeCookie, sign, unsign } from './cookies';

export const SESSION_COOKIE = 'paw_sid';
export const STATE_COOKIE = 'paw_oauth';
/** Sliding: every `/auth/me` pushes the expiry out again. */
export const SESSION_TTL_MS = 30 * 86_400_000;
export const STATE_TTL_MS = 10 * 60_000;

/** A dev provider user id (`?user=`, then the callback's `code`). */
const DEV_USER = /^[A-Za-z0-9_-]{1,40}$/;
/** 32 random bytes in base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** Registry tokens are UUIDs; anything much longer is not one. */
const MAX_GUEST_TOKEN = 128;

export interface AuthConfig {
  /** The public origin (`https://host`), if configured. */
  publicUrl?: string;
  /** Signs the short-lived state cookie. */
  sessionSecret: string;
  /** Enables the local-only dev provider. */
  devAuth: boolean;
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

/**
 * The HTTP handler for `/auth` and `/auth/*`. Returns false (and does nothing) for any other path,
 * so the caller can fall through to the static handler.
 */
export function createAuthRouter(ctx: Ctx, cfg: AuthConfig): (req: IncomingMessage, res: ServerResponse) => boolean {
  const { store } = ctx;
  const publicOrigin = cfg.publicUrl ? new URL(cfg.publicUrl).origin : null;

  /** Enabled provider ids. Task 4 adds google when it is configured. */
  const providers = (): string[] => (cfg.devAuth ? ['dev'] : []);

  /** The request itself came over HTTPS (TLS here, or a trusted proxy said so). */
  const requestIsHttps = (req: IncomingMessage) =>
    (req.socket as TLSSocket).encrypted === true ||
    (cfg.trustProxy && firstHeader(req.headers['x-forwarded-proto'])?.toLowerCase() === 'https');

  const cookie = (req: IncomingMessage, name: string, value: string, maxAgeMs: number) =>
    serializeCookie(name, value, {
      maxAgeSec: maxAgeMs / 1000,
      httpOnly: true,
      secure: requestIsHttps(req) || !!cfg.publicUrl?.startsWith('https:'),
      sameSite: 'Lax',
      path: '/',
    });

  /** Same-origin, the public origin, or no Origin at all (a non-browser client). */
  const originAllowed = (req: IncomingMessage) => {
    const origin = req.headers.origin;
    if (origin === undefined) return true;
    const own = req.headers.host ? `${requestIsHttps(req) ? 'https' : 'http'}://${req.headers.host.toLowerCase()}` : null;
    return origin === own || origin === publicOrigin;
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
   * - a new identity with a live guest whose nickname no account holds becomes an account
   *   seeded from that guest, and `onAccountBound` runs → `/?saved=1`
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
      store.createSession(hashSessionId(sid), accountId, pending, now, SESSION_TTL_MS);
      res.appendHeader('Set-Cookie', cookie(req, SESSION_COOKIE, sid, SESSION_TTL_MS));
    };

    const linked = store.findIdentity(provider, providerUserId);
    if (linked) {
      replaceSession(linked, null);
      return redirect(res, '/');
    }

    const guest = guestToken ? ctx.registry.byToken(guestToken) : null;
    if (guest && !store.isNicknameTaken(guest.nickname)) {
      const account = store.transaction(() => {
        const a = store.createAccount({ nickname: guest.nickname, look: { coat: guest.look.coat, scarf: guest.look.scarf } }, now);
        store.linkIdentity(provider, providerUserId, a.id);
        return a;
      });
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

  const start = (req: IncomingMessage, res: ServerResponse, url: URL, provider: string) => {
    if (!ctx.helloLimiter.take(`auth:${cfg.clientIp(req)}`, ctx.now())) return respond(res, 429);
    const guestParam = url.searchParams.get('guest');
    const guest = guestParam && guestParam.length <= MAX_GUEST_TOKEN ? guestParam : null;
    // provider === 'dev' (Task 4 adds the real providers' authorize redirect).
    const user = url.searchParams.get('user');
    if (user === null || !DEV_USER.test(user)) return respond(res, 400);
    const st = beginSignIn(req, res, provider, guest);
    redirect(res, `/auth/dev/callback?${new URLSearchParams({ code: user, state: st.state })}`);
  };

  const callback = (req: IncomingMessage, res: ServerResponse, url: URL, provider: string) => {
    // Single use: whatever happens next, the state cookie goes.
    res.appendHeader('Set-Cookie', cookie(req, STATE_COOKIE, '', 0));
    const st = readState(req, provider, url.searchParams.get('state'));
    if (!st) return redirect(res, '/?auth_error=state');
    // provider === 'dev': the code is the user id.
    const code = url.searchParams.get('code');
    if (code === null || !DEV_USER.test(code)) return redirect(res, '/?auth_error=provider');
    completeSignIn(provider, code, req, res, st.guest);
  };

  const me = (req: IncomingMessage, res: ServerResponse) => {
    const now = ctx.now();
    const sid = sessionIdFrom(req.headers.cookie);
    const unauthorized = () => {
      if (parseCookies(req.headers.cookie)[SESSION_COOKIE] !== undefined) {
        res.appendHeader('Set-Cookie', cookie(req, SESSION_COOKIE, '', 0));
      }
      respond(res, 401, { json: { providers: providers() } });
    };
    if (!sid) return unauthorized();
    const hash = hashSessionId(sid);
    const session = store.getSession(hash, now);
    const account = session?.accountId ? store.getAccount(session.accountId) : null;
    if (!session || (!account && !session.pending)) {
      if (session) store.deleteSession(hash);
      return unauthorized();
    }
    store.touchSession(hash, now, SESSION_TTL_MS);
    res.appendHeader('Set-Cookie', cookie(req, SESSION_COOKIE, sid, SESSION_TTL_MS));
    const body = account
      ? { account: toAccountSummary(store, account, now), providers: providers() }
      : { pendingSignup: { provider: session.pending!.provider }, providers: providers() };
    respond(res, 200, { json: body });
  };

  const logout = (req: IncomingMessage, res: ServerResponse) => {
    if (!originAllowed(req)) return respond(res, 403);
    const sid = sessionIdFrom(req.headers.cookie);
    if (sid) store.deleteSession(hashSessionId(sid));
    res.appendHeader('Set-Cookie', cookie(req, SESSION_COOKIE, '', 0));
    respond(res, 204);
  };

  const handle = (req: IncomingMessage, res: ServerResponse, url: URL) => {
    const path = url.pathname;
    const method = req.method ?? 'GET';
    const parts = path.split('/'); // ['', 'auth', provider, action]
    if (parts.length === 4 && (parts[3] === 'start' || parts[3] === 'callback')) {
      const provider = parts[2]!;
      // Disabled or unknown providers (dev without devAuth) don't exist, whatever the method.
      if (!providers().includes(provider)) return respond(res, 404);
      if (method !== 'GET') return respond(res, 405, { allow: 'GET' });
      return parts[3] === 'start' ? start(req, res, url, provider) : callback(req, res, url, provider);
    }
    if (path === '/auth/logout') return method === 'POST' ? logout(req, res) : respond(res, 405, { allow: 'POST' });
    if (method !== 'GET') return respond(res, 405, { allow: 'GET' });
    if (path === '/auth/me') return me(req, res);
    respond(res, 404);
  };

  return (req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://x');
    } catch {
      return false;
    }
    if (url.pathname !== '/auth' && !url.pathname.startsWith('/auth/')) return false;
    try {
      handle(req, res, url);
    } catch (err) {
      console.error('auth route failed', err);
      if (res.headersSent) res.destroy();
      else respond(res, 500);
    }
    return true;
  };
}
