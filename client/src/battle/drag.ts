/**
 * A direct-power drag, from pointer samples to its one ending: the slingshot pull from my unit
 * (angle, facing and power) or the power-bar drag (power only). The touch and mouse controllers
 * feed it positions; it holds the power on the bar, shows the readout, and on release fires the
 * lift-off sample or cancels.
 *
 * Every drag that starts ends in exactly one `fireAt` or `holdCancel`, and the readout is cleared.
 * The turn ending (seen on a move or the release) cancels it. The scene owns one, shared by every
 * input type, so at most one direct drag is live at a time.
 *
 * A start hands its owner a token (`DragToken`), and every later call for that drag takes it: once
 * the drag has ended (fired, cancelled, or dropped by the scene with `cancelCurrent`), its token is
 * stale and those calls do nothing. So a pointer still down from a dropped drag can never steer,
 * fire or cancel a drag started since.
 */
import type { Vec2 } from '@game/shared';
import type { InputSink } from './controls';
import { BAR_CANCEL_POWER, LiftOffSampler, PULL_GRAB_PX, pullToShot, type ShotAim } from './pull';

export type DragKind = 'pull' | 'bar';
/** One drag's owner token, from its start: a positive number, or 0 when it didn't start. */
export type DragToken = number;

/**
 * Where the aim is on screen (CSS px from the canvas's top-left): the barrel pivot, the handle,
 * and the unit's visual middle (the body).
 */
export interface AimScreen { pivot: Vec2; handle: Vec2; body: Vec2 }

/** What a drag shows: the rubber band (pull only) and the angle/power chip at the pointer. */
export interface DragReadout { kind: DragKind; pointer: Vec2; angle: number; power: number }
/** Where the readout goes; null clears it. */
export interface DragFeedback { show(r: DragReadout | null): void }

/** A press at `p` (screen px) is on my unit, where a pull starts. */
export function onMyUnit(p: Vec2, screen: AimScreen | null): boolean {
  return screen !== null && Math.hypot(p.x - screen.body.x, p.y - screen.body.y) <= PULL_GRAB_PX;
}

export class DirectDrag {
  private current: DragKind | null = null;
  /** The running drag's token (the count of drags started). */
  private token: DragToken = 0;
  private readonly samples = new LiftOffSampler<ShotAim | null>();

  constructor(
    private readonly sink: InputSink,
    private readonly feedback: DragFeedback,
    private readonly getAim: () => AimScreen | null,
    private readonly now: () => number,
  ) {}

  /** The drag running, if any. */
  get kind(): DragKind | null {
    return this.current;
  }

  /** Starts a drag on my turn when none is running: its token, or 0 if it didn't start. */
  start(kind: DragKind): DragToken {
    if (this.current !== null || !this.sink.myTurn()) return 0;
    this.current = kind;
    this.samples.clear();
    return ++this.token;
  }

  /** A press at `p` (screen px): starts a pull if it's on my unit; its token, or 0 if it didn't start. */
  startPull(p: Vec2): DragToken {
    return onMyUnit(p, this.getAim()) ? this.start('pull') : 0;
  }

  /**
   * The pull's pointer is at `p` (screen px). False if the drag has ended (`token` is stale) or
   * ends instead (the turn is over).
   */
  pullTo(token: DragToken, p: Vec2): boolean {
    if (!this.owns(token, 'pull')) return false;
    const aim = this.sink.aim();
    // Read fresh: the unit may be walking.
    const screen = this.getAim();
    if (!this.sink.myTurn() || !aim || !screen) {
      this.cancel(token);
      return false;
    }
    let shot = pullToShot(screen.pivot, p, aim.facing, aim.min, aim.max);
    // A shot the unit can't face (it's walking the other way) counts as the dead zone.
    if (shot && !this.turnTo(shot.facing)) shot = null;
    if (shot) {
      this.sink.setAngle(shot.angle);
      this.sink.powerHold(shot.power);
    } else {
      // The dead zone: the aim stays, power 0.
      this.sink.powerHold(0);
    }
    this.samples.push(this.now(), shot);
    this.feedback.show({ kind: 'pull', pointer: p, angle: shot?.angle ?? aim.angle, power: shot?.power ?? 0 });
    return true;
  }

  /**
   * A press on the power bar at `power`, the pointer at `p` (screen px): starts a bar drag and
   * shows that power at once. Nothing is sampled until the pointer moves, so a tap never fires.
   * Its token, or 0 if it didn't start.
   */
  startBar(power: number, p: Vec2): DragToken {
    const token = this.start('bar');
    if (token) this.holdBar(power, p);
    return token;
  }

  /**
   * The bar is at `power`, the pointer at `p` (screen px). False if the drag has ended (`token` is
   * stale) or ends instead (the turn is over).
   */
  barTo(token: DragToken, power: number, p: Vec2): boolean {
    if (!this.owns(token, 'bar')) return false;
    if (!this.sink.myTurn()) {
      this.cancel(token);
      return false;
    }
    this.samples.push(this.now(), this.holdBar(power, p));
    return true;
  }

  /**
   * Released: fires the lift-off sample, or cancels (no sample, the dead zone, too little power,
   * turn over). Nothing for a stale `token`.
   */
  release(token: DragToken): void {
    const kind = this.current;
    if (kind === null || !this.owns(token, kind)) return;
    const shot = this.samples.atLiftOff(this.now());
    const min = kind === 'pull' ? 1 : BAR_CANCEL_POWER;
    if (!this.sink.myTurn() || !shot || shot.power < min) return this.cancel(token);
    // Fire the sampled aim, not the last move's; a facing the unit can't take now cancels.
    if (kind === 'pull' && !this.turnTo(shot.facing)) return this.cancel(token);
    this.end();
    if (kind === 'pull') this.sink.setAngle(shot.angle);
    this.sink.fireAt(shot.power);
  }

  /** Drops the drag `token` started, without firing (a no-op once it has ended). */
  cancel(token: DragToken): void {
    if (this.current === null || token !== this.token) return;
    this.end();
    this.sink.holdCancel();
  }

  /**
   * Drops whatever drag is running, without firing (a no-op when none is): the scene's, on a blur,
   * a hidden tab or the turn ending. Its owner's token goes stale.
   */
  cancelCurrent(): void {
    this.cancel(this.token);
  }

  /** `token` is the running drag's, a `kind` one. */
  private owns(token: DragToken, kind: DragKind): boolean {
    return this.current === kind && token === this.token;
  }

  /** Holds `power` on the bar and shows it; the shot it would be, at the current aim. */
  private holdBar(power: number, p: Vec2): ShotAim {
    const aim = this.sink.aim();
    const angle = aim?.angle ?? 0;
    this.sink.powerHold(power);
    this.feedback.show({ kind: 'bar', pointer: p, angle, power });
    return { angle, facing: aim?.facing ?? 1, power };
  }

  /** Turns my unit to `facing` if needed; false if it doesn't face that way after (walking, no unit). */
  private turnTo(facing: 1 | -1): boolean {
    if (this.sink.aim()?.facing !== facing) this.sink.face(facing);
    return this.sink.aim()?.facing === facing;
  }

  private end(): void {
    this.current = null;
    this.samples.clear();
    this.feedback.show(null);
  }
}
