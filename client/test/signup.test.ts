import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AccountSummary, PlayerProfile, WelcomeMessage } from '@game/shared';
import { createApp } from '../src/app';
import { loadToken, saveProfile, saveToken } from '../src/net';
import { account, flush, pending, signedIn, signedOut, stubAuthFetch } from './auth-fetch';
import { FakeSocket } from './fake-socket';

const guestLook = { character: 'mushroom' } as const;
const guest = (nickname: string): PlayerProfile => ({ id: 'p1', nickname, look: guestLook });
const welcome = (you: PlayerProfile, resume: WelcomeMessage['resume'] = 'lobby'): WelcomeMessage => ({ token: 'tok-9', you, resume });

async function setup() {
  const sock = new FakeSocket();
  const root = document.createElement('div');
  document.body.append(root);
  const ctx = await createApp(root, sock.asSocket());
  await flush();
  return { sock, ctx, root };
}

const nameInput = () => document.querySelector<HTMLInputElement>('.signup-screen input#signup-nickname')!;
const submit = () => document.querySelector('form.signup-card')!.dispatchEvent(new Event('submit', { cancelable: true }));
const formError = () => document.querySelector('.signup-screen .form-error')!.textContent;
const saveButton = () => document.querySelector<HTMLButtonElement>('.signup-screen button[type="submit"]')!;
const pressed = () =>
  [...document.querySelectorAll('.signup-screen button[aria-pressed="true"]')].map((b) => b.getAttribute('data-character'));
const pick = (id: string) => document.querySelector<HTMLButtonElement>(`.signup-screen button[data-character="${id}"]`)!.click();

beforeEach(() => {
  localStorage.clear();
  document.body.textContent = '';
  history.replaceState(null, '', '/');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.textContent = '';
});

describe('signup step', () => {
  test('pending signup shows signup step and calls finishSignup', async () => {
    history.replaceState(null, '', '/?signup=1');
    saveProfile({ nickname: 'Basil', look: guestLook });
    const made: AccountSummary = account({ nickname: 'Radish', look: { character: 'avocado' }, gold: 0 });
    const { calls } = stubAuthFetch([pending('google'), signedIn(made)]);
    const { sock, ctx } = await setup();

    // The signup step, prefilled from the saved guest profile, and no automatic hello.
    expect(ctx.router.current).toBe('signup');
    expect(location.search).toBe('');
    expect(document.querySelector('#nickname')).toBeNull(); // not the guest form
    expect(nameInput().value).toBe('Basil');
    expect(pressed()).toEqual(['mushroom']);
    expect(document.querySelector('.signup-screen')!.textContent).toMatch(/Google/);
    expect(sock.sent).toHaveLength(0);

    nameInput().value = 'Radish';
    pick('avocado');
    submit();
    // A guest session first (finishSignup needs one), with the chosen name and look.
    expect(sock.sent[0]).toMatchObject({ event: 'hello', payload: { nickname: 'Radish', look: made.look } });
    sock.fire('welcome', welcome(guest('Radish')));
    expect(ctx.router.current).toBe('signup'); // the welcome doesn't route mid-signup
    sock.sent[0]!.ack(null, { ok: true });
    await flush();

    expect(sock.sent[1]).toMatchObject({ event: 'account.finishSignup', payload: { nickname: 'Radish', look: made.look } });
    sock.fire('account.state', made);
    sock.sent[1]!.ack(null, { ok: true, value: made });
    await flush();

    // /auth/me once more, for the 30-day cookie; then the lobby.
    expect(calls.filter((c) => c.url === '/auth/me')).toHaveLength(2);
    expect(ctx.account).toEqual(made);
    expect(ctx.me).toMatchObject({ nickname: 'Radish', accountId: made.id });
    expect(ctx.router.current).toBe('lobby');
    expect(document.querySelector('.lobby-screen .gold')!.textContent).toBe('🪙 0');
  });

  test('with no saved character, Save stays disabled with "Pick your character" until one is picked', async () => {
    stubAuthFetch([pending('google')]);
    const { sock } = await setup();
    expect(pressed()).toEqual([]);
    nameInput().value = 'Radish';
    expect(saveButton().disabled).toBe(true);
    const hint = document.querySelector<HTMLElement>('.signup-screen .pick-hint')!;
    expect(hint.textContent).toBe('Pick your character');
    expect(hint.hidden).toBe(false);
    expect(saveButton().getAttribute('aria-describedby')).toBe(hint.id);
    expect(nameInput().getAttribute('aria-describedby')!.split(' ')).toEqual(['signup-error', hint.id]);
    expect(saveButton().textContent).toBe('Save my character!');
    submit(); // Enter in the name field
    expect(sock.sent).toHaveLength(0);
    pick('tomato');
    expect(saveButton().disabled).toBe(false);
    expect(hint.hidden).toBe(true);
    expect(saveButton().hasAttribute('aria-describedby')).toBe(false);
    expect(nameInput().getAttribute('aria-describedby')).toBe('signup-error');
    submit();
    expect(sock.sent[0]).toMatchObject({ event: 'hello', payload: { nickname: 'Radish', look: { character: 'tomato' } } });
  });

  test('the cookie renewal after signup is retried once, then on each reconnect until it answers', async () => {
    const made = account({ nickname: 'Radish' });
    const { calls } = stubAuthFetch([pending('google'), 'network-error', 'network-error', 'network-error', signedIn(made)]);
    const { sock, ctx } = await setup();
    const meCalls = () => calls.filter((c) => c.url === '/auth/me').length;
    nameInput().value = 'Radish';
    pick('corn');
    submit();
    sock.fire('welcome', welcome(guest('Radish')));
    sock.sent[0]!.ack(null, { ok: true });
    await flush();
    sock.sent[1]!.ack(null, { ok: true, value: made });
    await flush();
    expect(meCalls()).toBe(3); // boot, then the renewal and its one retry
    expect(ctx.router.current).toBe('lobby'); // signed in regardless

    sock.fire('connect'); // still unreachable
    await flush();
    expect(meCalls()).toBe(4);
    sock.fire('connect'); // answers: renewed
    await flush();
    expect(meCalls()).toBe(5);
    sock.fire('connect'); // nothing left to renew
    await flush();
    expect(meCalls()).toBe(5);
  });

  test('a rate-limited renewal (429) counts as unanswered: retried, then on reconnect', async () => {
    const made = account({ nickname: 'Radish' });
    const limited = { status: 429, body: null };
    const { calls } = stubAuthFetch([pending('google'), limited, limited, signedIn(made)]);
    const { sock, ctx } = await setup();
    const meCalls = () => calls.filter((c) => c.url === '/auth/me').length;
    nameInput().value = 'Radish';
    pick('corn');
    submit();
    sock.sent[0]!.ack(null, { ok: true });
    await flush();
    sock.sent[1]!.ack(null, { ok: true, value: made });
    await flush();
    expect(meCalls()).toBe(3);
    expect(ctx.router.current).toBe('lobby');
    sock.fire('connect');
    await flush();
    expect(meCalls()).toBe(4); // answered: renewed
    sock.fire('connect');
    await flush();
    expect(meCalls()).toBe(4);
  });

  test('a renewal that answers first time is not repeated on reconnect', async () => {
    const made = account({ nickname: 'Radish' });
    const { calls } = stubAuthFetch([pending('google'), signedIn(made)]);
    const { sock } = await setup();
    nameInput().value = 'Radish';
    pick('corn');
    submit();
    sock.sent[0]!.ack(null, { ok: true });
    await flush();
    sock.sent[1]!.ack(null, { ok: true, value: made });
    await flush();
    sock.fire('connect');
    await flush();
    expect(calls.filter((c) => c.url === '/auth/me')).toHaveLength(2);
  });

  test('a saved guest token resumes that guest first; a refused name stays on the step, and a retry skips hello', async () => {
    saveProfile({ nickname: 'Basil', look: guestLook });
    saveToken('tok-old');
    stubAuthFetch([pending('google'), signedIn(account({ nickname: 'Tabitha' }))]);
    const { sock, ctx } = await setup();
    expect(ctx.router.current).toBe('signup');
    submit();
    expect(sock.sent[0]).toMatchObject({ event: 'hello', payload: { nickname: 'Basil', look: guestLook, token: 'tok-old' } });
    sock.fire('welcome', welcome(guest('Basil'), 'room'));
    sock.sent[0]!.ack(null, { ok: true });
    await flush();
    expect(sock.sent[1]).toMatchObject({ event: 'account.finishSignup', payload: { nickname: 'Basil' } });
    sock.sent[1]!.ack(null, { ok: false, error: 'nickname-reserved' });
    await flush();
    expect(ctx.router.current).toBe('signup');
    expect(formError()).toBe('That name belongs to a saved player — try another!');
    expect(document.querySelector<HTMLButtonElement>('.signup-screen button[type="submit"]')!.disabled).toBe(false);

    nameInput().value = 'Tabitha';
    submit();
    expect(sock.sent[2]).toMatchObject({ event: 'account.finishSignup', payload: { nickname: 'Tabitha' } });
    // room.state arrived after the resume.
    sock.fire('room.state', {
      id: 'r1', name: 'Den', teamSize: 1, mapId: 'random', hostId: 'p1', status: 'waiting', mode: 'teamDeathmatch', ranked: false,
      members: [{ playerId: 'p1', nickname: 'Basil', look: guestLook, team: 'A', vehicle: 'crate-tank', items: [], ready: false, connected: true }],
    });
    expect(ctx.router.current).toBe('signup');
    sock.sent[2]!.ack(null, { ok: true, value: account({ nickname: 'Tabitha' }) });
    await flush();
    expect(ctx.router.current).toBe('room');
  });

  test('a dead saved token falls back to a fresh guest hello', async () => {
    saveToken('tok-dead');
    stubAuthFetch([pending('google')]);
    const { sock } = await setup();
    nameInput().value = 'Radish';
    pick('corn');
    submit();
    sock.sent[0]!.ack(null, { ok: false, error: 'session-expired' });
    await flush();
    expect(loadToken()).toBeNull();
    expect(sock.sent[1]).toMatchObject({ event: 'hello', payload: { nickname: 'Radish' } });
    expect((sock.sent[1]!.payload as { token?: string }).token).toBeUndefined();
  });

  test('a refused guest hello shows the reason and sends no finishSignup', async () => {
    stubAuthFetch([pending('google')]);
    const { sock } = await setup();
    nameInput().value = 'Radish';
    pick('corn');
    submit();
    sock.sent[0]!.ack(null, { ok: false, error: 'nickname-reserved' });
    await flush();
    expect(formError()).toBe('That name belongs to a saved player — try another!');
    expect(sock.sent).toHaveLength(1);
  });

  test('an invalid name is refused locally', async () => {
    stubAuthFetch([pending('google')]);
    const { sock } = await setup();
    nameInput().value = 'x';
    pick('corn');
    submit();
    expect(sock.sent).toHaveLength(0);
    expect(formError()).toBe('Names are 3–16 letters, digits, _ or -.');
  });

  test('an expired pending signup says to sign in again', async () => {
    stubAuthFetch([pending('google')]);
    const { sock } = await setup();
    nameInput().value = 'Radish';
    pick('corn');
    submit();
    sock.sent[0]!.ack(null, { ok: true });
    await flush();
    sock.sent[1]!.ack(null, { ok: false, error: 'not-signed-in' });
    await flush();
    expect(formError()).toMatch(/sign in again/i);
  });

  test('?signup=1 with /auth/me unreachable still shows the step; with a 401 it does not', async () => {
    history.replaceState(null, '', '/?signup=1');
    stubAuthFetch(['network-error']);
    let { ctx } = await setup();
    expect(ctx.router.current).toBe('signup');

    document.body.textContent = '';
    history.replaceState(null, '', '/?signup=1');
    stubAuthFetch([signedOut()]);
    ({ ctx } = await setup());
    expect(ctx.router.current).toBe('nickname');
  });

  test('"Not now" drops the pending sign-in and plays as a guest', async () => {
    const { calls } = stubAuthFetch([pending('google')]);
    const { sock, ctx } = await setup();
    [...document.querySelectorAll<HTMLButtonElement>('.signup-screen button')].find((b) => b.textContent === 'Not now')!.click();
    await flush();
    expect(calls.find((c) => c.url === '/auth/logout')?.init).toMatchObject({ method: 'POST' });
    // A fresh socket, without the pending cookie.
    expect(sock.disconnectCalls).toBe(1);
    expect(sock.connectCalls).toBe(1);
    expect(ctx.router.current).toBe('nickname');
  });
});
