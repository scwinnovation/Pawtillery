import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Match, type PlayerProfile, type RoomMember, type RoomState } from '@game/shared';
import type { AppContext, Router, ScreenName } from '../src/router';
import { BattleScene, END_BEAT_MS } from '../src/battle/scene';
import { battleScreen } from '../src/screens/battle';
import { FakeSocket } from './fake-socket';
import { installFakePath2D, mockContext } from './mock-canvas';

const me: PlayerProfile = { id: 'p1', nickname: 'Mochi', look: { coat: 'orange', scarf: 'red' } };
const snapshot = () => new Match({
  mapId: 'garden-fence', seed: 2, mode: 'teamDeathmatch',
  players: [
    { playerId: 'p1', nickname: 'Mochi', team: 'A', vehicle: 'box-tank', look: me.look, items: [] },
    { playerId: 'p2', nickname: 'Tofu', team: 'B', vehicle: 'scratch-drill', look: { coat: 'grey', scarf: 'blue' }, items: [] },
  ],
}, Date.now()).snapshot();

const EVENTS = ['match.turn', 'match.shot', 'match.walk', 'match.angle', 'match.selectShot', 'match.item', 'match.events', 'match.end', 'chat.message'];

beforeAll(installFakePath2D);

beforeEach(() => {
  document.body.textContent = '';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => mockContext().ctx as never);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

function mount(withMatch: boolean) {
  const sock = new FakeSocket();
  const root = document.createElement('div');
  const shown: Array<{ name: ScreenName; data: unknown }> = [];
  const router = { show: (name: ScreenName, data?: unknown) => shown.push({ name, data }) } as unknown as Router;
  const ctx: AppContext = {
    socket: sock.asSocket(), me, account: null, router, room: null, lobby: null,
    match: withMatch ? { snapshot: snapshot(), serverNow: Date.now() } : null,
  };
  const screen = battleScreen();
  screen.mount(root, ctx);
  return { sock, root, screen, shown, ctx };
}

describe('battle screen', () => {
  test('without a snapshot yet it says it is joining, and offers Leave', () => {
    const { root, sock } = mount(false);
    expect(root.textContent).toMatch(/Joining battle/);
    expect(root.querySelector('canvas')).toBeNull();
    root.querySelector<HTMLButtonElement>('button')!.click();
    expect(sock.sent[0]?.event).toBe('room.leave');
  });

  test('with a snapshot it runs the scene and forwards the match messages to it', () => {
    const onWalk = vi.spyOn(BattleScene.prototype, 'onWalk');
    const onEnd = vi.spyOn(BattleScene.prototype, 'onEnd');
    const { root, sock } = mount(true);
    expect(root.querySelector('canvas.battle-canvas')).not.toBeNull();
    const walk = { unitId: 'p2', x: 1500, y: 900, facing: -1, moveLeft: 100 };
    sock.fire('match.walk', walk);
    expect(onWalk).toHaveBeenCalledWith(walk);
    sock.fire('match.end', { winner: 'A', turns: 3, players: [] });
    expect(onEnd).toHaveBeenCalled();
  });

  test('match chat goes to the scene', () => {
    const onChat = vi.spyOn(BattleScene.prototype, 'onChat');
    const { sock } = mount(true);
    const msg = { channel: 'team', from: 'Tofu', text: 'go', at: 1 };
    sock.fire('chat.message', msg);
    expect(onChat).toHaveBeenCalledWith(msg);
  });

  test('once the scene has played out the end, it shows the results with every unit\'s look', () => {
    const frames: FrameRequestCallback[] = [];
    vi.mocked(window.requestAnimationFrame).mockImplementation((cb) => frames.push(cb));
    const { sock, shown } = mount(true);
    const result = { winner: 'A' as const, turns: 3, players: [] };
    sock.fire('match.end', result);
    const t0 = performance.now();
    frames.at(-1)!(t0);
    expect(shown).toEqual([]);
    frames.at(-1)!(t0 + END_BEAT_MS + 10);
    expect(shown).toEqual([{ name: 'results', data: { result, looks: { p1: me.look, p2: { coat: 'grey', scarf: 'blue' } }, accounts: {} } }]);
  });

  test('the results know who played signed in, with the badge they started with', () => {
    const frames: FrameRequestCallback[] = [];
    vi.mocked(window.requestAnimationFrame).mockImplementation((cb) => frames.push(cb));
    const { sock, shown, ctx } = mount(true);
    const member = (playerId: string, over: Partial<RoomMember> = {}): RoomMember => ({
      playerId, nickname: playerId, look: me.look, team: 'A', vehicle: 'box-tank', items: [], ready: true, connected: true, ...over,
    });
    const room = (members: RoomMember[]): RoomState => ({
      id: 'r1', name: 'Den', teamSize: 1, mapId: 'garden-fence', hostId: 'p1', status: 'playing', mode: 'teamDeathmatch', ranked: true, members,
    });
    // As app.ts does: ctx.room first, then the screens hear room.state.
    ctx.room = room([member('p1', { accountId: 'acc-1', rank: { tier: 'kitten', unranked: false } }), member('p2')]);
    sock.fire('room.state', ctx.room);
    // After the rewards the room shows p1's new badge; the results keep the starting one.
    ctx.room = room([member('p1', { accountId: 'acc-1', rank: { tier: 'alley-cat', unranked: false } })]);
    sock.fire('room.state', ctx.room);
    sock.fire('match.end', { winner: 'A', turns: 3, players: [] });
    const t0 = performance.now();
    frames.at(-1)!(t0);
    frames.at(-1)!(t0 + END_BEAT_MS + 10);
    expect((shown[0]!.data as { accounts: unknown }).accounts).toEqual({ p1: { accountId: 'acc-1', rank: { tier: 'kitten', unranked: false } } });
  });

  test('unmount unsubscribes and disposes the scene', () => {
    const dispose = vi.spyOn(BattleScene.prototype, 'dispose');
    const { screen, sock, root } = mount(true);
    for (const e of EVENTS) expect(sock.listenerCount(e)).toBe(1);
    screen.unmount();
    for (const e of [...EVENTS, 'room.state']) expect(sock.listenerCount(e)).toBe(0);
    expect(dispose).toHaveBeenCalled();
    expect(root.querySelector('canvas')).toBeNull();
  });
});
