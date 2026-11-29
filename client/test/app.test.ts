import { beforeEach, describe, expect, test } from 'vitest';
import type { PlayerProfile, RoomState, WelcomeMessage } from '@game/shared';
import { createApp } from '../src/app';
import { loadProfile, loadToken, saveToken } from '../src/net';
import type { Screen, ScreenName } from '../src/router';
import { signedOut, stubAuthFetch } from './auth-fetch';
import { FakeSocket } from './fake-socket';

const you: PlayerProfile = { id: 'p1', nickname: 'Mochi', look: { coat: 'grey', scarf: 'blue' } };
const welcome = (resume: WelcomeMessage['resume'], token = 'tok-1'): WelcomeMessage => ({ token, you, resume });
const room = (status: RoomState['status'] = 'waiting'): RoomState => ({
  id: 'r1', name: 'Den', teamSize: 1, mapId: 'random', hostId: 'p1', status, members: [], mode: 'teamDeathmatch', ranked: false,
});

/** Stub screens that record mounts, so routing is tested without real DOM screens. */
async function setup() {
  const mounts: Array<{ name: ScreenName; data: unknown }> = [];
  const stub = (name: ScreenName) => (): Screen => ({
    mount: (_root, _ctx, data) => { mounts.push({ name, data }); },
    unmount: () => {},
  });
  const names: ScreenName[] = ['nickname', 'signup', 'lobby', 'room', 'battle', 'results'];
  const sock = new FakeSocket();
  const root = document.createElement('div');
  const ctx = await createApp(root, sock.asSocket(), Object.fromEntries(names.map((n) => [n, stub(n)])));
  const current = () => ctx.router.current;
  return { sock, ctx, mounts, current, root };
}

beforeEach(() => {
  // A guest browser: /auth/me says signed out, with no providers (Phase 1's boot).
  stubAuthFetch([signedOut([])]);
  localStorage.clear();
  document.body.textContent = '';
});

describe('createApp routing', () => {
  test('starts on the nickname screen', async () => {
    const { current, root } = await setup();
    expect(current()).toBe('nickname');
    expect(root.dataset.screen).toBe('nickname');
  });

  test('welcome stores the session and routes by resume', async () => {
    for (const [resume, screen] of [['lobby', 'lobby'], ['room', 'room'], ['match', 'battle']] as const) {
      localStorage.clear();
      const { sock, ctx, current } = await setup();
      sock.fire('welcome', welcome(resume));
      expect(current()).toBe(screen);
      expect(ctx.me).toEqual(you);
      expect(loadToken()).toBe('tok-1');
      expect(loadProfile()).toEqual({ nickname: 'Mochi', look: you.look });
    }
  });

  test('room.state enters and leaves the room screen', async () => {
    const { sock, ctx, current } = await setup();
    sock.fire('welcome', welcome('lobby'));
    sock.fire('lobby.state', { rooms: [], online: 3 });
    expect(ctx.lobby?.online).toBe(3);
    sock.fire('room.state', room());
    expect(current()).toBe('room');
    expect(ctx.room?.id).toBe('r1');
    sock.fire('room.state', null);
    expect(current()).toBe('lobby');
    expect(ctx.room).toBeNull();
  });

  test('kicked returns to the lobby with a notice', async () => {
    const { sock, current, mounts } = await setup();
    sock.fire('welcome', welcome('room'));
    sock.fire('kicked', {});
    expect(current()).toBe('lobby');
    expect(mounts.at(-1)?.data).toEqual({ notice: expect.stringMatching(/removed/) });
    sock.fire('room.state', null); // follows kicked: no second remount
    expect(mounts.filter((m) => m.name === 'lobby')).toHaveLength(1);
  });

  test('match.start and match.snapshot go to battle; a waiting room goes back to the room', async () => {
    const { sock, ctx, current } = await setup();
    sock.fire('welcome', welcome('room'));
    sock.fire('room.state', room());
    const snap = { snapshot: {} as never, serverNow: 5 };
    sock.fire('match.start', snap);
    expect(current()).toBe('battle');
    expect(ctx.match).toBe(snap);
    sock.fire('room.state', room('playing'));
    expect(current()).toBe('battle');
    sock.fire('room.state', room('waiting'));
    expect(current()).toBe('room');
    sock.fire('match.snapshot', snap);
    expect(current()).toBe('battle');
  });

  test('after match.end the battle holds on a waiting room: the battle screen shows the results first', async () => {
    const { sock, ctx, current } = await setup();
    sock.fire('welcome', welcome('room'));
    sock.fire('room.state', room('playing'));
    sock.fire('match.start', { snapshot: {} as never, serverNow: 1 });
    sock.fire('match.end', { winner: 'A', turns: 3, players: [] });
    sock.fire('room.state', room('waiting'));
    expect(current()).toBe('battle'); // the killing blow is still playing out
    expect(ctx.room?.status).toBe('waiting');
    ctx.router.show('results', {});
    sock.fire('room.state', room('waiting'));
    expect(current()).toBe('results'); // the results screen goes back to the room itself
    sock.fire('room.state', null);
    expect(current()).toBe('lobby');
    // The next match starts without a result: its waiting room goes straight back.
    sock.fire('room.state', room('playing'));
    sock.fire('match.start', { snapshot: {} as never, serverNow: 2 });
    sock.fire('room.state', room('waiting'));
    expect(current()).toBe('room');
  });

  test('resuming into a match that has already ended shows its results before the room', async () => {
    const { sock, current } = await setup();
    sock.fire('welcome', welcome('match'));
    sock.fire('match.snapshot', { snapshot: { result: { winner: 'B', turns: 9, players: [] } } as never, serverNow: 1 });
    sock.fire('room.state', room('waiting'));
    expect(current()).toBe('battle');
  });

  test('resuming into a match shows the battle screen joining, then remounts it with the snapshot', async () => {
    const { sock, ctx, current, mounts } = await setup();
    ctx.match = { snapshot: {} as never, serverNow: 1 }; // stale, from an earlier match
    sock.fire('welcome', welcome('match'));
    expect(current()).toBe('battle');
    expect(ctx.match).toBeNull(); // the battle screen shows "Joining battle…"
    const snap = { snapshot: {} as never, serverNow: 9 };
    sock.fire('match.snapshot', snap);
    expect(ctx.match).toBe(snap);
    expect(mounts.filter((m) => m.name === 'battle')).toHaveLength(2);
    // A later snapshot (resume after a dropped connection) remounts with the fresh state.
    sock.fire('match.snapshot', { snapshot: {} as never, serverNow: 12 });
    expect(mounts.filter((m) => m.name === 'battle')).toHaveLength(3);
  });

  test('session boundaries reset the room and match', async () => {
    const { sock, ctx } = await setup();
    sock.fire('welcome', welcome('room'));
    sock.fire('room.state', room('playing'));
    sock.fire('match.start', { snapshot: {} as never, serverNow: 1 });
    sock.fire('welcome', welcome('room'));
    expect(ctx.match).toBeNull();
    expect(ctx.room).not.toBeNull(); // room.state follows and replaces it
    sock.fire('match.start', { snapshot: {} as never, serverNow: 1 });
    sock.fire('welcome', welcome('lobby'));
    expect(ctx.room).toBeNull();
    expect(ctx.match).toBeNull();
  });

  test('the match is forgotten when the room goes back to waiting or away', async () => {
    const { sock, ctx } = await setup();
    sock.fire('welcome', welcome('room'));
    sock.fire('room.state', room('playing'));
    sock.fire('match.start', { snapshot: {} as never, serverNow: 1 });
    sock.fire('room.state', room('playing'));
    expect(ctx.match).not.toBeNull();
    sock.fire('room.state', room('waiting'));
    expect(ctx.match).toBeNull();
    sock.fire('match.start', { snapshot: {} as never, serverNow: 1 });
    sock.fire('room.state', null);
    expect(ctx.match).toBeNull();
  });

  test('a reconnect re-sends hello with the token; a failed resume goes back to nickname', async () => {
    const { sock, ctx, current, mounts } = await setup();
    sock.fire('connect'); // first connection: nothing to resume
    expect(sock.sent).toHaveLength(0);
    sock.fire('welcome', welcome('lobby'));
    saveToken('tok-1');
    sock.fire('disconnect');
    expect(document.querySelector<HTMLElement>('.net-banner')!.hidden).toBe(false);
    sock.fire('connect');
    expect(document.querySelector<HTMLElement>('.net-banner')!.hidden).toBe(true);
    expect(sock.sent[0]).toMatchObject({ event: 'hello', payload: { nickname: 'Mochi', look: you.look, token: 'tok-1' } });
    sock.sent[0]!.ack(null, { ok: false, error: 'nickname-taken' });
    await Promise.resolve();
    await Promise.resolve();
    expect(current()).toBe('nickname');
    expect(ctx.me).toBeNull();
    expect(mounts.at(-1)?.data).toEqual({ error: 'That name is taken — try another!', noResume: true });
  });

  test('a server-side disconnect (session taken over elsewhere) shows a blocking overlay; Play here reconnects', async () => {
    const { sock, root } = await setup();
    sock.fire('welcome', welcome('lobby'));
    const overlay = document.querySelector<HTMLElement>('.takeover')!;
    const banner = document.querySelector<HTMLElement>('.net-banner')!;
    expect(overlay.hidden).toBe(true);

    sock.fire('disconnect', 'io server disconnect');
    expect(overlay.hidden).toBe(false);
    expect(overlay.textContent).toMatch(/open in another tab/);
    expect(banner.hidden).toBe(true);
    expect(root.hasAttribute('inert')).toBe(true);

    overlay.querySelector<HTMLButtonElement>('button')!.click();
    expect(sock.connectCalls).toBe(1);
    expect(overlay.hidden).toBe(true);
    expect(root.hasAttribute('inert')).toBe(false);
    sock.fire('connect');
    expect(sock.sent[0]).toMatchObject({ event: 'hello', payload: { token: 'tok-1' } });
  });

  test('our own client-side disconnect (a deliberate reconnect) shows no banner', async () => {
    const { sock } = await setup();
    sock.fire('welcome', welcome('lobby'));
    sock.fire('disconnect', 'io client disconnect');
    expect(document.querySelector<HTMLElement>('.net-banner')!.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>('.takeover')!.hidden).toBe(true);
  });

  test('an ordinary connection drop shows the reconnect banner, not the takeover overlay', async () => {
    const { sock, root } = await setup();
    sock.fire('welcome', welcome('lobby'));
    sock.fire('disconnect', 'transport close');
    expect(document.querySelector<HTMLElement>('.net-banner')!.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('.takeover')!.hidden).toBe(true);
    expect(root.hasAttribute('inert')).toBe(false);
    expect(sock.connectCalls).toBe(0);
  });
});
