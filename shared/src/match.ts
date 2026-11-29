import { clamp } from './math';
import { type Rng, createRng, randInt } from './rng';
import type { Terrain, TerrainChange } from './terrain';
import { MAPS, type MapId, terrainFromMap } from './maps';
import type { CatLook } from './look';
import { VEHICLES, type ShotSlot, type VehicleId } from './vehicles';
import { ITEMS, type ItemId } from './items';
import type { Wind } from './physics';
import { type CatState, type TeamId, settleCat, walkCat } from './cat';
import { type ShotEvent, simulateShot } from './shot';
import {
  MOVE_GAUGE, SS_MAX, START_DELAY_MAX, SUDDEN_DEATH_TURN, TIMEOUT_DELAY, TURN_MS,
  addSs, checkWinner, pickNextCat, rollWind, turnDelay,
} from './turn';

// A global in browsers and Node; not in the ES2022 lib this package compiles against.
declare function structuredClone<T>(value: T): T;

export interface MatchPlayerConfig {
  playerId: string;
  nickname: string;
  team: TeamId;
  vehicle: VehicleId;
  look: CatLook;
  items: ItemId[];
}

export interface MatchConfig {
  mapId: MapId;
  players: MatchPlayerConfig[];
  seed: number;
  mode: 'teamDeathmatch';
}

export interface TurnInfo {
  catId: string;
  wind: Wind;
  turnNumber: number;
  startsAt: number;
  deadline: number;
  suddenDeath: boolean;
}

export interface MatchResult {
  winner: TeamId | 'draw';
  turns: number;
  players: {
    playerId: string; nickname: string; team: TeamId;
    damageDealt: number; kills: number; shotsFired: number;
  }[];
}

export interface MatchSnapshot {
  mapId: MapId;
  cats: CatState[];
  /** null once the match is over. */
  turn: TurnInfo | null;
  /** Every terrain change since the start, in order (replay onto terrainFromMap to rebuild). */
  terrainChanges: TerrainChange[];
  moveLeft: number;
  selectedSlot: ShotSlot;
  itemUsedThisTurn: ItemId | null;
  result: MatchResult | null;
}

export type MatchError =
  | 'not-your-turn' | 'match-over' | 'bad-angle' | 'bad-power' | 'ss-not-ready'
  | 'item-unavailable' | 'item-already-used' | 'item-not-allowed' | 'no-move-left';

export type R<T = void> = { ok: true; value: T } | { ok: false; error: MatchError };

export interface TurnEnd {
  events: ShotEvent[];
  durationMs: number;
  /** The turn that follows; null when the match is over. */
  next: TurnInfo | null;
  result: MatchResult | null;
}

/** Turn-end animation time after a cat walks into the void. */
/** Every ss shot is delayed this long, so each client can play the cut-in in the gap. */
export const SS_INTRO_MS = 500;
const WALK_DEATH_MS = 800;
const CATNIP_HEAL = 300;
const TEAM_HEAL = 150;

const ok = <T>(value: T): R<T> => ({ ok: true, value });
const fail = (error: MatchError): { ok: false; error: MatchError } => ({ ok: false, error });

/**
 * One match, the single source of truth. Pure and time-injected: every method that depends on
 * time takes `now` (ms); the caller (server) owns the clock and the timers.
 */
export class Match {
  readonly terrain: Terrain;
  private readonly mapId: MapId;
  private readonly cats: CatState[];
  private readonly rng: Rng;
  private readonly turnMs: number;
  private turn: TurnInfo | null;
  private readonly terrainChanges: TerrainChange[] = [];
  private moveLeft = MOVE_GAUGE;
  private selectedSlot: ShotSlot = 's1';
  private itemUsedThisTurn: ItemId | null = null;
  private result: MatchResult | null = null;

  constructor(config: MatchConfig, now: number, opts: { turnMs?: number } = {}) {
    const map = MAPS[config.mapId];
    this.mapId = config.mapId;
    this.terrain = terrainFromMap(map);
    this.turnMs = opts.turnMs ?? TURN_MS;
    // RNG draw order (determinism): start delays in player order, then the turn-1 wind.
    this.rng = createRng(config.seed);

    const placed: Record<TeamId, number> = { A: 0, B: 0 };
    this.cats = config.players.map((p) => {
      const x = map.spawnXs[p.team][placed[p.team]++];
      if (x === undefined) throw new Error(`no spawn left for team ${p.team}`);
      const v = VEHICLES[p.vehicle];
      const cat: CatState = {
        id: p.playerId, playerId: p.playerId, nickname: p.nickname, team: p.team,
        vehicle: p.vehicle, look: { ...p.look },
        x, y: 0, facing: x < map.width / 2 ? 1 : -1,
        angle: clamp(45, v.angleMin, v.angleMax),
        hp: v.hp, maxHp: v.hp, alive: true,
        delay: randInt(this.rng, 0, START_DELAY_MAX), ss: 0,
        items: [...p.items], lastTurnIndex: 0,
        stats: { damageDealt: 0, kills: 0, shotsFired: 0 },
        connected: true, forfeited: false,
      };
      settleCat(cat, this.terrain);
      return cat;
    });

    const first = pickNextCat(this.cats);
    if (!first) throw new Error('match needs at least one cat');
    this.turn = this.makeTurn(first, 1, now);
  }

  snapshot(): MatchSnapshot {
    return structuredClone({
      mapId: this.mapId,
      cats: this.cats,
      turn: this.turn,
      terrainChanges: this.terrainChanges,
      moveLeft: this.moveLeft,
      selectedSlot: this.selectedSlot,
      itemUsedThisTurn: this.itemUsedThisTurn,
      result: this.result,
    });
  }

  /** A copy of the cat whose turn it is (null once the match is over). */
  currentCat(): CatState | null {
    const cat = this.current();
    return cat ? structuredClone(cat) : null;
  }

  /** Clamps to the vehicle's angle range. */
  setAngle(playerId: string, deg: number, now: number): R<number> {
    const g = this.guard(playerId, now);
    if (!g.ok) return g;
    if (Number.isNaN(deg)) return fail('bad-angle');
    const v = VEHICLES[g.value.vehicle];
    g.value.angle = clamp(deg, v.angleMin, v.angleMax);
    return ok(g.value.angle);
  }

  selectShot(playerId: string, slot: ShotSlot, now: number): R<ShotSlot> {
    const g = this.guard(playerId, now);
    if (!g.ok) return g;
    if (slot === 'ss') {
      if (this.itemUsedThisTurn === 'double-shot') return fail('item-not-allowed');
      if (g.value.ss < SS_MAX) return fail('ss-not-ready');
    }
    this.selectedSlot = slot;
    return ok(slot);
  }

  /** Heals apply now and return `heal` events (only for cats actually healed); other items set this turn's mods. */
  useItem(playerId: string, item: ItemId, now: number): R<ShotEvent[]> {
    const g = this.guard(playerId, now);
    if (!g.ok) return g;
    const cat = g.value;
    if (this.itemUsedThisTurn !== null) return fail('item-already-used');
    const idx = cat.items.indexOf(item);
    if (idx < 0) return fail('item-unavailable');
    if (item === 'double-shot' && (this.turn!.suddenDeath || this.selectedSlot === 'ss')) {
      return fail('item-not-allowed');
    }
    cat.items.splice(idx, 1);
    this.itemUsedThisTurn = item;

    const events: ShotEvent[] = [];
    const heal = (target: CatState, amount: number): void => {
      const applied = Math.min(amount, target.maxHp - target.hp);
      if (applied <= 0) return;
      target.hp += applied;
      events.push({ t: 0, type: 'heal', catId: target.id, amount: applied, hpAfter: target.hp });
    };
    if (item === 'catnip-heal') heal(cat, CATNIP_HEAL);
    if (item === 'team-heal') {
      for (const c of this.cats) if (c.alive && c.team === cat.team) heal(c, TEAM_HEAL);
    }
    return ok(events);
  }

  /**
   * Walks up to min(units, moveLeft) whole units and deducts what was walked. units = 0 only
   * turns the cat (always allowed). Walking into the void kills the cat and ends the turn.
   */
  walk(
    playerId: string, dir: 1 | -1, units: number, now: number,
  ): R<{ x: number; y: number; facing: 1 | -1; moveLeft: number; turnEnd?: TurnEnd }> {
    const g = this.guard(playerId, now);
    if (!g.ok) return g;
    const cat = g.value;
    const want = Number.isFinite(units) && units > 0 ? units : 0;
    if (want > 0 && this.moveLeft === 0) return fail('no-move-left');
    const { moved, fell } = walkCat(cat, this.terrain, dir, Math.min(want, this.moveLeft));
    this.moveLeft -= moved;
    const value = { x: cat.x, y: cat.y, facing: cat.facing, moveLeft: this.moveLeft };
    if (!fell) return ok(value);

    cat.alive = false;
    const events: ShotEvent[] = [{ t: 0, type: 'death', catId: cat.id, cause: 'void' }];
    return ok({ ...value, turnEnd: this.endTurn(events, WALK_DEATH_MS, now + WALK_DEATH_MS) });
  }

  /** Fires the selected slot at the cat's angle. Ends the turn; the next starts after the animation. */
  fire(playerId: string, power: number, now: number): R<TurnEnd> {
    const g = this.guard(playerId, now);
    if (!g.ok) return g;
    const cat = g.value;
    if (!Number.isFinite(power) || power < 0 || power > 100) return fail('bad-power');
    const turn = this.turn!;
    const slot = this.selectedSlot;
    const item = this.itemUsedThisTurn;

    const out = simulateShot(
      { terrain: this.terrain, cats: this.cats, wind: turn.wind, suddenDeath: turn.suddenDeath },
      {
        shooterId: cat.id, slot, angle: cat.angle, power,
        mods: { double: item === 'double-shot', teleport: item === 'teleport', powerClaw: item === 'power-claw' },
      },
    );
    this.terrainChanges.push(...out.terrainChanges);

    if (slot === 'ss') cat.ss = 0;
    for (const c of this.cats) {
      addSs(c, c === cat ? out.dealtToEnemies : 0, out.takenByCat[c.id] ?? 0);
    }
    // Applies even if the shooter died from its own shot.
    cat.delay += turnDelay({
      shotDelay: VEHICLES[cat.vehicle].delay[slot],
      itemDelay: item ? ITEMS[item].delay : 0,
      movedUnits: MOVE_GAUGE - this.moveLeft,
      secondsUsed: clamp((now - turn.startsAt) / 1000, 0, this.turnMs / 1000),
    });
    cat.lastTurnIndex = turn.turnNumber;
    let { events, durationMs } = out;
    if (slot === 'ss') {
      events = events.map((e) => ({ ...e, t: e.t + SS_INTRO_MS }));
      durationMs += SS_INTRO_MS;
    }
    return ok(this.endTurn(events, durationMs, now + durationMs));
  }

  /**
   * The turn ran out (or is skipped): the current cat gets +TIMEOUT_DELAY and the next turn
   * starts now. A no-op (null) before the turn has started, so a stale timer can't cut into the
   * previous turn's animation; from `startsAt` on it works even before the deadline.
   */
  timeout(now: number): TurnEnd | null {
    if (this.turn && now < this.turn.startsAt) return null;
    const cat = this.current();
    if (!cat) return { events: [], durationMs: 0, next: null, result: structuredClone(this.result) };
    cat.delay += TIMEOUT_DELAY;
    cat.lastTurnIndex = this.turn!.turnNumber;
    return this.endTurn([], 0, now);
  }

  /**
   * The player leaves for good. Returns a TurnEnd if it ended the match or it was their turn
   * (the next turn starts now, or when the current one would have started if that is later);
   * otherwise null.
   */
  forfeit(playerId: string, now: number): TurnEnd | null {
    if (this.result || !this.turn) return null;
    const cat = this.cats.find((c) => c.playerId === playerId);
    if (!cat || cat.forfeited) return null;
    const events: ShotEvent[] = cat.alive ? [{ t: 0, type: 'death', catId: cat.id, cause: 'forfeit' }] : [];
    cat.forfeited = true;
    cat.alive = false;
    if (this.turn.catId === cat.id) return this.endTurn(events, 0, Math.max(now, this.turn.startsAt));
    const w = checkWinner(this.cats);
    if (!w.over) return null;
    this.finish(w.winner);
    return { events: structuredClone(events), durationMs: 0, next: null, result: structuredClone(this.result) };
  }

  /** Only flips the flag; the server decides what a disconnect means for timing. */
  setConnected(playerId: string, connected: boolean): void {
    const cat = this.cats.find((c) => c.playerId === playerId);
    if (cat) cat.connected = connected;
  }

  private current(): CatState | null {
    if (!this.turn) return null;
    return this.cats.find((c) => c.id === this.turn!.catId) ?? null;
  }

  /** The current cat, if `playerId` owns it, the turn has started and the match isn't over. */
  private guard(playerId: string, now: number): R<CatState> {
    if (this.result) return fail('match-over');
    const cat = this.current();
    if (!cat || cat.playerId !== playerId || now < this.turn!.startsAt) return fail('not-your-turn');
    return ok(cat);
  }

  /**
   * Ends the current turn: the match result, or the next turn starting at `startsAt`. The events
   * are cloned so callers can't alias the engine's terrainChanges history.
   */
  private endTurn(shotEvents: ShotEvent[], durationMs: number, startsAt: number): TurnEnd {
    const events = structuredClone(shotEvents);
    const w = checkWinner(this.cats);
    if (w.over) {
      this.finish(w.winner);
      return { events, durationMs, next: null, result: structuredClone(this.result) };
    }
    const next = pickNextCat(this.cats)!; // not over, so some cat can act
    this.turn = this.makeTurn(next, this.turn!.turnNumber + 1, startsAt);
    this.moveLeft = MOVE_GAUGE;
    this.selectedSlot = 's1';
    this.itemUsedThisTurn = null;
    return { events, durationMs, next: structuredClone(this.turn), result: null };
  }

  private makeTurn(cat: CatState, turnNumber: number, startsAt: number): TurnInfo {
    return {
      catId: cat.id,
      wind: rollWind(this.rng),
      turnNumber,
      startsAt,
      deadline: startsAt + this.turnMs,
      suddenDeath: turnNumber >= SUDDEN_DEATH_TURN,
    };
  }

  private finish(winner: TeamId | 'draw'): void {
    this.result = {
      winner,
      turns: this.turn!.turnNumber,
      players: this.cats.map((c) => ({
        playerId: c.playerId, nickname: c.nickname, team: c.team,
        damageDealt: c.stats.damageDealt, kills: c.stats.kills, shotsFired: c.stats.shotsFired,
      })),
    };
    this.turn = null;
  }
}
