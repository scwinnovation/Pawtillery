import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AccountSummary, LobbyStateMessage, MatchRewardsMessage, PlayerProfile, RoomSummary, WelcomeMessage } from '@game/shared';
import { createApp } from '../src/app';
import { loadProfile, loadToken, saveProfile, saveToken } from '../src/net';
import { account, flush, signedIn, signedOut, stubAuthFetch } from './auth-fetch';
import { FakeSocket } from './fake-socket';

const look = { coat: 'grey', scarf: 'blue' } as const;
const guest: PlayerProfile = { id: 'p1', nickname: 'Mochi', look };
const member = (a: AccountSummary): PlayerProfile => ({ id: 'p1', nickname: a.nickname, look: a.look, accountId: a.id, rank: a.rank });
const welcome = (you: PlayerProfile): WelcomeMessage => ({ token: 'tok-1', you, resume: 'lobby' });
const summary = (over: Partial<RoomSummary> = {}): RoomSummary => ({
  id: 'r1', name: 'Den', teamSize: 1, mapId: 'random', players: 1, max: 2, status: 'waiting', locked: false, ranked: false, ...over,
});
const lobby = (rooms: RoomSummary[]): LobbyStateMessage => ({ rooms, online: 3 });

async function boot(as: 'guest' | AccountSummary) {
  stubAuthFetch([as === 'guest' ? signedOut(['google']) : signedIn(as)]);
  const sock = new FakeSocket();
  const root = document.createElement('div');
  document.body.append(root);
  const ctx = await createApp(root, sock.asSocket());
  await flush();
  sock.fire('welcome', welcome(as === 'guest' ? guest : member(as)));
  sock.sent.length = 0;
  return { sock, ctx, root };
}

const buttons = (sel = 'body') => [...document.querySelectorAll<HTMLButtonElement>(`${sel} button`)];
const button = (text: string | RegExp, sel = 'body') =>
  buttons(sel).find((b) => (typeof text === 'string' ? b.textContent === text : text.test(b.textContent ?? '')));
const toastText = () => document.getElementById('toast')?.textContent ?? '';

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

describe('lobby: ranked rooms', () => {
  test('ranked rooms carry a 🏆 marker', async () => {
    const { sock } = await boot(account());
    sock.fire('lobby.state', lobby([summary({ id: 'r1', name: 'Casual' }), summary({ id: 'r2', name: 'Arena', ranked: true })]));
    const rows = [...document.querySelectorAll<HTMLTableRowElement>('.room-table tbody tr')];
    expect(rows[0]!.querySelector('.ranked-mark')).toBeNull();
    expect(rows[1]!.querySelector('.ranked-mark')!.textContent).toBe('🏆');
    expect(rows[1]!.querySelector('.ranked-mark')!.getAttribute('aria-label')).toBe('Ranked');
  });

  test("a guest joining a ranked room hears it's for signed-in players", async () => {
    const { sock } = await boot('guest');
    sock.fire('lobby.state', lobby([summary({ ranked: true })]));
    button('Join', '.room-table')!.click();
    expect(sock.sent[0]).toMatchObject({ event: 'room.join', payload: { id: 'r1' } });
    sock.sent[0]!.ack(null, { ok: false, error: 'ranked-requires-account' });
    await flush();
    expect(toastText()).toMatch(/Ranked rooms are for signed-in players/);
  });

  test('Create Room: a guest sees Ranked disabled, with why', async () => {
    await boot('guest');
    button(/Create Room/)!.click();
    const toggle = document.querySelector<HTMLInputElement>('.modal #room-ranked')!;
    expect(toggle.disabled).toBe(true);
    expect(document.querySelector('.modal .ranked-note')!.textContent).toBe('Sign in with Google to play ranked');
  });

  test('Create Room: signed in, Ranked can be turned on and is sent', async () => {
    const { sock } = await boot(account());
    button(/Create Room/)!.click();
    const toggle = document.querySelector<HTMLInputElement>('.modal #room-ranked')!;
    expect(toggle.disabled).toBe(false);
    toggle.click();
    document.querySelector('.modal form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(sock.sent[0]).toMatchObject({ event: 'room.create', payload: { ranked: true } });
  });

  test('Create Room left casual sends no ranked flag', async () => {
    const { sock } = await boot(account());
    button(/Create Room/)!.click();
    document.querySelector('.modal form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(sock.sent[0]!.payload).not.toHaveProperty('ranked');
  });
});

describe('lobby: profile and leaderboard', () => {
  test('createApp provides openProfile before the lobby renders: Profile shows and opens yours', async () => {
    const { sock, ctx } = await boot(account());
    expect(ctx.openProfile).toBeTypeOf('function');
    button('Profile', '.lobby-screen header')!.click();
    expect(sock.sent[0]).toMatchObject({ event: 'profile.get', payload: { accountId: 'acc-1' } });
    expect(document.querySelector('.profile-modal')).not.toBeNull();
  });

  test('your header name opens your profile; a guest name is plain text', async () => {
    const { sock } = await boot(account());
    document.querySelector<HTMLButtonElement>('.lobby-screen header button.me-badge')!.click();
    expect(sock.sent[0]).toMatchObject({ event: 'profile.get', payload: { accountId: 'acc-1' } });

    document.body.textContent = '';
    await boot('guest');
    expect(document.querySelector('.lobby-screen header button.me-badge')).toBeNull();
    expect(document.querySelector('.lobby-screen header .me-name')!.textContent).toBe('Mochi');
  });

  test('the Me menu holds Profile, Change unit and Sign out', async () => {
    const { sock } = await boot(account());
    const menuButton = document.querySelector<HTMLButtonElement>('.lobby-screen header .me-menu-btn')!;
    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    menuButton.click();
    expect(menuButton.getAttribute('aria-expanded')).toBe('true');
    const menu = document.querySelector<HTMLElement>('.me-menu')!;
    expect([...menu.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Profile', 'Change cat', 'Sign out']);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('.me-menu')).toBeNull();
    menuButton.click();
    [...document.querySelectorAll<HTMLButtonElement>('.me-menu button')].find((b) => b.textContent === 'Profile')!.click();
    expect(document.querySelector('.me-menu')).toBeNull();
    expect(sock.sent[0]).toMatchObject({ event: 'profile.get', payload: { accountId: 'acc-1' } });
  });

  test('guests keep their Phase 1 header: no Me menu', async () => {
    await boot('guest');
    expect(document.querySelector('.lobby-screen header .me-menu-btn')).toBeNull();
  });

  test('the Leaderboard button opens the ladder, for guests too', async () => {
    const { sock } = await boot('guest');
    button(/Leaderboard/)!.click();
    expect(sock.sent[0]).toMatchObject({ event: 'leaderboard.get' });
    expect(document.querySelector('.leaderboard-modal')).not.toBeNull();
  });

  test('a modal opened from the lobby closes when the lobby goes away', async () => {
    const { ctx } = await boot(account());
    button('Profile', '.lobby-screen header')!.click();
    expect(document.querySelector('.profile-modal')).not.toBeNull();
    ctx.router.show('nickname');
    expect(document.querySelector('.profile-modal')).toBeNull();
  });
});

describe('app: rewards and account deletion', () => {
  const rewards: MatchRewardsMessage = { perPlayer: [{ playerId: 'p1', gold: 40 }] };

  test('match.rewards is kept for the results screen, and a new match forgets it', async () => {
    const { sock, ctx } = await boot(account());
    sock.fire('match.rewards', rewards);
    expect(ctx.rewards).toEqual(rewards);
    ctx.router.show = vi.fn();
    sock.fire('match.start', { snapshot: { result: null }, serverNow: 0 });
    expect(ctx.rewards).toBeNull();
  });

  test('match.end forgets older rewards; a snapshot keeps them only when its match is over', async () => {
    const { sock, ctx } = await boot(account());
    ctx.router.show = vi.fn();
    sock.fire('match.rewards', rewards);
    sock.fire('match.end', { winner: 'A', turns: 3, players: [] });
    expect(ctx.rewards).toBeNull();
    sock.fire('match.rewards', rewards);
    // Resuming into the ended match: its rewards still stand.
    sock.fire('match.snapshot', { snapshot: { result: { winner: 'A', turns: 3, players: [] } }, serverNow: 0 });
    expect(ctx.rewards).toEqual(rewards);
    // Resuming into a running match: no rewards yet.
    sock.fire('match.snapshot', { snapshot: { result: null }, serverNow: 0 });
    expect(ctx.rewards).toBeNull();
  });

  test('a delete that times out keeps the session but forgets the saved name and look', async () => {
    const a = account();
    const { sock, ctx } = await boot(a);
    saveProfile({ nickname: 'Mochi', look: { coat: 'tuxedo', scarf: 'pink' } });
    const done = ctx.deleteAccount!();
    sock.sent[0]!.ack(new Error('operation has timed out'));
    expect(await done).toEqual({ ok: false, error: 'timeout' });
    expect(loadProfile()).toBeNull();
    expect(ctx.account).toEqual(a);
  });

  test('delete account: account.delete, then the nickname screen with nothing saved and no takeover', async () => {
    const a = account();
    saveToken('tok-1');
    const { sock, ctx, root } = await boot(a);
    saveProfile({ nickname: 'Mochi', look: { coat: 'tuxedo', scarf: 'pink' } });
    const done = ctx.deleteAccount!();
    expect(sock.sent[0]).toMatchObject({ event: 'account.delete', payload: { confirm: 'DELETE' } });
    sock.sent[0]!.ack(null, { ok: true });
    expect(await done).toEqual({ ok: true });
    await flush();
    expect(ctx.account).toBeNull();
    expect(ctx.me).toBeNull();
    expect(loadToken()).toBeNull();
    expect(loadProfile()).toBeNull();
    expect(ctx.router.current).toBe('nickname');
    expect(document.querySelector<HTMLInputElement>('#nickname')!.value).toBe('');
    // The cookie goes too.
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url) === '/auth/logout')).toBe(true);
    // The server drops the socket after deleting: ours, not a takeover.
    sock.fire('disconnect', 'io server disconnect');
    expect(document.querySelector<HTMLElement>('.takeover')!.hidden).toBe(true);
    expect(root.hasAttribute('inert')).toBe(false);
    expect(sock.connectCalls).toBe(1);
  });

  test('a refused delete changes nothing, and a later server drop is a takeover again', async () => {
    const a = account();
    const { sock, ctx } = await boot(a);
    const done = ctx.deleteAccount!();
    sock.sent[0]!.ack(null, { ok: false, error: 'not-signed-in' });
    expect(await done).toEqual({ ok: false, error: 'not-signed-in' });
    expect(ctx.account).toEqual(a);
    expect(ctx.router.current).toBe('lobby');
    sock.fire('disconnect', 'io server disconnect');
    expect(document.querySelector<HTMLElement>('.takeover')!.hidden).toBe(false);
  });
});

describe('app: signed out by the server', () => {
  test('session.revoked then the drop: a "signed out" notice and the nickname screen, not the takeover overlay', async () => {
    const a = account();
    saveToken('tok-1');
    const { sock, ctx, root } = await boot(a);
    saveProfile({ nickname: 'Mochi', look: { coat: 'tuxedo', scarf: 'pink' } });
    sock.fire('session.revoked', { reason: 'signed-out' });
    sock.fire('disconnect', 'io server disconnect');
    await flush();
    expect(document.querySelector<HTMLElement>('.takeover')!.hidden).toBe(true);
    expect(root.hasAttribute('inert')).toBe(false);
    expect(toastText()).toBe('You were signed out');
    expect(ctx.router.current).toBe('nickname');
    expect(ctx.account).toBeNull();
    expect(ctx.me).toBeNull();
    // The account's session token and its reserved name go; the look stays for the guest form.
    expect(loadToken()).toBeNull();
    expect(loadProfile()).toEqual({ nickname: '', look: { coat: 'tuxedo', scarf: 'pink' } });
    expect(document.querySelector<HTMLInputElement>('#nickname')!.value).toBe('');
    // A fresh socket for the next hello, which the player starts from the form.
    expect(sock.connectCalls).toBe(1);
    sock.fire('connect');
    await flush();
    expect(sock.sent.filter((x) => x.event === 'hello')).toHaveLength(0);
  });

  test('a takeover after a revoke and reconnect still shows the takeover overlay', async () => {
    const { sock, root } = await boot(account());
    sock.fire('session.revoked', { reason: 'signed-out' });
    sock.fire('disconnect', 'io server disconnect');
    sock.fire('connect');
    await flush();
    sock.fire('disconnect', 'io server disconnect');
    expect(document.querySelector<HTMLElement>('.takeover')!.hidden).toBe(false);
    expect(root.hasAttribute('inert')).toBe(true);
  });

  test('a revoke heard on a socket that then reconnects by itself is forgotten: a later drop is a takeover', async () => {
    const { sock } = await boot(account());
    sock.fire('session.revoked', { reason: 'signed-out' });
    // A refused hello answers with its own reconnect (helloFailed), not a server drop.
    sock.fire('disconnect', 'io client disconnect');
    sock.fire('connect');
    await flush();
    sock.fire('disconnect', 'io server disconnect');
    expect(document.querySelector<HTMLElement>('.takeover')!.hidden).toBe(false);
  });

  test('a genuine takeover (no session.revoked) shows the overlay', async () => {
    const { sock, ctx } = await boot(account());
    sock.fire('disconnect', 'io server disconnect');
    expect(document.querySelector<HTMLElement>('.takeover')!.hidden).toBe(false);
    expect(ctx.router.current).toBe('lobby');
    expect(toastText()).not.toBe('You were signed out');
  });
});
