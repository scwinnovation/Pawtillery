/**
 * A direct-power drag, from pointer samples to its one ending: the slingshot pull from my cat
 * (angle, facing and power) or the power-bar drag (power only). The touch and mouse controllers
 * feed it positions; it holds the power on the bar, shows the readout, and on release fires the
 * lift-off sample or cancels.
 *
 * Every drag that starts ends in exactly one `fireAt` or `holdCancel`, and the readout is cleared.
 * The turn ending (seen on a move or the release) cancels it.
 */
import type { Vec2 } from '@paw/shared';
import type { InputSink } from './controls';
import type { AimScreen, DragFeedback } from './input-touch';
import { BAR_CANCEL_POWER, LiftOffSampler, PULL_GRAB_PX, pullToShot, type ShotAim } from './pull';

export type DragKind = 'pull' | 'bar';

/** A press at `p` (screen px) is on my cat, where a pull starts. */
export function onMyCat(p: Vec2, screen: AimScreen | null): boolean {
  return screen !== null && Math.hypot(p.x - screen.body.x, p.y - screen.body.y) <= PULL_GRAB_PX;
}

export class DirectDrag {
  private current: DragKind | null = null;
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

  /** Starts a drag on my turn when none is running; false if it didn't start. */
  start(kind: DragKind): boolean {
    if (this.current !== null || !this.sink.myTurn()) return false;
    this.current = kind;
    this.samples.clear();
    return true;
  }

  /** The pull's pointer is at `p` (screen px). False if the drag ended instead (the turn is over). */
  pullTo(p: Vec2): boolean {
    if (this.current !== 'pull') return false;
    const aim = this.sink.aim();
    // Read fresh: the cat may be walking.
    const screen = this.getAim();
    if (!this.sink.myTurn() || !aim || !screen) {
      this.cancel();
      return false;
    }
    const shot = pullToShot(screen.pivot, p, aim.facing, aim.min, aim.max);
    if (shot) {
      if (shot.facing !== aim.facing) this.sink.face(shot.facing);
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

  /** The bar is at `power`, the pointer at `p` (screen px). False if the drag ended instead. */
  barTo(power: number, p: Vec2): boolean {
    if (this.current !== 'bar') return false;
    if (!this.sink.myTurn()) {
      this.cancel();
      return false;
    }
    const aim = this.sink.aim();
    const angle = aim?.angle ?? 0;
    this.sink.powerHold(power);
    this.samples.push(this.now(), { angle, facing: aim?.facing ?? 1, power });
    this.feedback.show({ kind: 'bar', pointer: p, angle, power });
    return true;
  }

  /** Released: fires the lift-off sample, or cancels (no sample, the dead zone, too little power, turn over). */
  release(): void {
    const kind = this.current;
    if (kind === null) return;
    const shot = this.samples.atLiftOff(this.now());
    const min = kind === 'pull' ? 1 : BAR_CANCEL_POWER;
    if (!this.sink.myTurn() || !shot || shot.power < min) return this.cancel();
    this.end();
    if (kind === 'pull') {
      // Fire the sampled aim, not the last move's.
      const aim = this.sink.aim();
      if (aim && aim.facing !== shot.facing) this.sink.face(shot.facing);
      this.sink.setAngle(shot.angle);
    }
    this.sink.fireAt(shot.power);
  }

  /** Drops the drag without firing (a no-op when none is running). */
  cancel(): void {
    if (this.current === null) return;
    this.end();
    this.sink.holdCancel();
  }

  private end(): void {
    this.current = null;
    this.samples.clear();
    this.feedback.show(null);
  }
}
