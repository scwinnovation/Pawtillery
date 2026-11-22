import { beforeEach, describe, expect, test } from 'vitest';
import type { PlayerProfile, RoomState, WelcomeMessage } from '@paw/shared';
import { createApp } from '../src/app';
import { loadProfile, loadToken, saveToken } from '../src/net';
import type { Screen, ScreenName } from '../src/router';
import { FakeSocket } from './fake-socket';

const you: PlayerProfile = { id: 'p1', nickname: 'Mochi', look: { coat: 'grey', scarf: 'blue' } };
const welcome = (resume: WelcomeMessage['resume'], token = 'tok-1'): WelcomeMessage => ({ token, you, resume });
const room = (status: RoomState['status'] = 'waiting'): RoomState => ({
  id: 'r1', name: 'Den', teamSize: 1, mapId: 'random', hostId: 'p1', status, members: [], mode: 'teamDeathmatch',
});

/** Stub screens that record mounts, so routing is tested without real DOM screens. */
function setup() {
  const mounts: Array<{ name: ScreenName; data: unknown }> = [];
  const stub = (name: ScreenName) => (): Screen => ({
    mount: (_root, _ctx, data) => { mounts.push({ name, data }); },
    unmount: () => {},
  });
  const names: ScreenName[] = ['nickname', 'lobby', 'room', 'battle'];
  const sock = new FakeSocket();
  const root = document.createElement('div');
  const ctx = createApp(root, sock.asSocket(), Object.fromEntries(names.map((n) => [n, stub(n)])));
  const current = () => ctx.router.current;
  return { sock, ctx, mounts, current, root };
}

beforeEach(() => {
  localStorage.clear();
  document.body.textContent = '';
});

describe('createApp routing', () => {
  test('starts on the nickname screen', () => {
    const { current, root } = setup();
    expect(current()).toBe('nickname');
    expect(root.dataset.screen).toBe('nickname');
  });

  test('welcome stores the session and routes by resume', () => {
    for (const [resume, screen] of [['lobby', 'lobby'], ['room', 'room'], ['match', 'battle']] as const) {
      localStorage.clear();
      const { sock, ctx, current } = setup();
      sock.fire('welcome', welcome(resume));
      expect(current()).toBe(screen);
      expect(ctx.me).toEqual(you);
      expect(loadToken()).toBe('tok-1');
      expect(loadProfile()).toEqual({ nickname: 'Mochi', look: you.look });
    }
  });

  test('room.state enters and leaves the room screen', () => {
    const { sock, ctx, current } = setup();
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

  test('kicked returns to the lobby with a notice', () => {
    const { sock, current, mounts } = setup();
    sock.fire('welcome', welcome('room'));
    sock.fire('kicked', {});
    expect(current()).toBe('lobby');
    expect(mounts.at(-1)?.data).toEqual({ notice: expect.stringMatching(/removed/) });
    sock.fire('room.state', null); // follows kicked: no second remount
    expect(mounts.filter((m) => m.name === 'lobby')).toHaveLength(1);
  });

  test('match.start and match.snapshot go to battle; a waiting room goes back to the room', () => {
    const { sock, ctx, current } = setup();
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

  test('a reconnect re-sends hello with the token; a failed resume goes back to nickname', async () => {
    const { sock, ctx, current, mounts } = setup();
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

  test('a server-side disconnect (session taken over elsewhere) shows a blocking overlay; Play here reconnects', () => {
    const { sock, root } = setup();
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

  test('an ordinary connection drop shows the reconnect banner, not the takeover overlay', () => {
    const { sock, root } = setup();
    sock.fire('welcome', welcome('lobby'));
    sock.fire('disconnect', 'transport close');
    expect(document.querySelector<HTMLElement>('.net-banner')!.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('.takeover')!.hidden).toBe(true);
    expect(root.hasAttribute('inert')).toBe(false);
    expect(sock.connectCalls).toBe(0);
  });
});
