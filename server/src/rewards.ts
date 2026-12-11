import {
  PAIR_WINDOW_MS,
  expectedScore,
  matchGold,
  nextRating,
  rankBadge,
  teamRating,
  type HistoryRow,
  type MapId,
  type MatchResult,
  type RankBadge,
  type TeamId,
  type VehicleId,
} from '@game/shared';
import type { AccountRow, Store } from './db/store';

/** A seat as the match started: `accountId` only when the start snapshot confirmed it signed in. */
export interface RewardsPlayer { playerId: string; accountId?: string; team: TeamId; vehicle: VehicleId }

export interface RewardsInput {
  result: MatchResult;
  ranked: boolean;
  mapId: MapId;
  players: RewardsPlayer[];
  /** Players who left for good mid-match: each counts as a loss and earns no gold. */
  forfeited: ReadonlySet<string>;
}

/**
 * One rewarded account. Ratings and ranks are set in ranked matches only (before = after when the
 * change was skipped). Exact ratings are private: send them to their own player only.
 */
export interface PlayerRewards {
  playerId: string;
  accountId: string;
  gold: number;
  ratingBefore?: number;
  ratingAfter?: number;
  rankBefore?: RankBadge;
  rankAfter?: RankBadge;
}

export interface MatchRewards { perPlayer: PlayerRewards[] }

type Outcome = HistoryRow['result'];

interface Seat {
  player: RewardsPlayer;
  account: AccountRow;
  line: MatchResult['players'][number] | undefined;
  outcome: Outcome;
  forfeited: boolean;
  /** The new rating, or null when the rating doesn't change (casual, pair window, no opponents). */
  ratingAfter: number | null;
}

const SCORE: Record<Outcome, 0 | 0.5 | 1> = { win: 1, draw: 0.5, loss: 0 };

/** Stats, gold, history and (ranked) Elo for the signed-in players of a finished match. */
export class RewardsService {
  constructor(private readonly store: Store, private readonly now: () => number) {}

  /** Writes everything in one transaction: on any failure nothing is written and this throws. */
  applyMatch(input: RewardsInput): MatchRewards {
    if (!input.players.some((p) => p.accountId !== undefined)) return { perPlayer: [] };
    const now = this.now();
    return this.store.transaction(() => {
      const seats = this.seats(input);
      if (input.ranked) this.rate(seats, now);
      return { perPlayer: seats.map((seat) => this.write(seat, input, now)) };
    });
  }

  /** The players whose account still exists (a deleted one is skipped), with their outcome. */
  private seats(input: RewardsInput): Seat[] {
    const { result } = input;
    const seats: Seat[] = [];
    for (const player of input.players) {
      const account = player.accountId === undefined ? null : this.store.getAccount(player.accountId);
      if (!account) continue;
      const forfeited = input.forfeited.has(player.playerId);
      const outcome: Outcome = forfeited ? 'loss' : result.winner === 'draw' ? 'draw' : result.winner === player.team ? 'win' : 'loss';
      const line = result.players.find((l) => l.playerId === player.playerId);
      seats.push({ player, account, line, outcome, forfeited, ratingAfter: null });
    }
    return seats;
  }

  /**
   * Elo from the accounts' current ratings, team against team (the mean of each). A player with
   * any opponent pair counted within the pair window keeps their rating. Then each cross-team pair
   * whose two ratings both moved is recorded: a skipped match never refreshes a pair, so the window
   * runs from the last match that counted. With no account left on a team, nobody's rating changes.
   */
  private rate(seats: Seat[], now: number): void {
    const team = (t: TeamId) => seats.filter((s) => s.player.team === t);
    const [a, b] = [team('A'), team('B')];
    if (a.length === 0 || b.length === 0) return;
    const mean = { A: teamRating(a.map((s) => s.account.rating)), B: teamRating(b.map((s) => s.account.rating)) };
    const since = now - PAIR_WINDOW_MS;
    for (const seat of seats) {
      const own = seat.player.team;
      const opponents = own === 'A' ? b : a;
      if (opponents.some((o) => this.store.pairCountedSince(seat.account.id, o.account.id, since))) continue;
      const expected = expectedScore(mean[own], mean[own === 'A' ? 'B' : 'A']);
      seat.ratingAfter = nextRating(seat.account.rating, seat.account.rankedPlayed, expected, SCORE[seat.outcome]);
    }
    for (const x of a) {
      for (const y of b) if (x.ratingAfter !== null && y.ratingAfter !== null) this.store.recordPair(x.account.id, y.account.id, now);
    }
  }

  private write(seat: Seat, input: RewardsInput, now: number): PlayerRewards {
    const { account, player, line, outcome } = seat;
    const damage = Math.round(line?.damageDealt ?? 0);
    const kills = line?.kills ?? 0;
    const gold = matchGold({
      won: outcome === 'win', draw: outcome === 'draw', damage, kills, forfeited: seat.forfeited, turns: input.result.turns,
    });

    const stats = account.stats; // freshly read for this transaction
    stats.matches++;
    stats[outcome === 'win' ? 'wins' : outcome === 'draw' ? 'draws' : 'losses']++;
    if (input.ranked) {
      stats.rankedMatches++;
      stats[outcome === 'win' ? 'rankedWins' : outcome === 'draw' ? 'rankedDraws' : 'rankedLosses']++;
    }
    stats.kills += kills;
    stats.damage += damage;
    stats.shots += line?.shotsFired ?? 0;
    stats.vehicles[player.vehicle] = (stats.vehicles[player.vehicle] ?? 0) + 1;

    const moved = seat.ratingAfter !== null;
    const rating = seat.ratingAfter ?? account.rating;
    const rankedPlayed = account.rankedPlayed + (moved ? 1 : 0);
    this.store.updateAfterMatch(account.id, {
      ...(moved ? { rating, rankedPlayed } : {}),
      gold: account.gold + gold,
      // The daily-cap columns stay unused (no daily cap).
      goldDay: account.goldDay,
      goldToday: account.goldToday,
      stats,
      lastSeenAt: now,
    });
    this.store.addHistory({
      accountId: account.id,
      at: now,
      mapId: input.mapId,
      ranked: input.ranked,
      team: player.team,
      result: outcome,
      ratingDelta: moved ? rating - account.rating : null,
      gold,
      damage,
      kills,
      vehicle: player.vehicle,
    });

    const out: PlayerRewards = { playerId: player.playerId, accountId: account.id, gold };
    if (input.ranked) {
      out.ratingBefore = account.rating;
      out.ratingAfter = rating;
      out.rankBefore = rankBadge(account.rating, account.rankedPlayed);
      out.rankAfter = rankBadge(rating, rankedPlayed);
    }
    return out;
  }
}
