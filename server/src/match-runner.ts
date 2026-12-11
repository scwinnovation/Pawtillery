import {
  CHAT_MAX_LENGTH,
  ITEM_IDS,
  MAP_IDS,
  Match,
  VEHICLES,
  createRng,
  filterChat,
  randInt,
  type AckResult,
  type ClientToServer,
  type ItemId,
  type MapId,
  type MatchConfig,
  type MatchResult,
  type MatchWalkMessage,
  type RateLimiter,
  type ShotEvent,
  type ShotSlot,
  type TeamId,
  type TurnEnd,
  type TurnInfo,
  type VehicleId,
} from '@game/shared';
import type { GameIo, GameSocket, Timing } from './app';
import type { Room } from './room';

export type MatchEvent = Extract<keyof ClientToServer, `match.${string}`>;
export const MATCH_EVENTS: MatchEvent[] = [
  'match.move', 'match.angle', 'match.selectShot', 'match.useItem', 'match.fire', 'match.chat',
];

const SHOT_SLOTS: readonly unknown[] = ['s1', 's2', 'ss'];
export const roomChannel = (id: string) => `room:${id}`;
export const teamChannel = (id: string, team: TeamId) => `room:${id}:${team}`;

export interface RunnerHooks {
  chatLimiter: RateLimiter;
  socketOf(playerId: string): GameSocket | undefined;
  /** Results delay is over (or a timer failed): the owner returns the room to waiting. Not called after dispose(). */
  onFinish(): void;
  /**
   * The match ended with a result: called once, right after `match.end` is broadcast, with the
   * players who forfeited. Never called without a result, nor after dispose(). A throw is logged.
   */
  onResult?(result: MatchResult, forfeited: Set<string>): void;
}

interface Seat { nickname: string; team: TeamId; forfeited: boolean }

interface WalkState {
  dir: -1 | 0 | 1;
  /** Fractional units carried between ticks. */
  acc: number;
  ticks: number;
  /** Latest position this turn (the stop broadcast repeats it). */
  last: MatchWalkMessage | null;
}

const ok = (value?: unknown): AckResult => (value === undefined ? { ok: true } : { ok: true, value });
const bad: AckResult = { ok: false, error: 'bad-request' };
const freshWalk = (): WalkState => ({ dir: 0, acc: 0, ticks: 0, last: null });

/** Picks the map ('random' draws from MAP_IDS with the seed) and builds the engine config from the room. */
export function buildConfig(room: Room, seed: number): MatchConfig {
  const mapId: MapId = room.mapId === 'random' ? MAP_IDS[randInt(createRng(seed), 0, MAP_IDS.length - 1)]! : room.mapId;
  return {
    mapId,
    seed,
    mode: 'teamDeathmatch',
    players: room.members.map((m) => ({
      playerId: m.playerId, nickname: m.nickname, team: m.team, vehicle: m.vehicle,
      look: { ...m.look }, items: [...m.items],
    })),
  };
}

/**
 * Runs one Match with real timers: routes match.* intents, broadcasts results, skips the turns of
 * disconnected players, forfeits leavers and hands the room back after the results screen.
 */
export class MatchRunner {
  readonly match: Match;
  /** The map played (a 'random' room's draw). */
  readonly mapId: MapId;
  private readonly seats = new Map<string, Seat>();
  private readonly vehicles = new Map<string, VehicleId>();
  private turn: TurnInfo | null;
  private walk = freshWalk();
  private turnTimer: NodeJS.Timeout | null = null;
  private walkTimer: NodeJS.Timeout | null = null;
  private endTimer: NodeJS.Timeout | null = null;
  private over = false;
  private disposed = false;

  constructor(
    readonly room: Room,
    private readonly io: GameIo,
    private readonly timing: Timing,
    private readonly now: () => number,
    seed: number,
    private readonly hooks: RunnerHooks,
  ) {
    const config = buildConfig(room, seed);
    this.match = new Match(config, now(), { turnMs: timing.turnMs });
    this.mapId = config.mapId;
    for (const p of config.players) {
      this.seats.set(p.playerId, { nickname: p.nickname, team: p.team, forfeited: false });
      this.vehicles.set(p.playerId, p.vehicle);
    }
    for (const m of room.members) if (!m.connected) this.match.setConnected(m.playerId, false);
    this.turn = this.match.snapshot().turn;
  }

  /** Joins team channels, broadcasts match.start and the first turn, and starts the clocks. */
  start(): void {
    for (const [pid, seat] of this.seats) void this.hooks.socketOf(pid)?.join(teamChannel(this.room.id, seat.team));
    const serverNow = this.now();
    this.toRoom().emit('match.start', { snapshot: this.match.snapshot(), serverNow });
    this.toRoom().emit('match.turn', { ...this.turn!, serverNow });
    this.scheduleTurn();
    this.walkTimer = setInterval(() => {
      try {
        this.walkTick();
      } catch (err) {
        // Stop the walk rather than log the same failure every tick.
        console.error('match walk tick failed', err);
        this.walk.dir = 0;
      }
    }, this.timing.walkTickMs);
  }

  /** True for a player seated in this match who hasn't forfeited. */
  has(playerId: string): boolean {
    const seat = this.seats.get(playerId);
    return seat !== undefined && !seat.forfeited;
  }

  handle(playerId: string, event: MatchEvent, payload: unknown): AckResult {
    if (typeof payload !== 'object' || payload === null) return bad;
    const p = payload as Record<string, unknown>;
    const t = this.now();
    switch (event) {
      case 'match.move': {
        if (p.dir !== -1 && p.dir !== 0 && p.dir !== 1) return bad;
        const g = this.guard(playerId, t);
        if (!g.ok) return g;
        if (p.dir === 0) this.stopWalk();
        else if (p.dir !== this.walk.dir) {
          // Turn at once (free): a tap that stops before the next tick still turns the unit, and
          // the stop broadcasts it (spec 5.7).
          const r = this.match.walk(playerId, p.dir, 0, t);
          if (r.ok) this.walk = { dir: p.dir, acc: 0, ticks: 0, last: { unitId: playerId, ...r.value } };
        }
        return ok();
      }
      case 'match.angle': {
        if (typeof p.deg !== 'number' || !Number.isFinite(p.deg)) return bad;
        const r = this.match.setAngle(playerId, p.deg, t);
        if (!r.ok) return r;
        this.toRoom().emit('match.angle', { unitId: playerId, deg: r.value });
        return ok(r.value);
      }
      case 'match.selectShot': {
        if (!SHOT_SLOTS.includes(p.slot)) return bad;
        const r = this.match.selectShot(playerId, p.slot as ShotSlot, t);
        if (!r.ok) return r;
        this.toRoom().emit('match.selectShot', { unitId: playerId, slot: r.value });
        return ok(r.value);
      }
      case 'match.useItem': {
        if (!(ITEM_IDS as readonly unknown[]).includes(p.item)) return bad;
        const item = p.item as ItemId;
        const r = this.match.useItem(playerId, item, t);
        if (!r.ok) return r;
        this.toRoom().emit('match.item', { unitId: playerId, item, events: r.value });
        return ok();
      }
      case 'match.fire': {
        if (typeof p.power !== 'number') return bad;
        const before = this.match.snapshot();
        const r = this.match.fire(playerId, p.power, t);
        if (!r.ok) return r;
        this.flushWalk();
        const unit = before.units.find((c) => c.id === playerId)!;
        const end = r.value;
        this.toRoom().emit('match.shot', {
          unitId: playerId, slot: before.selectedSlot, angle: unit.angle, power: p.power,
          events: end.events, durationMs: end.durationMs, next: end.next, serverNow: t,
        });
        this.afterTurnEnd(end);
        return ok();
      }
      case 'match.chat':
        return this.chat(playerId, p);
    }
  }

  onDisconnect(playerId: string): void {
    if (!this.has(playerId) || this.over) return;
    this.match.setConnected(playerId, false);
    if (this.turn?.unitId === playerId) this.stopWalk();
  }

  /** A resumed or taken-over socket: rejoin the channels, send the snapshot, then mark connected. */
  onReconnect(playerId: string, socket: GameSocket): void {
    const seat = this.seats.get(playerId);
    if (!seat || seat.forfeited) return;
    void socket.join(roomChannel(this.room.id));
    void socket.join(teamChannel(this.room.id, seat.team));
    socket.emit('match.snapshot', { snapshot: this.match.snapshot(), serverNow: this.now() });
    this.match.setConnected(playerId, true);
    // A skip may be pending at startsAt for this player's turn: give them the full turn again.
    if (this.turn?.unitId === playerId && this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
      this.scheduleTurn();
    }
  }

  /** The player is gone for good (left, kicked or expired): forfeit and broadcast. */
  forfeit(playerId: string): void {
    const seat = this.seats.get(playerId);
    if (!seat || seat.forfeited) return;
    seat.forfeited = true;
    // They're out of the room already; don't send them their own forfeit (the lobby moves them on).
    const sock = this.hooks.socketOf(playerId);
    void sock?.leave(teamChannel(this.room.id, seat.team));
    void sock?.leave(roomChannel(this.room.id));
    if (this.over) return;
    const wasAlive = this.match.snapshot().units.find((c) => c.id === playerId)?.alive ?? false;
    if (this.turn?.unitId === playerId) this.flushWalk();
    const end = this.match.forfeit(playerId, this.now());
    // An off-turn forfeit that doesn't end the match returns null: the death event is ours to send.
    const events: ShotEvent[] = end ? end.events : wasAlive ? [{ t: 0, type: 'death', unitId: playerId, cause: 'forfeit' }] : [];
    if (events.length) this.toRoom().emit('match.events', { events });
    if (end) this.afterTurnEnd(end, true);
  }

  /** Clears every timer and the team channels. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTurnTimer();
    if (this.walkTimer) clearInterval(this.walkTimer);
    if (this.endTimer) clearTimeout(this.endTimer);
    this.walkTimer = this.endTimer = null;
    for (const team of ['A', 'B'] as const) {
      const ch = teamChannel(this.room.id, team);
      this.io.in(ch).socketsLeave(ch);
    }
  }

  private toRoom() {
    return this.io.to(roomChannel(this.room.id));
  }

  /** The player owns the current turn and it has started. */
  private guard(playerId: string, now: number): AckResult {
    if (this.over) return { ok: false, error: 'match-over' };
    if (!this.turn || this.turn.unitId !== playerId || now < this.turn.startsAt) return { ok: false, error: 'not-your-turn' };
    return ok();
  }

  private chat(playerId: string, p: Record<string, unknown>): AckResult {
    const seat = this.seats.get(playerId)!;
    if (p.channel !== 'all' && p.channel !== 'team') return bad;
    if (typeof p.text !== 'string') return bad;
    const text = filterChat(p.text.slice(0, CHAT_MAX_LENGTH * 4));
    if (!text) return bad;
    if (!this.hooks.chatLimiter.take(playerId, this.now())) return { ok: false, error: 'rate-limited' };
    const to = p.channel === 'all' ? roomChannel(this.room.id) : teamChannel(this.room.id, seat.team);
    this.io.to(to).emit('chat.message', { channel: p.channel, from: seat.nickname, text, at: this.now() });
    return ok();
  }

  // --- turns -------------------------------------------------------------------------------------

  /** Every TurnEnd lands here: no timer or walk survives into the next turn. */
  private afterTurnEnd(end: TurnEnd, announceTurn = false): void {
    this.clearTurnTimer();
    this.walk = freshWalk();
    this.turn = end.next;
    if (end.next) {
      if (announceTurn) this.toRoom().emit('match.turn', { ...end.next, serverNow: this.now() });
      this.scheduleTurn();
    }
    if (end.result) this.finish(end);
  }

  /**
   * Timeout at the deadline, or at startsAt to skip a disconnected player's turn. The fast skip
   * needs someone still playing: with every alive player disconnected, turns time out at the
   * normal pace (a skip would start the next turn now and spin the timer).
   */
  private scheduleTurn(): void {
    const turn = this.turn;
    if (!turn || this.disposed) return;
    const units = this.match.snapshot().units;
    const current = units.find((c) => c.id === turn.unitId);
    const someonePlaying = units.some((c) => c.alive && !c.forfeited && c.connected);
    this.armTurnTimer(current?.connected || !someonePlaying ? turn.deadline : turn.startsAt);
  }

  private armTurnTimer(at: number): void {
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null;
      try {
        // Timers can fire a millisecond before the clock reaches `at`: never end a turn early.
        if (this.now() < at) return this.armTurnTimer(at);
        this.onTurnTimer();
      } catch (err) {
        console.error('match turn timer failed', err);
        this.handBack();
      }
    }, Math.max(0, at - this.now()));
  }

  /** Results are over, or the match can't go on (a timer failed): stop everything, hand the room back. */
  private handBack(): void {
    if (this.disposed) return;
    this.dispose();
    try {
      this.hooks.onFinish();
    } catch (err) {
      console.error('match finish failed', err);
    }
  }

  private onTurnTimer(): void {
    const end = this.match.timeout(this.now());
    if (!end) return; // unreachable: `at` is never before startsAt
    this.flushWalk();
    this.afterTurnEnd(end, true);
  }

  private clearTurnTimer(): void {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.turnTimer = null;
  }

  private finish(end: TurnEnd): void {
    this.over = true;
    this.clearTurnTimer();
    if (this.walkTimer) clearInterval(this.walkTimer);
    this.walkTimer = null;
    const result = end.result!;
    this.toRoom().emit('match.end', result);
    if (this.disposed) return; // the room is gone: no rewards, no results screen
    try {
      this.hooks.onResult?.(result, this.forfeited());
    } catch (err) {
      console.error('match result hook failed', err);
    }
    this.endTimer = setTimeout(() => {
      this.endTimer = null;
      this.handBack();
    }, this.timing.resultsMs);
  }

  /** Seats that forfeited (left, were kicked or expired) and units the engine counts as forfeited. */
  private forfeited(): Set<string> {
    const out = new Set<string>();
    for (const [pid, seat] of this.seats) if (seat.forfeited) out.add(pid);
    for (const c of this.match.snapshot().units) if (c.forfeited) out.add(c.playerId);
    return out;
  }

  // --- walking -----------------------------------------------------------------------------------

  private walkTick(): void {
    const w = this.walk;
    const turn = this.turn;
    if (w.dir === 0 || !turn) return;
    const pid = turn.unitId;
    w.acc += (VEHICLES[this.vehicles.get(pid)!].walkSpeed * this.timing.walkTickMs) / 1000;
    const units = Math.floor(w.acc);
    if (units === 0) return;
    w.acc -= units;
    const before = w.last?.moveLeft;
    let r = this.match.walk(pid, w.dir, units, this.now());
    if (!r.ok && r.error === 'no-move-left') r = this.match.walk(pid, w.dir, 0, this.now()); // turn in place
    if (!r.ok) return this.stopWalk();
    const { turnEnd, ...pos } = r.value;
    w.last = { unitId: pid, ...pos };
    w.ticks++;
    if (turnEnd) {
      // Walked into the void.
      this.flushWalk();
      this.toRoom().emit('match.events', { events: turnEnd.events });
      return this.afterTurnEnd(turnEnd, true);
    }
    const blocked = pos.moveLeft === before;
    if (pos.moveLeft === 0 || blocked) return this.stopWalk();
    if (w.ticks % 2 === 0) this.toRoom().emit('match.walk', w.last);
  }

  /** Direction back to 0, with one broadcast of the latest position. */
  private stopWalk(): void {
    if (this.walk.dir === 0) return;
    this.walk.dir = 0;
    this.walk.acc = 0;
    this.walk.ticks = 0;
    this.flushWalk();
  }

  private flushWalk(): void {
    if (this.walk.last) this.toRoom().emit('match.walk', this.walk.last);
  }
}
