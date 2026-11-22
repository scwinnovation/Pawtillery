import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  Match, type MatchConfig, type MatchShotMessage, type MatchSnapshot, type PlayerProfile, type TurnEnd,
} from '@paw/shared';
import type { AppContext, Router } from '../src/router';
import { TerrainLayer } from '../src/battle/terrain-layer';
import { BattleScene } from '../src/battle/scene';
import { FakeSocket } from './fake-socket';
import { installFakePath2D, mockContext } from './mock-canvas';

const me: PlayerProfile = { id: 'p1', nickname: 'Mochi', look: { coat: 'orange', scarf: 'red' } };
const config: MatchConfig = {
  mapId: 'sunny-isles', seed: 4, mode: 'teamDeathmatch',
  players: [
    { playerId: 'p1', nickname: 'Mochi', team: 'A', vehicle: 'box-tank', look: me.look, items: ['catnip-heal'] },
    { playerId: 'p2', nickname: 'Tofu', team: 'B', vehicle: 'box-tank', look: { coat: 'grey', scarf: 'blue' }, items: [] },
  ],
};

beforeAll(installFakePath2D);

let raf: { mock: { calls: unknown[] } };
let cancel: { mock: { calls: unknown[] } };

beforeEach(() => {
  document.body.textContent = '';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => mockContext().ctx as never);
  // Frames are driven by hand with scene.tick().
  raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 42);
  cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(snapshot?: MatchSnapshot) {
  const match = new Match(config, Date.now());
  const sock = new FakeSocket();
  const root = document.createElement('div');
  document.body.appendChild(root);
  const ctx: AppContext = { socket: sock.asSocket(), me, router: {} as Router, room: null, lobby: null, match: null };
  const scene = new BattleScene(root, ctx, snapshot ?? match.snapshot(), Date.now());
  /** Fires for whoever's turn it is, as the server would broadcast it. */
  const fire = (power: number, intoTurnMs = 0): { msg: MatchShotMessage; end: TurnEnd } => {
    const before = match.snapshot();
    const turn = before.turn!;
    const at = Math.max(Date.now(), turn.startsAt) + intoTurnMs;
    const r = match.fire(turn.catId, power, at);
    if (!r.ok) throw new Error(r.error);
    const msg: MatchShotMessage = {
      catId: turn.catId, slot: before.selectedSlot, angle: before.cats.find((c) => c.id === turn.catId)!.angle, power,
      events: r.value.events, durationMs: r.value.durationMs, next: r.value.next, serverNow: at,
    };
    return { msg, end: r.value };
  };
  return { match, sock, root, scene, fire };
}

describe('BattleScene', () => {
  test('builds a full-viewport canvas and the HUD, and starts animating', () => {
    const { root } = setup();
    expect(root.querySelector('canvas.battle-canvas')).not.toBeNull();
    expect(root.querySelector('.hud')).not.toBeNull();
    expect(raf).toHaveBeenCalled();
  });

  test('dispose cancels the animation frame, the resize listener and the dev hooks', () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    const { scene, root } = setup();
    const w = window as unknown as Record<string, unknown>;
    expect(typeof w.__fire).toBe('function');
    scene.dispose();
    expect(cancel).toHaveBeenCalledWith(42);
    expect(remove.mock.calls.some(([type]) => type === 'resize')).toBe(true);
    expect(w.__fire).toBeUndefined();
    expect(w.__angle).toBeUndefined();
    expect(w.__move).toBeUndefined();
    expect(root.querySelector('.battle')).toBeNull();
  });

  test('dev hooks send intents', () => {
    const { sock } = setup();
    const w = window as unknown as Record<string, (v: number) => void>;
    w.__fire!(55);
    w.__angle!(61);
    w.__move!(-1);
    expect(sock.sent.map((s) => [s.event, s.payload])).toEqual([
      ['match.fire', { power: 55 }],
      ['match.angle', { deg: 61 }],
      ['match.move', { dir: -1 }],
    ]);
  });

  test('a resume replays every terrain change of the snapshot, in order', () => {
    const { match, fire } = setup();
    fire(70);
    const snap = match.snapshot();
    expect(snap.terrainChanges.length).toBeGreaterThan(0);
    const apply = vi.spyOn(TerrainLayer.prototype, 'apply');
    setup(snap);
    expect(apply.mock.calls.map(([c]) => c)).toEqual(snap.terrainChanges);
  });

  test('a shot plays its events over time and carves the terrain as they fire', () => {
    const { scene, fire } = setup();
    const { msg } = fire(70);
    const carves = msg.events.filter((e) => e.type === 'terrain');
    expect(carves.length).toBeGreaterThan(0);
    const apply = vi.spyOn(TerrainLayer.prototype, 'apply');
    scene.onShot(msg);
    const now = performance.now();
    scene.tick(now);
    const firstCarve = carves[0]!.t;
    expect(apply).toHaveBeenCalledTimes(carves.filter((e) => e.t <= 0).length);
    scene.tick(now + firstCarve + 1);
    expect(apply).toHaveBeenCalled();
    scene.tick(now + msg.durationMs + 1);
    expect(apply).toHaveBeenCalledTimes(carves.length);
  });

  test('a new shot fast-forwards the one still animating', () => {
    const { scene, fire } = setup();
    const a = fire(70);
    const b = fire(65);
    const apply = vi.spyOn(TerrainLayer.prototype, 'apply');
    scene.onShot(a.msg);
    scene.onShot(b.msg); // before any frame
    const carvesA = a.msg.events.filter((e) => e.type === 'terrain').length;
    expect(apply).toHaveBeenCalledTimes(carvesA);
  });

  test('my shot sets the last-power marker; the sudden-death banner shows when it first turns on', () => {
    const { scene, fire, match, root } = setup();
    let shot = fire(48);
    while (shot.msg.catId !== 'p1') {
      scene.onShot(shot.msg);
      shot = fire(48);
    }
    scene.onShot(shot.msg);
    scene.tick(performance.now() + 100_000);
    expect(root.querySelector<HTMLElement>('.hud-power-last')!.style.left).toBe('48%');

    // Sudden death arrives with a turn.
    const turn = { ...match.snapshot().turn!, turnNumber: 40, suddenDeath: true };
    scene.onTurn({ ...turn, serverNow: Date.now() });
    scene.tick(performance.now() + 200_000);
    expect(root.querySelector<HTMLElement>('.hud-sd-banner')!.hidden).toBe(false);
  });

  test('the timer counts from startsAt using the server clock offset', () => {
    const { scene, match, root } = setup();
    const t = match.snapshot().turn!;
    // The server says 7.5 s of the turn are gone (its clock is ahead of ours by that much).
    scene.onTurn({ ...t, serverNow: t.startsAt + 7_500 });
    scene.tick(performance.now() + 1);
    expect(root.querySelector('.hud-timer')!.textContent).toBe('13');
  });

  describe('while a shot plays, the HUD shows the turn it was fired in', () => {
    const q = (root: HTMLElement, sel: string) => root.querySelector<HTMLElement>(sel)!;
    const windOf = (root: HTMLElement) =>
      `${q(root, '.hud-wind-value').textContent} ${q(root, '.hud-wind-arrow').style.transform}`;
    const windText = (w: { angleDeg: number; strength: number }) => `${w.strength} rotate(${-w.angleDeg}deg)`;

    test('the wind badge keeps the old wind and the timer stays frozen until the shot has played out', () => {
      const { scene, fire, match, root } = setup();
      const fired = match.snapshot().turn!;
      const { msg } = fire(70, 7_500); // 7.5 s into the turn: 13 s were left
      expect(windText(msg.next!.wind)).not.toBe(windText(fired.wind)); // seed 4: the wind changes
      const now = performance.now();
      scene.tick(now);
      scene.onShot(msg);
      scene.tick(now + 200);
      expect(windOf(root)).toBe(windText(fired.wind));
      expect(q(root, '.hud-timer').textContent).toBe('13');
      scene.tick(now + msg.durationMs / 2);
      expect(windOf(root)).toBe(windText(fired.wind));
      expect(q(root, '.hud-timer').textContent).toBe('13');
      scene.tick(now + msg.durationMs + 500);
      expect(windOf(root)).toBe(windText(msg.next!.wind));
      expect(q(root, '.hud-timer').textContent).toBe('20'); // the next turn, not yet counting
    });

    test('the final shot (no next turn) keeps its wind and timer during the flight', () => {
      const { scene, fire, match, root } = setup();
      const fired = match.snapshot().turn!;
      const { msg } = fire(70, 4_000);
      const now = performance.now();
      scene.tick(now);
      scene.onShot({ ...msg, next: null });
      scene.onEnd({ winner: 'A', turns: 1, players: [] });
      scene.tick(now + 200);
      expect(windOf(root)).toBe(windText(fired.wind));
      expect(q(root, '.hud-timer').textContent).toBe('16');
    });

    test('the sudden-death banner appears only after the playback ends', () => {
      const { scene, fire, root } = setup();
      const { msg } = fire(70);
      const now = performance.now();
      scene.tick(now);
      scene.onShot({ ...msg, next: { ...msg.next!, suddenDeath: true } });
      scene.tick(now + 200);
      expect(q(root, '.hud-sd-banner').hidden).toBe(true);
      expect(q(root, '.hud-sd-badge').hidden).toBe(true);
      scene.tick(now + msg.durationMs - 50);
      expect(q(root, '.hud-sd-banner').hidden).toBe(true);
      scene.tick(now + msg.durationMs + 500);
      expect(q(root, '.hud-sd-banner').hidden).toBe(false);
    });
  });
});
