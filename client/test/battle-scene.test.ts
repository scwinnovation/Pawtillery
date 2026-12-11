import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  Match, SS_INTRO_MS, SS_MAX, simulateShot, type UnitState, type MatchConfig, type MatchResult, type MatchShotMessage, type MatchSnapshot, type PlayerProfile, type RankBadge, type RoomState,
  type ShotEvent, type TurnEnd,
} from '@game/shared';
import { art } from '../src/art';
import { FAMILY_FX } from '../src/art/fx/families';
import { POD_DUST } from '../src/art/fx/families/pod-launcher';
import { ROOT_DUST, SOIL } from '../src/art/fx/families/root-drill';
import { MAX_PARTICLES } from '../src/art/fx/particles';
import { drawRankBadge } from '../src/art/rank';
import { drawHandle } from '../src/battle/aim';
import { CutIn, INTRO_HOLD_MS } from '../src/battle/cut-in';
import type { AimScreen } from '../src/battle/drag';
import { BattleFx } from '../src/battle/fx';
import { Hud } from '../src/battle/hud';
import { MatchMirror } from '../src/battle/mirror';
import { findImpacts, planBends } from '../src/battle/impact-plan';
import type { SoundBoard } from '../src/audio/sfx';
import type { AppContext, Router } from '../src/router';
import type { Camera } from '../src/battle/camera';
import { clampCamera, screenToWorld, worldToScreen } from '../src/battle/camera';
import { TerrainLayer } from '../src/battle/terrain-layer';
import { BattleScene, END_BEAT_MS, PUSH_IN_SS, chipRect, type SceneOptions } from '../src/battle/scene';
import { FakeSocket } from './fake-socket';
import { installFakePath2D, mockContext } from './mock-canvas';
import { pointer } from './pointer';

const me: PlayerProfile = { id: 'p1', nickname: 'Mochi', look: { character: 'tomato' } };
const config: MatchConfig = {
  mapId: 'sunny-isles', seed: 4, mode: 'teamDeathmatch',
  players: [
    { playerId: 'p1', nickname: 'Mochi', team: 'A', vehicle: 'crate-tank', look: me.look, items: ['herb-heal'] },
    { playerId: 'p2', nickname: 'Tofu', team: 'B', vehicle: 'crate-tank', look: { character: 'avocado' }, items: [] },
  ],
};

// The real badge art, watched: name plates must blit its cached bitmap, never redraw it per frame.
// The aim handle as drawn, watched: what is drawn must be what the touch and drag controllers grab.
vi.mock('../src/battle/aim', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/battle/aim')>();
  return { ...actual, drawHandle: vi.fn(actual.drawHandle) };
});
vi.mock('../src/art/rank', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/art/rank')>();
  return { ...actual, drawRankBadge: vi.fn(actual.drawRankBadge) };
});

beforeAll(installFakePath2D);

let raf: { mock: { calls: unknown[] } };
let cancel: { mock: { calls: unknown[] } };
let canvasCalls: string[][];
let canvasImages: unknown[][][];

beforeEach(() => {
  // Frames are driven by hand: freeze the wall clock and performance.now so the scene's playback
  // anchor (performance.now() minus the server-clock elapsed time) is exactly the test's `now`.
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  document.body.textContent = '';
  canvasCalls = [];
  canvasImages = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
    const m = mockContext();
    canvasCalls.push(m.calls);
    canvasImages.push(m.drawImages);
    return m.ctx as never;
  });
  // Frames are driven by hand with scene.tick().
  raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 42);
  cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
});

/** Every scene a test builds: disposed after it, so no listeners or timers leak into the next. */
const scenes: BattleScene[] = [];

afterEach(() => {
  for (const scene of scenes.splice(0)) scene.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** `as: 'current'` plays as whoever has the first turn; `'other'` as the one waiting. */
function setup(
  snapshot?: MatchSnapshot, as: 'p1' | 'current' | 'other' = 'p1',
  opts: SceneOptions & { sound?: SoundBoard; config?: MatchConfig } = {},
) {
  const cfg = opts.config ?? config;
  const match = new Match(cfg, Date.now());
  const sock = new FakeSocket();
  const root = document.createElement('div');
  document.body.appendChild(root);
  const first = match.snapshot().turn!.unitId;
  const id = as === 'p1' ? 'p1' : as === 'current' ? first : first === 'p1' ? 'p2' : 'p1';
  const profile = { ...me, id, nickname: cfg.players.find((p) => p.playerId === id)!.nickname };
  const ctx: AppContext = {
    socket: sock.asSocket(), me: profile, account: null, router: {} as Router, room: null, lobby: null, match: null, sound: opts.sound,
  };
  const scene = new BattleScene(root, ctx, snapshot ?? match.snapshot(), Date.now(), opts);
  scenes.push(scene);
  /** Fires for whoever's turn it is, as the server would broadcast it. */
  const fire = (power: number, intoTurnMs = 0): { msg: MatchShotMessage; end: TurnEnd } => {
    const before = match.snapshot();
    const turn = before.turn!;
    const at = Math.max(Date.now(), turn.startsAt) + intoTurnMs;
    const r = match.fire(turn.unitId, power, at);
    if (!r.ok) throw new Error(r.error);
    const msg: MatchShotMessage = {
      unitId: turn.unitId, slot: before.selectedSlot, angle: before.units.find((c) => c.id === turn.unitId)!.angle, power,
      events: r.value.events, durationMs: r.value.durationMs, next: r.value.next, serverNow: at,
    };
    return { msg, end: r.value };
  };
  const sent = (event?: string) => sock.sent.filter((x) => !event || x.event === event);
  return { match, sock, root, scene, fire, sent };
}

const key = (type: 'keydown' | 'keyup', code: string) =>
  window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));
const cam = (scene: BattleScene) => (scene as unknown as { cam: Camera }).cam;

describe('BattleScene', () => {
  describe('name plate badges', () => {
    const badgeDraws = (images: unknown[][]) =>
      images.filter(([img]) => (img as HTMLElement).classList?.contains('rank-badge-art'));
    const room = (): RoomState => ({
      id: 'r1', name: 'Den', teamSize: 1, mapId: 'sunny-isles', hostId: 'p1', status: 'playing', mode: 'teamDeathmatch', ranked: true,
      members: config.players.map((p) => ({
        playerId: p.playerId, nickname: p.nickname, look: p.look, team: p.team, vehicle: p.vehicle, items: [], ready: true, connected: true,
      })),
    });

    test("signed-in units' plates blit a cached 16 px badge; guests get none", () => {
      const accounts = { p1: { rank: { tier: 'harvest' as const, unranked: false } } };
      const { scene } = setup(undefined, 'p1', { accounts });
      const images = canvasImages.at(-1)!;
      scene.tick(performance.now());
      const draws = badgeDraws(images);
      expect(draws).toHaveLength(1); // p1 only
      expect(draws[0]!.slice(3)).toEqual([16, 16]);
      expect((draws[0]![0] as HTMLCanvasElement).getAttribute('aria-label')).toBe('Harvest');
    });

    test('steady-state frames neither measure text nor redraw the badge art', () => {
      const accounts = { p1: { rank: { tier: 'harvest' as const, unranked: false } } };
      const { scene } = setup(undefined, 'p1', { accounts });
      const calls = canvasCalls.at(-1)!;
      const images = canvasImages.at(-1)!;
      const t0 = performance.now();
      scene.tick(t0);
      const measured = calls.filter((c) => c === 'measureText').length;
      expect(measured).toBeGreaterThan(0);
      vi.mocked(drawRankBadge).mockClear();
      for (let i = 1; i <= 5; i++) scene.tick(t0 + i * 16);
      expect(calls.filter((c) => c === 'measureText').length).toBe(measured);
      expect(drawRankBadge).not.toHaveBeenCalled();
      expect(badgeDraws(images)).toHaveLength(6);
    });

    test('a badge noted later (on room.state) shows from then on', () => {
      const accounts: Record<string, { rank?: RankBadge }> = {};
      const { scene } = setup(undefined, 'p1', { accounts });
      const images = canvasImages.at(-1)!;
      scene.tick(performance.now());
      expect(badgeDraws(images)).toHaveLength(0);
      accounts.p2 = { rank: { tier: 'seed', unranked: false } };
      scene.onRoomState(room());
      scene.tick(performance.now() + 16);
      expect(badgeDraws(images)).toHaveLength(1);
    });
  });

  test('builds a full-viewport canvas and the HUD, and starts animating', () => {
    const { root } = setup();
    expect(root.querySelector('canvas.battle-canvas')).not.toBeNull();
    expect(root.querySelector('.hud')).not.toBeNull();
    expect(raf).toHaveBeenCalled();
  });

  test('dispose cancels the animation frame and removes the resize and keyboard listeners', () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    const { scene, root, sent } = setup(undefined, 'current');
    scene.dispose();
    expect(cancel).toHaveBeenCalledWith(42);
    const removed = remove.mock.calls.map(([type]) => type);
    for (const type of ['resize', 'keydown', 'keyup', 'blur', 'wheel']) expect(removed).toContain(type);
    expect(root.querySelector('.battle')).toBeNull();
    key('keydown', 'ArrowLeft');
    expect(sent()).toEqual([]);
  });

  test('there are no console controls any more', () => {
    setup(undefined, 'current');
    const w = window as unknown as Record<string, unknown>;
    for (const k of ['__fire', '__angle', '__move', '__slot', '__item']) expect(w[k]).toBeUndefined();
  });

  describe('input', () => {
    test('on my turn the keyboard plays: walk, aim, pick a shot, use an item, charge and fire', () => {
      const { scene, sent } = setup(undefined, 'current');
      scene.tick(performance.now());
      key('keydown', 'ArrowRight');
      key('keyup', 'ArrowRight');
      key('keydown', 'ArrowUp');
      key('keyup', 'ArrowUp');
      key('keydown', 'Digit2');
      key('keydown', 'KeyZ'); // p1 has herb-heal; p2 has no items
      key('keydown', 'Space');
      key('keyup', 'Space');
      const events = sent().map((x) => x.event);
      expect(events).toEqual(expect.arrayContaining(['match.move', 'match.angle', 'match.selectShot', 'match.fire']));
      expect(sent('match.move').map((x) => x.payload)).toEqual([{ dir: 1 }, { dir: 0 }]);
      expect(sent('match.fire')).toHaveLength(1);
      // The angle went out before the fire.
      expect(events.lastIndexOf('match.angle')).toBeLessThan(events.indexOf('match.fire'));
    });

    test('a double-tap on FIRE sends exactly one match.fire', () => {
      const { scene, root, sent } = setup(undefined, 'current');
      scene.tick(performance.now());
      const fire = root.querySelector<HTMLButtonElement>('[data-fire]')!;
      for (const id of [1, 2, 3]) {
        fire.dispatchEvent(pointer('pointerdown', { id }));
        fire.dispatchEvent(pointer('pointerup', { id }));
      }
      key('keydown', 'Space');
      key('keyup', 'Space');
      expect(sent('match.fire')).toHaveLength(1);
    });

    test('nothing is sent when it is not my turn, or before my turn has started', () => {
      const other = setup(undefined, 'other');
      other.scene.tick(performance.now());
      key('keydown', 'ArrowRight');
      key('keydown', 'Space');
      key('keyup', 'Space');
      key('keydown', 'Digit2');
      expect(other.sent()).toEqual([]);
      key('keyup', 'ArrowRight');
      other.scene.dispose();

      const { scene, match, sent } = setup(undefined, 'current');
      // The server says the turn starts in 2 s (the last shot is still landing).
      const t = match.snapshot().turn!;
      scene.onTurn({ ...t, startsAt: t.startsAt + 2000, deadline: t.deadline + 2000, serverNow: t.startsAt });
      scene.tick(performance.now());
      key('keydown', 'Space');
      key('keyup', 'Space');
      expect(sent()).toEqual([]);
    });

    test('my walk is predicted at once, ahead of the server', () => {
      const { scene, root, sent } = setup(undefined, 'current');
      const now = performance.now();
      scene.tick(now);
      const gauge = () => root.querySelector<HTMLElement>('.hud-move-fill')!.style.width;
      expect(gauge()).toBe('100%');
      key('keydown', 'ArrowRight');
      for (let i = 1; i <= 30; i++) scene.tick(now + i * (1000 / 60));
      scene.tick(now + 600); // HUD refresh
      expect(sent('match.move')).toHaveLength(1);
      // No match.walk has come back, yet the gauge (and the unit) moved: ~30 of 120 units.
      expect(parseFloat(gauge())).toBeLessThan(80);
      key('keyup', 'ArrowRight');
    });

    test('my aim guide is drawn on my turn only', () => {
      const mineScene = setup(undefined, 'current');
      mineScene.scene.tick(performance.now());
      expect(canvasCalls.at(-1)).toContain('setLineDash');
      mineScene.scene.dispose();
      setup(undefined, 'other').scene.tick(performance.now());
      expect(canvasCalls.at(-1)).not.toContain('setLineDash');
    });
  });

  describe('camera free look', () => {
    test('a pan holds the camera until the next shot', () => {
      const { scene, fire } = setup();
      const now = performance.now();
      for (let i = 0; i < 300; i++) scene.tick(now + i * 16); // settle on the first unit
      const settled = { ...cam(scene) };
      const canvas = document.querySelector('canvas')!;
      canvas.dispatchEvent(pointer('pointerdown', { x: 400, y: 300, kind: 'mouse' }));
      window.dispatchEvent(pointer('pointermove', { x: 300, y: 380, kind: 'mouse' }));
      window.dispatchEvent(pointer('pointerup', { x: 300, y: 380, kind: 'mouse' }));
      const panned = { ...cam(scene) };
      // The world moved with the mouse (as far as the map edges allow).
      const z = settled.zoom;
      const want = clampCamera({ x: settled.x + 100 / z, y: settled.y - 80 / z, zoom: z }, window.innerWidth, window.innerHeight, 2400, 1200);
      expect(panned.x).toBeCloseTo(want.x);
      expect(panned.y).toBeCloseTo(want.y);
      expect(Math.hypot(panned.x - settled.x, panned.y - settled.y)).toBeGreaterThan(10);
      for (let i = 300; i < 400; i++) scene.tick(now + i * 16);
      expect(cam(scene).x).toBeCloseTo(panned.x); // not pulled back
      expect(cam(scene).y).toBeCloseTo(panned.y);
      // A shot: follow again.
      scene.onShot(fire(70).msg);
      for (let i = 400; i < 420; i++) scene.tick(now + i * 16);
      expect(Math.hypot(cam(scene).x - panned.x, cam(scene).y - panned.y)).toBeGreaterThan(1);
    });

    test('the wheel zooms about the pointer; the zoom survives a resize; Recenter undoes it', () => {
      const { scene, root } = setup();
      const now = performance.now();
      for (let i = 0; i < 300; i++) scene.tick(now + i * 16);
      const before = { ...cam(scene) };
      const view = { w: window.innerWidth, h: window.innerHeight };
      const at = { x: view.w * 0.7, y: view.h * 0.4 };
      const world = screenToWorld(before, view.w, view.h, at);
      const canvas = root.querySelector('canvas')!;
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true }));
      const zoomed = { ...cam(scene) };
      expect(zoomed.zoom).toBeGreaterThan(before.zoom);
      const still = screenToWorld(zoomed, view.w, view.h, at);
      expect(still.x).toBeCloseTo(world.x);
      expect(still.y).toBeCloseTo(world.y);
      window.dispatchEvent(new Event('resize'));
      for (let i = 300; i < 400; i++) scene.tick(now + i * 16);
      expect(cam(scene).zoom).toBeCloseTo(zoomed.zoom);
      const recenter = root.querySelector<HTMLButtonElement>('.hud-recenter')!;
      expect(recenter.hidden).toBe(false);
      recenter.click();
      for (let i = 400; i < 700; i++) scene.tick(now + i * 16);
      expect(cam(scene).zoom).toBeCloseTo(before.zoom, 3);
      expect(recenter.hidden).toBe(true);
    });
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
    while (shot.msg.unitId !== 'p1') {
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

  describe('the end of the match', () => {
    const result: MatchResult = { winner: 'A', turns: 1, players: [] };

    test('the results come once the final shot has played out and a short beat has passed', () => {
      const onResult = vi.fn();
      const { scene, fire, root } = setup(undefined, 'p1', { onResult });
      const { msg } = fire(70);
      const now = performance.now();
      scene.tick(now);
      scene.onShot({ ...msg, next: null });
      scene.onEnd(result);
      scene.tick(now + msg.durationMs / 2);
      expect(onResult).not.toHaveBeenCalled(); // the killing blow is still in the air
      scene.tick(now + msg.durationMs + 10);
      scene.tick(now + msg.durationMs + END_BEAT_MS - 10);
      expect(onResult).not.toHaveBeenCalled();
      scene.tick(now + msg.durationMs + END_BEAT_MS + 20);
      expect(onResult).toHaveBeenCalledWith(result);
      scene.tick(now + msg.durationMs + END_BEAT_MS + 500);
      expect(onResult).toHaveBeenCalledTimes(1);
      expect(root.querySelector('.hud-callout')!.textContent).not.toMatch(/win|lose|draw/i);
    });

    test('forfeit deaths (match.events) play out before the results too', () => {
      const onResult = vi.fn();
      const { scene } = setup(undefined, 'p1', { onResult });
      const now = performance.now();
      scene.onEvents({ events: [{ t: 0, type: 'death', unitId: 'p2', cause: 'forfeit' }] });
      scene.onEnd(result);
      scene.tick(now + 10);
      scene.tick(now + END_BEAT_MS + 20);
      expect(onResult).not.toHaveBeenCalled();
      scene.tick(now + 5_000);
      scene.tick(now + 5_000 + END_BEAT_MS + 20);
      expect(onResult).toHaveBeenCalledTimes(1);
    });

    test('resuming into an ended match goes to the results after the beat', () => {
      const onResult = vi.fn();
      const { match } = setup();
      const snap = { ...match.snapshot(), turn: null, result };
      const { scene } = setup(snap, 'p1', { onResult });
      const now = performance.now();
      scene.tick(now);
      scene.tick(now + END_BEAT_MS + 1);
      expect(onResult).toHaveBeenCalledWith(result);
    });
  });

  describe('sound', () => {
    const sfx = () => {
      const play = vi.fn();
      const stop = vi.fn();
      const startLoop = vi.fn(() => stop);
      return { play, startLoop, stop, sound: { play, startLoop, muted: false, setMuted: vi.fn() } as unknown as SoundBoard };
    };

    test('a shot sounds as it plays: fire, then each event in its time', () => {
      const { play, sound } = sfx();
      const { scene, fire } = setup(undefined, 'p1', { sound });
      const { msg } = fire(70);
      const events: ShotEvent[] = [
        msg.events[0]!, // the launch, at t = 0
        { t: 100, type: 'explosion', x: 1200, y: 600, radius: 60, weapon: 'cabbage' },
        { t: 110, type: 'damage', unitId: 'p2', amount: 120, hpAfter: 0, direct: true },
        { t: 120, type: 'death', unitId: 'p2', cause: 'hp' },
        { t: 130, type: 'bounce', x: 1000, y: 600 },
        { t: 140, type: 'heal', unitId: 'p1', amount: 50, hpAfter: 900 },
        { t: 150, type: 'teleport', unitId: 'p1', x: 900, y: 600 },
      ];
      const now = performance.now();
      scene.tick(now);
      scene.onShot({ ...msg, events, durationMs: 400 });
      expect(play).not.toHaveBeenCalled(); // the thump is the release's, on the first frame
      scene.tick(now);
      expect(play.mock.calls).toEqual([['fire']]);
      scene.tick(now + 105);
      expect(play.mock.calls.at(-1)).toEqual(['explosion', 60 / 75]);
      scene.tick(now + 200);
      expect(play.mock.calls.slice(1).map((c) => c[0])).toEqual(['explosion', 'hit', 'squish', 'bounce', 'heal', 'teleport']);
    });

    test('the shot is anchored with the injected clocks: server time already elapsed counts', () => {
      const { play, sound } = sfx();
      let perf = 1000;
      // The scene is built with serverNow = Date.now(): this wall clock puts the server 500 ms ahead.
      let wall = Date.now() - 500;
      const { scene, fire } = setup(undefined, 'p1', { sound, perfNow: () => perf, now: () => wall });
      const { msg } = fire(70);
      const events: ShotEvent[] = [msg.events[0]!, { t: 100, type: 'explosion', x: 1200, y: 600, radius: 60, weapon: 'cabbage' }];
      // The shot message arrives 100 ms later than that offset says: the clock eases 10% toward
      // the new sample, so the shot counts as 90 ms in.
      wall = msg.serverNow - 400;
      scene.tick(perf);
      scene.onShot({ ...msg, events, durationMs: 400 });
      scene.tick((perf = 1000 + 5)); // 95 ms into the shot
      expect(play.mock.calls.map((c) => c[0])).toEqual(['fire']);
      scene.tick((perf = 1000 + 15)); // 105 ms
      expect(play.mock.calls.map((c) => c[0])).toEqual(['fire', 'explosion']);
    });

    test('events that come due long after their time (a tab back from hiding) play silently', () => {
      const { play, sound } = sfx();
      const { scene, fire } = setup(undefined, 'p1', { sound });
      const { msg } = fire(70);
      const events: ShotEvent[] = [
        msg.events[0]!, // the launch, at t = 0
        { t: 100, type: 'explosion', x: 1200, y: 600, radius: 60, weapon: 'cabbage' },
        { t: 110, type: 'damage', unitId: 'p2', amount: 120, hpAfter: 0, direct: true },
        { t: 900, type: 'bounce', x: 1000, y: 600 },
      ];
      const now = performance.now();
      scene.tick(now);
      scene.onShot({ ...msg, events, durationMs: 1000 });
      scene.tick(now + 800); // the frames stopped while hidden: 700 ms late (the release too)
      scene.tick(now + 905); // on time again
      expect(play.mock.calls.map((c) => c[0])).toEqual(['bounce']);
    });

    test('a shot cut short by a newer one is skipped silently', () => {
      const { play, sound } = sfx();
      const { scene, fire } = setup(undefined, 'p1', { sound });
      const a = fire(70);
      const b = fire(65);
      scene.onShot(a.msg);
      scene.onShot(b.msg);
      expect(play).not.toHaveBeenCalled();
      // Only the newer one's release sounds.
      scene.tick(performance.now());
      expect(play.mock.calls).toEqual([['fire']]);
    });

    test('my turn starting chimes; somebody else\'s does not', () => {
      const mine = sfx();
      const a = setup(undefined, 'current', { sound: mine.sound });
      a.scene.tick(performance.now() + 5_000);
      expect(mine.play).toHaveBeenCalledWith('turn');
      const theirs = sfx();
      const b = setup(undefined, 'other', { sound: theirs.sound });
      b.scene.tick(performance.now() + 5_000);
      expect(theirs.play).not.toHaveBeenCalledWith('turn');
    });

    test('explosion plays the family boom', () => {
      const { play, sound } = sfx();
      const { scene, fire } = setup(undefined, 'p1', { sound });
      const { msg } = fire(70);
      const events: ShotEvent[] = [
        { t: 100, type: 'explosion', x: 1200, y: 600, radius: 30, weapon: 'bouncy-pea' },
        { t: 120, type: 'explosion', x: 1210, y: 600, radius: 45, weapon: 'carrot-dart' },
        { t: 140, type: 'explosion', x: 1220, y: 600, radius: 75, weapon: 'radish-drill' },
        { t: 160, type: 'explosion', x: 1230, y: 600, radius: 32, weapon: 'popcorn' },
        { t: 180, type: 'explosion', x: 1240, y: 600, radius: 40, weapon: 'hot-chili' },
        { t: 200, type: 'strike', x: 1250, fromY: 500, toY: 620, weapon: 'chili-beam' },
        { t: 220, type: 'explosion', x: 1260, y: 600, radius: 60, weapon: 'cabbage' },
      ];
      const now = performance.now();
      scene.tick(now);
      scene.onShot({ ...msg, events, durationMs: 400 });
      for (let t = 0; t <= 600; t += 10) scene.tick(now + t);
      const booms = play.mock.calls.filter((c) => c[0] !== 'fire' && c[0] !== 'ss-sting');
      expect(booms).toEqual([
        ['boom-pod', 30 / 75], ['boom-salad', 45 / 75], ['boom-root', 1], ['boom-popcorn', 32 / 75],
        ['boom-chili', 40 / 75], ['boom-chili'], ['explosion', 60 / 75],
      ]);
    });

    test('ss impact also plays the sting (once per shot)', () => {
      const { play, sound } = sfx();
      const { scene, fire } = setup(undefined, 'p1', { sound });
      const { msg } = fire(70);
      const events: ShotEvent[] = [
        { t: 600, type: 'explosion', x: 1200, y: 600, radius: 90, weapon: 'mega-melon' },
        { t: 900, type: 'explosion', x: 1300, y: 600, radius: 90, weapon: 'mega-melon' },
      ];
      const now = performance.now();
      scene.tick(now);
      scene.onShot({ ...msg, slot: 'ss', events, durationMs: 1200 });
      for (let t = 0; t <= 1400; t += 10) scene.tick(now + t);
      const names = play.mock.calls.map((c) => c[0]);
      expect(names.filter((n) => n === 'explosion')).toHaveLength(2);
      expect(names.filter((n) => n === 'ss-sting')).toHaveLength(1);
      expect(names.indexOf('ss-sting')).toBe(names.indexOf('explosion') + 1);
      // An S1 explosion never stings.
      const b = sfx();
      const t2 = setup(undefined, 'p1', { sound: b.sound });
      t2.scene.tick(now);
      t2.scene.onShot({ ...t2.fire(70).msg, events: [{ t: 100, type: 'explosion', x: 1200, y: 600, radius: 60, weapon: 'cabbage' }], durationMs: 400 });
      for (let t = 0; t <= 600; t += 10) t2.scene.tick(now + t);
      expect(b.play).not.toHaveBeenCalledWith('ss-sting');
    });

    test('the fire thump plays at the release frame: an SS after its cut-in (t = 500), an S1 at t = 0', () => {
      const { play, sound } = sfx();
      const { scene, fire } = setup(undefined, 'p1', { sound });
      const { msg } = fire(70);
      expect(msg.events[0]).toMatchObject({ t: 0, type: 'projectile' });
      // The server holds an SS back by SS_INTRO_MS: every event shifts.
      const ss: MatchShotMessage = {
        ...msg, slot: 'ss', events: msg.events.map((e) => ({ ...e, t: e.t + SS_INTRO_MS })), durationMs: msg.durationMs + SS_INTRO_MS,
      };
      const now = performance.now();
      scene.tick(now);
      scene.onShot(ss);
      expect(play).not.toHaveBeenCalledWith('fire');
      scene.tick(now + SS_INTRO_MS - 1);
      expect(play).not.toHaveBeenCalledWith('fire');
      scene.tick(now + SS_INTRO_MS);
      expect(play.mock.calls.filter((c) => c[0] === 'fire')).toEqual([['fire']]);
      // An S1 launches at t = 0: its thump is on the shot's first frame.
      const b = sfx();
      const t2 = setup(undefined, 'p1', { sound: b.sound });
      t2.scene.tick(now);
      t2.scene.onShot(t2.fire(70).msg);
      t2.scene.tick(now);
      expect(b.play.mock.calls.filter((c) => c[0] === 'fire')).toEqual([['fire']]);
    });

    test('the SS cut-in sweeps as it starts, for everyone, but not for a late joiner', () => {
      for (const as of ['current', 'other'] as const) {
        const { play, sound } = sfx();
        const { scene, fire } = setup(undefined, as, { sound });
        scene.tick(performance.now());
        scene.onShot({ ...fire(70).msg, slot: 'ss' });
        expect(play.mock.calls.map((c) => c[0]).filter((n) => n !== 'turn'), as).toEqual(['sweep']);
      }
      const { play, sound } = sfx();
      const { scene, fire } = setup(undefined, 'p1', { sound });
      scene.tick(performance.now());
      const { msg } = fire(70);
      // Joined about 400 ms in: the cut-in still shows, but its start is long gone.
      scene.onShot({ ...msg, slot: 'ss', serverNow: msg.serverNow - 450 });
      expect(play).not.toHaveBeenCalledWith('sweep');
      // An S1 shot has no cut-in.
      const s1 = sfx();
      const t3 = setup(undefined, 'p1', { sound: s1.sound });
      t3.scene.onShot(t3.fire(70).msg);
      expect(s1.play).not.toHaveBeenCalledWith('sweep');
    });

    test("Popcorn Storm's sub-shells vary in pitch by up to 15%", () => {
      const { play, sound } = sfx();
      const { scene, fire } = setup(undefined, 'p1', { sound });
      const { msg } = fire(70);
      const events: ShotEvent[] = Array.from({ length: 8 }, (_, i) => (
        { t: 600 + i * 40, type: 'explosion' as const, x: 1000 + i * 30, y: 600, radius: 34, weapon: 'popcorn-storm' as const }
      ));
      const now = performance.now();
      scene.tick(now);
      scene.onShot({ ...msg, slot: 'ss', events, durationMs: 1400 });
      for (let t = 0; t <= 2000; t += 5) scene.tick(now + t);
      const pops = play.mock.calls.filter((c) => c[0] === 'boom-popcorn');
      expect(pops).toHaveLength(8);
      const pitches = pops.map((c) => c[2] as number);
      for (const p of pitches) {
        expect(p).toBeGreaterThanOrEqual(0.85);
        expect(p).toBeLessThanOrEqual(1.15);
      }
      expect(new Set(pitches.map((p) => p.toFixed(3))).size).toBeGreaterThanOrEqual(6);
      // Plain popcorn keeps its pitch.
      const b = sfx();
      const t2 = setup(undefined, 'p1', { sound: b.sound });
      t2.scene.tick(now);
      t2.scene.onShot({ ...t2.fire(70).msg, events: [{ t: 100, type: 'explosion', x: 1200, y: 600, radius: 32, weapon: 'popcorn' }], durationMs: 400 });
      for (let t = 0; t <= 600; t += 10) t2.scene.tick(now + t);
      expect(b.play).toHaveBeenCalledWith('boom-popcorn', 32 / 75);
    });

    test('charging starts the whine and release stops it', () => {
      const { startLoop, stop, sound } = sfx();
      const t = setup(undefined, 'current', { sound });
      const turn = t.match.snapshot().turn!;
      vi.setSystemTime(turn.startsAt + 1);
      let now = performance.now();
      const frame = () => t.scene.tick((now += 16));
      frame();
      expect(startLoop).not.toHaveBeenCalled();
      // Space: whines while held, stops when it fires.
      key('keydown', 'Space');
      frame();
      frame();
      expect(startLoop).toHaveBeenCalledTimes(1);
      expect(startLoop).toHaveBeenCalledWith('charge');
      expect(stop).not.toHaveBeenCalled();
      key('keyup', 'Space');
      frame();
      expect(stop).toHaveBeenCalledTimes(1);
      frame();
      expect(startLoop).toHaveBeenCalledTimes(1);
    });

    test('the whine follows a held power too, and stops on cancel, blur, the turn passing and dispose', () => {
      const { startLoop, stop, sound } = sfx();
      const t = setup(undefined, 'current', { sound });
      const turn = t.match.snapshot().turn!;
      vi.setSystemTime(turn.startsAt + 1);
      const controls = (t.scene as unknown as { controls: { powerHold(p: number): void; holdCancel(): void } }).controls;
      let now = performance.now();
      const frame = () => t.scene.tick((now += 16));
      frame();
      // A drag holding an exact power.
      controls.powerHold(40);
      frame();
      controls.powerHold(55);
      frame();
      expect(startLoop).toHaveBeenCalledTimes(1);
      controls.holdCancel();
      frame();
      expect(stop).toHaveBeenCalledTimes(1);
      // Focus lost: stopped at once, before any frame.
      key('keydown', 'Space');
      frame();
      expect(startLoop).toHaveBeenCalledTimes(2);
      window.dispatchEvent(new Event('blur'));
      expect(stop).toHaveBeenCalledTimes(2);
      frame();
      expect(startLoop).toHaveBeenCalledTimes(2);
      key('keyup', 'Space');
      // The turn passes (a shot plays) while a pull is held.
      controls.powerHold(70);
      frame();
      expect(startLoop).toHaveBeenCalledTimes(3);
      t.scene.onShot(t.fire(30).msg);
      frame();
      expect(stop).toHaveBeenCalledTimes(3);
      // Disposed mid-charge.
      const d = sfx();
      const t2 = setup(undefined, 'current', { sound: d.sound });
      vi.setSystemTime(t2.match.snapshot().turn!.startsAt + 1);
      t2.scene.tick(now);
      key('keydown', 'Space');
      t2.scene.tick(now + 16);
      expect(d.startLoop).toHaveBeenCalledTimes(1);
      t2.scene.dispose();
      expect(d.stop).toHaveBeenCalledTimes(1);
      key('keyup', 'Space');
    });

    test('the HUD has a mute toggle when there is sound', () => {
      const { sound } = sfx();
      const { root } = setup(undefined, 'p1', { sound });
      expect(root.querySelector('.hud .mute-toggle')).not.toBeNull();
      const plain = setup();
      expect(plain.root.querySelector('.mute-toggle')).toBeNull();
    });
  });

  describe('chat', () => {
    test('match chat shows in the HUD overlay', () => {
      const { scene, root } = setup();
      scene.onChat({ channel: 'all', from: 'Tofu', text: 'gg', at: 1 });
      expect(root.querySelector('.hud .match-chat')!.textContent).toMatch(/Tofu gg/);
    });

    test('Space and the arrows typed into the chat never move the unit or fire', () => {
      const { scene, root, sent } = setup(undefined, 'current');
      scene.tick(performance.now());
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const input = root.querySelector<HTMLInputElement>('.match-chat .chat-input')!;
      expect(document.activeElement).toBe(input);
      for (const [code, key] of [['Space', ' '], ['ArrowLeft', 'ArrowLeft'], ['ArrowUp', 'ArrowUp'], ['KeyZ', 'z'], ['Digit2', '2']]) {
        input.dispatchEvent(new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true }));
        input.dispatchEvent(new KeyboardEvent('keyup', { code, key, bubbles: true, cancelable: true }));
      }
      expect(sent().filter((x) => x.event.startsWith('match.') && x.event !== 'match.chat')).toEqual([]);
    });
  });

  describe('drag readout', () => {
    type Internals = {
      aimScreen(c: Camera): { pivot: { x: number; y: number }; handle: { x: number; y: number }; body: { x: number; y: number } } | null;
      mine(): { x: number; y: number };
      drag: { kind: 'pull' | 'bar' | null };
      controls: { holdCancel(): void; setAngle(deg: number): void; aim(): { angle: number; min: number; max: number } | null };
      readout: unknown;
      viewW: number;
      viewH: number;
    };
    /**
     * The scene's canvas context from now on: the texts it draws, and `chip(text)`, the rounded
     * rect (x, y, w, h) drawn last before that text (the readout chip's box).
     */
    const drawn = () => {
      const ctx = vi.mocked(HTMLCanvasElement.prototype.getContext).mock.results.at(-1)!.value as Record<string, unknown>;
      const texts: string[] = [];
      const log: Array<string | number[]> = [];
      ctx.fillText = (t: string) => { texts.push(t); log.push(t); };
      ctx.roundRect = (...a: number[]) => { log.push(a); };
      const chip = (text: string) => {
        const i = log.indexOf(text);
        return log.slice(0, i).reverse().find((x): x is number[] => Array.isArray(x))!;
      };
      return { texts, chip };
    };
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    const inner = (scene: BattleScene) => scene as unknown as Internals;
    /** Plays as whoever has the first turn, with that turn running. */
    const myTurn = () => {
      const t = setup(undefined, 'current');
      vi.setSystemTime(t.match.snapshot().turn!.startsAt + 1);
      t.scene.tick(performance.now());
      return t;
    };

    test('aimScreen is available to mouse players on my turn', () => {
      const { scene } = myTurn();
      const s = inner(scene).aimScreen(cam(scene))!;
      expect(s).not.toBeNull();
      const u = inner(scene).mine();
      const expected = worldToScreen(cam(scene), inner(scene).viewW, inner(scene).viewH, { x: u.x, y: u.y - 60 });
      expect(s.body.x).toBeCloseTo(expected.x);
      expect(s.body.y).toBeCloseTo(expected.y);
    });

    test('aimScreen is null when it is not my turn', () => {
      const { scene } = setup(undefined, 'other');
      scene.tick(performance.now());
      expect(inner(scene).aimScreen(cam(scene))).toBeNull();
    });

    test('chip stays inside the view', () => {
      const r = { kind: 'pull' as const, pointer: { x: 2, y: 2 }, angle: 45, power: 80 };
      for (const body of [{ x: 200, y: 150 }, { x: -50, y: 150 }]) {
        const c = chipRect(r, body, 60, 400, 300);
        expect(c.x).toBeGreaterThanOrEqual(8);
        expect(c.y).toBeGreaterThanOrEqual(8);
        expect(c.x + c.w).toBeLessThanOrEqual(392);
        expect(c.y + c.h).toBeLessThanOrEqual(292);
      }
      const far = chipRect({ ...r, kind: 'bar', pointer: { x: 399, y: 299 } }, { x: 0, y: 0 }, 60, 400, 300);
      expect(far.x + far.w).toBeLessThanOrEqual(392);
      expect(far.y + far.h).toBeLessThanOrEqual(292);
    });

    test('chip sits 48 px up and toward the body; a bar chip straight above', () => {
      const pull = chipRect({ kind: 'pull', pointer: { x: 200, y: 200 }, angle: 1, power: 1 }, { x: 300, y: 100 }, 40, 800, 600);
      expect(pull.x + pull.w / 2).toBeCloseTo(248);
      expect(pull.y + pull.h / 2).toBeCloseTo(152);
      const bar = chipRect({ kind: 'bar', pointer: { x: 200, y: 200 }, angle: 1, power: 1 }, { x: 300, y: 100 }, 40, 800, 600);
      expect(bar.x + bar.w / 2).toBeCloseTo(200);
    });

    test('a bar chip sits above the HUD centre column, whatever the pointer', () => {
      for (const pointer of [{ x: 200, y: 610 }, { x: 200, y: 300 }, { x: 840, y: 380 }]) {
        const c = chipRect({ kind: 'bar', pointer, angle: 45, power: 9 }, { x: 0, y: 0 }, 40, 844, 390, 282);
        expect(c.y + c.h).toBeLessThanOrEqual(282 - 8);
        expect(c.x).toBeGreaterThanOrEqual(8);
        expect(c.x + c.w).toBeLessThanOrEqual(844 - 8);
      }
      // The x follows the pointer.
      const c = chipRect({ kind: 'bar', pointer: { x: 300, y: 300 }, angle: 45, power: 9 }, { x: 0, y: 0 }, 40, 844, 390, 282);
      expect(c.x + c.w / 2).toBeCloseTo(300);
    });

    test('the scene draws the bar chip above the HUD centre column (items and bar)', () => {
      const { scene, root } = myTurn();
      vi.spyOn(root.querySelector('.hud-center')!, 'getBoundingClientRect').mockReturnValue(rect(300, 600, 420, 160));
      const { texts, chip: chipOf } = drawn();
      scene.show({ kind: 'bar', pointer: { x: 400, y: 700 }, angle: 45, power: 30 });
      scene.tick(performance.now());
      const text = texts.find((t) => t.endsWith(' · 30'))!;
      expect(text).toBeDefined();
      const chip = chipOf(text);
      expect(chip[1]! + chip[3]!).toBeLessThanOrEqual(600 - 8);
      expect(chip[0]! + chip[2]! / 2).toBeCloseTo(400);
    });

    test('the bar chip shows the live angle when ↑ ↓ aim during the drag', () => {
      const { scene, root } = myTurn();
      const bar = root.querySelector<HTMLElement>('[data-power-bar]')!;
      vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(rect(100, 700, 200, 10));
      bar.dispatchEvent(pointer('pointerdown', { x: 150, y: 705, id: 5 }));
      bar.dispatchEvent(pointer('pointermove', { x: 200, y: 705, id: 5 }));
      expect(inner(scene).drag.kind).toBe('bar');
      const controls = inner(scene).controls;
      const aim = controls.aim()!;
      const next = aim.angle + (aim.angle + 10 <= aim.max ? 10 : -10);
      controls.setAngle(next);
      const { texts } = drawn();
      scene.tick(performance.now());
      expect(texts).toContain(`${next}° · 50`);
      bar.dispatchEvent(pointer('pointercancel', { x: 200, y: 705, id: 5 }));
    });

    for (const how of ['window blur', 'hiding the tab'] as const) {
      test(`${how} cancels a touch pull: no shot on the later release, the readout cleared`, () => {
        const { scene, sent } = myTurn();
        const holdCancel = vi.spyOn(inner(scene).controls, 'holdCancel');
        const s = inner(scene).aimScreen(cam(scene))!;
        const canvas = document.querySelector('canvas')!;
        canvas.dispatchEvent(pointer('pointerdown', { x: s.body.x, y: s.body.y }));
        canvas.dispatchEvent(pointer('pointermove', { x: s.pivot.x - 100, y: s.pivot.y + 60 }));
        expect(inner(scene).drag.kind).toBe('pull');
        expect(inner(scene).readout).not.toBeNull();
        if (how === 'window blur') window.dispatchEvent(new Event('blur'));
        else {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          try {
            document.dispatchEvent(new Event('visibilitychange'));
          } finally {
            delete (document as { hidden?: boolean }).hidden;
          }
        }
        expect(holdCancel).toHaveBeenCalledTimes(1);
        expect(inner(scene).drag.kind).toBeNull();
        expect(inner(scene).readout).toBeNull();
        vi.advanceTimersByTime(200);
        canvas.dispatchEvent(pointer('pointerup', { x: s.pivot.x - 100, y: s.pivot.y + 60 }));
        expect(sent('match.fire')).toEqual([]);
        expect(holdCancel).toHaveBeenCalledTimes(1);
      });
    }

    test('a touch pull dropped by a blur: its finger lifting later does not fire a bar drag started since', () => {
      const { scene, root, sent } = myTurn();
      const s = inner(scene).aimScreen(cam(scene))!;
      const canvas = document.querySelector('canvas')!;
      canvas.dispatchEvent(pointer('pointerdown', { x: s.body.x, y: s.body.y, id: 1 }));
      canvas.dispatchEvent(pointer('pointermove', { x: s.pivot.x - 100, y: s.pivot.y + 60, id: 1 }));
      window.dispatchEvent(new Event('blur'));
      expect(inner(scene).drag.kind).toBeNull();
      // Back in focus, another finger drags the power bar, and holds it.
      const bar = root.querySelector<HTMLElement>('[data-power-bar]')!;
      vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(rect(100, 700, 200, 10));
      bar.dispatchEvent(pointer('pointerdown', { x: 150, y: 705, id: 5 }));
      bar.dispatchEvent(pointer('pointermove', { x: 250, y: 705, id: 5 }));
      expect(inner(scene).drag.kind).toBe('bar');
      vi.advanceTimersByTime(200);
      // The old pull finger lifts: nothing fires, and the bar drag carries on.
      canvas.dispatchEvent(pointer('pointerup', { x: s.pivot.x - 100, y: s.pivot.y + 60, id: 1 }));
      expect(sent('match.fire')).toEqual([]);
      expect(inner(scene).drag.kind).toBe('bar');
      // The bar's own release fires it, as ever.
      bar.dispatchEvent(pointer('pointerup', { x: 250, y: 705, id: 5 }));
      expect(sent('match.fire')).toHaveLength(1);
    });

    test('a pull draws its band and the chip text; clears when my turn ends', () => {
      const { scene, fire } = myTurn();
      const calls = canvasCalls.at(-1)!;
      const texts: string[] = [];
      const ctx = vi.mocked(HTMLCanvasElement.prototype.getContext).mock.results.at(-1)!.value as Record<string, unknown>;
      ctx.fillText = (t: string) => { texts.push(t); };
      const s = inner(scene).aimScreen(cam(scene))!;
      scene.show({ kind: 'pull', pointer: { x: s.pivot.x - 90, y: s.pivot.y + 40 }, angle: 33, power: 57 });
      calls.length = 0;
      scene.tick(performance.now());
      expect(texts).toContain('33° · 57');
      expect(calls).toContain('roundRect');
      expect(calls.filter((c) => c === 'lineTo').length).toBeGreaterThan(1);
      // The turn ends (my shot plays): the readout is gone.
      scene.onShot(fire(50).msg);
      scene.tick(performance.now() + 16);
      texts.length = 0;
      scene.tick(performance.now() + 32);
      expect(texts).not.toContain('33° · 57');
    });

    test('a mouse pull from my unit is dropped when my turn ends; the release does not fire', () => {
      const { scene, fire, sent } = myTurn();
      const s = inner(scene).aimScreen(cam(scene))!;
      const canvas = document.querySelector('canvas')!;
      canvas.dispatchEvent(pointer('pointerdown', { x: s.body.x, y: s.body.y, kind: 'mouse' }));
      window.dispatchEvent(pointer('pointermove', { x: s.pivot.x - 100, y: s.pivot.y + 60, kind: 'mouse' }));
      expect(inner(scene).drag.kind).toBe('pull');
      expect(inner(scene).readout).not.toBeNull();
      // The turn ends (the shot of my timeout plays) with the mouse still held.
      scene.onShot(fire(50).msg);
      scene.tick(performance.now() + 16);
      expect(inner(scene).drag.kind).toBeNull();
      expect(inner(scene).readout).toBeNull();
      window.dispatchEvent(pointer('pointerup', { x: s.pivot.x - 100, y: s.pivot.y + 60, kind: 'mouse' }));
      expect(sent('match.fire')).toEqual([]);
    });

    describe('the e2e aim hook', () => {
      const query = (search: string) => history.replaceState(null, '', `/${search}`);
      afterEach(() => query(''));
      const xy = (p: { x: number; y: number }) => `${Math.round(p.x)},${Math.round(p.y)}`;

      test('with ?e2e the canvas carries my body and pivot on screen on my turn, and drops them after', () => {
        query('?e2e');
        const { scene, fire } = myTurn();
        const canvas = document.querySelector('canvas')!;
        const s = inner(scene).aimScreen(cam(scene))!;
        expect(canvas.dataset.aimBody).toBe(xy(s.body));
        expect(canvas.dataset.aimPivot).toBe(xy(s.pivot));
        // My shot plays: not my turn any more.
        scene.onShot(fire(50).msg);
        scene.tick(performance.now() + 16);
        expect(canvas.dataset.aimBody).toBeUndefined();
        expect(canvas.dataset.aimPivot).toBeUndefined();
      });

      test('with ?e2e the canvas carries the readout chip (screen px) while one shows', () => {
        query('?e2e');
        const { scene } = myTurn();
        const canvas = document.querySelector('canvas')!;
        const { texts, chip } = drawn();
        scene.show({ kind: 'bar', pointer: { x: 400, y: 700 }, angle: 45, power: 30 });
        scene.tick(performance.now() + 16);
        const [x, y, w, h] = chip(texts.find((t) => t.endsWith(' · 30'))!);
        expect(canvas.dataset.readoutChip).toBe([x, y, w, h].map((v) => Math.round(v!)).join(','));
        scene.show(null);
        scene.tick(performance.now() + 32);
        expect(canvas.dataset.readoutChip).toBeUndefined();
      });

      test('without ?e2e the canvas carries nothing', () => {
        const { scene } = myTurn();
        scene.show({ kind: 'bar', pointer: { x: 400, y: 700 }, angle: 45, power: 30 });
        scene.tick(performance.now() + 16);
        const canvas = document.querySelector('canvas')!;
        expect(canvas.dataset.aimBody).toBeUndefined();
        expect(canvas.dataset.aimPivot).toBeUndefined();
        expect(canvas.dataset.readoutChip).toBeUndefined();
      });
    });

    test('with the camera pushed in, the aim is grabbed where it is drawn: handle, pivot and body', () => {
      vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: q === '(pointer: coarse)', addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
      history.replaceState(null, '', '/?e2e');
      try {
        const { scene } = myTurn();
        const canvas = document.querySelector('canvas')!;
        // Looked away a little, so a push-in about the view's centre moves my unit on screen.
        (scene as unknown as { pan(dx: number, dy: number): void }).pan(160, 90);
        // An impact's push-in, still easing back as my turn starts.
        (scene as unknown as { push: number }).push = 1.08;
        const ctx = vi.mocked(HTMLCanvasElement.prototype.getContext).mock.results.at(-1)!.value as Record<string, unknown>;
        const transforms: number[][] = [];
        ctx.transform = (...a: number[]) => { transforms.push(a); };
        vi.mocked(drawHandle).mockClear();
        scene.tick(performance.now() + 16);
        expect((scene as unknown as { push: number }).push).toBeGreaterThan(1.05);
        // The world as drawn this frame (the one world transform), and my unit's body in it.
        const [z, , , , e, f] = transforms.at(-1)!;
        const u = inner(scene).mine();
        const body = { x: u.x * z! + e!, y: (u.y - 60) * z! + f! };
        expect(Math.abs(body.x - inner(scene).viewW / 2)).toBeGreaterThan(50);
        const [, pivot, handle] = vi.mocked(drawHandle).mock.calls.at(-1)!;
        // What the touch and drag controllers hit-test with.
        const grab = (inner(scene).drag as unknown as { getAim(): AimScreen | null }).getAim()!;
        for (const [got, want] of [[grab.body, body], [grab.pivot, pivot], [grab.handle, handle]] as const) {
          expect(got.x).toBeCloseTo(want.x, 6);
          expect(got.y).toBeCloseTo(want.y, 6);
        }
        // And what the e2e drag tests are told.
        const xy = (p: { x: number; y: number }) => `${Math.round(p.x)},${Math.round(p.y)}`;
        expect(canvas.dataset.aimBody).toBe(xy(body));
        expect(canvas.dataset.aimPivot).toBe(xy(pivot));
      } finally {
        history.replaceState(null, '', '/');
      }
    });

    test('the handle is drawn only on touch screens', () => {
      const arcs = () => {
        const { scene } = myTurn();
        const calls = canvasCalls.at(-1)!;
        calls.length = 0;
        scene.tick(performance.now());
        return calls.filter((c) => c === 'arc').length;
      };
      const mouse = arcs();
      vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({ matches: q === '(pointer: coarse)', addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
      expect(arcs()).toBeGreaterThan(mouse);
    });
  });

  describe('impact presentation', () => {
    interface UnitLike { unit: { id: string }; x: number; y: number; hp: number }
    interface Internals {
      fx: BattleFx;
      shotMs: number;
      push: number;
      shotFrame: { projectiles: { x: number; y: number }[] } | null;
      units: UnitLike[];
      shot: unknown;
    }
    const inner = (scene: BattleScene) => scene as unknown as Internals;
    const unit = (scene: BattleScene, id: string) => inner(scene).units.find((u) => u.unit.id === id)!;
    /** p2's poses as drawn (the pose object is reused: copy what matters). */
    const watchPoses = () => {
      const poses: { x: number; y: number; expression: string; squashX: number; squashY: number; tint: number }[] = [];
      const real = art.drawUnit;
      vi.spyOn(art, 'drawUnit').mockImplementation((ctx, vehicle, look, pose) => {
        if (look.character === 'avocado') poses.push({ x: pose.x, y: pose.y, expression: pose.expression, squashX: pose.squashX, squashY: pose.squashY, tint: pose.tint });
        real(ctx, vehicle, look, pose);
      });
      return poses;
    };
    /** Ticks in `step` ms frames from `from` to `to` (relative to t0). */
    const run = (scene: BattleScene, t0: number, from: number, to: number, step = 10) => {
      for (let r = from; r <= to; r += step) scene.tick(t0 + r);
    };
    const ssBoom = (x: number, y: number, t = 100): ShotEvent => ({ t, type: 'explosion', x, y, radius: 75, weapon: 'mega-melon' });
    const elapsedAt = (ms: number) => Date.now() - ms / 0.9; // the clock eases 10% toward an older sample

    test('playback holds during a hit-stop', () => {
      const { scene, fire } = setup();
      const { msg } = fire(70);
      const boom = msg.events.find((e) => e.type === 'explosion')!;
      const freeze = planBends(findImpacts(msg.events), []).find((b) => b.kind === 'freeze' && b.at === boom.t);
      expect(freeze?.kind).toBe('freeze');
      const holdMs = freeze!.kind === 'freeze' ? freeze!.ms : 0;
      const apply = vi.spyOn(TerrainLayer.prototype, 'apply');
      const t0 = performance.now();
      scene.tick(t0);
      scene.onShot(msg);
      let r = 0;
      while (inner(scene).shotMs < boom.t) scene.tick(t0 + (r += 2));
      expect(inner(scene).shotMs).toBe(boom.t);
      const fired = apply.mock.calls.length;
      expect(fired).toBeGreaterThan(0); // the crater came with the explosion
      const flying = JSON.stringify(inner(scene).shotFrame!.projectiles);
      for (let k = 4; k < holdMs - 4; k += 4) {
        scene.tick(t0 + r + k);
        expect(inner(scene).shotMs).toBe(boom.t);
        expect(apply.mock.calls.length).toBe(fired);
        expect(JSON.stringify(inner(scene).shotFrame!.projectiles)).toBe(flying);
      }
      scene.tick(t0 + msg.durationMs - 150);
      expect(inner(scene).shotMs).toBe(msg.durationMs - 150);
    });

    test('extras are not warped', () => {
      const play = vi.fn();
      const sound = { play, startLoop: vi.fn(() => vi.fn()), muted: false, setMuted: vi.fn() } as unknown as SoundBoard;
      const { scene, fire } = setup(undefined, 'p1', { sound });
      const { msg } = fire(70);
      const boom = msg.events.find((e) => e.type === 'explosion')!;
      const t0 = performance.now();
      scene.tick(t0);
      scene.onShot(msg);
      let r = 0;
      while (inner(scene).shotMs < boom.t) scene.tick(t0 + (r += 2));
      // Mid-freeze, an item's events arrive: they play on real time (the extras start at perfNow = t0).
      scene.onEvents({ events: [{ t: r + 20, type: 'bounce', x: 900, y: 500 }] });
      scene.tick(t0 + r + 10);
      expect(play).not.toHaveBeenCalledWith('bounce');
      scene.tick(t0 + r + 24);
      expect(play).toHaveBeenCalledWith('bounce');
      expect(inner(scene).shotMs).toBe(boom.t); // the shot itself is still held
    });

    test('the impact glow is drawn before the units', () => {
      const { scene, fire } = setup();
      const a = fire(70);
      const t0 = performance.now();
      scene.tick(t0);
      scene.onShot({ ...a.msg, events: [ssBoom(1200, 600)], durationMs: 3000 });
      const order: string[] = [];
      vi.spyOn(inner(scene).fx, 'drawUnderlay').mockImplementation(() => void order.push('underlay'));
      vi.spyOn(art, 'drawUnit').mockImplementation(() => void order.push('unit'));
      run(scene, t0, 10, 160);
      expect(order[0]).toBe('underlay');
      expect(order.indexOf('underlay')).toBeLessThan(order.indexOf('unit'));
      vi.mocked(art.drawUnit).mockRestore();
    });

    describe('push-in goal', () => {
      const pushAfter = (events: ShotEvent[], slot: 's1' | 'ss', checks: number[], level?: string) => {
        if (level) localStorage.setItem('game.motion', level);
        try {
          const { scene, fire } = setup();
          const { msg } = fire(70);
          const t0 = performance.now();
          scene.tick(t0);
          scene.onShot({ ...msg, slot, events, durationMs: 6000 });
          return checks.map((at, i) => {
            run(scene, t0, i ? checks[i - 1]! + 10 : 0, at);
            return inner(scene).push;
          });
        } finally {
          localStorage.removeItem('game.motion');
        }
      };
      const subShell = (t: number): ShotEvent => ({ t, type: 'explosion', x: 1200, y: 600, radius: 34, weapon: 'popcorn-storm' });

      test('an SS landing pushes in to 1.16 and stays there for the shot', () => {
        expect(PUSH_IN_SS).toBe(1.16);
        const [first, later] = pushAfter([subShell(100), subShell(2500), subShell(2540)], 'ss', [2000, 4500]);
        expect(first).toBeCloseTo(1.16, 2);
        expect(later).toBeCloseTo(1.16, 2);
      });

      test('S1 pushes in to 1.08', () => {
        const [p] = pushAfter([{ t: 100, type: 'explosion', x: 1200, y: 600, radius: 32, weapon: 'popcorn' }], 's1', [2000]);
        expect(p).toBeCloseTo(1.08, 2);
      });

      test('motion Off pushes in to neither', () => {
        const [ss] = pushAfter([subShell(100)], 'ss', [2000], 'off');
        expect(ss).toBe(1);
        const [s1] = pushAfter([{ t: 100, type: 'explosion', x: 1200, y: 600, radius: 32, weapon: 'popcorn' }], 's1', [2000], 'off');
        expect(s1).toBe(1);
      });
    });

    test('fastForward clears flash, lettering and push-in', () => {
      const { scene, fire } = setup();
      const a = fire(70);
      const b = fire(65);
      const t0 = performance.now();
      scene.tick(t0);
      scene.onShot({ ...a.msg, events: [ssBoom(1200, 600)], durationMs: 3000 });
      run(scene, t0, 10, 160);
      const fx = inner(scene).fx;
      expect(fx.flashAlpha).toBeGreaterThan(0);
      expect(fx.lettering).not.toBeNull();
      run(scene, t0, 170, 400);
      expect(fx.lettering).not.toBeNull();
      expect(inner(scene).push).toBeGreaterThan(1);
      scene.onShot(b.msg); // a new shot: the old one is fast-forwarded
      expect(fx.flashAlpha).toBe(0);
      expect(fx.lettering).toBeNull();
      expect(inner(scene).push).toBe(1);
    });

    test('late events (elapsed > LATE_SOUND_MS) spawn no particles', () => {
      const { scene, fire } = setup();
      const { msg } = fire(70);
      const boom = msg.events.find((e) => e.type === 'explosion')!;
      const scorch = vi.spyOn(TerrainLayer.prototype, 'scorch');
      const apply = vi.spyOn(TerrainLayer.prototype, 'apply');
      const t0 = performance.now();
      scene.tick(t0);
      // Joined 400 ms after the explosion: it comes due late, so it plays silently.
      scene.onShot({ ...msg, serverNow: elapsedAt(boom.t + 400) });
      scene.tick(t0 + 16);
      const fx = inner(scene).fx;
      expect(apply).toHaveBeenCalled();
      expect(scorch).toHaveBeenCalled(); // craters and scorch still apply
      expect(fx.particles.count).toBe(0);
      expect(fx.lettering).toBeNull();
      expect(fx.flashAlpha).toBe(0);
      expect(fx.trauma.value).toBe(0);
    });

    test('huge dt (5 s) after an impact: no NaN unit positions, particles ≤ 300', () => {
      const { scene, fire } = setup();
      const { msg } = fire(70);
      const p2 = unit(scene, 'p2');
      const poses = watchPoses();
      const t0 = performance.now();
      scene.tick(t0);
      scene.onShot({
        ...msg,
        events: [
          ssBoom(p2.x, p2.y - 25),
          { t: 100, type: 'damage', unitId: 'p2', amount: 50, hpAfter: p2.hp - 50, direct: true },
        ],
        durationMs: 9000,
      });
      run(scene, t0, 10, 300);
      const fx = inner(scene).fx;
      expect(fx.particles.count).toBeGreaterThan(0);
      poses.length = 0;
      scene.tick(t0 + 5300); // the tab was hidden for 5 s
      // The warp did not stall: presentation has caught up with real time.
      expect(inner(scene).shotMs).toBeCloseTo(5300, 3);
      expect(fx.particles.count).toBeLessThanOrEqual(MAX_PARTICLES);
      expect(fx.lettering).toBeNull();
      for (const u of inner(scene).units) expect(Number.isFinite(u.x) && Number.isFinite(u.y)).toBe(true);
      expect(poses.length).toBeGreaterThan(0);
      for (const p of poses) expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.squashX)).toBe(true);
      run(scene, t0, 5310, 5400);
      expect(fx.particles.count).toBeLessThanOrEqual(MAX_PARTICLES);
    });

    test('joining mid-shot starts the warp at the right presentation time: bends behind the join are not applied', () => {
      const { scene, fire } = setup();
      const { msg } = fire(70);
      const boom = msg.events.find((e) => e.type === 'explosion')!;
      // Join 100 ms after the impact: had its freeze (and the catch-up after it) been kept, the
      // presentation would still lag real time here.
      const freeze = planBends(findImpacts(msg.events), []).find((b) => b.kind === 'freeze' && b.at === boom.t);
      expect(freeze).toBeDefined();
      const joinAt = boom.t + 100;
      expect(msg.durationMs - 150).toBeGreaterThan(joinAt);
      const apply = vi.spyOn(TerrainLayer.prototype, 'apply');
      const t0 = performance.now();
      scene.tick(t0);
      scene.onShot({ ...msg, serverNow: elapsedAt(joinAt) });
      scene.tick(t0);
      expect(inner(scene).shotMs).toBeCloseTo(joinAt, 3);
      expect(apply).toHaveBeenCalledTimes(msg.events.filter((e) => e.type === 'terrain' && e.t <= joinAt).length);
      scene.tick(t0 + 20);
      expect(inner(scene).shotMs).toBeCloseTo(joinAt + 20, 3); // no held time to catch up
      scene.tick(t0 + msg.durationMs - joinAt - 150);
      expect(inner(scene).shotMs).toBeCloseTo(msg.durationMs - 150, 3);
    });

    /**
     * Plays `msg` with a spy look-ahead for its family that schedules a timer for the boom; the
     * last frame before the shot was `gap` ms before it arrived, and the viewer joined `joinAt` in.
     */
    const lookAheadAtBoom = (joinAt: number, gap: number) => {
      const { scene, fire } = setup();
      const { msg } = fire(70);
      const boom = msg.events.find((e) => e.type === 'explosion')!;
      expect(boom.t).toBeGreaterThan(joinAt + 100);
      const family = FAMILY_FX[findImpacts(msg.events)[0]!.vehicle];
      const real = family.onShotStart;
      const seen = { events: 0, pendingAfterFirstFrame: 0, shotMsAtBoom: Number.NaN, shotMsBefore: Number.NaN, boomT: boom.t };
      let fired = false;
      family.onShotStart = (fx, _impacts, start, events) => {
        seen.events = events.length;
        fx.later(start + boom.t, () => (fired = true));
      };
      try {
        const t0 = performance.now();
        scene.tick(t0 - gap);
        scene.onShot(joinAt ? { ...msg, serverNow: elapsedAt(joinAt) } : msg);
        scene.tick(t0 + 10);
        seen.pendingAfterFirstFrame = inner(scene).fx.pendingLater;
        // The presentation time of the frame the timer fired on, and of the frame before it.
        for (let r = 20; r <= boom.t - joinAt + 100 && !fired; r += 10) {
          seen.shotMsBefore = inner(scene).shotMs;
          scene.tick(t0 + r);
          if (fired) seen.shotMsAtBoom = inner(scene).shotMs;
        }
      } finally {
        family.onShotStart = real;
      }
      expect(seen.events).toBe(msg.events.length);
      return seen;
    };

    test("a family's look-ahead is timed from the shot's t = 0, also when joining mid-shot", () => {
      for (const joinAt of [0, 300]) {
        const seen = lookAheadAtBoom(joinAt, 0);
        // Fired on the frame the boom plays: the first whose presentation time reaches boom.t.
        expect(seen.shotMsBefore).toBeLessThan(seen.boomT);
        expect(seen.shotMsAtBoom).toBeGreaterThanOrEqual(seen.boomT);
      }
    });

    test("the look-ahead keeps presentation time after a stall before the shot (400 ms gap)", () => {
      const seen = lookAheadAtBoom(0, 400);
      expect(seen.shotMsBefore).toBeLessThan(seen.boomT);
      expect(seen.shotMsAtBoom).toBeGreaterThanOrEqual(seen.boomT);
    });

    test('the look-ahead survives a hidden tab before the shot (gap over 1000 ms)', () => {
      const seen = lookAheadAtBoom(0, 1500);
      expect(seen.pendingAfterFirstFrame).toBeGreaterThan(0);
      expect(seen.shotMsBefore).toBeLessThan(seen.boomT);
      expect(seen.shotMsAtBoom).toBeGreaterThanOrEqual(seen.boomT);
    });

    test('groundbreaker aftershocks survive the catch-up and snap when its impact is the last event', () => {
      const { scene, fire } = setup();
      const { msg } = fire(70);
      const t0 = performance.now();
      scene.tick(t0);
      // The impact is the shot's last event, so the shot ends SETTLE_TAIL_MS (900) after it.
      scene.onShot({
        ...msg,
        events: [
          { t: 0, type: 'projectile', id: 1, weapon: 'groundbreaker', path: [[400, 300], [500, 350], [600, 400]] },
          { t: 300, type: 'explosion', x: 600, y: 400, radius: 70, weapon: 'groundbreaker' },
        ],
        durationMs: 1200,
      });
      const add = vi.spyOn(inner(scene).fx.trauma, 'add');
      run(scene, t0, 10, 600);
      expect(add.mock.calls).toEqual([[0.8]]);
      // A stalled frame: presentation jumps from ~500 to ~940, the first aftershock (at 550) coming
      // due ~390 ms late.
      scene.tick(t0 + 950);
      run(scene, t0, 960, 1600);
      expect(add.mock.calls).toEqual([[0.8], [0.35], [0.35]]);
    });

    test("a shot's lingering marks fade out within 250 ms of its end, and its follow-on timers never fire", () => {
      const lasts: Extract<ShotEvent, { type: 'explosion' | 'strike' }>[] = [
        { t: 300, type: 'explosion', x: 600, y: 400, radius: 70, weapon: 'groundbreaker' }, // cracks, aftershocks at +250, +550
        { t: 300, type: 'strike', x: 600, fromY: 400, toY: 520, weapon: 'chili-beam' }, // a molten shaft, a scorch dot
      ];
      for (const last of lasts) {
        const { scene, fire } = setup();
        const { msg } = fire(70);
        const t0 = performance.now();
        scene.tick(t0);
        scene.onShot({
          ...msg,
          events: [{ t: 0, type: 'projectile', id: 1, weapon: last.weapon, path: [[400, 300], [500, 350], [600, 400]] }, last],
          durationMs: 400,
        });
        const fx = inner(scene).fx;
        const add = vi.spyOn(fx.trauma, 'add');
        run(scene, t0, 10, 390);
        expect(fx.liveDecals().length, last.weapon).toBeGreaterThan(0);
        const traumas = add.mock.calls.length;
        // The shot ends (the next turn starts).
        let r = 390;
        while (inner(scene).shot && r < 3000) scene.tick(t0 + (r += 10));
        expect(inner(scene).shot).toBeNull();
        const endAt = r;
        expect(fx.pendingLater, last.weapon).toBe(0);
        scene.tick(t0 + endAt + 100);
        expect(fx.liveDecals().length, `${last.weapon}: fading, not cut`).toBeGreaterThan(0);
        scene.tick(t0 + endAt + 250);
        expect(fx.liveDecals(), last.weapon).toEqual([]);
        run(scene, t0, endAt + 260, endAt + 1500, 50);
        expect(add.mock.calls.length, `${last.weapon}: no aftershock`).toBe(traumas);
      }
    });

    test("bounces and drill entries kick up the shooter family's dust", () => {
      const { scene, fire } = setup();
      const { msg } = fire(70);
      const t0 = performance.now();
      const colours = (events: ShotEvent[], from: number, to: number): string[] => {
        scene.tick(t0);
        scene.onShot({ ...msg, events, durationMs: 2000 });
        run(scene, t0, 10, from - 10);
        const spawn = vi.spyOn(inner(scene).fx.particles, 'spawn');
        run(scene, t0, from, to);
        const out = spawn.mock.calls.map(([sp]) => sp.color);
        spawn.mockRestore();
        return out;
      };
      const pod = colours([
        { t: 0, type: 'projectile', id: 1, weapon: 'bouncy-pea', path: [[400, 300], [500, 350], [600, 400]] },
        { t: 200, type: 'bounce', x: 500, y: 400 },
      ], 150, 250);
      expect(pod.length).toBeGreaterThan(0);
      for (const c of pod) expect([POD_DUST.puff, ...POD_DUST.bits]).toContain(c);
      const root = colours([
        { t: 0, type: 'projectile', id: 1, weapon: 'radish-drill', path: [[400, 300], [500, 350], [600, 400]] },
        { t: 300, type: 'terrain', change: { kind: 'circle', x: 600, y: 400, r: 14 } },
        { t: 310, type: 'terrain', change: { kind: 'circle', x: 605, y: 406, r: 14 } },
        { t: 320, type: 'terrain', change: { kind: 'circle', x: 610, y: 412, r: 14 } },
      ], 250, 400);
      expect(root.length).toBeGreaterThan(0);
      expect(root.length).toBe(colours([
        { t: 0, type: 'projectile', id: 1, weapon: 'radish-drill', path: [[400, 300], [500, 350], [600, 400]] },
        { t: 300, type: 'terrain', change: { kind: 'circle', x: 600, y: 400, r: 14 } },
      ], 250, 400).length); // one puff of dust at the entry, none along the tunnel
      for (const c of root) expect([ROOT_DUST.puff, ...SOIL]).toContain(c);
    });

    test('a drill bursting underground erupts its geyser from the visible surface above it', () => {
      const drillers: MatchConfig = { ...config, players: config.players.map((p) => ({ ...p, vehicle: 'root-drill' as const })) };
      // A real Radish Drill shot that bursts underground (not on a unit).
      let found: { msg: MatchShotMessage; boom: Extract<ShotEvent, { type: 'explosion' }>; surface: number } | null = null;
      for (let power = 40; power <= 100 && !found; power += 2) {
        const trial = setup(undefined, 'p1', { config: drillers });
        const before = new MatchMirror(trial.match.snapshot()).terrain;
        const { msg } = trial.fire(power);
        const boom = msg.events.find((e): e is Extract<ShotEvent, { type: 'explosion' }> => e.type === 'explosion');
        if (!boom || boom.weapon !== 'radish-drill' || msg.events.some((e) => e.type === 'damage')) continue;
        // The top of the ground the burst is buried in, as it stood before the shot.
        let surface = Math.floor(boom.y);
        if (!before.isSolid(boom.x, surface)) continue;
        while (before.isSolid(boom.x, surface - 1)) surface--;
        if (boom.y - surface < 20) continue;
        found = { msg, boom, surface };
        const t0 = performance.now();
        trial.scene.tick(t0);
        trial.scene.onShot(msg);
        const spawn = vi.spyOn(inner(trial.scene).fx.particles, 'spawn');
        run(trial.scene, t0, 10, boom.t + 200);
        const soil = new Set<string>(SOIL);
        const geyser = spawn.mock.calls.map(([sp]) => sp).filter((sp) => sp.kind === 'chunk' && soil.has(sp.color) && sp.vy < -300); // not the entry dust
        expect(geyser).toHaveLength(16);
        for (const sp of geyser) expect(sp.y).toBe(surface);
      }
      expect(found).not.toBeNull();
    });

    test("a two-run root shot's second geyser starts at the surface shown at that moment", () => {
      const drillers: MatchConfig = { ...config, players: config.players.map((p) => ({ ...p, vehicle: 'root-drill' as const })) };
      type Boom = Extract<ShotEvent, { type: 'explosion' }>;
      const soil = new Set<string>(SOIL);
      for (const [slot, weapon] of [['ss', 'groundbreaker'], ['s1', 'radish-drill']] as const) {
        let checked = false;
        for (let power = 10; power <= 100 && !checked; power += 1) {
          const trial = setup(undefined, 'p1', { config: drillers });
          const snap = trial.match.snapshot();
          const turn = snap.turn!;
          const pre = new MatchMirror(snap);
          // A sudden-death shot: two runs, as the server simulates it from the scene's own start.
          const out = simulateShot(
            { terrain: pre.terrain.clone(), units: structuredClone(pre.units), wind: turn.wind, suddenDeath: true },
            {
              shooterId: turn.unitId, slot, angle: pre.unit(turn.unitId)!.angle, power,
              mods: { double: false, teleport: false, powerSpice: false },
            },
          );
          const booms = out.events.filter((e): e is Boom => e.type === 'explosion' && e.weapon === weapon);
          if (booms.length !== 2) continue;
          const second = booms[1]!;
          // The terrain as shown just before the second run's geyser is decided: before its
          // explosion (Groundbreaker), or before its drill's first tunnel carve.
          const until = weapon === 'groundbreaker'
            ? out.events.indexOf(second)
            : out.events.findIndex((e, i) => i > out.events.indexOf(booms[0]!) && e.type === 'terrain' && e.change.kind === 'circle'
              && !booms.some((b) => e.change.kind === 'circle' && b.x === e.change.x && b.y === e.change.y));
          const shown = pre.terrain.clone();
          for (const e of out.events.slice(0, until)) if (e.type === 'terrain') shown.apply(e.change);
          let surface: number | null = null;
          if (shown.isSolid(second.x, second.y)) {
            surface = Math.floor(second.y);
            while (shown.isSolid(second.x, surface - 1)) surface--;
          }
          // Only a case the first run changed: the pre-shot ground would say otherwise.
          let preTop: number | null = null;
          if (pre.terrain.isSolid(second.x, second.y)) {
            preTop = Math.floor(second.y);
            while (pre.terrain.isSolid(second.x, preTop - 1)) preTop--;
          }
          if (preTop === surface) continue;
          const { msg } = trial.fire(power);
          const t0 = performance.now();
          trial.scene.tick(t0);
          trial.scene.onShot({ ...msg, slot, events: out.events, durationMs: out.durationMs });
          const spawn = vi.spyOn(inner(trial.scene).fx.particles, 'spawn');
          run(trial.scene, t0, 10, out.durationMs + 600);
          const geyser = spawn.mock.calls.map(([sp]) => sp).filter((sp) => sp.kind === 'chunk' && soil.has(sp.color) && sp.vy < -300);
          expect(geyser, `${weapon} power ${power}`).toHaveLength(32);
          for (const sp of geyser.slice(16)) expect(sp.y, `${weapon} power ${power}`).toBe(surface ?? second.y);
          checked = true;
        }
        expect(checked, weapon).toBe(true);
      }
    });

    test("the effects' ground is the terrain as shown: a crater only once its explosion plays", () => {
      const { scene, fire, match } = setup();
      const before = new MatchMirror(match.snapshot()).terrain;
      const { msg } = fire(70);
      const boom = msg.events.find((e): e is Extract<ShotEvent, { type: 'explosion' }> => e.type === 'explosion')!;
      const after = new MatchMirror(match.snapshot()).terrain;
      const fx = inner(scene).fx;
      const top = boom.y - 80;
      expect(after.surfaceBelow(boom.x, top)).not.toBe(before.surfaceBelow(boom.x, top)); // it digs a crater
      const t0 = performance.now();
      scene.tick(t0);
      scene.onShot(msg);
      let r = 0;
      while (inner(scene).shotMs < boom.t - 20) scene.tick(t0 + (r += 10));
      expect(fx.groundBelow(boom.x, top)).toBe(before.surfaceBelow(boom.x, top));
      while (inner(scene).shotMs < boom.t + 20) scene.tick(t0 + (r += 10));
      expect(fx.groundBelow(boom.x, top)).toBe(after.surfaceBelow(boom.x, top));
    });

    test('the sky dim is drawn under the name plates and the aim guide', () => {
      const { scene } = setup();
      const calls = canvasCalls.at(-1)!;
      vi.spyOn(BattleFx.prototype, 'drawSkyDim').mockImplementation(() => void calls.push('DIM'));
      const t0 = performance.now();
      scene.tick(t0);
      calls.length = 0;
      scene.tick(t0 + 16);
      const dim = calls.indexOf('DIM');
      expect(dim).toBeGreaterThanOrEqual(0);
      // The plates (pill, name) and every label come after it.
      expect(calls.slice(dim)).toContain('roundRect');
      expect(calls.slice(dim)).toContain('fillText');
      expect(calls.slice(0, dim)).not.toContain('fillText');
    });

    test('the comic word keeps off the HUD (measured on a resize and at each shot) and every name plate drawn', () => {
      const band = { x0: 0, y0: 0, x1: 844, y1: 50 };
      const measure = vi.spyOn(Hud.prototype, 'keepOffBoxes').mockReturnValue([band]);
      const { scene, fire } = setup();
      expect(measure).toHaveBeenCalled();
      const keepOff = vi.spyOn(BattleFx.prototype, 'keepOff');
      const plate = vi.spyOn(BattleFx.prototype, 'plate');
      const clear = vi.spyOn(BattleFx.prototype, 'clearScreenBoxes');
      const screen = vi.spyOn(BattleFx.prototype, 'drawScreen');
      const t0 = performance.now();
      scene.tick(t0 + 16); // a still view (no shake, no kick)
      expect(clear).toHaveBeenCalledTimes(1);
      expect(clear.mock.invocationCallOrder[0]!).toBeLessThan(keepOff.mock.invocationCallOrder[0]!);
      expect(clear.mock.invocationCallOrder[0]!).toBeLessThan(plate.mock.invocationCallOrder[0]!);
      expect(plate.mock.invocationCallOrder.at(-1)!).toBeLessThan(screen.mock.invocationCallOrder[0]!);
      expect(keepOff.mock.invocationCallOrder.at(-1)!).toBeLessThan(screen.mock.invocationCallOrder[0]!);
      expect(keepOff.mock.calls.map(([x0, y0, x1, y1]) => ({ x0, y0, x1, y1 }))).toEqual([band]);
      // One plate per unit: 26 px tall pills, at least 64 px wide.
      const plates = plate.mock.calls.map(([x0, y0, x1, y1]) => ({ x0, y0, x1, y1 }));
      expect(plates).toHaveLength(2);
      for (const p of plates) {
        expect(p.y1 - p.y0).toBe(26);
        expect(p.x1 - p.x0).toBeGreaterThanOrEqual(64);
      }
      // Measured again at each shot.
      measure.mockClear();
      scene.onShot(fire(70).msg);
      expect(measure).toHaveBeenCalledTimes(1);
    });

    test('additive blending only while frames take at most 20 ms', () => {
      const { scene } = setup();
      const draw = vi.spyOn(BattleFx.prototype, 'drawWorld');
      const t0 = performance.now();
      scene.tick(t0);
      scene.tick(t0 + 16);
      expect(draw.mock.calls.at(-1)![2]).toBe(true);
      scene.tick(t0 + 56);
      expect(draw.mock.calls.at(-1)![2]).toBe(false);
    });

    test('direct hit sets the target dizzy and squashed, and returns to idle after 900 ms', () => {
      const { scene, fire } = setup();
      const { msg } = fire(70);
      const p2 = unit(scene, 'p2');
      const x0 = p2.x;
      const poses = watchPoses();
      const t0 = performance.now();
      scene.tick(t0);
      scene.onShot({
        ...msg,
        events: [
          { t: 100, type: 'explosion', x: p2.x, y: p2.y - 25, radius: 40, weapon: 'cabbage' },
          { t: 100, type: 'damage', unitId: 'p2', amount: 50, hpAfter: p2.hp - 50, direct: true },
        ],
        durationMs: 3000,
      });
      run(scene, t0, 10, 90);
      expect(poses.at(-1)!.expression).toBe('idle');
      scene.tick(t0 + 110);
      const hit = poses.at(-1)!;
      expect(hit.expression).toBe('dizzy');
      expect(hit.squashX).toBeCloseTo(1.15, 5);
      expect(hit.squashY).toBeCloseTo(0.82, 5);
      expect(hit.tint).toBeCloseTo(0.8, 5); // inside the blast: a white flash
      run(scene, t0, 120, 400);
      expect(poses.some((p) => p.x !== x0)).toBe(true); // knocked back (visual only)
      expect(unit(scene, 'p2').x).toBe(x0);
      expect(poses.at(-1)!.tint).toBe(0); // the flash lasts 2 frames
      run(scene, t0, 410, 900, 50);
      expect(poses.at(-1)!.expression).toBe('dizzy');
      run(scene, t0, 950, 1500, 50);
      const after = poses.at(-1)!;
      expect(after.expression).toBe('idle');
      expect(after.squashX).toBe(1);
      expect(after.squashY).toBe(1);
      expect(after.x).toBe(x0);
    });
  });

  describe('firing animation', () => {
    interface Internals {
      fx: BattleFx;
      shotMs: number;
      push: number;
      renderCam: Camera;
      shot: { landed: boolean } | null;
      units: { unit: { id: string }; facing: 1 | -1 }[];
      controls: { powerHold(power: number): void; holdCancel(): void };
    }
    const inner = (scene: BattleScene) => scene as unknown as Internals;
    const characterOf = (id: string) => config.players.find((p) => p.playerId === id)!.look.character;
    type Seen = { character: string; x: number; charge: number; expression: string; recoil: number; squashX: number; squashY: number; sweat: boolean };
    /** Every unit's pose as drawn (the pose object is reused: copy what matters). */
    const watchPoses = () => {
      const poses: Seen[] = [];
      const real = art.drawUnit;
      vi.spyOn(art, 'drawUnit').mockImplementation((ctx, vehicle, look, pose) => {
        poses.push({
          character: look.character, x: pose.x, charge: pose.charge, expression: pose.expression, recoil: pose.recoil,
          squashX: pose.squashX, squashY: pose.squashY, sweat: pose.sweat,
        });
        real(ctx, vehicle, look, pose);
      });
      return poses;
    };
    /** The same shot as a Special Shot: everything 500 ms later, behind the cut-in. */
    const asSs = (m: MatchShotMessage): MatchShotMessage => ({
      ...m, slot: 'ss', events: m.events.map((e) => ({ ...e, t: e.t + SS_INTRO_MS })), durationMs: m.durationMs + SS_INTRO_MS,
    });

    test("charging sets my unit's charge and focus face", () => {
      const t = setup(undefined, 'current');
      const meId = t.match.snapshot().turn!.unitId;
      vi.setSystemTime(t.match.snapshot().turn!.startsAt + 1);
      const poses = watchPoses();
      const last = (character: string) => poses.filter((p) => p.character === character).at(-1)!;
      const mine = characterOf(meId);
      const theirs = characterOf(meId === 'p1' ? 'p2' : 'p1');
      const t0 = performance.now();
      t.scene.tick(t0);
      expect(last(mine)).toMatchObject({ charge: 0, expression: 'idle' });
      // A slingshot pull holds an exact power: the barrel glows and the unit focuses.
      inner(t.scene).controls.powerHold(55);
      t.scene.tick(t0 + 16);
      expect(last(mine)).toMatchObject({ charge: 0.55, expression: 'focus' });
      expect(last(theirs)).toMatchObject({ charge: 0, expression: 'idle' });
      inner(t.scene).controls.holdCancel();
      t.scene.tick(t0 + 32);
      // Let go: the face relaxes at once; the charge's telegraph eases out over 150 ms.
      expect(last(mine)).toMatchObject({ charge: 0.55, expression: 'idle' });
      t.scene.tick(t0 + 32 + 75);
      expect(last(mine).charge).toBeCloseTo(0.55 / 4, 9);
      t.scene.tick(t0 + 32 + 150);
      expect(last(mine)).toMatchObject({ charge: 0, expression: 'idle' });
      // A Space charge focuses from its first frame, at power 0.
      key('keydown', 'Space');
      t.scene.tick(t0 + 200);
      expect(last(mine)).toMatchObject({ charge: 0, expression: 'focus' });
      expect(last(theirs)).toMatchObject({ charge: 0, expression: 'idle' });
    });

    describe('the charge telegraph, from each source: a crouch, a sweat drop above 0.75, a glint on reaching full', () => {
      /** Checks the shooter's frames as the charge builds, and that exactly one glint fired, on the frame it reached full. */
      const expectTelegraph = (frames: (Seen & { glints: number })[], label: string) => {
        const charged = frames.filter((f) => f.charge > 0);
        expect(charged.length, label).toBeGreaterThan(5);
        for (const f of charged) {
          expect(f.squashY, `${label} at ${f.charge}`).toBeLessThan(1);
          expect(f.squashX, `${label} at ${f.charge}`).toBeGreaterThan(1);
          expect(f.sweat, `${label} at ${f.charge}`).toBe(f.charge > 0.75);
        }
        expect(charged.some((f) => f.sweat), label).toBe(true);
        const full = frames.findIndex((f) => f.charge >= 1);
        expect(full, label).toBeGreaterThan(0);
        expect(frames[full]!.glints, label).toBe(1);
        expect(frames[full - 1]!.glints, label).toBe(0);
        expect(frames.at(-1)!.glints, label).toBe(1);
      };

      test('FIRE (Space) held', () => {
        const t = setup(undefined, 'current');
        vi.setSystemTime(t.match.snapshot().turn!.startsAt + 1);
        const poses = watchPoses();
        const glint = vi.spyOn(BattleFx.prototype, 'glint');
        const mine = characterOf(t.match.snapshot().turn!.unitId);
        t.scene.tick(performance.now());
        key('keydown', 'Space');
        const frames: (Seen & { glints: number })[] = [];
        for (let ms = 0; ms <= 2700; ms += 16) {
          vi.advanceTimersByTime(16);
          poses.length = 0;
          t.scene.tick(performance.now());
          frames.push({ ...poses.find((p) => p.character === mine)!, glints: glint.mock.calls.length });
        }
        expect(frames.at(-1)!.charge).toBe(1);
        expectTelegraph(frames, 'Space');
      });

      test('a drag-held power', () => {
        const t = setup(undefined, 'current');
        vi.setSystemTime(t.match.snapshot().turn!.startsAt + 1);
        const poses = watchPoses();
        const glint = vi.spyOn(BattleFx.prototype, 'glint');
        const mine = characterOf(t.match.snapshot().turn!.unitId);
        const t0 = performance.now();
        t.scene.tick(t0);
        const frames: (Seen & { glints: number })[] = [];
        for (let power = 0; power <= 100; power += 5) {
          inner(t.scene).controls.powerHold(power);
          poses.length = 0;
          t.scene.tick(t0 + 16 + power * 4);
          frames.push({ ...poses.find((p) => p.character === mine)!, glints: glint.mock.calls.length });
        }
        expectTelegraph(frames, 'drag');
      });

      test('an SS cut-in build, on every screen', () => {
        for (const as of ['current', 'other'] as const) {
          const poses = watchPoses();
          const glint = vi.spyOn(BattleFx.prototype, 'glint');
          glint.mockClear();
          const { scene, fire } = setup(undefined, as);
          const msg = asSs(fire(70).msg);
          const shooter = characterOf(msg.unitId);
          const t0 = performance.now();
          scene.tick(t0);
          scene.onShot(msg);
          const frames: (Seen & { glints: number })[] = [];
          for (let r = 16; r < SS_INTRO_MS; r += 16) {
            poses.length = 0;
            scene.tick(t0 + r);
            frames.push({ ...poses.find((p) => p.character === shooter)!, glints: glint.mock.calls.length });
          }
          expectTelegraph(frames, `SS, ${as}`);
        }
      });
    });

    test('release applies recoil and shout on every client, at the launch time (SS: 500 ms after shot start)', () => {
      const poses = watchPoses();
      const muzzle = vi.spyOn(BattleFx.prototype, 'muzzle');
      for (const as of ['current', 'other'] as const) {
        for (const ss of [false, true]) {
          const label = `${as} ${ss ? 'ss' : 's1'}`;
          const { scene, fire } = setup(undefined, as);
          const shot = fire(70).msg;
          const msg = ss ? asSs(shot) : shot;
          const launch = ss ? SS_INTRO_MS : 0;
          const character = characterOf(msg.unitId);
          muzzle.mockClear();
          const t0 = performance.now();
          scene.tick(t0);
          scene.onShot(msg);
          const seen: (Seen & { ms: number; muzzles: number; push: number; landed: boolean })[] = [];
          for (let r = 10; r <= launch + 600; r += 10) {
            poses.length = 0;
            scene.tick(t0 + r);
            const p = poses.find((q) => q.character === character)!;
            const s = inner(scene);
            seen.push({ ...p, ms: s.shotMs, muzzles: muzzle.mock.calls.length, push: s.push, landed: !!s.shot?.landed });
          }
          const before = seen.filter((f) => f.ms < launch);
          if (ss) expect(before.length, label).toBeGreaterThan(40);
          for (const f of before) {
            expect(f, label).toMatchObject({ muzzles: 0, recoil: 0 });
            // No firing squash yet; only an SS intro's charge crouch (up to ×1.04 / ×0.95) moves it.
            if (ss) {
              expect(f.squashX, label).toBeGreaterThanOrEqual(1);
              expect(f.squashX, label).toBeLessThanOrEqual(1.04);
              expect(f.squashY, label).toBeGreaterThanOrEqual(0.95);
              expect(f.squashY, label).toBeLessThanOrEqual(1);
            } else expect(f, label).toMatchObject({ squashX: 1, squashY: 1 });
            expect(f.expression, label).not.toBe('shout');
          }
          const after = seen.filter((f) => f.ms >= launch);
          // The release, on the frame the first projectile launches.
          expect(after[0], label).toMatchObject({ muzzles: 1, expression: 'shout', squashX: 1.08, squashY: 0.92 });
          expect(muzzle.mock.calls[0]![5], label).toBe(ss);
          // The unit slides back up to 3 units and is home again by the end.
          const home = seen.at(-1)!.x;
          const slid = after.filter((q) => q.ms - launch <= 340).map((q) => Math.abs(q.x - home));
          expect(Math.max(...slid), label).toBeGreaterThan(1);
          expect(Math.max(...slid), label).toBeLessThanOrEqual(3 + 1e-9);
          for (const f of after.filter((q) => q.ms - launch < 250)) expect(f.expression, label).toBe('shout');
          expect(Math.max(...after.filter((q) => q.ms - launch <= 360).map((q) => q.recoil)), label).toBeGreaterThan(10);
          for (const f of after.filter((q) => q.ms - launch >= 400)) {
            expect(f.expression, label).not.toBe('shout');
            expect(f, label).toMatchObject({ recoil: 0, squashX: 1, squashY: 1 });
          }
          expect(muzzle, label).toHaveBeenCalledTimes(1);
          // The camera eases out to 0.9× while the shot flies.
          const flying = seen.filter((f) => f.ms - launch >= 400 && !f.landed);
          if (flying.length) expect(flying.at(-1)!.push, label).toBeLessThan(0.95);
        }
      }
    });

    test('joining a shot after its launch skips the release', () => {
      const muzzle = vi.spyOn(BattleFx.prototype, 'muzzle');
      const poses = watchPoses();
      const { scene, fire } = setup();
      const { msg } = fire(70);
      const t0 = performance.now();
      scene.tick(t0);
      // Joined 400 ms into the shot (the clock eases 10% toward an older sample).
      scene.onShot({ ...msg, serverNow: Date.now() - 400 / 0.9 });
      poses.length = 0;
      scene.tick(t0 + 10);
      expect(muzzle).not.toHaveBeenCalled();
      const shooter = poses.find((p) => p.character === characterOf(msg.unitId))!;
      expect(shooter).toMatchObject({ recoil: 0, squashX: 1, squashY: 1 });
      expect(shooter.expression).not.toBe('shout');
    });

    /**
     * The render camera's offset from the camera on the release frame (screen px; no impact yet,
     * so no trauma), with the shooter facing `facing` at 30°, and the zoom after 300 ms.
     */
    const kickAt = (level: 'full' | 'reduced' | 'off', facing: 1 | -1 = 1) => {
      localStorage.setItem('game.motion', level);
      try {
        const { scene, fire } = setup(undefined, 'other');
        const { msg } = fire(70);
        const t0 = performance.now();
        scene.tick(t0);
        scene.onShot({ ...msg, angle: 30 });
        inner(scene).units.find((u) => u.unit.id === msg.unitId)!.facing = facing;
        scene.tick(t0 + 10); // the release
        const s = inner(scene);
        const c = cam(scene);
        const dx = (s.renderCam.x - c.x) * s.renderCam.zoom;
        const dy = (s.renderCam.y - c.y) * s.renderCam.zoom;
        const trauma = s.fx.trauma.value;
        for (let r = 20; r <= 300; r += 10) scene.tick(t0 + r);
        return { dx, dy, px: Math.hypot(dx, dy), push: s.push, trauma };
      } finally {
        localStorage.removeItem('game.motion');
      }
    };

    test('the camera kicks back against the barrel, for either facing', () => {
      for (const facing of [1, -1] as const) {
        const k = kickAt('full', facing);
        expect(k.trauma).toBe(0);
        // The barrel points along +facing in x and up (−y): the camera moves the other way.
        expect(Math.sign(k.dx), `facing ${facing}`).toBe(-facing);
        expect(k.dy, `facing ${facing}`).toBeGreaterThan(0);
        expect(k.dx / k.px).toBeCloseTo(-facing * Math.cos(Math.PI / 6), 5);
      }
    });

    test('motion off: no camera kick', () => {
      const full = kickAt('full');
      expect(full.trauma).toBe(0);
      expect(full.px).toBeCloseTo(6, 5);
      expect(full.push).toBeLessThan(1);
      const reduced = kickAt('reduced');
      expect(reduced.px).toBeCloseTo(1.5, 5); // scaled with the shake (×0.25)
      const off = kickAt('off');
      expect(off.px).toBe(0);
      expect(off.push).toBe(1); // no zoom-out either
    });

    describe('shake setting', () => {
      const silent = () => ({ play: vi.fn(), startLoop: vi.fn(() => vi.fn()), muted: false, setMuted: vi.fn() }) as unknown as SoundBoard;
      const menu = (root: HTMLElement) => [...root.querySelector('.hud-menu-slot')!.children].map((el) => el.className);
      /** The camera kick (screen px) on the release frame of a shot fired now. */
      const releaseKick = (scene: BattleScene, fire: ReturnType<typeof setup>['fire']) => {
        const { msg } = fire(70);
        const t0 = performance.now();
        scene.tick(t0);
        scene.onShot(msg);
        scene.tick(t0 + 10);
        const s = inner(scene);
        const c = cam(scene);
        return Math.hypot((s.renderCam.x - c.x) * s.renderCam.zoom, (s.renderCam.y - c.y) * s.renderCam.zoom);
      };
      afterEach(() => localStorage.removeItem('game.motion'));

      test('the HUD menu has the shake button beside the mute button, with or without sound', () => {
        const withSound = setup(undefined, 'p1', { sound: silent() });
        expect(menu(withSound.root)).toEqual([
          expect.stringContaining('mute-toggle'), expect.stringContaining('motion-toggle'), expect.stringContaining('hud-leave'),
        ]);
        expect(withSound.root.querySelector('.motion-toggle')!.className).toContain('btn btn-small btn-plain hud-mute');
        withSound.scene.dispose();
        const without = setup(undefined, 'p1');
        expect(menu(without.root)).toEqual([expect.stringContaining('motion-toggle'), expect.stringContaining('hud-leave')]);
      });

      test('the button switches the shake live, says what it is, and remembers it', () => {
        const { scene, fire, root } = setup(undefined, 'other');
        const btn = root.querySelector<HTMLButtonElement>('.motion-toggle')!;
        expect(btn.textContent).toBe('Shake: Full');
        btn.click(); // reduced
        btn.click(); // off
        expect(btn.textContent).toBe('Shake: Off');
        expect(localStorage.getItem('game.motion')).toBe('off');
        expect(releaseKick(scene, fire)).toBe(0);
      });

      test('setMotion changes the look of the next frames at once', () => {
        const { scene, fire } = setup(undefined, 'other');
        scene.setMotion('reduced');
        expect(releaseKick(scene, fire)).toBeCloseTo(1.5, 5);
        expect(localStorage.getItem('game.motion')).toBe('reduced');
      });
    });
  });

  describe('SS cut-in', () => {
    interface Internals { shotMs: number; shot: object | null; shotFrame: { projectiles: unknown[] } | null }
    const inner = (scene: BattleScene) => scene as unknown as Internals;
    /** The HUD's top corners are stepped back (the cut-in's class on the HUD root). */
    const hudFaded = (t: ReturnType<typeof setup>) => t.root.querySelector('.hud')!.classList.contains('cut-in');
    const characterOf = (id: string) => config.players.find((p) => p.playerId === id)!.look.character;
    /** A real Special Shot: the shooter's gauge filled, the SS picked, fired. */
    const fireSs = (t: ReturnType<typeof setup>) => {
      const turn = t.match.snapshot().turn!;
      const units: UnitState[] = t.match['units'];
      units.find((c) => c.id === turn.unitId)!.ss = SS_MAX;
      const picked = t.match.selectShot(turn.unitId, 'ss', Math.max(Date.now(), turn.startsAt));
      if (!picked.ok) throw new Error(picked.error);
      const shot = t.fire(70);
      expect(shot.msg.slot).toBe('ss');
      return shot;
    };
    /** Each cut-in draw: its age, title, and the view and phone flag it was drawn for. */
    const watchCutIns = () => {
      const seen: { age: number; title: string; w: number; h: number; phone: boolean }[] = [];
      const real = CutIn.prototype.draw;
      vi.spyOn(CutIn.prototype, 'draw').mockImplementation(function (this: CutIn, ...args) {
        const [, w, h, age, , phone] = args;
        seen.push({ age, title: this.title, w, h, phone });
        real.apply(this, args);
      });
      return seen;
    };
    /** The shooter's charge and face as drawn (the pose object is reused: copy what matters). */
    const watchShooter = (character: string) => {
      const seen: { charge: number; expression: string }[] = [];
      const real = art.drawUnit;
      vi.spyOn(art, 'drawUnit').mockImplementation((ctx, vehicle, look, pose) => {
        if (look.character === character) seen.push({ charge: pose.charge, expression: pose.expression });
        real(ctx, vehicle, look, pose);
      });
      return seen;
    };

    test('ss shot shows the cut-in, and the projectile launches at 500 ms', () => {
      const cutIns = watchCutIns();
      const portrait = vi.spyOn(art, 'drawPortrait');
      for (const as of ['current', 'other'] as const) {
        const t = setup(undefined, as);
        const { msg } = fireSs(t);
        const shooter = watchShooter(characterOf(msg.unitId));
        portrait.mockClear();
        const t0 = performance.now();
        t.scene.tick(t0);
        t.scene.onShot(msg);
        const frames: { r: number; ms: number; cutIn: number[]; flying: number; charge: number; expression: string; faded: boolean }[] = [];
        const titles = new Set<string>();
        for (let r = 10; r <= 700; r += 10) {
          cutIns.length = 0;
          shooter.length = 0;
          t.scene.tick(t0 + r);
          for (const c of cutIns) titles.add(c.title);
          const s = inner(t.scene);
          frames.push({
            r, ms: s.shotMs, cutIn: cutIns.map((c) => c.age), flying: s.shotFrame?.projectiles.length ?? 0,
            charge: shooter.at(-1)!.charge, expression: shooter.at(-1)!.expression, faded: hudFaded(t),
          });
        }
        // The portrait is drawn once for the shot, never per frame.
        expect(portrait, as).toHaveBeenCalledTimes(1);
        for (const f of frames.filter((q) => q.r < SS_INTRO_MS)) {
          // One cut-in draw a frame, aged on real time since the shot start.
          expect(f.cutIn, `${as} ${f.r}`).toEqual([f.r]);
          expect(f.flying, `${as} ${f.r}`).toBe(0);
          // Everybody sees the shooter's charge build up to full (held for the intro's last 100 ms), with a focused face.
          expect(f.charge, `${as} ${f.r}`).toBeCloseTo(Math.min(1, f.r / (SS_INTRO_MS - INTRO_HOLD_MS)), 6);
          expect(f.expression, `${as} ${f.r}`).toBe('focus');
          // The HUD's top corners step back so the banner reads.
          expect(f.faded, `${as} ${f.r}`).toBe(true);
        }
        for (const f of frames.filter((q) => q.r >= SS_INTRO_MS)) {
          expect(f.cutIn, `${as} ${f.r}`).toEqual([]);
          expect(f.charge, `${as} ${f.r}`).toBe(0);
          expect(f.faded, `${as} ${f.r}`).toBe(false);
        }
        // The projectile launches when the cut-in ends.
        const launch = frames.find((q) => q.flying > 0)!;
        expect(launch.r, as).toBe(SS_INTRO_MS);
        expect(launch.expression, as).toBe('shout');
        // The banner names the Special Shot (the crate tank's).
        expect(titles, as).toEqual(new Set(['Mega Melon']));
        vi.mocked(art.drawUnit).mockRestore();
      }
    });

    test('joining mid-intro starts the cut-in at the elapsed age', () => {
      const t = setup();
      const { msg } = fireSs(t);
      const cutIns = watchCutIns();
      const t0 = performance.now();
      t.scene.tick(t0);
      t.scene.onShot({ ...msg, serverNow: Date.now() - 300 / 0.9 }); // the clock eases 10% toward an older sample
      t.scene.tick(t0 + 10);
      expect(cutIns).toHaveLength(1);
      expect(cutIns[0]!.age).toBeCloseTo(310, 6);
    });

    test('joining at elapsed 600 skips the cut-in', () => {
      const t = setup();
      const { msg } = fireSs(t);
      const cutIns = watchCutIns();
      const shooter = watchShooter(characterOf(msg.unitId));
      const portrait = vi.spyOn(art, 'drawPortrait');
      const t0 = performance.now();
      t.scene.tick(t0);
      t.scene.onShot({ ...msg, serverNow: Date.now() - 600 / 0.9 });
      for (let r = 10; r <= 300; r += 10) t.scene.tick(t0 + r);
      expect(cutIns).toEqual([]);
      expect(portrait).not.toHaveBeenCalled();
      expect(shooter.every((p) => p.charge === 0)).toBe(true);
    });

    test('a new turn mid-cut-in removes it', () => {
      const t = setup();
      const { msg, end } = fireSs(t);
      const cutIns = watchCutIns();
      const shooter = watchShooter(characterOf(msg.unitId));
      const t0 = performance.now();
      t.scene.tick(t0);
      t.scene.onShot(msg);
      for (let r = 10; r <= 250; r += 10) t.scene.tick(t0 + r);
      expect(cutIns.at(-1)!.age).toBe(250);
      expect(shooter.at(-1)!.charge).toBeGreaterThan(0);
      expect(hudFaded(t)).toBe(true);
      // The next turn has already started: the shot is fast-forwarded, the cut-in with it.
      t.scene.onTurn({ ...end.next!, startsAt: Date.now() - 1, serverNow: Date.now() });
      expect(hudFaded(t)).toBe(false);
      cutIns.length = 0;
      shooter.length = 0;
      for (let r = 260; r <= 600; r += 10) t.scene.tick(t0 + r);
      expect(inner(t.scene).shot).toBeNull();
      expect(cutIns).toEqual([]);
      expect(shooter.every((p) => p.charge === 0 && p.expression !== 'focus')).toBe(true);
    });

    test('a new shot mid-cut-in leaves only its own cut-in, or none', () => {
      for (const next of ['s1', 'ss'] as const) {
        const t = setup();
        const first = fireSs(t).msg;
        const second = next === 'ss' ? fireSs(t).msg : t.fire(70).msg;
        expect(second.unitId, next).not.toBe(first.unitId);
        const cutIns = watchCutIns();
        const t0 = performance.now();
        t.scene.tick(t0);
        t.scene.onShot(first);
        for (let r = 10; r <= 250; r += 10) t.scene.tick(t0 + r);
        expect(cutIns.at(-1)!.age, next).toBe(250);
        // The new shot arrives at t0 + 250 (performance.now is frozen at t0: it starts there).
        t.scene.onShot(second);
        expect(hudFaded(t), next).toBe(false);
        cutIns.length = 0;
        t.scene.tick(t0 + 10);
        if (next === 's1') {
          expect(cutIns, next).toEqual([]);
          expect(hudFaded(t), next).toBe(false);
        } else {
          // One cut-in a frame, the new one's, aged from its own start.
          expect(cutIns.map((c) => c.age), next).toEqual([10]);
          expect(hudFaded(t), next).toBe(true);
        }
        vi.mocked(CutIn.prototype.draw).mockRestore();
      }
    });

    test('dispose mid-cut-in clears the HUD fade', () => {
      const t = setup();
      const { msg } = fireSs(t);
      const hud = t.root.querySelector('.hud')!;
      const t0 = performance.now();
      t.scene.tick(t0);
      t.scene.onShot(msg);
      t.scene.tick(t0 + 100);
      expect(hud.classList.contains('cut-in')).toBe(true);
      t.scene.dispose();
      expect(hud.classList.contains('cut-in')).toBe(false);
    });

    test('phones get the phone banner', () => {
      const t = setup();
      const { msg } = fireSs(t);
      const el = t.root.querySelector<HTMLElement>('.battle')!;
      Object.defineProperty(el, 'clientWidth', { configurable: true, value: 844 });
      Object.defineProperty(el, 'clientHeight', { configurable: true, value: 390 });
      window.dispatchEvent(new Event('resize'));
      const cutIns = watchCutIns();
      const t0 = performance.now();
      t.scene.tick(t0);
      t.scene.onShot(msg);
      t.scene.tick(t0 + 100);
      expect(cutIns[0]).toMatchObject({ w: 844, h: 390, phone: true });
    });
  });
});
