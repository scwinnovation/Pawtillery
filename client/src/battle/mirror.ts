/**
 * The client's copy of the match, kept current from the server's broadcasts. The server never
 * resends the whole state during play, so everything it doesn't say outright (hp, positions,
 * SS gauges, delays) is derived from the events with the same rules the engine uses. A snapshot
 * (on resume) replaces it wholesale.
 *
 * It also keeps the terrain mask (the shared `Terrain`, carved as the events say), so the client
 * can predict its own cat's walk with the engine's `walkCat`.
 */
import {
  ITEMS, MAPS, MOVE_GAUGE, TIMEOUT_DELAY, VEHICLES, addSs, clamp, terrainFromMap, turnDelay,
  type CatState, type ItemId, type MapId, type MatchAngleMessage, type MatchEventsMessage, type MatchItemMessage,
  type MatchResult, type MatchSelectShotMessage, type MatchShotMessage, type MatchSnapshot, type MatchWalkMessage,
  type ShotEvent, type ShotSlot, type Terrain, type TurnInfo,
} from '@game/shared';

export class MatchMirror {
  readonly mapId: MapId;
  readonly cats: CatState[];
  readonly terrain: Terrain;
  turn: TurnInfo | null;
  moveLeft: number;
  selectedSlot: ShotSlot;
  itemUsed: ItemId | null;
  result: MatchResult | null;

  constructor(snapshot: MatchSnapshot) {
    const s = structuredClone(snapshot);
    this.mapId = s.mapId;
    this.cats = s.cats;
    this.turn = s.turn;
    this.moveLeft = s.moveLeft;
    this.selectedSlot = s.selectedSlot;
    this.itemUsed = s.itemUsedThisTurn;
    this.result = s.result;
    this.terrain = terrainFromMap(MAPS[s.mapId]);
    for (const c of s.terrainChanges) this.terrain.apply(c);
  }

  cat(id: string): CatState | undefined {
    return this.cats.find((c) => c.id === id);
  }

  /** The cat whose turn it is. */
  current(): CatState | undefined {
    return this.turn ? this.cat(this.turn.catId) : undefined;
  }

  /** hp, deaths, falls, teleports and craters. */
  applyEvents(events: readonly ShotEvent[]): void {
    for (const e of events) this.applyEvent(e);
  }

  /**
   * A new turn was announced. A later turn arriving here (not through a shot) means the previous
   * one ran out or was skipped: that cat gets the timeout delay, unless it died or left.
   */
  onTurn(t: TurnInfo): void {
    const prev = this.turn;
    if (prev && t.turnNumber > prev.turnNumber) {
      const cat = this.cat(prev.catId);
      if (cat && cat.alive && !cat.forfeited) {
        cat.delay += TIMEOUT_DELAY;
        cat.lastTurnIndex = prev.turnNumber;
      }
      this.resetTurnState();
    }
    this.turn = t;
  }

  /** Applies the shot's events, then the shooter's gauges and delay as the engine does. */
  onShot(msg: MatchShotMessage): void {
    const shooter = this.cat(msg.catId);
    const turn = this.turn;
    let dealt = 0;
    const taken = new Map<string, number>();
    for (const e of msg.events) {
      if (e.type === 'damage') {
        const cat = this.cat(e.catId);
        if (cat) {
          const applied = Math.max(0, cat.hp - e.hpAfter);
          taken.set(cat.id, (taken.get(cat.id) ?? 0) + applied);
          if (shooter && cat.team !== shooter.team) dealt += applied;
        }
      }
      this.applyEvent(e);
    }
    if (shooter && turn) {
      shooter.angle = msg.angle;
      if (msg.slot === 'ss') shooter.ss = 0;
      for (const c of this.cats) addSs(c, c === shooter ? dealt : 0, taken.get(c.id) ?? 0);
      shooter.delay += turnDelay({
        shotDelay: VEHICLES[shooter.vehicle].delay[msg.slot],
        itemDelay: this.itemUsed ? ITEMS[this.itemUsed].delay : 0,
        movedUnits: MOVE_GAUGE - this.moveLeft,
        secondsUsed: clamp((msg.serverNow - turn.startsAt) / 1000, 0, (turn.deadline - turn.startsAt) / 1000),
      });
      shooter.lastTurnIndex = turn.turnNumber;
    }
    this.resetTurnState();
    this.turn = msg.next;
  }

  onWalk(msg: MatchWalkMessage): void {
    const cat = this.cat(msg.catId);
    if (!cat) return;
    cat.x = msg.x;
    cat.y = msg.y;
    cat.facing = msg.facing;
    if (this.turn?.catId === msg.catId) this.moveLeft = msg.moveLeft;
  }

  onAngle(msg: MatchAngleMessage): void {
    const cat = this.cat(msg.catId);
    if (cat) cat.angle = msg.deg;
  }

  onSelectShot(msg: MatchSelectShotMessage): void {
    if (this.turn?.catId === msg.catId) this.selectedSlot = msg.slot;
  }

  onItem(msg: MatchItemMessage): void {
    const cat = this.cat(msg.catId);
    if (cat) {
      const i = cat.items.indexOf(msg.item);
      if (i >= 0) cat.items.splice(i, 1);
    }
    this.itemUsed = msg.item;
    this.applyEvents(msg.events);
  }

  onEvents(msg: MatchEventsMessage): void {
    this.applyEvents(msg.events);
  }

  onEnd(result: MatchResult): void {
    this.result = result;
    this.turn = null;
  }

  /** Cats still in play: the current one first, then by delay (ties: who waited longer). */
  order(): CatState[] {
    const currentId = this.turn?.catId;
    return this.cats
      .filter((c) => c.alive && !c.forfeited)
      .sort((a, b) => {
        if (a.id === currentId) return -1;
        if (b.id === currentId) return 1;
        return a.delay - b.delay || a.lastTurnIndex - b.lastTurnIndex;
      });
  }

  private applyEvent(e: ShotEvent): void {
    switch (e.type) {
      case 'damage':
      case 'heal': {
        const cat = this.cat(e.catId);
        if (cat) cat.hp = e.hpAfter;
        break;
      }
      case 'fall': {
        const cat = this.cat(e.catId);
        if (cat && e.toY !== null) cat.y = e.toY;
        break;
      }
      case 'death': {
        const cat = this.cat(e.catId);
        if (!cat) break;
        cat.alive = false;
        if (e.cause === 'forfeit') cat.forfeited = true;
        break;
      }
      case 'teleport': {
        const cat = this.cat(e.catId);
        if (cat) {
          cat.x = e.x;
          cat.y = e.y;
        }
        break;
      }
      case 'terrain':
        this.terrain.apply(e.change);
        break;
      default:
        break;
    }
  }

  private resetTurnState(): void {
    this.moveLeft = MOVE_GAUGE;
    this.selectedSlot = 's1';
    this.itemUsed = null;
  }
}
