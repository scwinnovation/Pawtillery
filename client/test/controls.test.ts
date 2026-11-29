import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ItemId } from '@game/shared';
import { ANGLE_SEND_MS, BattleControls, type AimState, type ControlsHost } from '../src/battle/controls';
import { powerAt } from '../src/battle/charge';
import { FakeSocket } from './fake-socket';

function setup() {
  const sock = new FakeSocket();
  const state = { turn: 3 as number | null, aim: { angle: 45, facing: 1, min: 10, max: 80 } as AimState, items: ['teleport', 'catnip-heal'] as ItemId[] };
  const host = {
    myTurn: vi.fn(() => state.turn),
    aim: vi.fn(() => state.aim),
    items: vi.fn(() => state.items),
    showAngle: vi.fn((deg: number) => { state.aim = { ...state.aim, angle: deg }; }),
    walk: vi.fn(),
    face: vi.fn((dir: 1 | -1) => { state.aim = { ...state.aim, facing: dir }; }),
    pan: vi.fn(),
    zoom: vi.fn(),
  } satisfies ControlsHost;
  const c = new BattleControls(sock.asSocket(), host, () => Date.now());
  const sent = () => sock.sent.map((s) => [s.event, s.payload]);
  const fires = () => sock.sent.filter((s) => s.event === 'match.fire');
  return { sock, state, host, c, sent, fires };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('BattleControls', () => {
  test('sends nothing when it is not my turn (or it has not started); the camera still moves', () => {
    const { c, state, sent, host } = setup();
    state.turn = null;
    c.move(1);
    c.setAngle(60);
    c.selectShot('s2');
    c.useItem('teleport');
    c.face(-1);
    c.chargeStart();
    vi.advanceTimersByTime(3000);
    c.chargeRelease();
    expect(sent()).toEqual([]);
    expect(host.showAngle).not.toHaveBeenCalled();
    expect(host.walk).not.toHaveBeenCalled();
    c.pan(5, -3);
    c.zoom(1.2, { x: 10, y: 20 });
    expect(host.pan).toHaveBeenCalledWith(5, -3);
    expect(host.zoom).toHaveBeenCalledWith(1.2, { x: 10, y: 20 });
  });

  test('move sends on change, predicts locally, and a stop after the turn ended is local only', () => {
    const { c, state, sent, host } = setup();
    c.move(1);
    c.move(1);
    c.move(-1);
    c.move(0);
    expect(sent()).toEqual([['match.move', { dir: 1 }], ['match.move', { dir: -1 }], ['match.move', { dir: 0 }]]);
    expect(host.walk.mock.calls.map(([d]) => d)).toEqual([1, -1, 0]);
    c.move(1);
    state.turn = null;
    c.move(0);
    expect(sent()).toHaveLength(4);
    expect(host.walk).toHaveBeenLastCalledWith(0);
  });

  test('angle sends are throttled to 10/s, sent only on change, and the last value always goes out', () => {
    const { c, sent, host } = setup();
    expect(ANGLE_SEND_MS).toBe(100);
    c.setAngle(45); // no change
    expect(sent()).toEqual([]);
    // Held arrow: +1° every 50 ms for one second.
    for (let i = 1; i <= 20; i++) {
      c.setAngle(45 + i);
      vi.advanceTimersByTime(50);
    }
    vi.advanceTimersByTime(200);
    const degs = sent().map(([, p]) => (p as { deg: number }).deg);
    expect(degs.length).toBeLessThanOrEqual(11);
    expect(degs.at(-1)).toBe(65);
    expect(new Set(degs).size).toBe(degs.length);
    // The view followed every step at once.
    expect(host.showAngle).toHaveBeenCalledTimes(20);
    expect(c.aim()!.angle).toBe(65);
  });

  test('angles are clamped to the vehicle range and whole degrees', () => {
    const { c, sent } = setup();
    c.setAngle(95.4);
    c.setAngle(80.2); // the same once clamped
    vi.advanceTimersByTime(500);
    c.setAngle(33.6);
    vi.advanceTimersByTime(500);
    expect(sent()).toEqual([['match.angle', { deg: 80 }], ['match.angle', { deg: 34 }]]);
  });

  test('hold to charge, release to fire at the charged power (a pending angle goes out first)', () => {
    const { c, sent } = setup();
    c.chargeStart();
    expect(c.charging).toBe(true);
    vi.advanceTimersByTime(1000);
    c.tick();
    expect(c.power).toBeCloseTo(powerAt(1000));
    vi.advanceTimersByTime(250);
    c.setAngle(50);
    c.setAngle(52); // throttled: still pending
    c.chargeRelease();
    expect(c.charging).toBe(false);
    expect(sent()).toEqual([
      ['match.angle', { deg: 50 }],
      ['match.angle', { deg: 52 }],
      ['match.fire', { power: 50 }],
    ]);
    vi.advanceTimersByTime(500);
    expect(sent()).toHaveLength(3);
    expect(c.power).toBe(50);
  });

  test('a double-tap on FIRE sends exactly one match.fire; the next turn may fire again', () => {
    const { c, state, fires } = setup();
    c.chargeStart();
    vi.advanceTimersByTime(400);
    c.chargeRelease();
    c.chargeStart();
    vi.advanceTimersByTime(80);
    c.chargeRelease();
    c.chargeStart();
    c.chargeRelease();
    expect(fires()).toHaveLength(1);
    // And the rest of the turn is over for input too.
    c.move(1);
    c.selectShot('s2');
    expect(fires()).toHaveLength(1);
    // The next turn of mine.
    state.turn = 5;
    c.tick();
    c.chargeStart();
    c.chargeRelease();
    expect(fires()).toHaveLength(2);
  });

  test('a fire the server refused can be retried in the same turn', async () => {
    const { c, sock, fires } = setup();
    c.chargeStart();
    c.chargeRelease();
    fires()[0]!.ack(null, { ok: false, error: 'bad-power' });
    await vi.advanceTimersByTimeAsync(0);
    c.chargeStart();
    c.chargeRelease();
    expect(fires()).toHaveLength(2);
    // An accepted one cannot.
    fires()[1]!.ack(null, { ok: true });
    await vi.advanceTimersByTimeAsync(0);
    c.chargeStart();
    c.chargeRelease();
    expect(sock.sent.filter((s) => s.event === 'match.fire')).toHaveLength(2);
  });

  test('a cancelled charge, or one the turn ran out on, fires nothing', () => {
    const { c, state, fires } = setup();
    c.chargeStart();
    vi.advanceTimersByTime(600);
    c.chargeCancel();
    c.chargeRelease();
    expect(c.charging).toBe(false);
    expect(c.power).toBe(0);
    c.chargeStart();
    state.turn = null; // time ran out while holding
    c.tick();
    expect(c.charging).toBe(false);
    c.chargeRelease();
    expect(fires()).toHaveLength(0);
  });

  test('face turns my unit with a tap (move then stop), only when it changes', () => {
    const { c, sent, host } = setup();
    c.face(1);
    expect(sent()).toEqual([]);
    c.face(-1);
    expect(host.face).toHaveBeenCalledWith(-1);
    expect(sent()).toEqual([['match.move', { dir: -1 }], ['match.move', { dir: 0 }]]);
    expect(host.walk).not.toHaveBeenCalled();
  });

  test('shot and item intents go straight out', () => {
    const { c, sent } = setup();
    c.selectShot('ss');
    c.useItem('catnip-heal');
    expect(sent()).toEqual([['match.selectShot', { slot: 'ss' }], ['match.useItem', { item: 'catnip-heal' }]]);
    expect(c.items()).toEqual(['teleport', 'catnip-heal']);
  });

  test('dispose drops a pending angle send', () => {
    const { c, sent } = setup();
    c.setAngle(50);
    c.setAngle(51);
    c.dispose();
    vi.advanceTimersByTime(500);
    expect(sent()).toEqual([['match.angle', { deg: 50 }]]);
  });

  describe('direct power', () => {
    test('powerHold sets charging and power (rounded, clamped)', () => {
      const { c } = setup();
      c.powerHold(42.6);
      expect(c.charging).toBe(true);
      expect(c.power).toBe(43);
      c.powerHold(250);
      expect(c.power).toBe(100);
      c.powerHold(-5);
      expect(c.power).toBe(0);
    });

    test('powerHold survives tick', () => {
      const { c } = setup();
      c.powerHold(37);
      vi.advanceTimersByTime(1000);
      c.tick();
      expect(c.power).toBe(37);
      expect(c.charging).toBe(true);
    });

    test('a timer charge after holdCancel uses the timer again', () => {
      const { c } = setup();
      c.powerHold(37);
      c.holdCancel();
      c.chargeStart();
      vi.advanceTimersByTime(500);
      c.tick();
      expect(c.power).toBeCloseTo(powerAt(500));
      expect(c.charging).toBe(true);
    });

    test('fireAt sends match.fire with that power once per turn', () => {
      const { c, fires } = setup();
      c.powerHold(30);
      c.fireAt(61.4);
      c.fireAt(90);
      expect(fires().map((f) => f.payload)).toEqual([{ power: 61 }]);
      expect(c.charging).toBe(false);
      expect(c.power).toBe(61);
      expect(c.myTurn()).toBe(false);
    });

    test('fireAt sends the pending angle first', () => {
      const { c, sent } = setup();
      c.setAngle(50);
      c.setAngle(60); // throttled: still pending
      c.fireAt(70);
      expect(sent()).toEqual([['match.angle', { deg: 50 }], ['match.angle', { deg: 60 }], ['match.fire', { power: 70 }]]);
    });

    test('fireAt stops a walk', () => {
      const { c, sent, host } = setup();
      c.move(1);
      c.fireAt(10);
      // The server drops the walk with the fire: the stop is local only.
      expect(host.walk).toHaveBeenLastCalledWith(0);
      expect(sent()).toEqual([['match.move', { dir: 1 }], ['match.fire', { power: 10 }]]);
    });

    test('holdCancel clears without sending', () => {
      const { c, sent } = setup();
      c.powerHold(55);
      c.holdCancel();
      expect(c.charging).toBe(false);
      expect(c.power).toBe(0);
      expect(sent()).toEqual([]);
    });

    test('holdCancel leaves a FIRE (or Space) timer charge alone: its release still fires', () => {
      const { c, fires } = setup();
      c.chargeStart();
      vi.advanceTimersByTime(800);
      c.holdCancel(); // a tap on my unit while FIRE is held
      c.tick();
      expect(c.charging).toBe(true);
      expect(c.power).toBeCloseTo(powerAt(800));
      c.chargeRelease();
      expect(fires().map((f) => f.payload)).toEqual([{ power: Math.round(powerAt(800)) }]);
    });

    test('chargeRelease is ignored while a direct power is held', () => {
      const { c, fires } = setup();
      c.chargeStart();
      c.powerHold(40);
      c.chargeRelease();
      expect(fires()).toEqual([]);
      expect(c.charging).toBe(true);
      expect(c.power).toBe(40);
    });

    test('fireAt clears the hold: after a refused fire, the next charge uses the timer', async () => {
      const { c, sock, fires } = setup();
      c.powerHold(30);
      c.fireAt(30);
      fires()[0]!.ack(null, { ok: false, error: 'not-your-turn' });
      await Promise.resolve();
      await Promise.resolve();
      c.chargeStart();
      vi.advanceTimersByTime(500);
      c.tick();
      expect(c.power).toBeCloseTo(powerAt(500));
      c.chargeRelease();
      expect(sock.sent.filter((s) => s.event === 'match.fire').map((f) => f.payload)).toEqual([{ power: 30 }, { power: Math.round(powerAt(500)) }]);
    });

    test('powerHold and fireAt are ignored when it is not my turn', () => {
      const { c, state, sent } = setup();
      state.turn = null;
      c.powerHold(50);
      c.fireAt(50);
      expect(c.charging).toBe(false);
      expect(c.power).toBe(0);
      expect(c.myTurn()).toBe(false);
      expect(sent()).toEqual([]);
    });
  });
});
