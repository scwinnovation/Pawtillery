/**
 * Plays a server event list back over time. The server simulates a shot in one go and sends
 * every event stamped with `t` (ms since the shot started); projectiles carry their path sampled
 * every 2 sim steps. `at(ms)` says what is flying, which events just happened and where the
 * camera should look.
 */
import { SIM_DT, type ShotEvent, type WeaponId } from '@game/shared';

/** How long one projectile path point lasts: 2 sim steps. */
export const PATH_STEP_MS = 2 * SIM_DT * 1000;

export interface PlaybackProjectile {
  id: number;
  weapon: WeaponId;
  x: number;
  y: number;
  /** World units per second along the current path segment. */
  vx: number;
  vy: number;
  /** Split from another projectile (a Seed Rain seed, a popcorn sub-shell): its event names a parent. */
  child: boolean;
}

export interface PlaybackFrame {
  /** Linearly interpolated along the path points. */
  projectiles: PlaybackProjectile[];
  /** Events with t in (previous ms, ms], in order. */
  newlyFired: ShotEvent[];
  /** The lead projectile (launched first among those flying), else the last explosion or strike so far. */
  focus: { x: number; y: number } | null;
}

type ProjectileEvent = Extract<ShotEvent, { type: 'projectile' }>;
type ExplosionEvent = Extract<ShotEvent, { type: 'explosion' }>;
type StrikeEvent = Extract<ShotEvent, { type: 'strike' }>;

export class Playback {
  private readonly events: ShotEvent[];
  /** Projectile events with a path to fly, by launch time then id. */
  private readonly flights: ProjectileEvent[];
  private readonly explosions: ExplosionEvent[];
  private readonly strikes: StrikeEvent[];
  /** Index of the first event not yet fired. */
  private next = 0;
  // Reused between calls: playback runs every animation frame.
  private readonly frame: PlaybackFrame = { projectiles: [], newlyFired: [], focus: null };
  private readonly pool: PlaybackProjectile[] = [];
  private readonly focusPoint = { x: 0, y: 0 };

  constructor(events: ShotEvent[], readonly durationMs: number) {
    // Stable sort: same-t events keep the server's causal order.
    this.events = [...events].sort((a, b) => a.t - b.t);
    this.flights = this.events
      .filter((e): e is ProjectileEvent => e.type === 'projectile' && e.path.length >= 2)
      .sort((a, b) => a.t - b.t || a.id - b.id);
    this.explosions = this.events.filter((e): e is ExplosionEvent => e.type === 'explosion');
    this.strikes = this.events.filter((e): e is StrikeEvent => e.type === 'strike');
  }

  /**
   * The state at `ms` since the start. Events fire once each, in order, as `ms` passes their
   * time (a jump fires everything skipped; going back fires nothing). The returned frame and its
   * arrays are reused by the next call.
   */
  at(ms: number): PlaybackFrame {
    const f = this.frame;
    f.newlyFired.length = 0;
    while (this.next < this.events.length && this.events[this.next]!.t <= ms) {
      f.newlyFired.push(this.events[this.next++]!);
    }

    f.projectiles.length = 0;
    for (const e of this.flights) {
      if (e.t > ms) break;
      const i = (ms - e.t) / PATH_STEP_MS;
      const last = e.path.length - 1;
      if (i > last) continue;
      const k = Math.min(Math.floor(i), last - 1);
      const s = i - k;
      const [x0, y0] = e.path[k]!;
      const [x1, y1] = e.path[k + 1]!;
      const p = this.pool[f.projectiles.length] ?? (this.pool[f.projectiles.length] = { id: 0, weapon: e.weapon, x: 0, y: 0, vx: 0, vy: 0, child: false });
      p.id = e.id;
      p.weapon = e.weapon;
      p.child = e.parent !== undefined;
      p.x = x0 + (x1 - x0) * s;
      p.y = y0 + (y1 - y0) * s;
      p.vx = ((x1 - x0) * 1000) / PATH_STEP_MS;
      p.vy = ((y1 - y0) * 1000) / PATH_STEP_MS;
      f.projectiles.push(p);
    }

    f.focus = null;
    const lead = f.projectiles[0];
    if (lead) {
      this.focusPoint.x = lead.x;
      this.focusPoint.y = lead.y;
      f.focus = this.focusPoint;
    } else {
      let boom: ExplosionEvent | null = null;
      for (const e of this.explosions) {
        if (e.t > ms) break;
        boom = e;
      }
      let strike: StrikeEvent | null = null;
      for (const e of this.strikes) {
        if (e.t > ms) break;
        strike = e;
      }
      // The later of the two; a tie goes to the strike (its beam lands with the blast).
      if (strike && (!boom || strike.t >= boom.t)) {
        this.focusPoint.x = strike.x;
        this.focusPoint.y = strike.fromY;
        f.focus = this.focusPoint;
      } else if (boom) {
        this.focusPoint.x = boom.x;
        this.focusPoint.y = boom.y;
        f.focus = this.focusPoint;
      }
    }
    return f;
  }

  done(ms: number): boolean {
    return ms >= this.durationMs;
  }
}
