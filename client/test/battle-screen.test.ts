import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { Match, type PlayerProfile } from '@paw/shared';
import type { AppContext, Router } from '../src/router';
import { BattleScene } from '../src/battle/scene';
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

const EVENTS = ['match.turn', 'match.shot', 'match.walk', 'match.angle', 'match.selectShot', 'match.item', 'match.events', 'match.end'];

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
  const ctx: AppContext = {
    socket: sock.asSocket(), me, router: {} as Router, room: null, lobby: null,
    match: withMatch ? { snapshot: snapshot(), serverNow: Date.now() } : null,
  };
  const screen = battleScreen();
  screen.mount(root, ctx);
  return { sock, root, screen };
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
    const walk = { catId: 'p2', x: 1500, y: 900, facing: -1, moveLeft: 100 };
    sock.fire('match.walk', walk);
    expect(onWalk).toHaveBeenCalledWith(walk);
    sock.fire('match.end', { winner: 'A', turns: 3, players: [] });
    expect(onEnd).toHaveBeenCalled();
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
