/**
 * The presentation clock. A shot's simulation is lockstep, but what each screen shows can be bent
 * in time (hit-stop, slow-mo) as long as it catches up before the shot ends.
 *
 * Rules (all bend times are PRESENTATION ms; `at` takes REAL ms since the shot start):
 * - A freeze holds presentation time for `ms` of real time once presentation reaches `at`.
 * - A slow advances presentation time at `factor` while presentation is inside [from, to).
 * - Otherwise, while lag (real - presentation) > 0, presentation advances at CATCH_UP.
 * - Lag never exceeds MAX_LAG_MS: a freeze is shortened to the headroom left, and a slow
 *   runs at factor until the cap is hit, then at 1x for the rest of its window.
 * - From durationMs - SNAP_BEFORE_END_MS on, presentation equals real time.
 *
 * Overlaps: bends apply in presentation order. A freeze reached while catching up simply adds to
 * the remaining lag (capped). A freeze inside a slow window pauses the slow, which then resumes.
 * A bend whose time is already behind presentation is skipped.
 *
 * Everything is precomputed in the constructor into a piecewise-linear (real, presentation)
 * table, so `at` is a pure function of realMs (binary search + interpolation).
 */
export type Bend =
  | { kind: 'freeze'; at: number; ms: number }
  | { kind: 'slow'; from: number; to: number; factor: number };

export const CATCH_UP = 1.25;
export const MAX_LAG_MS = 350;
export const SNAP_BEFORE_END_MS = 150;

const EPS = 1e-9;
const MAX_STEPS = 10_000;

type Freeze = Extract<Bend, { kind: 'freeze' }>;
type Slow = Extract<Bend, { kind: 'slow' }>;

export class TimeWarp {
  private readonly snapAt: number;
  private readonly real: number[] = [0];
  private readonly pres: number[] = [0];
  /** Freeze intervals in real ms, [start, end). */
  private readonly holds: Array<[number, number]> = [];

  constructor(bends: readonly Bend[], durationMs: number) {
    this.snapAt = durationMs - SNAP_BEFORE_END_MS;
    const freezes = bends.filter((b): b is Freeze => b.kind === 'freeze' && b.ms > 0).sort((a, b) => a.at - b.at);
    const slows = bends
      .filter((b): b is Slow => b.kind === 'slow' && b.to > b.from)
      .map((b) => ({ ...b, factor: Math.min(1, Math.max(0.01, b.factor)) }))
      .sort((a, b) => a.from - b.from);

    let r = 0;
    let p = 0;
    let fi = 0;
    for (let step = 0; step < MAX_STEPS && r < this.snapAt; step++) {
      while (fi < freezes.length && freezes[fi]!.at < p - EPS) fi++; // behind us: skip
      const lag = r - p;
      const next = freezes[fi];
      if (next && next.at <= p + EPS) {
        const ms = Math.min(next.ms, MAX_LAG_MS - lag);
        fi++;
        if (ms > EPS) {
          this.holds.push([r, r + ms]);
          r += ms;
          this.push(r, p);
        }
        continue;
      }
      const nextFreeze = next ? next.at : Infinity;
      const slow = slows.find((s) => p >= s.from - EPS && p < s.to - EPS);
      if (slow) {
        const span = Math.min(slow.to, nextFreeze) - p;
        let rate = slow.factor;
        if (lag >= MAX_LAG_MS - EPS) rate = 1;
        let dt = span / rate;
        if (rate < 1 && lag + (1 - rate) * dt > MAX_LAG_MS) dt = (MAX_LAG_MS - lag) / (1 - rate);
        p += rate * dt;
        r += dt;
      } else {
        const nextSlow = slows.find((s) => s.from > p + EPS)?.from ?? Infinity;
        const nextP = Math.min(nextFreeze, nextSlow);
        if (lag > EPS) {
          const dtCatch = lag / (CATCH_UP - 1);
          const dtEvent = (nextP - p) / CATCH_UP;
          if (dtCatch <= dtEvent) {
            r += dtCatch;
            p = r;
          } else {
            r += dtEvent;
            p = nextP;
          }
        } else {
          if (nextP === Infinity) break;
          r += nextP - p;
          p = nextP;
          // lag is zero here, so r === p
        }
      }
      this.push(r, p);
    }
  }

  private push(r: number, p: number): void {
    this.real.push(r);
    this.pres.push(p);
  }

  /** Presentation ms for real ms since the shot start. A pure function of realMs; monotonic. */
  at(realMs: number): number {
    if (!(realMs > 0) || realMs >= this.snapAt) return realMs; // negatives, 0, Infinity, snap (NaN passes through)
    const { real, pres } = this;
    const last = real.length - 1;
    if (realMs >= real[last]!) return Math.min(realMs, pres[last]! + (realMs - real[last]!));
    let lo = 0;
    let hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (real[mid]! <= realMs) lo = mid;
      else hi = mid;
    }
    const r0 = real[lo]!;
    const p0 = pres[lo]!;
    const span = real[hi]! - r0;
    const out = span > 0 ? p0 + ((realMs - r0) / span) * (pres[hi]! - p0) : p0;
    return Math.min(out, realMs);
  }

  /** True while realMs is inside a freeze. */
  frozen(realMs: number): boolean {
    if (realMs >= this.snapAt) return false;
    for (const [a, b] of this.holds) if (realMs >= a && realMs < b) return true;
    return false;
  }
}
