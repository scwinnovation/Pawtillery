/**
 * Desktop controls (spec 5.10): ← → walk, ↑ ↓ aim (1° per 50 ms held), hold Space to charge and
 * release to fire, 1 2 3 or Q W E pick a shot, Z X C V B N use the items in bar order. The mouse
 * wheel zooms at the pointer. On my turn a left drag from my unit is a slingshot pull (release
 * fires; ↑ ↓ and Space are ignored meanwhile, ← → still walk); any other left drag, and every
 * middle drag, pans the battlefield.
 *
 * Keys are read by position (`KeyboardEvent.code`), so the rows stay put on any layout. Keys
 * typed into a text field (match chat) and browser shortcuts are left alone. Losing focus or
 * hiding the tab lets go of everything held, drops a charge and cancels a pull without firing.
 */
import type { ShotSlot, Vec2 } from '@game/shared';
import type { InputSink } from './controls';
import type { DirectDrag, DragToken } from './drag';

/** One degree per this many ms while ↑ or ↓ is held. */
export const ANGLE_STEP_MS = 50;
/** Wheel zoom: factor e^(-deltaY × this) per wheel event (deltaY in px). */
const WHEEL_ZOOM = 0.0015;
const LINE_PX = 16;

const SLOT_KEYS: Readonly<Record<string, ShotSlot>> = {
  Digit1: 's1', Digit2: 's2', Digit3: 'ss', Numpad1: 's1', Numpad2: 's2', Numpad3: 'ss',
  KeyQ: 's1', KeyW: 's2', KeyE: 'ss',
};
export const ITEM_KEYS = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN'] as const;
const WALK_KEYS: Readonly<Record<string, -1 | 1>> = { ArrowLeft: -1, ArrowRight: 1 };
const AIM_KEYS: Readonly<Record<string, -1 | 1>> = { ArrowDown: -1, ArrowUp: 1 };

const TEXT_FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

function typing(e: Event): boolean {
  const el = e.target;
  return el instanceof Element && el.closest(TEXT_FIELD) !== null;
}

/** The mouse's position on the canvas (CSS px from its top-left). */
function onCanvas(canvas: HTMLCanvasElement, e: MouseEvent): Vec2 {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

export function installKeyboard(
  sink: InputSink,
  target: Window,
  /** The slingshot pull: the scene's one, shared with touch. */
  drag: DirectDrag,
): () => void {
  const doc = target.document;
  /** Walk keys held, the latest last. */
  const walking: string[] = [];
  let aimKey: string | null = null;
  let aimTimer: ReturnType<typeof setInterval> | null = null;
  let charging = false;
  /** The mouse drag panning the view, and where it last was (client px). */
  let panning: { id: number; x: number; y: number } | null = null;
  /** The mouse pulling from my unit, the canvas it pulls on, and its drag's token. */
  let pull: { id: number; canvas: HTMLCanvasElement; token: DragToken } | null = null;

  const walkDir = (): -1 | 0 | 1 => (walking.length ? WALK_KEYS[walking.at(-1)!]! : 0);
  const nudge = (d: -1 | 1) => {
    const aim = sink.aim();
    if (aim) sink.setAngle(aim.angle + d);
  };
  const stopAim = () => {
    if (aimTimer) clearInterval(aimTimer);
    aimTimer = null;
    aimKey = null;
  };
  const stopCharge = () => {
    if (charging) sink.chargeCancel();
    charging = false;
  };
  const endPull = (cancelled: boolean) => {
    if (!pull) return;
    const { token } = pull;
    pull = null;
    if (cancelled) drag.cancel(token);
    else drag.release(token);
  };
  const releaseAll = () => {
    stopCharge();
    if (walking.length) {
      walking.length = 0;
      sink.move(0);
    }
    stopAim();
    panning = null;
    endPull(true);
  };
  /** ↑ ↓ and Space belong to the pull while it runs (touch or mouse): ignored, not queued. */
  const pulling = () => drag.kind === 'pull';

  const onKeyDown = (e: KeyboardEvent) => {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const code = e.code;
    if (code in WALK_KEYS) {
      e.preventDefault();
      if (e.repeat || walking.includes(code)) return;
      walking.push(code);
      sink.move(walkDir());
    } else if (code in AIM_KEYS) {
      e.preventDefault();
      if (e.repeat || aimKey === code || pulling()) return;
      stopAim();
      const d = AIM_KEYS[code]!;
      aimKey = code;
      nudge(d);
      aimTimer = setInterval(() => nudge(d), ANGLE_STEP_MS);
    } else if (code === 'Space') {
      // Also keeps a focused HUD button from being clicked by the Space bar.
      e.preventDefault();
      if (e.repeat || charging || pulling()) return;
      charging = true;
      sink.chargeStart();
    } else if (code in SLOT_KEYS) {
      if (!e.repeat) sink.selectShot(SLOT_KEYS[code]!);
    } else {
      const i = ITEM_KEYS.indexOf(code as (typeof ITEM_KEYS)[number]);
      if (i < 0 || e.repeat) return;
      const item = sink.items()[i];
      if (item) sink.useItem(item);
    }
  };

  // Releases are honoured wherever focus is: only what this controller saw pressed.
  const onKeyUp = (e: KeyboardEvent) => {
    const code = e.code;
    const w = walking.indexOf(code);
    if (w >= 0) {
      e.preventDefault();
      walking.splice(w, 1);
      sink.move(walkDir());
    } else if (code === aimKey) {
      e.preventDefault();
      stopAim();
    } else if (code === 'Space' && charging) {
      e.preventDefault();
      charging = false;
      sink.chargeRelease();
    }
  };

  const onVisibility = () => {
    if (doc.hidden) releaseAll();
  };

  const onWheel = (e: WheelEvent) => {
    const canvas = e.target;
    if (!(canvas instanceof HTMLCanvasElement)) return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * LINE_PX : e.deltaY;
    sink.zoom(Math.exp(-dy * WHEEL_ZOOM), onCanvas(canvas, e));
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || (e.button !== 0 && e.button !== 1)) return;
    const canvas = e.target;
    if (!(canvas instanceof HTMLCanvasElement) || pull) return;
    const token = e.button === 0 ? drag.startPull(onCanvas(canvas, e)) : 0;
    if (token) {
      // Pulled back from my unit; the aim and power follow once the mouse moves.
      pull = { id: e.pointerId, canvas, token };
      stopAim();
      stopCharge();
      // Released outside the window, the up still comes here.
      try {
        canvas.setPointerCapture?.(e.pointerId);
      } catch {
        // The pointer is already gone.
      }
      return;
    }
    if (e.button === 1) e.preventDefault(); // no auto-scroll
    panning = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    if (pull && e.pointerId === pull.id) {
      // The pull has ended (the turn is over, or the scene dropped it): the mouse does nothing
      // more until it lets go.
      if (!drag.pullTo(pull.token, onCanvas(pull.canvas, e))) pull = null;
      return;
    }
    if (!panning || e.pointerId !== panning.id) return;
    const dx = e.clientX - panning.x;
    const dy = e.clientY - panning.y;
    panning.x = e.clientX;
    panning.y = e.clientY;
    if (dx || dy) sink.pan(dx, dy);
  };
  const onPointerUp = (e: PointerEvent) => {
    if (panning && e.pointerId === panning.id) panning = null;
    if (pull && e.pointerId === pull.id) endPull(false);
  };
  const onPointerCancel = (e: PointerEvent) => {
    if (panning && e.pointerId === panning.id) panning = null;
    if (pull && e.pointerId === pull.id) endPull(true);
  };

  const listeners: Array<[EventTarget, string, EventListener, AddEventListenerOptions?]> = [
    [target, 'keydown', onKeyDown as EventListener],
    [target, 'keyup', onKeyUp as EventListener],
    [target, 'blur', releaseAll],
    [doc, 'visibilitychange', onVisibility],
    [target, 'wheel', onWheel as EventListener, { passive: false }],
    [target, 'pointerdown', onPointerDown as EventListener],
    [target, 'pointermove', onPointerMove as EventListener],
    [target, 'pointerup', onPointerUp as EventListener],
    [target, 'pointercancel', onPointerCancel as EventListener],
    // Capture lost without an up: the pull may not stay held.
    [target, 'lostpointercapture', onPointerCancel as EventListener],
  ];
  for (const [t, type, fn, opts] of listeners) t.addEventListener(type, fn, opts);
  return () => {
    for (const [t, type, fn] of listeners) t.removeEventListener(type, fn);
    stopAim();
    endPull(true);
  };
}
