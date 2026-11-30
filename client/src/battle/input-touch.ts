/**
 * Touch controls, "drag to aim" (spec 5.10) and "drag to fire": on the battlefield a touch within
 * 70 px of the yellow aim handle drags the aim (a second finger turns that into a pinch); on my
 * turn a touch within 60 px of my unit's body centre starts a slingshot pull (release fires; a
 * second finger cancels it and pinches). A touch in both ranges goes to the nearer centre: the
 * handle's knob aims, the body pulls. Anywhere else one finger pans and two fingers pinch-zoom.
 * HUD: ◀ ▶ walk while held, FIRE charges while held and fires on release, dragging the power bar
 * sets the power and fires on release, S1/S2/SS and the item bar are taps (all of these work with
 * a mouse too).
 *
 * Every HUD control is handled by one delegated listener per event type on the HUD root, so
 * buttons the HUD rebuilds (the item bar) need no rewiring. Mouse pointers on the battlefield
 * belong to the keyboard controller (wheel zoom, drag pan, slingshot pull).
 */
import type { ShotSlot, Vec2 } from '@game/shared';
import { HANDLE_GRAB_PX, angleFromDrag } from './aim';
import type { InputSink } from './controls';
import type { AimScreen, DirectDrag, DragToken } from './drag';
import { barPower } from './pull';

/** A HUD control held; a bar hold carries its drag's token (0 for the others). */
type Hold = { kind: 'walk' | 'fire' | 'bar'; el: HTMLElement; token: DragToken };

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function capture(el: Element, id: number): void {
  try {
    el.setPointerCapture?.(id);
  } catch {
    // The pointer is already gone.
  }
}

export function installTouch(
  sink: InputSink,
  canvas: HTMLCanvasElement,
  hudRoot: HTMLElement,
  getAim: () => AimScreen | null,
  /** The slingshot pull or the power-bar drag: the scene's one, shared with the mouse. */
  drag: DirectDrag,
): () => void {
  // ---- the battlefield ----
  /** Fingers down for panning and pinching, by pointer id. */
  const fingers = new Map<number, Vec2>();
  /** The finger on the aim handle, and where it is. */
  let aimId: number | null = null;
  let aimAt: Vec2 = { x: 0, y: 0 };
  /** The finger pulling from my unit, where it is, and its drag's token. */
  let pullId: number | null = null;
  let pullAt: Vec2 = { x: 0, y: 0 };
  let pullToken: DragToken = 0;

  const at = (e: PointerEvent): Vec2 => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const dragAim = (p: Vec2) => {
    const aim = sink.aim();
    const screen = getAim();
    if (!aim || !screen) return;
    const r = angleFromDrag(screen.pivot, p, aim.facing, aim.min, aim.max);
    if (r.facing !== aim.facing) sink.face(r.facing);
    sink.setAngle(r.angle);
  };

  const onDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    const p = at(e);
    if (aimId !== null) {
      // A second finger: that was the start of a pinch near my unit, not an aim.
      fingers.set(aimId, aimAt);
      aimId = null;
    } else if (pullId !== null) {
      // A second finger: no shot; the two pinch.
      drag.cancel(pullToken);
      fingers.set(pullId, pullAt);
      pullId = null;
    } else if (fingers.size === 0) {
      const aim = getAim();
      const toHandle = aim ? dist(p, aim.handle) : Infinity;
      const toBody = aim ? dist(p, aim.body) : Infinity;
      const pull = () => {
        const token = drag.startPull(p);
        if (!token) return false;
        // Pulled back from my unit; the aim and power follow once the finger moves.
        pullId = e.pointerId;
        pullToken = token;
        pullAt = p;
        capture(canvas, e.pointerId);
        return true;
      };
      // On both the handle and my unit (zoomed out, the handle sits on the unit): the nearer centre.
      if (toBody < toHandle && pull()) return;
      if (toHandle <= HANDLE_GRAB_PX) {
        // Grabbed; the aim follows once the finger moves.
        aimId = e.pointerId;
        aimAt = p;
        capture(canvas, e.pointerId);
        return;
      }
      if (pull()) return;
    }
    if (fingers.size >= 2) return;
    fingers.set(e.pointerId, p);
    capture(canvas, e.pointerId);
  };

  const onMove = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    const p = at(e);
    if (e.pointerId === aimId) {
      aimAt = p;
      return dragAim(p);
    }
    if (e.pointerId === pullId) {
      pullAt = p;
      // The pull has ended (the turn is over, or the scene dropped it): the finger does nothing
      // more until it lifts.
      if (!drag.pullTo(pullToken, p)) pullId = null;
      return;
    }
    const last = fingers.get(e.pointerId);
    if (!last) return;
    if (fingers.size === 1) {
      fingers.set(e.pointerId, p);
      if (p.x !== last.x || p.y !== last.y) sink.pan(p.x - last.x, p.y - last.y);
      return;
    }
    // Pinch: the midpoint pans, the spread zooms about it.
    const [a, b] = [...fingers.values()] as [Vec2, Vec2];
    const before = { mid: mid(a, b), d: dist(a, b) };
    fingers.set(e.pointerId, p);
    const [a2, b2] = [...fingers.values()] as [Vec2, Vec2];
    const m = mid(a2, b2);
    const d = dist(a2, b2);
    if (m.x !== before.mid.x || m.y !== before.mid.y) sink.pan(m.x - before.mid.x, m.y - before.mid.y);
    if (before.d > 0 && d > 0 && d !== before.d) sink.zoom(d / before.d, m);
  };

  const endPull = (e: PointerEvent, cancelled: boolean) => {
    if (e.pointerId !== pullId) return;
    pullId = null;
    if (cancelled) drag.cancel(pullToken);
    else drag.release(pullToken);
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerId === aimId) aimId = null;
    endPull(e, false);
    fingers.delete(e.pointerId);
  };
  const onCancel = (e: PointerEvent) => {
    if (e.pointerId === aimId) aimId = null;
    endPull(e, true);
    fingers.delete(e.pointerId);
  };
  // Capture lost without an up: the pull may not stay held.
  const onLostCapture = (e: PointerEvent) => endPull(e, true);

  // ---- the HUD ----
  const holds = new Map<number, Hold>();

  const release = (e: PointerEvent, cancelled: boolean) => {
    const hold = holds.get(e.pointerId);
    if (!hold) return;
    holds.delete(e.pointerId);
    hold.el.classList.remove('held');
    if (hold.kind === 'walk') sink.move(0);
    else if (hold.kind === 'bar') {
      if (cancelled) drag.cancel(hold.token);
      else drag.release(hold.token);
    } else if (cancelled) sink.chargeCancel();
    else sink.chargeRelease();
  };

  const onHudDown = (e: PointerEvent) => {
    const el = e.target instanceof Element
      ? e.target.closest<HTMLElement>('[data-walk], [data-fire], [data-power-bar]')
      : null;
    if (!el || holds.has(e.pointerId)) return;
    if (el.dataset.powerBar !== undefined) {
      // My turn only, and not during a pull. The press shows its power; a move is needed to fire.
      const r = el.getBoundingClientRect();
      const token = drag.startBar(r.width > 0 ? barPower(e.clientX, r.left, r.width) : 0, at(e));
      if (!token) return;
      e.preventDefault();
      capture(el, e.pointerId);
      holds.set(e.pointerId, { kind: 'bar', el, token });
      return;
    }
    e.preventDefault(); // no focus, no emulated mouse events
    capture(el, e.pointerId);
    el.classList.add('held');
    if (el.dataset.walk !== undefined) {
      holds.set(e.pointerId, { kind: 'walk', el, token: 0 });
      sink.move(el.dataset.walk === '-1' ? -1 : 1);
    } else {
      holds.set(e.pointerId, { kind: 'fire', el, token: 0 });
      sink.chargeStart();
    }
  };
  const onHudMove = (e: PointerEvent) => {
    const hold = holds.get(e.pointerId);
    if (hold?.kind !== 'bar') return;
    const r = hold.el.getBoundingClientRect();
    if (r.width <= 0) return;
    // The bar drag has ended (the turn is over, or the scene dropped it): the pointer does nothing
    // more until it lifts.
    if (!drag.barTo(hold.token, barPower(e.clientX, r.left, r.width), at(e))) holds.delete(e.pointerId);
  };
  const onHudUp = (e: PointerEvent) => release(e, false);
  const onHudCancel = (e: PointerEvent) => release(e, true);

  const onHudClick = (e: MouseEvent) => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-slot], [data-item]') : null;
    if (!el || (el as HTMLButtonElement).disabled) return;
    // Clicked or tapped (not Enter): no focus left behind, so Space stays the fire key.
    if (e.detail > 0) el.blur();
    if (el.dataset.slot) sink.selectShot(el.dataset.slot as ShotSlot);
    else if (el.dataset.item) sink.useItem(el.dataset.item as Parameters<InputSink['useItem']>[0]);
  };

  // A long press must not open the context menu over the battlefield or a held button.
  const noMenu = (e: Event) => e.preventDefault();

  const listeners: Array<[EventTarget, string, EventListener]> = [
    [canvas, 'pointerdown', onDown as EventListener],
    [canvas, 'pointermove', onMove as EventListener],
    [canvas, 'pointerup', onUp as EventListener],
    [canvas, 'pointercancel', onCancel as EventListener],
    [canvas, 'lostpointercapture', onLostCapture as EventListener],
    [canvas, 'contextmenu', noMenu],
    [hudRoot, 'pointerdown', onHudDown as EventListener],
    [hudRoot, 'pointermove', onHudMove as EventListener],
    [hudRoot, 'pointerup', onHudUp as EventListener],
    [hudRoot, 'pointercancel', onHudCancel as EventListener],
    // Capture lost without an up (the button was removed): nothing may stay held.
    [hudRoot, 'lostpointercapture', onHudCancel as EventListener],
    [hudRoot, 'click', onHudClick as EventListener],
    [hudRoot, 'contextmenu', noMenu],
  ];
  for (const [t, type, fn] of listeners) t.addEventListener(type, fn);
  return () => {
    for (const [t, type, fn] of listeners) t.removeEventListener(type, fn);
    for (const hold of holds.values()) {
      hold.el.classList.remove('held');
      if (hold.kind === 'bar') drag.cancel(hold.token);
    }
    holds.clear();
    fingers.clear();
    aimId = null;
    if (pullId !== null) drag.cancel(pullToken);
    pullId = null;
  };
}
