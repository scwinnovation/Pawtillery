import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ItemId } from '@game/shared';
import type { AimState, InputSink } from '../src/battle/controls';
import { DirectDrag, type AimScreen } from '../src/battle/drag';
import { ANGLE_STEP_MS, installKeyboard } from '../src/battle/input-keyboard';
import { pullToShot } from '../src/battle/pull';
import { pointer } from './pointer';

function fakeSink() {
  let aim: AimState = { angle: 45, facing: 1, min: 10, max: 80 };
  let walking: -1 | 0 | 1 = 0;
  const items: ItemId[] = ['teleport', 'herb-heal', 'double-shot'];
  const sink = {
    // As the real controls: a walk turns the unit its way, and it can't be turned while walking.
    move: vi.fn((dir: -1 | 0 | 1) => {
      walking = dir;
      if (dir !== 0) aim = { ...aim, facing: dir };
    }),
    setAngle: vi.fn((deg: number) => { aim = { ...aim, angle: Math.max(aim.min, Math.min(aim.max, deg)) }; }),
    selectShot: vi.fn(),
    useItem: vi.fn(),
    chargeStart: vi.fn(),
    chargeRelease: vi.fn(),
    chargeCancel: vi.fn(),
    myTurn: vi.fn(() => true),
    powerHold: vi.fn(),
    fireAt: vi.fn(),
    holdCancel: vi.fn(),
    face: vi.fn((dir: 1 | -1) => { if (walking === 0) aim = { ...aim, facing: dir }; }),
    pan: vi.fn(),
    zoom: vi.fn(),
    aim: vi.fn(() => aim),
    items: vi.fn(() => items),
  } satisfies InputSink;
  return sink;
}

let sink: ReturnType<typeof fakeSink>;
let off: () => void;
let canvas: HTMLCanvasElement;
let aimScreen: AimScreen | null;
let feedback: { show: ReturnType<typeof vi.fn> };
let clock: number;
let drag: DirectDrag;

const key = (type: 'keydown' | 'keyup', code: string, init: KeyboardEventInit = {}, target: EventTarget = document.body) => {
  const e = new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};
const tap = (code: string) => {
  key('keydown', code);
  key('keyup', code);
};

beforeEach(() => {
  vi.useFakeTimers();
  document.body.textContent = '';
  canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  sink = fakeSink();
  // My unit: pivot and body at (200, 300) on the canvas (jsdom's canvas sits at 0, 0).
  aimScreen = { pivot: { x: 200, y: 300 }, handle: { x: 235, y: 265 }, body: { x: 200, y: 300 } };
  feedback = { show: vi.fn() };
  clock = 0;
  drag = new DirectDrag(sink, feedback, () => aimScreen, () => clock);
  off = installKeyboard(sink, window, drag);
});

afterEach(() => {
  off();
  vi.useRealTimers();
});

describe('installKeyboard', () => {
  test('← → walk while held; the last arrow pressed wins', () => {
    const down = key('keydown', 'ArrowRight');
    expect(down.defaultPrevented).toBe(true);
    key('keydown', 'ArrowRight', { repeat: true });
    expect(sink.move.mock.calls).toEqual([[1]]);
    key('keydown', 'ArrowLeft');
    key('keyup', 'ArrowLeft');
    key('keyup', 'ArrowRight');
    expect(sink.move.mock.calls).toEqual([[1], [-1], [1], [0]]);
  });

  test('↑ ↓ change the angle by 1° per 50 ms held', () => {
    expect(ANGLE_STEP_MS).toBe(50);
    key('keydown', 'ArrowUp');
    expect(sink.setAngle).toHaveBeenLastCalledWith(46);
    vi.advanceTimersByTime(250);
    key('keyup', 'ArrowUp');
    vi.advanceTimersByTime(500);
    expect(sink.setAngle.mock.calls.map(([d]) => d)).toEqual([46, 47, 48, 49, 50, 51]);
    const down = key('keydown', 'ArrowDown');
    expect(down.defaultPrevented).toBe(true);
    vi.advanceTimersByTime(100);
    key('keyup', 'ArrowDown');
    expect(sink.aim().angle).toBe(48);
  });

  test('Space: hold to charge, release to fire (key repeat ignored)', () => {
    const down = key('keydown', 'Space');
    key('keydown', 'Space', { repeat: true });
    const up = key('keyup', 'Space');
    expect(down.defaultPrevented).toBe(true);
    expect(up.defaultPrevented).toBe(true);
    expect(sink.chargeStart).toHaveBeenCalledTimes(1);
    expect(sink.chargeRelease).toHaveBeenCalledTimes(1);
  });

  test('1/2/3 and Q/W/E pick a shot; Z X C V B N use items in bar order', () => {
    for (const code of ['Digit1', 'Digit2', 'Digit3', 'KeyQ', 'KeyW', 'KeyE']) tap(code);
    expect(sink.selectShot.mock.calls.map(([s]) => s)).toEqual(['s1', 's2', 'ss', 's1', 's2', 'ss']);
    for (const code of ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN']) tap(code);
    expect(sink.useItem.mock.calls.map(([i]) => i)).toEqual(['teleport', 'herb-heal', 'double-shot']);
  });

  test('keys typed into a text field are left alone', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    const e = key('keydown', 'Space', {}, input);
    key('keydown', 'ArrowLeft', {}, input);
    key('keydown', 'KeyQ', {}, input);
    key('keyup', 'Space', {}, input);
    expect(e.defaultPrevented).toBe(false);
    expect(sink.chargeStart).not.toHaveBeenCalled();
    expect(sink.chargeRelease).not.toHaveBeenCalled();
    expect(sink.move).not.toHaveBeenCalled();
    expect(sink.selectShot).not.toHaveBeenCalled();
  });

  test('browser shortcuts (Ctrl/Cmd/Alt) pass through', () => {
    const e = key('keydown', 'KeyW', { ctrlKey: true });
    key('keydown', 'Digit1', { metaKey: true });
    expect(e.defaultPrevented).toBe(false);
    expect(sink.selectShot).not.toHaveBeenCalled();
  });

  test('losing focus lets go of everything held, without firing', () => {
    key('keydown', 'Space');
    key('keydown', 'ArrowRight');
    key('keydown', 'ArrowUp');
    window.dispatchEvent(new Event('blur'));
    expect(sink.chargeCancel).toHaveBeenCalledTimes(1);
    expect(sink.chargeRelease).not.toHaveBeenCalled();
    expect(sink.move).toHaveBeenLastCalledWith(0);
    const steps = sink.setAngle.mock.calls.length;
    vi.advanceTimersByTime(500);
    expect(sink.setAngle).toHaveBeenCalledTimes(steps);
    // The keyups that come later change nothing.
    key('keyup', 'Space');
    key('keyup', 'ArrowRight');
    expect(sink.chargeRelease).not.toHaveBeenCalled();
    expect(sink.move).toHaveBeenCalledTimes(2);
  });

  test('a hidden tab lets go too', () => {
    key('keydown', 'ArrowLeft');
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    expect(sink.move.mock.calls).toEqual([[-1], [0]]);
  });

  test('the mouse wheel zooms at the pointer, on the battlefield only', () => {
    const wheel = (target: EventTarget, deltaY: number) => {
      const e = new WheelEvent('wheel', { deltaY, clientX: 300, clientY: 200, bubbles: true, cancelable: true });
      target.dispatchEvent(e);
      return e;
    };
    const e = wheel(canvas, 100);
    expect(e.defaultPrevented).toBe(true);
    const [factor, at] = sink.zoom.mock.calls[0]!;
    expect(factor).toBeLessThan(1);
    expect(at).toEqual({ x: 300, y: 200 });
    wheel(canvas, -100);
    expect(sink.zoom.mock.calls[1]![0]).toBeCloseTo(1 / factor);
    wheel(document.body, 100);
    expect(sink.zoom).toHaveBeenCalledTimes(2);
  });

  test('a left or middle mouse drag on the battlefield pans', () => {
    canvas.dispatchEvent(pointer('pointerdown', { x: 100, y: 100, kind: 'mouse' }));
    window.dispatchEvent(pointer('pointermove', { x: 110, y: 95, kind: 'mouse' }));
    window.dispatchEvent(pointer('pointermove', { x: 130, y: 95, kind: 'mouse' }));
    window.dispatchEvent(pointer('pointerup', { x: 130, y: 95, kind: 'mouse' }));
    window.dispatchEvent(pointer('pointermove', { x: 200, y: 200, kind: 'mouse' }));
    expect(sink.pan.mock.calls).toEqual([[10, -5], [20, 0]]);
    canvas.dispatchEvent(pointer('pointerdown', { x: 0, y: 0, kind: 'mouse', button: 1 }));
    window.dispatchEvent(pointer('pointermove', { x: -4, y: 3, kind: 'mouse' }));
    window.dispatchEvent(pointer('pointerup', { kind: 'mouse', button: 1 }));
    expect(sink.pan).toHaveBeenLastCalledWith(-4, 3);
    // Right button and touch are not the mouse pan's.
    canvas.dispatchEvent(pointer('pointerdown', { x: 0, y: 0, kind: 'mouse', button: 2 }));
    window.dispatchEvent(pointer('pointermove', { x: 50, y: 50, kind: 'mouse' }));
    canvas.dispatchEvent(pointer('pointerdown', { x: 0, y: 0, kind: 'touch' }));
    window.dispatchEvent(pointer('pointermove', { x: 50, y: 50, kind: 'touch' }));
    expect(sink.pan).toHaveBeenCalledTimes(3);
  });

  test('uninstalling removes every listener', () => {
    off();
    tap('Space');
    tap('ArrowLeft');
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }));
    expect(sink.chargeStart).not.toHaveBeenCalled();
    expect(sink.move).not.toHaveBeenCalled();
    expect(sink.zoom).not.toHaveBeenCalled();
  });
});

describe('installKeyboard: the mouse slingshot pull', () => {
  const mouse = (target: EventTarget, type: string, x: number, y: number, button = 0) => {
    const e = pointer(type, { x, y, kind: 'mouse', button });
    target.dispatchEvent(e);
    return e;
  };
  const shotAt = (x: number, y: number) => pullToShot({ x: 200, y: 300 }, { x, y }, 1, 10, 80)!;
  const terminators = () => sink.fireAt.mock.calls.length + sink.holdCancel.mock.calls.length;

  test('left drag from my unit fires at the lift-off sample', () => {
    const capture = vi.fn();
    canvas.setPointerCapture = capture;
    mouse(canvas, 'pointerdown', 210, 290); // 14 px from the body
    expect(capture).toHaveBeenCalledWith(1);
    mouse(window, 'pointermove', 110, 340);
    clock = 100;
    mouse(window, 'pointermove', 100, 350);
    clock = 150;
    mouse(window, 'pointermove', 60, 380);
    clock = 180;
    mouse(window, 'pointerup', 60, 380);
    // The sample at least 60 ms old: the one at t = 100.
    const want = shotAt(100, 350);
    expect(sink.fireAt.mock.calls).toEqual([[want.power]]);
    expect(sink.setAngle).toHaveBeenLastCalledWith(want.angle);
    expect(sink.setAngle.mock.invocationCallOrder.at(-1)!).toBeLessThan(sink.fireAt.mock.invocationCallOrder[0]!);
    expect(sink.powerHold.mock.calls.map(([p]) => p)).toEqual([shotAt(110, 340).power, want.power, shotAt(60, 380).power]);
    expect(feedback.show).toHaveBeenCalledWith({ kind: 'pull', pointer: { x: 60, y: 380 }, angle: shotAt(60, 380).angle, power: shotAt(60, 380).power });
    expect(feedback.show).toHaveBeenLastCalledWith(null);
    expect(sink.holdCancel).not.toHaveBeenCalled();
    expect(sink.pan).not.toHaveBeenCalled();
    // The mouse moves on: nothing more.
    mouse(window, 'pointermove', 0, 0);
    expect(sink.pan).not.toHaveBeenCalled();
    expect(sink.powerHold).toHaveBeenCalledTimes(3);
  });

  test('released outside the window: the captured up still fires', () => {
    canvas.setPointerCapture = vi.fn();
    mouse(canvas, 'pointerdown', 200, 300);
    mouse(canvas, 'pointermove', 100, 350);
    clock = 100;
    // Past the window's edge; captured, the up still targets the canvas.
    mouse(canvas, 'pointerup', -40, 420);
    expect(sink.fireAt.mock.calls).toEqual([[shotAt(100, 350).power]]);
    expect(sink.holdCancel).not.toHaveBeenCalled();
  });

  test('left drag elsewhere pans', () => {
    mouse(canvas, 'pointerdown', 300, 300); // 100 px from the body
    mouse(window, 'pointermove', 280, 310);
    mouse(window, 'pointerup', 280, 310);
    expect(sink.pan.mock.calls).toEqual([[-20, 10]]);
    expect(sink.powerHold).not.toHaveBeenCalled();
    expect(terminators()).toBe(0);
    expect(feedback.show).not.toHaveBeenCalled();
  });

  test('middle drag from my unit pans', () => {
    const down = mouse(canvas, 'pointerdown', 200, 300, 1);
    expect(down.defaultPrevented).toBe(true);
    mouse(window, 'pointermove', 150, 330);
    mouse(window, 'pointerup', 150, 330, 1);
    expect(sink.pan.mock.calls).toEqual([[-50, 30]]);
    expect(sink.powerHold).not.toHaveBeenCalled();
    expect(terminators()).toBe(0);
    expect(drag.kind).toBeNull();
  });

  test('right press does nothing', () => {
    canvas.setPointerCapture = vi.fn();
    mouse(canvas, 'pointerdown', 200, 300, 2);
    mouse(window, 'pointermove', 100, 350);
    mouse(window, 'pointerup', 100, 350, 2);
    expect(canvas.setPointerCapture).not.toHaveBeenCalled();
    expect(sink.pan).not.toHaveBeenCalled();
    expect(sink.powerHold).not.toHaveBeenCalled();
    expect(terminators()).toBe(0);
    expect(feedback.show).not.toHaveBeenCalled();
  });

  test('a click on my unit without moving neither fires nor pans', () => {
    mouse(canvas, 'pointerdown', 200, 300);
    clock = 300;
    mouse(window, 'pointerup', 200, 300);
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(sink.pan).not.toHaveBeenCalled();
    expect(sink.zoom).not.toHaveBeenCalled();
  });

  test('up/down and Space are ignored during a pull', () => {
    mouse(canvas, 'pointerdown', 200, 300);
    mouse(window, 'pointermove', 100, 350);
    const angles = sink.setAngle.mock.calls.length;
    expect(key('keydown', 'ArrowUp').defaultPrevented).toBe(true);
    expect(key('keydown', 'Space').defaultPrevented).toBe(true);
    vi.advanceTimersByTime(500);
    expect(sink.setAngle).toHaveBeenCalledTimes(angles);
    expect(sink.chargeStart).not.toHaveBeenCalled();
    clock = 100;
    mouse(window, 'pointerup', 100, 350);
    expect(sink.fireAt.mock.calls).toEqual([[shotAt(100, 350).power]]);
    // Not queued: still held after the pull, they do nothing until pressed again.
    const after = sink.setAngle.mock.calls.length;
    key('keydown', 'ArrowUp', { repeat: true });
    key('keydown', 'Space', { repeat: true });
    vi.advanceTimersByTime(500);
    key('keyup', 'ArrowUp');
    key('keyup', 'Space');
    expect(sink.setAngle).toHaveBeenCalledTimes(after);
    expect(sink.chargeStart).not.toHaveBeenCalled();
    expect(sink.chargeRelease).not.toHaveBeenCalled();
    // Pressed again, they work.
    key('keydown', 'ArrowDown');
    expect(sink.setAngle).toHaveBeenCalledTimes(after + 1);
  });

  test('a nudge or charge already held stops when a pull starts', () => {
    key('keydown', 'ArrowUp');
    key('keydown', 'Space');
    mouse(canvas, 'pointerdown', 200, 300);
    expect(sink.chargeCancel).toHaveBeenCalledTimes(1);
    const angles = sink.setAngle.mock.calls.length;
    vi.advanceTimersByTime(500);
    expect(sink.setAngle).toHaveBeenCalledTimes(angles);
    mouse(window, 'pointermove', 100, 350);
    clock = 100;
    key('keyup', 'Space');
    key('keyup', 'ArrowUp');
    expect(sink.chargeRelease).not.toHaveBeenCalled();
    mouse(window, 'pointerup', 100, 350);
    expect(sink.fireAt.mock.calls).toEqual([[shotAt(100, 350).power]]);
  });

  test('left/right still walk during a pull', () => {
    mouse(canvas, 'pointerdown', 200, 300);
    mouse(window, 'pointermove', 120, 340);
    key('keydown', 'ArrowRight');
    expect(sink.move.mock.calls).toEqual([[1]]);
    // The unit walks: the pull follows it.
    aimScreen = { pivot: { x: 210, y: 300 }, handle: { x: 245, y: 265 }, body: { x: 210, y: 300 } };
    clock = 50;
    mouse(window, 'pointermove', 110, 350);
    key('keyup', 'ArrowRight');
    expect(sink.move.mock.calls).toEqual([[1], [0]]);
    clock = 120;
    mouse(window, 'pointerup', 110, 350);
    const want = pullToShot({ x: 210, y: 300 }, { x: 110, y: 350 }, 1, 10, 80)!;
    expect(sink.fireAt.mock.calls).toEqual([[want.power]]);
    expect(sink.holdCancel).not.toHaveBeenCalled();
  });

  test('window blur mid-pull cancels', () => {
    mouse(canvas, 'pointerdown', 200, 300);
    mouse(window, 'pointermove', 100, 350);
    clock = 100;
    window.dispatchEvent(new Event('blur'));
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
    expect(drag.kind).toBeNull();
    // The mouse comes back and lets go: nothing more.
    mouse(window, 'pointermove', 90, 360);
    mouse(window, 'pointerup', 90, 360);
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.pan).not.toHaveBeenCalled();
    expect(terminators()).toBe(1);
  });

  test('a hidden tab mid-pull cancels', () => {
    mouse(canvas, 'pointerdown', 200, 300);
    mouse(window, 'pointermove', 100, 350);
    clock = 100;
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    mouse(window, 'pointerup', 100, 350);
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(feedback.show).toHaveBeenLastCalledWith(null);
  });

  test('release in the dead zone cancels', () => {
    mouse(canvas, 'pointerdown', 200, 300);
    mouse(window, 'pointermove', 100, 350);
    clock = 100;
    mouse(window, 'pointermove', 190, 310); // 14 px from the pivot
    clock = 200;
    mouse(window, 'pointerup', 190, 310);
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(sink.powerHold).toHaveBeenLastCalledWith(0);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
  });

  test('the turn ending mid-pull cancels', () => {
    mouse(canvas, 'pointerdown', 200, 300);
    mouse(window, 'pointermove', 100, 350);
    sink.myTurn.mockReturnValue(false);
    clock = 100;
    mouse(window, 'pointermove', 90, 360);
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
    mouse(window, 'pointermove', 80, 370);
    mouse(window, 'pointerup', 80, 370);
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.pan).not.toHaveBeenCalled();
    expect(terminators()).toBe(1);
  });

  test('pointercancel or a lost capture mid-pull cancels', () => {
    for (const type of ['pointercancel', 'lostpointercapture']) {
      mouse(canvas, 'pointerdown', 200, 300);
      mouse(window, 'pointermove', 100, 350);
      clock += 100;
      mouse(canvas, type, 100, 350);
      mouse(window, 'pointerup', 100, 350);
    }
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(2);
  });

  test('not my turn, or another drag running: a left press on my unit pans', () => {
    sink.myTurn.mockReturnValue(false);
    mouse(canvas, 'pointerdown', 200, 300);
    mouse(window, 'pointermove', 190, 300);
    mouse(window, 'pointerup', 190, 300);
    sink.myTurn.mockReturnValue(true);
    expect(drag.start('bar')).toBeGreaterThan(0); // a power-bar drag, by the touch controller
    mouse(canvas, 'pointerdown', 200, 300);
    mouse(window, 'pointermove', 190, 310);
    mouse(window, 'pointerup', 190, 310);
    expect(sink.pan.mock.calls).toEqual([[-10, 0], [-10, 10]]);
    expect(drag.kind).toBe('bar');
    expect(terminators()).toBe(0);
  });

  test('a pull dropped as my turn ends: the mouse letting go later does not touch a bar drag started since', () => {
    mouse(canvas, 'pointerdown', 200, 300);
    mouse(window, 'pointermove', 100, 350);
    // My turn ends with the button still held: the scene drops whatever drag runs.
    sink.myTurn.mockReturnValue(false);
    drag.cancelCurrent();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    // My next turn: a power-bar drag, by the touch controller.
    sink.myTurn.mockReturnValue(true);
    expect(drag.startBar(75, { x: 0, y: 0 })).toBeTruthy();
    clock = 200;
    mouse(window, 'pointerup', 100, 350);
    expect(drag.kind).toBe('bar');
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
  });

  test('uninstalling mid-pull cancels', () => {
    mouse(canvas, 'pointerdown', 200, 300);
    mouse(window, 'pointermove', 100, 350);
    off();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(drag.kind).toBeNull();
  });
});
