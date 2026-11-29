/**
 * The server's clock as seen from here. Turn `startsAt`/`deadline` are server-absolute ms; every
 * message stamped with `serverNow` refines the offset to local time.
 */
import type { TurnInfo } from '@game/shared';

export class ServerClock {
  private offset: number | null = null;

  constructor(private readonly local: () => number = Date.now) {}

  /**
   * A sample is the server time minus its travel time, so the largest offset seen is the best
   * estimate: take a larger one at once, and drift toward smaller ones slowly (in case a clock
   * was adjusted).
   */
  sync(serverNow: number): void {
    const sample = serverNow - this.local();
    if (this.offset === null || sample > this.offset) this.offset = sample;
    else this.offset += (sample - this.offset) * 0.1;
  }

  /** The current server time (local time until the first sample). */
  now(): number {
    return this.local() + (this.offset ?? 0);
  }
}

/** Whole seconds left in the turn, rounded up; the full turn until it has started. */
export function secondsLeft(turn: TurnInfo, serverNow: number): number {
  const ms = Math.min(turn.deadline - serverNow, turn.deadline - turn.startsAt);
  return Math.max(0, Math.ceil(ms / 1000));
}
