import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Look, PlayerProfile, WelcomeMessage } from '@game/shared';
import { createApp } from '../src/app';
import { loadToken, saveProfile, saveToken } from '../src/net';
import { signedOut, stubAuthFetch } from './auth-fetch';
import { FakeSocket } from './fake-socket';

/**
 * The returning-player flows on the real nickname and lobby screens: an expired session and
 * "Change character" both land on a nickname form prefilled with the saved name and character.
 */

const look: Look = { character: 'avocado' };
const you: PlayerProfile = { id: 'p1', nickname: 'Mochi', look };
const welcome: WelcomeMessage = { token: 'tok-1', you, resume: 'lobby' };
const EXPIRED_TEXT = 'Welcome back! Pick your character and jump in.';

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

async function setup() {
  const sock = new FakeSocket();
  const root = document.createElement('div');
  document.body.append(root);
  const ctx = await createApp(root, sock.asSocket());
  return { sock, ctx, root };
}

const nicknameInput = () => document.querySelector<HTMLInputElement>('#nickname')!;
const formError = () => document.querySelector('#nickname-error')!.textContent;
const pressed = () =>
  [...document.querySelectorAll('.nickname-screen button[aria-pressed="true"]')].map((b) => b.getAttribute('data-character'));
const submitForm = () => document.querySelector('form.nickname-card')!.dispatchEvent(new Event('submit', { cancelable: true }));
const hellos = (sock: FakeSocket) => sock.sent.filter((s) => s.event === 'hello');

/** Expects the nickname form, prefilled, with nothing sent since `sentBefore`. */
function expectPrefilledForm(sock: FakeSocket, sentBefore: number) {
  expect(document.querySelector('.nickname-screen')).not.toBeNull();
  expect(nicknameInput().value).toBe('Mochi');
  expect(pressed()).toEqual(['avocado']);
  expect(document.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
  expect(sock.sent).toHaveLength(sentBefore);
}

beforeEach(() => {
  // A guest browser: /auth/me says signed out, with no providers (Phase 1's boot).
  stubAuthFetch([signedOut([])]);
  localStorage.clear();
  document.body.textContent = '';
});

afterEach(() => {
  document.body.textContent = '';
});

describe('session-expired', () => {
  test('on the automatic resume: forgets the token and shows the prefilled form, without auto-sending', async () => {
    saveProfile({ nickname: 'Mochi', look });
    saveToken('old-token');
    const { sock } = await setup();
    expect(hellos(sock)).toHaveLength(1);
    expect(sock.sent[0]!.payload).toMatchObject({ nickname: 'Mochi', token: 'old-token' });
    sock.sent[0]!.ack(null, { ok: false, error: 'session-expired' });
    await flush();

    expect(loadToken()).toBeNull();
    expect(formError()).toBe(EXPIRED_TEXT);
    expectPrefilledForm(sock, 1);

    // Play starts a fresh session: no token.
    submitForm();
    expect(hellos(sock)).toHaveLength(2);
    expect(sock.sent[1]!.payload).toEqual({ nickname: 'Mochi', look });
  });

  test('on a reconnect: forgets the token and goes back to the prefilled form', async () => {
    saveProfile({ nickname: 'Mochi', look });
    const { sock, ctx } = await setup();
    sock.fire('welcome', welcome);
    expect(document.querySelector('.lobby-screen')).not.toBeNull();
    sock.fire('disconnect', 'transport close');
    sock.fire('connect');
    expect(hellos(sock)).toHaveLength(1);
    expect(sock.sent[0]!.payload).toMatchObject({ token: 'tok-1' });
    sock.sent[0]!.ack(null, { ok: false, error: 'session-expired' });
    await flush();

    expect(ctx.me).toBeNull();
    expect(loadToken()).toBeNull();
    expect(formError()).toBe(EXPIRED_TEXT);
    expectPrefilledForm(sock, 1);
  });
});

describe('Change character', () => {
  test('ends the session, forgets the token and reconnects to a prefilled form, with no takeover overlay', async () => {
    const { sock, ctx, root } = await setup();
    sock.fire('welcome', welcome);
    expect(loadToken()).toBe('tok-1');
    const button = [...document.querySelectorAll<HTMLButtonElement>('.lobby-screen header button')]
      .find((b) => b.textContent === 'Change character')!;
    expect(button).toBeDefined();

    button.click();
    expect(sock.sent).toHaveLength(1);
    expect(sock.sent[0]).toMatchObject({ event: 'session.end', payload: {} });
    sock.sent[0]!.ack(null, { ok: true });
    await flush();

    expect(ctx.me).toBeNull();
    expect(loadToken()).toBeNull();
    expect(formError()).toBe('');
    expectPrefilledForm(sock, 1);

    // The server drops the socket: expected here, so no overlay, and a fresh connection.
    sock.fire('disconnect', 'io server disconnect');
    const overlay = document.querySelector<HTMLElement>('.takeover')!;
    expect(overlay.hidden).toBe(true);
    expect(root.hasAttribute('inert')).toBe(false);
    expect(document.querySelector<HTMLElement>('.net-banner')!.hidden).toBe(true);
    expect(sock.connectCalls).toBe(1);
    sock.fire('connect');
    expect(sock.sent).toHaveLength(1); // no automatic hello

    // A new character, then Play: a fresh session without a token.
    document.querySelector<HTMLButtonElement>('.nickname-screen button[data-character="mushroom"]')!.click();
    expect(pressed()).toEqual(['mushroom']);
    submitForm();
    expect(sock.sent[1]).toMatchObject({ event: 'hello', payload: { nickname: 'Mochi', look: { character: 'mushroom' } } });
    expect((sock.sent[1]!.payload as { token?: string }).token).toBeUndefined();

    // A later takeover still shows the overlay.
    sock.fire('disconnect', 'io server disconnect');
    expect(overlay.hidden).toBe(false);
  });

  test('a failed session.end stays in the lobby and says why', async () => {
    const { sock, ctx } = await setup();
    sock.fire('welcome', welcome);
    [...document.querySelectorAll<HTMLButtonElement>('.lobby-screen header button')]
      .find((b) => b.textContent === 'Change character')!.click();
    sock.sent[0]!.ack(null, { ok: false, error: 'rate-limited' });
    await flush();
    expect(document.querySelector('.lobby-screen')).not.toBeNull();
    expect(ctx.me).toEqual(you);
    expect(loadToken()).toBe('tok-1');
    expect(document.getElementById('toast')!.textContent).toBe('Whoa, slow down a little!');
  });
});
