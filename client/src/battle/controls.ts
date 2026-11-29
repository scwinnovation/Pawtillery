/**
 * Battle input: the `InputSink` both the keyboard and the touch controllers drive, and
 * `BattleControls`, the scene's adapter that turns it into intents with the send rules:
 *
 * - intents go out only while it's my turn and it has started (server clock), and no shot plays;
 * - angle sends are whole degrees, only on change, at most 10/s (the latest one always goes out);
 * - FIRE is idempotent: after a `match.fire` is sent, charge and fire input is ignored until my
 *   next turn (unless the server refused that fire);
 * - the camera (pan, zoom) is always free.
 */
import { clamp, type ItemId, type ShotSlot, type Vec2 } from '@game/shared';
import { toast } from '../dom';
import { errorText, request, type GameSocket } from '../net';
import { powerAt } from './charge';

/** At most one angle send per this many ms. */
export const ANGLE_SEND_MS = 100;

/** My unit's aim as the controls see it: the local angle and facing, and the vehicle's range. */
export interface AimState { angle: number; facing: 1 | -1; min: number; max: number }

export interface InputSink {
  /** Walk: -1 left, 1 right, 0 stop. */
  move(dir: -1 | 0 | 1): void;
  setAngle(deg: number): void;
  selectShot(slot: ShotSlot): void;
  useItem(item: ItemId): void;
  /** Starts charging power (hold). */
  chargeStart(): void;
  /** Fires at the charged power. */
  chargeRelease(): void;
  /** Drops a charge without firing (focus lost, touch cancelled). */
  chargeCancel(): void;
  /** True while it's my turn and I may still act in it (not yet fired). */
  myTurn(): boolean;
  /** Direct power (slingshot pull, power bar): holds `power` (rounded, 0-100) on the bar. */
  powerHold(power: number): void;
  /** Fires at `power` now (flushes the pending angle first; once per turn). */
  fireAt(power: number): void;
  /** Drops a held power without firing (a FIRE or Space timer charge is left alone). */
  holdCancel(): void;
  /** Turns my unit in place (the aim handle dragged over to the other side). */
  face(dir: 1 | -1): void;
  /** Moves the view by (dx, dy) screen px: the world follows the finger or mouse. */
  pan(dx: number, dy: number): void;
  /** Zooms by `factor`, keeping the world point under screen point `at` in place. */
  zoom(factor: number, at: Vec2): void;
  /** My unit's aim, or null when I have no unit. */
  aim(): AimState | null;
  /** My items, in bar order (keys Z X C V B N). */
  items(): readonly ItemId[];
}

/** What the controls need from the scene. */
export interface ControlsHost {
  /** The turn number while it's my turn, it has started and no shot is playing; else null. */
  myTurn(): number | null;
  aim(): AimState | null;
  items(): readonly ItemId[];
  /** Local feedback, ahead of the server's echo. */
  showAngle(deg: number): void;
  /** Starts or stops the local walk prediction. */
  walk(dir: -1 | 0 | 1): void;
  face(dir: 1 | -1): void;
  pan(dx: number, dy: number): void;
  zoom(factor: number, at: Vec2): void;
}

export class BattleControls implements InputSink {
  /** The power bar: live while charging, then the power fired, 0 from the next turn. */
  power = 0;
  charging = false;

  /** `powerHold` is on: the power is the held value, not the timer's. */
  private held = false;
  private turn: number | null = null;
  private chargeAt = 0;
  private firedTurn: number | null = null;
  private moveDir: -1 | 0 | 1 = 0;
  private wantAngle: number | null = null;
  private sentAngle: number | null = null;
  private angleAt = -Infinity;
  private angleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly sock: GameSocket,
    private readonly host: ControlsHost,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Every frame: follows turn changes and the charge. */
  tick(): void {
    this.active();
    if (this.charging && !this.held) this.power = powerAt(this.now() - this.chargeAt);
  }

  dispose(): void {
    if (this.angleTimer) clearTimeout(this.angleTimer);
    this.angleTimer = null;
  }

  move(dir: -1 | 0 | 1): void {
    if (dir === this.moveDir) return;
    const live = this.active() !== null;
    if (!live && dir !== 0) return;
    this.moveDir = dir;
    this.host.walk(dir);
    if (live) this.send('match.move', { dir });
  }

  setAngle(deg: number): void {
    const aim = this.host.aim();
    if (this.active() === null || !aim) return;
    const v = Math.round(clamp(deg, aim.min, aim.max));
    if (v === aim.angle) return;
    this.host.showAngle(v);
    this.wantAngle = v;
    this.flushAngle(false);
  }

  selectShot(slot: ShotSlot): void {
    if (this.active() !== null) this.send('match.selectShot', { slot }, true);
  }

  useItem(item: ItemId): void {
    if (this.active() !== null) this.send('match.useItem', { item }, true);
  }

  chargeStart(): void {
    if (this.charging || this.active() === null) return;
    this.charging = true;
    this.held = false;
    this.chargeAt = this.now();
    this.power = 0;
  }

  chargeRelease(): void {
    if (!this.charging || this.held) return;
    this.charging = false;
    this.fire(Math.round(powerAt(this.now() - this.chargeAt)));
  }

  myTurn(): boolean {
    return this.active() !== null;
  }

  powerHold(power: number): void {
    if (this.active() === null) return;
    this.charging = true;
    this.held = true;
    this.power = clamp(Math.round(power), 0, 100);
  }

  fireAt(power: number): void {
    this.charging = false;
    this.held = false;
    this.fire(clamp(Math.round(power), 0, 100));
  }

  holdCancel(): void {
    // Only a held power: a FIRE or Space charge running meanwhile is not this drag's to drop.
    if (!this.held) return;
    this.charging = false;
    this.held = false;
    this.power = 0;
  }

  chargeCancel(): void {
    this.charging = false;
    this.held = false;
    this.power = 0;
  }

  face(dir: 1 | -1): void {
    const aim = this.host.aim();
    if (this.active() === null || !aim || aim.facing === dir || this.moveDir !== 0) return;
    this.host.face(dir);
    // A tap: the server turns the unit at once and the stop broadcasts it.
    this.send('match.move', { dir });
    this.send('match.move', { dir: 0 });
  }

  pan(dx: number, dy: number): void {
    this.host.pan(dx, dy);
  }

  zoom(factor: number, at: Vec2): void {
    this.host.zoom(factor, at);
  }

  aim(): AimState | null {
    return this.host.aim();
  }

  items(): readonly ItemId[] {
    return this.host.items();
  }

  /** Sends the shot at `power` (the turn's one fire; retried only if the server refuses it). */
  private fire(power: number): void {
    const turn = this.active();
    if (turn === null) return;
    this.power = power;
    // The server fires at the angle it has: send the latest first (the socket keeps order).
    this.flushAngle(true);
    // The fire ends the turn (the server drops the walk with it); stop the local prediction.
    this.firedTurn = turn;
    if (this.moveDir !== 0) this.move(0);
    void request(this.sock, 'match.fire', { power }).then((res) => {
      if (res.ok || this.firedTurn !== turn) return;
      // Refused (or lost): this turn may try again.
      this.firedTurn = null;
      toast(errorText(res.error), 'error');
    });
  }

  /** The turn I may act in (my turn, not yet fired), noticing turn changes on the way. */
  private active(): number | null {
    const turn = this.host.myTurn();
    if (turn !== this.turn) {
      this.turn = turn;
      this.charging = false;
      this.held = false;
      this.power = 0;
      this.wantAngle = this.sentAngle = null;
      if (this.angleTimer) clearTimeout(this.angleTimer);
      this.angleTimer = null;
      // The server drops a held walk at turn end; so do we (a key still held must be pressed again).
      if (this.moveDir !== 0) {
        this.moveDir = 0;
        this.host.walk(0);
      }
    }
    return turn !== null && turn !== this.firedTurn ? turn : null;
  }

  private flushAngle(now: boolean): void {
    const deg = this.wantAngle;
    if (deg === null || deg === this.sentAngle) return;
    const wait = this.angleAt + ANGLE_SEND_MS - this.now();
    if (wait > 0 && !now) {
      this.angleTimer ??= setTimeout(() => {
        this.angleTimer = null;
        if (this.active() !== null) this.flushAngle(false);
      }, wait);
      return;
    }
    if (this.angleTimer) clearTimeout(this.angleTimer);
    this.angleTimer = null;
    this.sentAngle = deg;
    this.angleAt = this.now();
    this.send('match.angle', { deg });
  }

  private send(event: 'match.move', payload: { dir: -1 | 0 | 1 }): void;
  private send(event: 'match.angle', payload: { deg: number }): void;
  private send(event: 'match.selectShot', payload: { slot: ShotSlot }, report: boolean): void;
  private send(event: 'match.useItem', payload: { item: ItemId }, report: boolean): void;
  private send(event: 'match.move' | 'match.angle' | 'match.selectShot' | 'match.useItem', payload: never, report = false): void {
    void request(this.sock, event, payload).then((res) => {
      if (!res.ok && report) toast(errorText(res.error), 'error');
    });
  }
}
