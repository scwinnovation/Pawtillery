import { vi } from 'vitest';
import type { AccountSummary } from '@game/shared';

/** What one `/auth/me` answers: a status and JSON body, or a network failure. */
export type MeReply = { status: number; body: unknown } | 'network-error';

export const signedOut = (providers: string[] = ['google']): MeReply => ({ status: 401, body: { providers } });
export const signedIn = (account: AccountSummary, providers: string[] = ['google']): MeReply => ({
  status: 200,
  body: { account, providers },
});
export const pending = (provider = 'google', providers: string[] = ['google']): MeReply => ({
  status: 200,
  body: { pendingSignup: { provider }, providers },
});

export const account = (over: Partial<AccountSummary> = {}): AccountSummary => ({
  id: 'acc-1',
  nickname: 'Mochi',
  look: { coat: 'grey', scarf: 'blue' },
  rating: 1000,
  rankedPlayed: 7,
  rank: { tier: 'alley-cat', unranked: false },
  gold: 120,
  providers: ['google'],
  renameAvailableAt: null,
  ...over,
});

type LogoutReply = number | 'network-error';

/**
 * Stubs the global `fetch` for the auth routes. `/auth/me` answers from `replies` in order (the last
 * one repeats); `/auth/logout` answers `logout` (a function to hold the answer back). Every call is recorded.
 */
export function stubAuthFetch(replies: MeReply[], logout: LogoutReply | (() => Promise<LogoutReply>) = 204) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let i = 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push({ url, init });
    if (url === '/auth/me') {
      const r = replies[Math.min(i++, replies.length - 1)]!;
      if (r === 'network-error') throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
    }
    if (url === '/auth/logout') {
      const logoutStatus = typeof logout === 'function' ? await logout() : logout;
      if (logoutStatus === 'network-error') throw new TypeError('Failed to fetch');
      return new Response(null, { status: logoutStatus });
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

/** Lets pending promise chains (fetch → json → route) settle. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}
