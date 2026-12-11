import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ItemId } from '@game/shared';
import type { AimState, InputSink } from '../src/battle/controls';
import { Hud, type HudState } from '../src/battle/hud';
import { angleFromDrag } from '../src/battle/aim';
import { DirectDrag, type AimScreen } from '../src/battle/drag';
import { installTouch } from '../src/battle/input-touch';
import { pullToShot } from '../src/battle/pull';
import { pointer } from './pointer';

function fakeSink() {
  let aim: AimState = { angle: 45, facing: 1, min: 10, max: 80 };
  let walking: -1 | 0 | 1 = 0;
  return {
    // As the real controls: a walk turns the unit its way, and it can't be turned while walking.
    move: vi.fn((dir: -1 | 0 | 1) => {
      walking = dir;
      if (dir !== 0) aim = { ...aim, facing: dir };
    }),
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
    face: vi.fn((dir: 1 | -1) => { if (walking === 0) aim = { ...aim, facing: dir }; }),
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
let feedback: { show: ReturnType<typeof vi.fn> };
let clock: number;
let drag: DirectDrag;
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
  feedback = { show: vi.fn() };
  clock = 0;
  drag = new DirectDrag(sink, feedback, () => aimScreen, () => clock);
  off = installTouch(sink, canvas, hud.el, () => aimScreen, drag);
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

  test('a second finger while aiming turns it into a pinch (pinching near your own unit)', () => {
    on(canvas, 'pointerdown', 230, 270, 1); // on the handle
    on(canvas, 'pointerdown', 330, 270, 2);
    on(canvas, 'pointermove', 380, 270, 2); // 100 → 150 px apart
    expect(sink.setAngle).not.toHaveBeenCalled();
    expect(sink.zoom.mock.calls[0]![0]).toBeCloseTo(1.5);
    on(canvas, 'pointermove', 225, 270, 1);
    expect(sink.setAngle).not.toHaveBeenCalled();
  });

  test('dragging the handle over to the other side turns the unit', () => {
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
    hud.update(hudState(['teleport', 'herb-heal']));
    q('[data-item="herb-heal"]').click();
    hud.update(hudState(['double-shot']));
    q('[data-item="double-shot"]').click();
    expect(sink.useItem.mock.calls).toEqual([['herb-heal'], ['double-shot']]);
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

// On my unit (35 px from the body) but 85 px from the handle, so a press here starts a pull.
const UNIT_PT = { x: 175, y: 325 };
const PIVOT = { x: 200, y: 300 };
const shotAt = (x: number, y: number, pivot = PIVOT) => pullToShot(pivot, { x, y }, 1, 10, 80)!;
const at = (t: number, fn: () => void) => { clock = t; fn(); };

describe('installTouch: the slingshot pull', () => {
  test('pull from the unit fires once at the lift-off sample', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y);
    at(0, () => on(canvas, 'pointermove', 170, 330));
    at(50, () => on(canvas, 'pointermove', 130, 370));
    at(100, () => on(canvas, 'pointermove', 60, 370));
    at(120, () => on(canvas, 'pointerup', 60, 370));
    const sample = shotAt(130, 370);
    const last = shotAt(60, 370);
    expect(sample.angle).not.toBe(last.angle);
    expect(sink.powerHold.mock.calls).toEqual([[shotAt(170, 330).power], [sample.power], [last.power]]);
    expect(sink.fireAt.mock.calls).toEqual([[sample.power]]);
    expect(sink.setAngle).toHaveBeenLastCalledWith(sample.angle);
    expect(sink.setAngle.mock.invocationCallOrder.at(-1)!).toBeLessThan(sink.fireAt.mock.invocationCallOrder[0]!);
    expect(sink.holdCancel).not.toHaveBeenCalled();
    expect(sink.pan).not.toHaveBeenCalled();
    on(canvas, 'pointermove', 0, 0);
    expect(sink.powerHold).toHaveBeenCalledTimes(3);
  });

  test('a pull fired after flipping uses the sample\'s facing', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y);
    // Pulled down-right: the shot flies up-left.
    at(0, () => on(canvas, 'pointermove', 300, 400));
    expect(sink.face).toHaveBeenLastCalledWith(-1);
    at(100, () => on(canvas, 'pointerup', 300, 400));
    const want = pullToShot(PIVOT, { x: 300, y: 400 }, 1, 10, 80)!;
    expect(want.facing).toBe(-1);
    expect(sink.setAngle).toHaveBeenLastCalledWith(want.angle);
    expect(sink.fireAt.mock.calls).toEqual([[want.power]]);
  });

  test('release in the dead zone cancels', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y);
    at(0, () => on(canvas, 'pointermove', 100, 400));
    at(100, () => on(canvas, 'pointermove', 210, 310)); // 14 px from the pivot
    expect(sink.powerHold).toHaveBeenLastCalledWith(0);
    expect(sink.setAngle).toHaveBeenCalledTimes(1); // the dead zone leaves the aim alone
    at(200, () => on(canvas, 'pointerup', 210, 310));
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(sink.fireAt).not.toHaveBeenCalled();
  });

  test('release at exactly the dead-zone edge (power 0) cancels', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y);
    at(0, () => on(canvas, 'pointermove', 200, 324)); // 24 px: a shot at power 0
    expect(shotAt(200, 324).power).toBe(0);
    at(100, () => on(canvas, 'pointerup', 200, 324));
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(sink.fireAt).not.toHaveBeenCalled();
  });

  test('tap on the unit does not fire or pan', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y);
    at(200, () => on(canvas, 'pointerup', UNIT_PT.x, UNIT_PT.y));
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.pan).not.toHaveBeenCalled();
    expect(sink.setAngle).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
  });

  test('press off the unit pans as before', () => {
    on(canvas, 'pointerdown', 120, 380); // 113 px from the body
    on(canvas, 'pointermove', 110, 390);
    on(canvas, 'pointerup', 110, 390);
    expect(sink.pan.mock.calls).toEqual([[-10, 10]]);
    expect(sink.powerHold).not.toHaveBeenCalled();
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).not.toHaveBeenCalled();
  });

  test('in both ranges the nearer centre wins: nearer the handle aims', () => {
    on(canvas, 'pointerdown', 225, 275); // 14 px from the handle, 35 px from the body
    on(canvas, 'pointermove', 260, 200);
    const want = angleFromDrag(PIVOT, { x: 260, y: 200 }, 1, 10, 80);
    expect(sink.setAngle).toHaveBeenLastCalledWith(want.angle);
    on(canvas, 'pointerup', 260, 200);
    expect(sink.powerHold).not.toHaveBeenCalled();
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(feedback.show).not.toHaveBeenCalled();
  });

  test('in both ranges the nearer centre wins: nearer the body pulls', () => {
    on(canvas, 'pointerdown', 210, 290); // 35 px from the handle, 14 px from the body
    at(0, () => on(canvas, 'pointermove', 100, 400));
    at(100, () => on(canvas, 'pointerup', 100, 400));
    expect(sink.fireAt.mock.calls).toEqual([[shotAt(100, 400).power]]);
  });

  describe('at the phone zoom (the handle 35 px from the body centre)', () => {
    // defaultZoom(844, 390) = 0.54: the handle, 70 world units out, lands inside the unit.
    const body = { x: 300, y: 200 };
    const pivot = { x: 300, y: 195 };
    const knob = { x: 325, y: 175 };
    beforeEach(() => {
      aimScreen = { pivot, handle: knob, body };
      expect(Math.hypot(knob.x - body.x, knob.y - body.y)).toBeCloseTo(35, 0);
    });

    test('a press at the body centre starts a pull, and a valid release fires', () => {
      on(canvas, 'pointerdown', body.x, body.y);
      at(0, () => on(canvas, 'pointermove', 200, 300));
      at(100, () => on(canvas, 'pointerup', 200, 300));
      const want = pullToShot(pivot, { x: 200, y: 300 }, 1, 10, 80)!;
      expect(sink.setAngle).toHaveBeenLastCalledWith(want.angle);
      expect(sink.fireAt.mock.calls).toEqual([[want.power]]);
      expect(sink.face).not.toHaveBeenCalled();
    });

    test('a press on the knob aims', () => {
      on(canvas, 'pointerdown', knob.x, knob.y);
      on(canvas, 'pointermove', 360, 150);
      expect(sink.setAngle).toHaveBeenLastCalledWith(angleFromDrag(pivot, { x: 360, y: 150 }, 1, 10, 80).angle);
      on(canvas, 'pointerup', 360, 150);
      expect(sink.powerHold).not.toHaveBeenCalled();
      expect(sink.fireAt).not.toHaveBeenCalled();
    });

    test('a press in the overlap nearer the knob aims', () => {
      on(canvas, 'pointerdown', 318, 182); // 10.6 px from the knob, 25.5 px from the body
      on(canvas, 'pointermove', 360, 150);
      expect(sink.setAngle).toHaveBeenLastCalledWith(angleFromDrag(pivot, { x: 360, y: 150 }, 1, 10, 80).angle);
      on(canvas, 'pointerup', 360, 150);
      expect(sink.powerHold).not.toHaveBeenCalled();
      expect(sink.fireAt).not.toHaveBeenCalled();
    });

    test('a press in the handle zone but outside the unit aims, as before', () => {
      on(canvas, 'pointerdown', 375, 150); // 56 px from the knob, 90 px from the body
      on(canvas, 'pointermove', 380, 140);
      expect(sink.setAngle).toHaveBeenCalled();
      expect(sink.powerHold).not.toHaveBeenCalled();
    });
  });

  test('second finger cancels the pull and pinches', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y, 1);
    at(0, () => on(canvas, 'pointermove', 100, 400, 1));
    at(100, () => on(canvas, 'pointerdown', 400, 400, 2));
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
    on(canvas, 'pointermove', 500, 400, 2); // 300 → 400 px apart
    expect(sink.zoom.mock.calls[0]![0]).toBeCloseTo(4 / 3);
    on(canvas, 'pointermove', 90, 400, 1);
    at(200, () => on(canvas, 'pointerup', 90, 400, 1));
    on(canvas, 'pointerup', 500, 400, 2);
    expect(sink.setAngle).toHaveBeenCalledTimes(1);
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
  });

  test('turn ending mid-pull cancels on the next move', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y);
    at(0, () => on(canvas, 'pointermove', 100, 400));
    sink.myTurn.mockReturnValue(false);
    at(100, () => on(canvas, 'pointermove', 90, 410));
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
    expect(sink.powerHold).toHaveBeenCalledTimes(1);
    at(200, () => on(canvas, 'pointerup', 90, 410));
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(sink.pan).not.toHaveBeenCalled();
  });

  test('turn ending with no move since cancels on release', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y);
    at(0, () => on(canvas, 'pointermove', 100, 400));
    sink.myTurn.mockReturnValue(false);
    at(200, () => on(canvas, 'pointerup', 100, 400));
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
  });

  test('pointercancel and lost capture mid-pull cancel', () => {
    for (const type of ['pointercancel', 'lostpointercapture']) {
      on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y);
      at(0, () => on(canvas, 'pointermove', 100, 400));
      at(200, () => on(canvas, type, 100, 400));
      on(canvas, 'pointerup', 100, 400);
    }
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(2);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
  });

  test('uninstalling mid-pull cancels it', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y);
    at(0, () => on(canvas, 'pointermove', 100, 400));
    off();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
  });

  test('not my turn: pressing the unit pans', () => {
    sink.myTurn.mockReturnValue(false);
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y);
    on(canvas, 'pointermove', UNIT_PT.x + 5, UNIT_PT.y);
    on(canvas, 'pointerup', UNIT_PT.x + 5, UNIT_PT.y);
    expect(sink.pan).toHaveBeenCalledWith(5, 0);
    expect(sink.powerHold).not.toHaveBeenCalled();
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).not.toHaveBeenCalled();
  });

  test('readout shown during the drag and cleared after', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y);
    at(0, () => on(canvas, 'pointermove', 100, 400));
    const s = shotAt(100, 400);
    expect(feedback.show).toHaveBeenLastCalledWith({ kind: 'pull', pointer: { x: 100, y: 400 }, angle: s.angle, power: s.power });
    at(10, () => on(canvas, 'pointermove', 210, 310)); // the dead zone: the aim stays, power 0
    expect(feedback.show).toHaveBeenLastCalledWith({ kind: 'pull', pointer: { x: 210, y: 310 }, angle: s.angle, power: 0 });
    at(100, () => on(canvas, 'pointerup', 210, 310));
    expect(feedback.show).toHaveBeenLastCalledWith(null);
    expect(feedback.show).toHaveBeenCalledTimes(3);
  });

  test('holding a walk button does not cancel a pull', () => {
    const left = q('[data-walk="-1"]');
    on(left, 'pointerdown', 0, 0, 3); // walking left: the unit faces left
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y, 1);
    // Pulled down-right: the shot flies up-left, the way the unit faces.
    at(0, () => on(canvas, 'pointermove', 300, 400, 1));
    on(left, 'pointermove', 2, 0, 3);
    at(100, () => on(canvas, 'pointermove', 310, 410, 1));
    on(left, 'pointerup', 2, 0, 3);
    on(left, 'pointerdown', 0, 0, 4); // pressed again mid-pull
    at(200, () => on(canvas, 'pointerup', 310, 410, 1));
    const want = pullToShot(PIVOT, { x: 310, y: 410 }, -1, 10, 80)!;
    expect(want.facing).toBe(-1);
    expect(sink.move.mock.calls).toEqual([[-1], [0], [-1]]);
    expect(sink.holdCancel).not.toHaveBeenCalled();
    expect(sink.zoom).not.toHaveBeenCalled();
    expect(sink.setAngle).toHaveBeenLastCalledWith(want.angle);
    expect(sink.fireAt.mock.calls).toEqual([[want.power]]);
  });

  test('a same-side pull while walking still fires', () => {
    on(q('[data-walk="1"]'), 'pointerdown', 0, 0, 3); // walking right: the unit faces right
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y, 1);
    at(0, () => on(canvas, 'pointermove', 100, 400, 1)); // the shot flies up-right
    at(100, () => on(canvas, 'pointerup', 100, 400, 1));
    expect(sink.holdCancel).not.toHaveBeenCalled();
    expect(sink.setAngle).toHaveBeenLastCalledWith(shotAt(100, 400).angle);
    expect(sink.fireAt.mock.calls).toEqual([[shotAt(100, 400).power]]);
  });

  test('a flipped pull while walking does not fire', () => {
    on(q('[data-walk="-1"]'), 'pointerdown', 0, 0, 3); // walking left: the unit faces left
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y, 1);
    // Pulled down-left: the shot wants to fly up-right, which the walking unit can't face.
    at(0, () => on(canvas, 'pointermove', 100, 400, 1));
    expect(shotAt(100, 400).facing).toBe(1);
    expect(sink.powerHold).toHaveBeenLastCalledWith(0);
    expect(feedback.show).toHaveBeenLastCalledWith({ kind: 'pull', pointer: { x: 100, y: 400 }, angle: 45, power: 0 });
    at(100, () => on(canvas, 'pointerup', 100, 400, 1));
    expect(sink.setAngle).not.toHaveBeenCalled();
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(sink.aim().facing).toBe(-1);
  });

  test('a pull whose facing cannot be applied at release cancels', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y, 1);
    at(0, () => on(canvas, 'pointermove', 100, 400, 1)); // the lift-off sample: facing right
    at(100, () => on(canvas, 'pointermove', 300, 400, 1)); // turned to face left
    on(q('[data-walk="-1"]'), 'pointerdown', 0, 0, 3); // now walking left: can't turn back
    at(120, () => on(canvas, 'pointerup', 300, 400, 1));
    expect(sink.aim().facing).toBe(-1);
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
  });

  test('the pull follows the unit while it walks', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y);
    at(0, () => on(canvas, 'pointermove', 100, 400));
    const moved = { x: 160, y: 300 };
    aimScreen = { pivot: moved, handle: { x: 195, y: 265 }, body: moved };
    at(10, () => on(canvas, 'pointermove', 100, 360));
    const want = shotAt(100, 360, moved);
    expect(want.angle).not.toBe(shotAt(100, 360).angle);
    expect(sink.setAngle).toHaveBeenLastCalledWith(want.angle);
    expect(sink.powerHold).toHaveBeenLastCalledWith(want.power);
  });
});

describe('DirectDrag: owner tokens', () => {
  test('each start gets a new token; a failed start gets 0', () => {
    const a = drag.startPull(UNIT_PT);
    expect(a).toBeGreaterThan(0);
    expect(drag.startBar(50, { x: 0, y: 0 })).toBe(0); // one drag at a time
    drag.cancel(a);
    const b = drag.startBar(50, { x: 0, y: 0 });
    expect(b).toBeGreaterThan(a);
    drag.cancel(b);
    sink.myTurn.mockReturnValue(false);
    expect(drag.start('pull')).toBe(0);
  });

  test('once a drag has ended, every call with its token does nothing to the drag running now', () => {
    const old = drag.startPull(UNIT_PT);
    drag.cancelCurrent();
    const now = drag.startPull(UNIT_PT);
    clock = 0;
    expect(drag.pullTo(now, { x: 100, y: 400 })).toBe(true);
    const calls = () => [sink.setAngle, sink.powerHold, sink.fireAt, sink.holdCancel, feedback.show].map((f) => f.mock.calls.length);
    const before = calls();
    clock = 200;
    expect(drag.pullTo(old, { x: 150, y: 350 })).toBe(false);
    expect(drag.barTo(old, 90, { x: 0, y: 0 })).toBe(false);
    drag.release(old);
    drag.cancel(old);
    drag.cancel(0);
    expect(calls()).toEqual(before);
    expect(drag.kind).toBe('pull');
    drag.release(now);
    expect(sink.fireAt.mock.calls).toEqual([[shotAt(100, 400).power]]);
  });

  test('a token is for its own kind: a bar move with a pull\'s token does nothing', () => {
    const t = drag.startPull(UNIT_PT);
    expect(drag.barTo(t, 90, { x: 0, y: 0 })).toBe(false);
    expect(sink.powerHold).not.toHaveBeenCalled();
    expect(drag.kind).toBe('pull');
  });

  test('cancelCurrent drops whatever runs, without firing; with none running it does nothing', () => {
    drag.cancelCurrent();
    expect(sink.holdCancel).not.toHaveBeenCalled();
    drag.startBar(60, { x: 0, y: 0 });
    drag.cancelCurrent();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
    expect(drag.kind).toBeNull();
    expect(sink.fireAt).not.toHaveBeenCalled();
  });
});

describe('installTouch: the power bar', () => {
  let bar: HTMLElement;
  beforeEach(() => {
    bar = q<HTMLElement>('[data-power-bar]');
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(
      { left: 100, width: 200, top: 500, height: 10, right: 300, bottom: 510, x: 100, y: 500, toJSON: () => ({}) } as DOMRect,
    );
  });

  const dragBar = (kind: 'touch' | 'mouse') => {
    on(bar, 'pointerdown', 150, 505, 5, kind);
    at(0, () => on(bar, 'pointermove', 150, 505, 5, kind));
    at(50, () => on(bar, 'pointermove', 200, 505, 5, kind));
    at(100, () => on(bar, 'pointermove', 260, 505, 5, kind));
    at(120, () => on(bar, 'pointerup', 260, 505, 5, kind));
  };

  test('power bar drag keeps the angle and fires', () => {
    dragBar('touch');
    expect(sink.powerHold.mock.calls).toEqual([[25], [25], [50], [80]]); // the press, then each move
    expect(sink.fireAt.mock.calls).toEqual([[50]]);
    expect(sink.setAngle).not.toHaveBeenCalled();
    expect(sink.face).not.toHaveBeenCalled();
    expect(sink.holdCancel).not.toHaveBeenCalled();
  });

  test('mouse on the power bar works too', () => {
    dragBar('mouse');
    expect(sink.fireAt.mock.calls).toEqual([[50]]);
    expect(sink.setAngle).not.toHaveBeenCalled();
  });

  test('power bar drags past the ends clamp', () => {
    on(bar, 'pointerdown', 150, 505, 5);
    at(0, () => on(bar, 'pointermove', 400, 505, 5));
    expect(sink.powerHold).toHaveBeenLastCalledWith(100);
    at(10, () => on(bar, 'pointermove', 20, 505, 5));
    expect(sink.powerHold).toHaveBeenLastCalledWith(0);
  });

  test('power bar release below 2 cancels', () => {
    on(bar, 'pointerdown', 150, 505, 5);
    at(0, () => on(bar, 'pointermove', 102, 505, 5)); // power 1
    at(100, () => on(bar, 'pointerup', 102, 505, 5));
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
  });

  test('a press on the bar shows its power at once; a tap without a move does not fire', () => {
    on(bar, 'pointerdown', 250, 505, 5);
    expect(sink.powerHold.mock.calls).toEqual([[75]]);
    expect(feedback.show).toHaveBeenLastCalledWith({ kind: 'bar', pointer: { x: 250, y: 505 }, angle: 45, power: 75 });
    at(100, () => on(bar, 'pointerup', 250, 505, 5));
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
  });

  test('pointercancel and lost capture cancel the bar drag', () => {
    for (const type of ['pointercancel', 'lostpointercapture']) {
      on(bar, 'pointerdown', 150, 505, 5);
      at(0, () => on(bar, 'pointermove', 250, 505, 5));
      at(100, () => on(bar, 'pointermove', 250, 505, 5));
      at(200, () => on(bar, type, 250, 505, 5));
    }
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(2);
  });

  test('not my turn: pressing the bar does nothing', () => {
    sink.myTurn.mockReturnValue(false);
    on(bar, 'pointerdown', 150, 505, 5);
    at(0, () => on(bar, 'pointermove', 250, 505, 5));
    at(100, () => on(bar, 'pointerup', 250, 505, 5));
    expect(sink.powerHold).not.toHaveBeenCalled();
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).not.toHaveBeenCalled();
    expect(feedback.show).not.toHaveBeenCalled();
  });

  test('turn ending mid-drag cancels the bar drag', () => {
    on(bar, 'pointerdown', 150, 505, 5);
    at(0, () => on(bar, 'pointermove', 250, 505, 5));
    sink.myTurn.mockReturnValue(false);
    at(100, () => on(bar, 'pointermove', 260, 505, 5));
    at(200, () => on(bar, 'pointerup', 260, 505, 5));
    expect(sink.powerHold).toHaveBeenCalledTimes(2); // the press and the first move only
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    expect(feedback.show).toHaveBeenLastCalledWith(null);
  });

  test('the bar readout is shown at the pointer and cleared after', () => {
    on(bar, 'pointerdown', 150, 505, 5);
    at(0, () => on(bar, 'pointermove', 250, 505, 5));
    expect(feedback.show).toHaveBeenLastCalledWith({ kind: 'bar', pointer: { x: 250, y: 505 }, angle: 45, power: 75 });
    at(100, () => on(bar, 'pointerup', 250, 505, 5));
    expect(feedback.show).toHaveBeenLastCalledWith(null);
  });

  test('a pull dropped as my turn ends: its finger lifting in a later turn does not touch a bar drag', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y, 1);
    at(0, () => on(canvas, 'pointermove', 100, 400, 1));
    // My turn ends with the finger still down: the scene drops whatever drag runs.
    sink.myTurn.mockReturnValue(false);
    drag.cancelCurrent();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    // My next turn: another finger drags the power bar.
    sink.myTurn.mockReturnValue(true);
    on(bar, 'pointerdown', 150, 505, 5);
    at(10, () => on(bar, 'pointermove', 250, 505, 5));
    // The old pull finger lifts: neither fired nor cancelled.
    at(200, () => on(canvas, 'pointerup', 100, 400, 1));
    expect(drag.kind).toBe('bar');
    expect(sink.fireAt).not.toHaveBeenCalled();
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    // The bar's own release fires it.
    at(250, () => on(bar, 'pointerup', 250, 505, 5));
    expect(sink.fireAt.mock.calls).toEqual([[75]]);
  });

  test('a finger landing beside a dropped pull\'s finger does not cancel a bar drag started since', () => {
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y, 1);
    at(0, () => on(canvas, 'pointermove', 100, 400, 1));
    drag.cancelCurrent(); // the scene, on blur
    on(bar, 'pointerdown', 150, 505, 5);
    at(10, () => on(bar, 'pointermove', 250, 505, 5));
    // Another finger on the battlefield: with the dropped pull's finger, a pinch.
    on(canvas, 'pointerdown', 600, 200, 2);
    on(canvas, 'pointermove', 700, 200, 2);
    expect(sink.zoom).toHaveBeenCalled();
    expect(drag.kind).toBe('bar');
    expect(sink.holdCancel).toHaveBeenCalledTimes(1);
    at(250, () => on(bar, 'pointerup', 250, 505, 5));
    expect(sink.fireAt.mock.calls).toEqual([[75]]);
  });

  test('a bar drag dropped by a blur: its pointer lifting later does not fire a pull started since', () => {
    on(bar, 'pointerdown', 150, 505, 5);
    at(0, () => on(bar, 'pointermove', 250, 505, 5));
    drag.cancelCurrent(); // the scene, on blur
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y, 1);
    at(10, () => on(canvas, 'pointermove', 100, 400, 1));
    expect(drag.kind).toBe('pull');
    at(200, () => on(bar, 'pointerup', 250, 505, 5));
    expect(drag.kind).toBe('pull');
    expect(sink.fireAt).not.toHaveBeenCalled();
    at(220, () => on(canvas, 'pointerup', 100, 400, 1));
    expect(sink.fireAt.mock.calls).toEqual([[shotAt(100, 400).power]]);
  });

  test('a pull cannot start during a bar drag (one direct drag at a time)', () => {
    on(bar, 'pointerdown', 150, 505, 5);
    at(0, () => on(bar, 'pointermove', 250, 505, 5));
    on(canvas, 'pointerdown', UNIT_PT.x, UNIT_PT.y, 1);
    on(canvas, 'pointermove', UNIT_PT.x + 5, UNIT_PT.y, 1);
    expect(sink.pan).toHaveBeenCalledWith(5, 0);
    at(100, () => on(bar, 'pointerup', 250, 505, 5));
    expect(sink.fireAt.mock.calls).toEqual([[75]]);
  });
});
