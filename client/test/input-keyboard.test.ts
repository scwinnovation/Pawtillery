import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ItemId } from '@paw/shared';
import type { AimState, InputSink } from '../src/battle/controls';
import { ANGLE_STEP_MS, installKeyboard } from '../src/battle/input-keyboard';
import { pointer } from './pointer';

function fakeSink() {
  let aim: AimState = { angle: 45, facing: 1, min: 10, max: 80 };
  const items: ItemId[] = ['teleport', 'catnip-heal', 'double-shot'];
  const sink = {
    move: vi.fn(),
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
    face: vi.fn(),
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
  off = installKeyboard(sink, window);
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
    expect(sink.useItem.mock.calls.map(([i]) => i)).toEqual(['teleport', 'catnip-heal', 'double-shot']);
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
