import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { E2E_MAP, type AccountSummary, type PlayerProfile, type WelcomeMessage } from '@game/shared';
import { createApp } from '../src/app';
import { enabledProviders, fetchMe, startSignIn } from '../src/account';
import { mapChoices } from '../src/screens/room-form';
import { loadToken, saveProfile, saveToken } from '../src/net';
import { account, flush, pending, signedIn, signedOut, stubAuthFetch } from './auth-fetch';
import { FakeSocket } from './fake-socket';

const look = { character: 'avocado' } as const;
const guest: PlayerProfile = { id: 'p1', nickname: 'Mochi', look };
const member = (a: AccountSummary): PlayerProfile => ({ id: 'p1', nickname: a.nickname, look: a.look, accountId: a.id, rank: a.rank });
const welcome = (you: PlayerProfile, resume: WelcomeMessage['resume'] = 'lobby'): WelcomeMessage => ({ token: 'tok-1', you, resume });

/** The hidden sign-in forms `startSignIn` submits (jsdom can't navigate, so `submit` is spied). */
let submitted: HTMLFormElement[] = [];

async function setup(opts: { openProfile?: (id: string) => () => void } = {}) {
  const sock = new FakeSocket();
  const root = document.createElement('div');
  document.body.append(root);
  const ctx = await createApp(root, sock.asSocket());
  if (opts.openProfile) ctx.openProfile = opts.openProfile;
  await flush();
  return { sock, ctx, root };
}

const hellos = (sock: FakeSocket) => sock.sent.filter((s) => s.event === 'hello');
const buttons = (sel = 'body') => [...document.querySelectorAll<HTMLButtonElement>(`${sel} button`)];
const button = (text: string | RegExp, sel = 'body') =>
  buttons(sel).find((b) => (typeof text === 'string' ? b.textContent === text : text.test(b.textContent ?? '')));
const toastText = () => document.getElementById('toast')?.textContent ?? '';
const formFields = (f: HTMLFormElement) => Object.fromEntries(new FormData(f));

beforeEach(() => {
  localStorage.clear();
  document.body.textContent = '';
  history.replaceState(null, '', '/');
  submitted = [];
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
    submitted.push(this);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.textContent = '';
});

describe('account.ts', () => {
  test('fetchMe reads the account, a pending signup or the 401, and remembers the providers', async () => {
    const a = account();
    stubAuthFetch([signedIn(a, ['dev', 'google']), pending('dev', ['dev']), signedOut([]), 'network-error']);
    expect(await fetchMe()).toEqual({ account: a, providers: ['dev', 'google'] });
    expect(enabledProviders()).toEqual(['dev', 'google']);
    expect(await fetchMe()).toEqual({ pendingSignup: { provider: 'dev' }, providers: ['dev'] });
    expect(await fetchMe()).toEqual({ providers: [] });
    expect(enabledProviders()).toEqual([]);
    expect(await fetchMe()).toBeNull();
  });

  test('fetchMe treats an unexpected answer as a failure', async () => {
    stubAuthFetch([{ status: 500, body: {} }, { status: 200, body: { providers: 'google' } }, { status: 429, body: null }]);
    expect(await fetchMe()).toBeNull();
    expect(await fetchMe()).toBeNull();
    expect(await fetchMe()).toBeNull(); // rate-limited: couldn't be asked, like a network failure
  });

  test('startSignIn POSTs a same-origin form with the guest token in its body, never in the URL', () => {
    startSignIn('google', 'guest-tok');
    expect(submitted).toHaveLength(1);
    const form = submitted[0]!;
    expect(form.method).toBe('post');
    expect(form.getAttribute('action')).toBe('/auth/google/start');
    expect(formFields(form)).toEqual({ guest: 'guest-tok' });
    expect(form.hidden).toBe(true);
    expect(form.isConnected).toBe(false); // removed right after submit()

    startSignIn('dev', null, 'alice');
    expect(submitted[1]!.getAttribute('action')).toBe('/auth/dev/start');
    expect(formFields(submitted[1]!)).toEqual({ user: 'alice' });
  });
});

describe('boot', () => {
  test('signed-in boot skips nickname form', async () => {
    const a = account();
    stubAuthFetch([signedIn(a)]);
    saveToken('tok-1');
    const { sock, ctx } = await setup();

    expect(document.querySelector('.nickname-screen')).toBeNull();
    expect(ctx.account).toEqual(a);
    expect(hellos(sock)).toHaveLength(1);
    expect(sock.sent[0]!.payload).toEqual({ nickname: 'Mochi', look: a.look, token: 'tok-1' });

    sock.fire('welcome', welcome(member(a), 'room'));
    sock.sent[0]!.ack(null, { ok: true });
    expect(ctx.router.current).toBe('room');
  });

  test('signed-in boot without a saved token says a fresh hello and lands in the lobby', async () => {
    const a = account();
    stubAuthFetch([signedIn(a)]);
    const { sock, ctx } = await setup();
    expect(sock.sent[0]).toMatchObject({ event: 'hello', payload: { nickname: 'Mochi', look: a.look } });
    expect((sock.sent[0]!.payload as { token?: string }).token).toBeUndefined();
    sock.fire('welcome', welcome(member(a)));
    expect(ctx.router.current).toBe('lobby');
    expect(document.querySelector('.lobby-screen')).not.toBeNull();
  });

  test('a failed signed-in hello falls back to the nickname form with the reason', async () => {
    stubAuthFetch([signedIn(account())]);
    const { sock } = await setup();
    sock.sent[0]!.ack(null, { ok: false, error: 'rate-limited' });
    await flush();
    expect(document.querySelector('.nickname-screen')).not.toBeNull();
    expect(document.querySelector('#nickname-error')!.textContent).toBe('Whoa, slow down a little!');
  });

  test('when /auth/me is unreachable it boots as a Phase 1 guest (auto-resume with the token)', async () => {
    stubAuthFetch(['network-error']);
    saveProfile({ nickname: 'Mochi', look });
    saveToken('tok-1');
    const { sock, ctx } = await setup();
    expect(ctx.router.current).toBe('nickname');
    expect(ctx.account).toBeNull();
    expect(sock.sent[0]!.payload).toEqual({ nickname: 'Mochi', look, token: 'tok-1' });
    // No providers known: no sign-in buttons.
    expect(document.querySelector('.google-btn')).toBeNull();
  });

  test('auth_error notice shown and query stripped', async () => {
    for (const [code, text] of [
      ['cancelled', 'Sign-in cancelled'],
      ['state', /took too long/],
      ['provider', /didn't work/],
      ['rate', /Too many sign-in attempts/],
    ] as const) {
      document.body.textContent = '';
      history.replaceState(null, '', `/?auth_error=${code}`);
      stubAuthFetch([signedOut()]);
      const { ctx } = await setup();
      expect(ctx.router.current).toBe('nickname');
      expect(toastText()).toMatch(text);
      expect(location.search).toBe('');
      expect(location.pathname).toBe('/');
    }
    expect(document.getElementById('toast')!.className).toMatch(/error/);
  });

  test('unrelated params like ?e2e survive boot; only the sign-in ones go', async () => {
    for (const [url, me, left] of [
      ['/?e2e&auth_error=cancelled', signedOut(), '?e2e'],
      ['/?saved=1&e2e', signedIn(account()), '?e2e'],
      ['/?e2e', signedOut(), '?e2e'],
      ['/?signup=1&e2e&x=1#top', pending(), '?e2e&x=1'],
    ] as const) {
      document.body.textContent = '';
      history.replaceState(null, '', url);
      stubAuthFetch([me]);
      await setup();
      expect(location.search).toBe(left);
    }
    expect(location.hash).toBe('#top');
    // The Create Room form reads ?e2e later: the e2e map is still offered.
    history.replaceState(null, '', '/?e2e&auth_error=state');
    stubAuthFetch([signedOut()]);
    await setup();
    expect(mapChoices()).toContain(E2E_MAP.id);
  });

  test('saved=1 says who you are signed in as, and the query goes', async () => {
    history.replaceState(null, '', '/?saved=1');
    stubAuthFetch([signedIn(account({ nickname: 'Radish' }))]);
    await setup();
    expect(toastText()).toBe("Progress saved! You're signed in as Radish.");
    expect(location.search).toBe('');
  });
});

describe('nickname screen sign-in', () => {
  test('Google button only when Google is enabled; Play as guest stays the primary action', async () => {
    stubAuthFetch([signedOut([])]);
    await setup();
    expect(document.querySelector('.google-btn')).toBeNull();
    expect(document.querySelector('.dev-signin')).toBeNull();

    document.body.textContent = '';
    stubAuthFetch([signedOut(['google'])]);
    await setup();
    const google = document.querySelector<HTMLButtonElement>('.google-btn')!;
    expect(google.textContent).toBe('Sign in with Google');
    expect(google.type).toBe('button');
    expect(google.querySelector('svg')).not.toBeNull();
    expect(document.querySelector('.dev-signin')).toBeNull();
    // Play comes first in the form and keeps the big yellow style.
    const play = document.querySelector<HTMLButtonElement>('.nickname-form button[type="submit"]')!;
    expect(play.className).toMatch(/btn-yellow/);
    expect(play.compareDocumentPosition(google) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('Sign in with Google posts the form, carrying the saved guest token', async () => {
    stubAuthFetch([signedOut(['google'])]);
    saveToken('guest-tok');
    saveProfile({ nickname: 'Mochi', look });
    const { sock } = await setup();
    sock.sent[0]!.ack(null, { ok: false, error: 'rate-limited' }); // stay on the form
    await flush();
    const google = document.querySelector<HTMLButtonElement>('.google-btn')!;
    google.click();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]!.getAttribute('action')).toBe('/auth/google/start');
    expect(formFields(submitted[0]!)).toEqual({ guest: 'guest-tok' });

    // No second POST while the page is leaving; back from the bfcache, it works again.
    expect(google.disabled).toBe(true);
    google.click();
    expect(submitted).toHaveLength(1);
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(google.disabled).toBe(false);
  });

  test('a pageshow that is not a bfcache restore leaves the button disabled', async () => {
    stubAuthFetch([signedOut(['google'])]);
    await setup();
    const google = document.querySelector<HTMLButtonElement>('.google-btn')!;
    google.click();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    expect(google.disabled).toBe(true);
  });

  test('the dev sign-in takes a user id from its inline field', async () => {
    stubAuthFetch([signedOut(['dev', 'google'])]);
    await setup();
    const dev = document.querySelector<HTMLElement>('.dev-signin')!;
    const field = dev.querySelector<HTMLInputElement>('input')!;
    const go = dev.querySelector<HTMLButtonElement>('button')!;
    go.click();
    expect(submitted).toHaveLength(0);
    expect(dev.querySelector('.form-error')!.textContent).not.toBe('');

    field.value = 'alice';
    // Enter in the field signs in (and doesn't submit the nickname form around it).
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true });
    field.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(submitted).toHaveLength(1);
    expect(submitted[0]!.getAttribute('action')).toBe('/auth/dev/start');
    expect(formFields(submitted[0]!)).toEqual({ user: 'alice' });
    // Pressed once: neither Enter nor the button sends another.
    expect(go.disabled).toBe(true);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true }));
    go.click();
    expect(submitted).toHaveLength(1);
  });
});

describe('lobby header', () => {
  test('guest header shows Save progress; account header shows gold and badge', async () => {
    // Guest.
    stubAuthFetch([signedOut(['google'])]);
    let { sock } = await setup();
    sock.fire('welcome', welcome(guest));
    const header = () => document.querySelector('.lobby-screen header')!;
    expect(button('Save progress ⭐', '.lobby-screen header')).toBeDefined();
    expect(header().querySelector('.gold')).toBeNull();
    expect(header().querySelector('.rank-badge')).toBeNull();
    expect(button('Sign out', '.lobby-screen header')).toBeUndefined();

    // Signed in.
    document.body.textContent = '';
    const a = account({ gold: 120, rank: { tier: 'sapling', unranked: false } });
    stubAuthFetch([signedIn(a)]);
    ({ sock } = await setup());
    sock.fire('welcome', welcome(member(a)));
    expect(button('Save progress ⭐', '.lobby-screen header')).toBeUndefined();
    expect(header().querySelector('.gold')!.textContent).toBe('🪙 120');
    const badge = header().querySelector('.rank-badge')!;
    expect(badge.querySelector('canvas')!.title).toBe('Sapling');
    expect(badge.querySelector('canvas')!.getAttribute('aria-label')).toBe('Sapling');
    expect(header().textContent).toContain('Mochi');
    expect(button('Sign out', '.lobby-screen header')).toBeDefined();
    // createApp provides the profile hook before the lobby renders.
    expect(button('Profile', '.lobby-screen header')).toBeDefined();

    // account.state re-renders the header.
    sock.fire('account.state', { ...a, gold: 165, rank: { tier: 'seed', unranked: true } });
    expect(header().querySelector('.gold')!.textContent).toBe('🪙 165');
    expect(header().querySelector('.rank-badge canvas')!.getAttribute('aria-label')).toBe('Unranked');
  });

  test('the Profile button opens the hook with the account id', async () => {
    const a = account();
    stubAuthFetch([signedIn(a)]);
    const openProfile = vi.fn(() => () => {});
    const { sock } = await setup({ openProfile });
    sock.fire('welcome', welcome(member(a)));
    button('Profile', '.lobby-screen header')!.click();
    expect(openProfile).toHaveBeenCalledWith('acc-1');
  });

  test('Save progress with Google only goes straight to Google with the guest token', async () => {
    stubAuthFetch([signedOut(['google'])]);
    const { sock } = await setup();
    sock.fire('welcome', welcome(guest));
    const save = button('Save progress ⭐')!;
    save.click();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]!.getAttribute('action')).toBe('/auth/google/start');
    expect(formFields(submitted[0]!)).toEqual({ guest: 'tok-1' });
    expect(save.disabled).toBe(true);
    save.click();
    expect(submitted).toHaveLength(1);
  });

  test('Save progress with dev enabled too offers both, each carrying the guest token', async () => {
    stubAuthFetch([signedOut(['dev', 'google'])]);
    const { sock } = await setup();
    sock.fire('welcome', welcome(guest));
    button('Save progress ⭐')!.click();
    const modal = document.querySelector<HTMLElement>('.modal')!;
    expect(modal).not.toBeNull();
    modal.querySelector<HTMLInputElement>('.dev-signin input')!.value = 'bob';
    modal.querySelector<HTMLButtonElement>('.dev-signin button')!.click();
    expect(formFields(submitted[0]!)).toEqual({ guest: 'tok-1', user: 'bob' });
    modal.querySelector<HTMLButtonElement>('.google-btn')!.click();
    expect(formFields(submitted[1]!)).toEqual({ guest: 'tok-1' });
  });

  test('no providers: no Save progress button', async () => {
    stubAuthFetch([signedOut([])]);
    const { sock } = await setup();
    sock.fire('welcome', welcome(guest));
    expect(button('Save progress ⭐')).toBeUndefined();
  });

  test('Change character for an account picks a new character with account.setLook, keeping the session', async () => {
    const a = account();
    stubAuthFetch([signedIn(a)]);
    const { sock, ctx } = await setup();
    sock.fire('welcome', welcome(member(a)));
    sock.sent.length = 0;
    button('Change character', '.lobby-screen header')!.click();
    const modal = document.querySelector<HTMLElement>('.modal')!;
    expect(modal.querySelector('.modal-title, h2')?.textContent).toBe('Change your character');
    // The account's character is pre-selected.
    expect([...modal.querySelectorAll('button[aria-pressed="true"]')].map((b) => b.getAttribute('data-character'))).toEqual(['avocado']);
    modal.querySelector<HTMLButtonElement>('button[data-character="corn"]')!.click();
    button('Save', '.modal')!.click();
    expect(sock.sent).toHaveLength(1);
    expect(sock.sent[0]).toMatchObject({ event: 'account.setLook', payload: { look: { character: 'corn' } } });
    const next: AccountSummary = { ...a, look: { character: 'corn' } };
    sock.fire('account.state', next);
    sock.sent[0]!.ack(null, { ok: true, value: next });
    await flush();
    expect(document.querySelector('.modal')).toBeNull();
    expect(ctx.account).toEqual(next);
    expect(ctx.me).toMatchObject({ look: next.look, accountId: 'acc-1' });
    expect(ctx.router.current).toBe('lobby');
  });

  test('a refused setLook keeps the picker open and says why', async () => {
    const a = account();
    stubAuthFetch([signedIn(a)]);
    const { sock } = await setup();
    sock.fire('welcome', welcome(member(a)));
    sock.sent.length = 0;
    button('Change character', '.lobby-screen header')!.click();
    button('Save', '.modal')!.click();
    sock.sent[0]!.ack(null, { ok: false, error: 'rate-limited' });
    await flush();
    expect(document.querySelector('.modal .form-error')!.textContent).toBe('Whoa, slow down a little!');
  });
});

describe('sign out', () => {
  test('sign out calls /auth/logout', async () => {
    const a = account();
    const { calls } = stubAuthFetch([signedIn(a)]);
    saveToken('tok-1');
    const { sock, ctx, root } = await setup();
    sock.fire('welcome', welcome(member(a)));
    sock.sent.length = 0;

    button('Sign out', '.lobby-screen header')!.click();
    await flush();
    const logout = calls.find((c) => c.url === '/auth/logout')!;
    expect(logout.init).toMatchObject({ method: 'POST', credentials: 'same-origin' });
    // Then the socket session ends the Change character way.
    expect(sock.sent).toHaveLength(1);
    expect(sock.sent[0]).toMatchObject({ event: 'session.end' });
    sock.sent[0]!.ack(null, { ok: true });
    await flush();

    expect(ctx.account).toBeNull();
    expect(ctx.me).toBeNull();
    expect(loadToken()).toBeNull();
    expect(ctx.router.current).toBe('nickname');
    sock.fire('disconnect', 'io server disconnect');
    expect(document.querySelector<HTMLElement>('.takeover')!.hidden).toBe(true);
    expect(root.hasAttribute('inert')).toBe(false);
    expect(sock.connectCalls).toBe(1);
  });

  test('sign out leaves an empty nickname field and keeps the character', async () => {
    const a = account({ nickname: 'Radish', look: { character: 'corn' } });
    stubAuthFetch([signedIn(a)]);
    const { sock } = await setup();
    sock.fire('welcome', welcome(member(a))); // saves the account's nickname and look
    sock.sent.length = 0;
    button('Sign out', '.lobby-screen header')!.click();
    await flush();
    sock.sent[0]!.ack(null, { ok: true });
    await flush();

    const field = document.querySelector<HTMLInputElement>('#nickname')!;
    expect(field.value).toBe('');
    expect(field.placeholder).toBe('e.g. Mochi');
    expect([...document.querySelectorAll('button[aria-pressed="true"]')].map((b) => b.getAttribute('data-character'))).toEqual(['corn']);
  });

  test('a guest hello refused as nickname-reserved keeps the form, with the error and the field focused', async () => {
    stubAuthFetch([signedOut(['google'])]);
    const { sock } = await setup();
    const field = document.querySelector<HTMLInputElement>('#nickname')!;
    field.value = 'Radish';
    document.querySelector<HTMLButtonElement>('.nickname-screen button[data-character="corn"]')!.click();
    document.querySelector<HTMLButtonElement>('.nickname-form button[type="submit"]')!.focus();
    document.querySelector('form.nickname-card')!.dispatchEvent(new Event('submit', { cancelable: true }));
    sock.sent[0]!.ack(null, { ok: false, error: 'nickname-reserved' });
    await flush();
    expect(document.querySelector('.nickname-screen')).not.toBeNull();
    expect(field.value).toBe('Radish');
    expect(document.querySelector('#nickname-error')!.textContent).toBe('That name belongs to a saved player — try another!');
    expect(document.activeElement).toBe(field);
  });

  test('a server drop while the logout request is out is ours: no takeover overlay', async () => {
    const a = account();
    let answer!: (s: number) => void;
    stubAuthFetch([signedIn(a)], () => new Promise((r) => { answer = r; }));
    const { sock, root } = await setup();
    sock.fire('welcome', welcome(member(a)));
    sock.sent.length = 0;
    button('Sign out', '.lobby-screen header')!.click();
    await flush();
    // The cookie session is gone server-side, which drops the socket before the 204 arrives.
    sock.fire('disconnect', 'io server disconnect');
    expect(document.querySelector<HTMLElement>('.takeover')!.hidden).toBe(true);
    expect(root.hasAttribute('inert')).toBe(false);
    expect(sock.connectCalls).toBe(1);
    answer(204);
    await flush();
    expect(sock.sent[0]).toMatchObject({ event: 'session.end' });
  });

  test('after a failed logout request a server drop is a takeover again', async () => {
    const a = account();
    stubAuthFetch([signedIn(a)], 'network-error');
    const { sock } = await setup();
    sock.fire('welcome', welcome(member(a)));
    button('Sign out', '.lobby-screen header')!.click();
    await flush();
    sock.fire('disconnect', 'io server disconnect');
    expect(document.querySelector<HTMLElement>('.takeover')!.hidden).toBe(false);
  });

  test('a failed logout request keeps you signed in and says so', async () => {
    const a = account();
    stubAuthFetch([signedIn(a)], 'network-error');
    const { sock, ctx } = await setup();
    sock.fire('welcome', welcome(member(a)));
    sock.sent.length = 0;
    button('Sign out', '.lobby-screen header')!.click();
    await flush();
    expect(sock.sent).toHaveLength(0);
    expect(ctx.router.current).toBe('lobby');
    expect(ctx.account).toEqual(a);
    expect(toastText()).toMatch(/Couldn't sign out/);
  });

  test('if session.end fails after logout, it still signs out: a fresh socket without the cookie', async () => {
    const a = account();
    stubAuthFetch([signedIn(a)]);
    saveToken('tok-1');
    const { sock, ctx } = await setup();
    sock.fire('welcome', welcome(member(a)));
    sock.sent.length = 0;
    button('Sign out', '.lobby-screen header')!.click();
    await flush();
    sock.sent[0]!.ack(null, { ok: false, error: 'rate-limited' });
    await flush();
    expect(sock.disconnectCalls).toBe(1);
    expect(sock.connectCalls).toBe(1);
    expect(ctx.router.current).toBe('nickname');
    expect(ctx.account).toBeNull();
    expect(loadToken()).toBeNull();
  });
});
