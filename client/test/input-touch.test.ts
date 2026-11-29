import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ItemId } from '@paw/shared';
import type { AimState, InputSink } from '../src/battle/controls';
import { Hud, type HudState } from '../src/battle/hud';
import { angleFromDrag } from '../src/battle/aim';
import { installTouch, type AimScreen } from '../src/battle/input-touch';
import { pointer } from './pointer';

function fakeSink() {
  let aim: AimState = { angle: 45, facing: 1, min: 10, max: 80 };
  return {
    move: vi.fn(),
    setAngle: vi.fn((deg: number) => { aim = { ...aim, angle: deg }; }),
    selectShot: vi.fn(),
    useItem: vi.fn(),
    chargeStart: vi.fn(),
    chargeRelease: vi.fn(),
    chargeCancel: vi.fn(),
    myTurn: vi.fn(() => true),
    powerHold: vi.fn(),
    fireAt: vi.fn(),
    holdCancel: vi.fn(),
    face: vi.fn((dir: 1 | -1) => { aim = { ...aim, facing: dir }; }),
    pan: vi.fn(),
    zoom: vi.fn(),
    aim: vi.fn(() => aim),
    items: vi.fn((): ItemId[] => []),
  } satisfies InputSink;
}

const hudState = (items: ItemId[]): HudState => ({
  wind: { angleDeg: 0, strength: 0 }, secondsLeft: 20, angle: 45, power: 0, lastPower: null, moveLeft: 120, ss: 0,
  slot: 's1', items, itemUsed: null, myTurn: true, suddenDeath: false, order: [], minimap: [],
  charging: false, freeLook: false,
});

let sink: ReturnType<typeof fakeSink>;
let canvas: HTMLCanvasElement;
let hud: Hud;
let aimScreen: AimScreen | null;
let off: () => void;

beforeEach(() => {
  document.body.textContent = '';
  const root = document.createElement('div');
  document.body.appendChild(root);
  canvas = document.createElement('canvas');
  root.appendChild(canvas);
  hud = new Hud(root);
  sink = fakeSink();
  // Pivot at (200, 300); the handle 50 px out at 45°.
  aimScreen = { pivot: { x: 200, y: 300 }, handle: { x: 235, y: 265 }, body: { x: 200, y: 300 } };
  off = installTouch(sink, canvas, hud.el, () => aimScreen);
});

afterEach(() => {
  off();
});

const on = (el: Element, type: string, x: number, y: number, id = 1, kind: 'touch' | 'mouse' = 'touch') =>
  el.dispatchEvent(pointer(type, { x, y, id, kind }));
const q = <T extends HTMLElement = HTMLButtonElement>(sel: string) => hud.el.querySelector<T>(sel)!;

describe('installTouch: the battlefield', () => {
  test('a touch near the yellow handle drags the aim', () => {
    on(canvas, 'pointerdown', 260, 250); // 29 px from the handle
    on(canvas, 'pointermove', 260, 200);
    const want = angleFromDrag({ x: 200, y: 300 }, { x: 260, y: 200 }, 1, 10, 80);
    expect(sink.setAngle).toHaveBeenLastCalledWith(want.angle);
    on(canvas, 'pointerup', 260, 200);
    on(canvas, 'pointermove', 300, 300);
    expect(sink.setAngle).toHaveBeenCalledTimes(1); // grabbing alone changes nothing
    expect(sink.pan).not.toHaveBeenCalled();
  });

  test('a second finger while aiming turns it into a pinch (pinching near your own cat)', () => {
    on(canvas, 'pointerdown', 230, 270, 1); // on the handle
    on(canvas, 'pointerdown', 330, 270, 2);
    on(canvas, 'pointermove', 380, 270, 2); // 100 → 150 px apart
    expect(sink.setAngle).not.toHaveBeenCalled();
    expect(sink.zoom.mock.calls[0]![0]).toBeCloseTo(1.5);
    on(canvas, 'pointermove', 225, 270, 1);
    expect(sink.setAngle).not.toHaveBeenCalled();
  });

  test('dragging the handle over to the other side turns the cat', () => {
    on(canvas, 'pointerdown', 235, 265);
    on(canvas, 'pointermove', 150, 250);
    expect(sink.face).toHaveBeenCalledWith(-1);
    const want = angleFromDrag({ x: 200, y: 300 }, { x: 150, y: 250 }, 1, 10, 80);
    expect(want.facing).toBe(-1);
    expect(sink.setAngle).toHaveBeenLastCalledWith(want.angle);
    on(canvas, 'pointermove', 140, 260);
    expect(sink.face).toHaveBeenCalledTimes(1);
  });

  test('a touch elsewhere pans with one finger', () => {
    on(canvas, 'pointerdown', 600, 200); // far from the handle
    on(canvas, 'pointermove', 590, 210);
    on(canvas, 'pointermove', 570, 210);
    on(canvas, 'pointerup', 570, 210);
    expect(sink.pan.mock.calls).toEqual([[-10, 10], [-20, 0]]);
    expect(sink.setAngle).not.toHaveBeenCalled();
  });

  test('without a handle (not my turn) every touch pans', () => {
    aimScreen = null;
    on(canvas, 'pointerdown', 235, 265);
    on(canvas, 'pointermove', 240, 265);
    expect(sink.pan).toHaveBeenCalledWith(5, 0);
    expect(sink.setAngle).not.toHaveBeenCalled();
  });

  test('two fingers pinch-zoom about their midpoint (and pan with it)', () => {
    on(canvas, 'pointerdown', 400, 200, 1);
    on(canvas, 'pointerdown', 600, 200, 2);
    on(canvas, 'pointermove', 700, 200, 2); // spread: 200 → 300 px apart
    const [factor, at] = sink.zoom.mock.calls[0]!;
    expect(factor).toBeCloseTo(1.5);
    expect(at).toEqual({ x: 550, y: 200 });
    expect(sink.pan).toHaveBeenLastCalledWith(50, 0); // the midpoint moved 500 → 550
    // One finger lifts: the other pans on from where it is.
    on(canvas, 'pointerup', 700, 200, 2);
    on(canvas, 'pointermove', 410, 205, 1);
    expect(sink.pan).toHaveBeenLastCalledWith(10, 5);
  });

  test('the mouse is the keyboard controller\'s (no double pan)', () => {
    on(canvas, 'pointerdown', 600, 200, 1, 'mouse');
    on(canvas, 'pointermove', 610, 200, 1, 'mouse');
    expect(sink.pan).not.toHaveBeenCalled();
  });
});

describe('installTouch: the HUD buttons', () => {
  test('◀ ▶ walk while held', () => {
    on(q('[data-walk="-1"]'), 'pointerdown', 0, 0, 3);
    on(q('[data-walk="-1"]'), 'pointerup', 0, 0, 3);
    on(q('[data-walk="1"]'), 'pointerdown', 0, 0, 4);
    on(q('[data-walk="1"]'), 'pointercancel', 0, 0, 4);
    expect(sink.move.mock.calls).toEqual([[-1], [0], [1], [0]]);
  });

  test('FIRE: hold to charge, release to fire; a cancelled touch fires nothing', () => {
    const fire = q('[data-fire]');
    on(fire, 'pointerdown', 0, 0, 5);
    expect(fire.classList.contains('held')).toBe(true);
    on(fire, 'pointerup', 0, 0, 5);
    expect(fire.classList.contains('held')).toBe(false);
    expect(sink.chargeStart).toHaveBeenCalledTimes(1);
    expect(sink.chargeRelease).toHaveBeenCalledTimes(1);
    on(fire, 'pointerdown', 0, 0, 6);
    on(fire, 'pointercancel', 0, 0, 6);
    expect(sink.chargeCancel).toHaveBeenCalledTimes(1);
    expect(sink.chargeRelease).toHaveBeenCalledTimes(1);
  });

  test('walking and firing work at once (two thumbs)', () => {
    on(q('[data-walk="1"]'), 'pointerdown', 0, 0, 7);
    on(q('[data-fire]'), 'pointerdown', 0, 0, 8);
    on(q('[data-walk="1"]'), 'pointerup', 0, 0, 7);
    on(q('[data-fire]'), 'pointerup', 0, 0, 8);
    expect(sink.move.mock.calls).toEqual([[1], [0]]);
    expect(sink.chargeRelease).toHaveBeenCalledTimes(1);
  });

  test('S1 / S2 / SS pick the shot', () => {
    q('[data-slot="s2"]').click();
    q('[data-slot="ss"]').click();
    expect(sink.selectShot.mock.calls).toEqual([['s2'], ['ss']]);
  });

  test('a pointer click does not leave the button focused (a keyboard press does)', () => {
    const s2 = q('[data-slot="s2"]');
    s2.focus();
    s2.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(document.activeElement).not.toBe(s2);
    s2.focus();
    s2.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); // Enter
    expect(document.activeElement).toBe(s2);
    expect(sink.selectShot).toHaveBeenCalledTimes(2);
  });

  test('the item bar uses one delegated listener, so rebuilt buttons keep working', () => {
    hud.update(hudState(['teleport', 'catnip-heal']));
    q('[data-item="catnip-heal"]').click();
    hud.update(hudState(['double-shot']));
    q('[data-item="double-shot"]').click();
    expect(sink.useItem.mock.calls).toEqual([['catnip-heal'], ['double-shot']]);
  });

  test('uninstalling removes every listener', () => {
    off();
    on(q('[data-fire]'), 'pointerdown', 0, 0, 9);
    q('[data-slot="s2"]').click();
    on(canvas, 'pointerdown', 600, 200);
    on(canvas, 'pointermove', 610, 200);
    expect(sink.chargeStart).not.toHaveBeenCalled();
    expect(sink.selectShot).not.toHaveBeenCalled();
    expect(sink.pan).not.toHaveBeenCalled();
  });
});
