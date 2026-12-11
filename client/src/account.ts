/**
 * The browser side of accounts: `/auth/me`, starting a sign-in, signing out, and the notices the
 * sign-in redirects leave in the query string. The session itself is an httpOnly cookie the
 * server sets; this module never sees it.
 */
import type { AccountSummary } from '@game/shared';

export interface MeResult {
  /** Enabled sign-in providers (`dev` only with GAME_DEV_AUTH). */
  providers: string[];
  /** Signed in. */
  account?: AccountSummary;
  /** A provider vouched for this browser, but the account isn't made yet: the signup step. */
  pendingSignup?: { provider: string };
}

let providers: string[] = [];

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/**
 * Asks the server who this browser is (and slides the 30-day cookie). A 401 is a normal answer
 * (signed out); null means the server couldn't be asked (network down, unexpected reply).
 */
export async function fetchMe(): Promise<MeResult | null> {
  // Unknown until the server answers: offer no sign-in rather than one that can't work.
  providers = [];
  try {
    const res = await fetch('/auth/me', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
    if (res.status !== 200 && res.status !== 401) return null;
    const body = (await res.json()) as Record<string, unknown> | null;
    if (typeof body !== 'object' || body === null || !isStringArray(body.providers)) return null;
    providers = [...body.providers];
    const out: MeResult = { providers: [...body.providers] };
    if (res.status === 200 && typeof body.account === 'object' && body.account !== null) {
      out.account = body.account as AccountSummary;
    } else if (res.status === 200 && typeof body.pendingSignup === 'object' && body.pendingSignup !== null) {
      const provider = (body.pendingSignup as Record<string, unknown>).provider;
      out.pendingSignup = { provider: typeof provider === 'string' ? provider : '' };
    }
    return out;
  } catch {
    return null;
  }
}

/** The providers the last `fetchMe` reported (none if it failed, or before one answered). */
export function enabledProviders(): readonly string[] {
  return providers;
}

/** Where a sign-in form posts. The guest token goes in the form body, never in this URL. */
export function signInUrl(provider: string): string {
  return `/auth/${encodeURIComponent(provider)}/start`;
}

/**
 * Leaves the page for `provider`'s sign-in: a real same-origin form POST (the answer is a redirect
 * to the provider, which a fetch couldn't follow). `guestToken` lets the server save this guest as
 * the new account; `user` is the dev provider's user id.
 */
export function startSignIn(provider: string, guestToken?: string | null, user?: string): void {
  const form = document.createElement('form');
  form.method = 'post';
  form.action = signInUrl(provider);
  form.hidden = true;
  const field = (name: string, value: string) => {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  };
  if (guestToken) field('guest', guestToken);
  if (user !== undefined) field('user', user);
  document.body.appendChild(form);
  // The submission (and its form data) is fixed at submit(): the form isn't needed after it.
  form.submit();
  form.remove();
}

/**
 * Disables the button that started a sign-in until the page leaves, so a second press can't send
 * a second POST. A page restored from the back/forward cache (`pageshow` with `persisted`) gets
 * it back.
 */
export function holdUntilPageLeaves(button: HTMLButtonElement): void {
  button.disabled = true;
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) button.disabled = false;
  }, { once: true });
}

/** Ends the browser's signed-in session (the cookie). False when the server couldn't be reached. */
export async function signOut(): Promise<boolean> {
  try {
    const res = await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' });
    return res.ok;
  } catch {
    return false;
  }
}

const AUTH_ERROR_TEXT: Record<string, string> = {
  cancelled: 'Sign-in cancelled',
  state: 'Sign-in took too long or was interrupted. Please try again.',
  provider: "Sign-in didn't work this time. Please try again.",
  rate: 'Too many sign-in attempts. Wait a moment, then try again.',
};

export interface AuthNotice {
  text: string;
  kind: 'info' | 'error';
}

/** The friendly notice for a sign-in redirect's `?auth_error=`, or null without one. */
export function authErrorNotice(params: URLSearchParams): AuthNotice | null {
  const code = params.get('auth_error');
  if (code === null) return null;
  const text = AUTH_ERROR_TEXT[code] ?? AUTH_ERROR_TEXT.provider!;
  // Backing out at the provider is the player's own choice: no alarm.
  return { text, kind: code === 'cancelled' ? 'info' : 'error' };
}

/** The `?saved=1` notice. */
export const savedNotice = (nickname: string): string => `Progress saved! You're signed in as ${nickname}.`;

/** The query parameters the sign-in redirects add (`/?saved=1`, `/?auth_error=…`, `/?signup=1`). */
export const AUTH_PARAMS = ['saved', 'auth_error', 'signup'] as const;

/** A dev provider user id, as the server accepts it. */
export const DEV_USER = /^[A-Za-z0-9_-]{1,40}$/;
