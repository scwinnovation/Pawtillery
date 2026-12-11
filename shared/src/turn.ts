import type { UnitState, TeamId } from './unit';
import { type Rng, randInt } from './rng';
import type { Wind } from './physics';

export const TURN_MS = 20_000;
export const TIMEOUT_DELAY = 900;
export const SUDDEN_DEATH_TURN = 40;
export const MOVE_GAUGE = 120;
export const SS_MAX = 100;
export const START_DELAY_MAX = 200;

/** Delay added to a unit after its turn: shot + items + moved units + time used (in tenths of a second). */
export function turnDelay(p: { shotDelay: number; itemDelay: number; movedUnits: number; secondsUsed: number }): number {
  return p.shotDelay + p.itemDelay + p.movedUnits + Math.round(p.secondsUsed * 10);
}

/**
 * The alive, non-forfeited unit with the lowest delay. Ties go to the lowest lastTurnIndex,
 * then to the earlier array position. Returns null when no unit can act.
 */
export function pickNextUnit(units: UnitState[]): UnitState | null {
  let best: UnitState | null = null;
  for (const unit of units) {
    if (!unit.alive || unit.forfeited) continue;
    if (
      best === null ||
      unit.delay < best.delay ||
      (unit.delay === best.delay && unit.lastTurnIndex < best.lastTurnIndex)
    ) {
      best = unit;
    }
  }
  return best;
}

/** Fresh wind for a turn: any direction (0–359°) and integer strength 0–12. */
export function rollWind(rng: Rng): Wind {
  return { angleDeg: randInt(rng, 0, 359), strength: randInt(rng, 0, 12) };
}

/** Adds special-shot gauge: dealt/10 + taken/15, capped at SS_MAX. Mutates the unit. */
export function addSs(unit: UnitState, dealt: number, taken: number): void {
  unit.ss = Math.min(SS_MAX, unit.ss + dealt / 10 + taken / 15);
}

/**
 * Match ends when at most one team still has an alive, non-forfeited unit.
 * One team left is its win; none left is a draw.
 */
export function checkWinner(units: UnitState[]): { over: false } | { over: true; winner: TeamId | 'draw' } {
  const teamsLeft = [...new Set(units.filter((c) => c.alive && !c.forfeited).map((c) => c.team))];
  if (teamsLeft.length >= 2) return { over: false };
  const [only] = teamsLeft;
  return only === undefined ? { over: true, winner: 'draw' } : { over: true, winner: only };
}
