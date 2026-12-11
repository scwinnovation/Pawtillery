/**
 * The client's copy of the match, kept current from the server's broadcasts. The server never
 * resends the whole state during play, so everything it doesn't say outright (hp, positions,
 * SS gauges, delays) is derived from the events with the same rules the engine uses. A snapshot
 * (on resume) replaces it wholesale.
 *
 * It also keeps the terrain mask (the shared `Terrain`, carved as the events say), so the client
 * can predict its own unit's walk with the engine's `walkUnit`.
 */
import {
  ITEMS, MAPS, MOVE_GAUGE, TIMEOUT_DELAY, VEHICLES, addSs, clamp, terrainFromMap, turnDelay,
  type UnitState, type ItemId, type MapId, type MatchAngleMessage, type MatchEventsMessage, type MatchItemMessage,
  type MatchResult, type MatchSelectShotMessage, type MatchShotMessage, type MatchSnapshot, type MatchWalkMessage,
  type ShotEvent, type ShotSlot, type Terrain, type TurnInfo,
} from '@game/shared';

export class MatchMirror {
  readonly mapId: MapId;
  readonly units: UnitState[];
  readonly terrain: Terrain;
  turn: TurnInfo | null;
  moveLeft: number;
  selectedSlot: ShotSlot;
  itemUsed: ItemId | null;
  result: MatchResult | null;

  constructor(snapshot: MatchSnapshot) {
    const s = structuredClone(snapshot);
    this.mapId = s.mapId;
    this.units = s.units;
    this.turn = s.turn;
    this.moveLeft = s.moveLeft;
    this.selectedSlot = s.selectedSlot;
    this.itemUsed = s.itemUsedThisTurn;
    this.result = s.result;
    this.terrain = terrainFromMap(MAPS[s.mapId]);
    for (const c of s.terrainChanges) this.terrain.apply(c);
  }

  unit(id: string): UnitState | undefined {
    return this.units.find((c) => c.id === id);
  }

  /** The unit whose turn it is. */
  current(): UnitState | undefined {
    return this.turn ? this.unit(this.turn.unitId) : undefined;
  }

  /** hp, deaths, falls, teleports and craters. */
  applyEvents(events: readonly ShotEvent[]): void {
    for (const e of events) this.applyEvent(e);
  }

  /**
   * A new turn was announced. A later turn arriving here (not through a shot) means the previous
   * one ran out or was skipped: that unit gets the timeout delay, unless it died or left.
   */
  onTurn(t: TurnInfo): void {
    const prev = this.turn;
    if (prev && t.turnNumber > prev.turnNumber) {
      const unit = this.unit(prev.unitId);
      if (unit && unit.alive && !unit.forfeited) {
        unit.delay += TIMEOUT_DELAY;
        unit.lastTurnIndex = prev.turnNumber;
      }
      this.resetTurnState();
    }
    this.turn = t;
  }

  /** Applies the shot's events, then the shooter's gauges and delay as the engine does. */
  onShot(msg: MatchShotMessage): void {
    const shooter = this.unit(msg.unitId);
    const turn = this.turn;
    let dealt = 0;
    const taken = new Map<string, number>();
    for (const e of msg.events) {
      if (e.type === 'damage') {
        const unit = this.unit(e.unitId);
        if (unit) {
          const applied = Math.max(0, unit.hp - e.hpAfter);
          taken.set(unit.id, (taken.get(unit.id) ?? 0) + applied);
          if (shooter && unit.team !== shooter.team) dealt += applied;
        }
      }
      this.applyEvent(e);
    }
    if (shooter && turn) {
      shooter.angle = msg.angle;
      if (msg.slot === 'ss') shooter.ss = 0;
      for (const c of this.units) addSs(c, c === shooter ? dealt : 0, taken.get(c.id) ?? 0);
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
    const unit = this.unit(msg.unitId);
    if (!unit) return;
    unit.x = msg.x;
    unit.y = msg.y;
    unit.facing = msg.facing;
    if (this.turn?.unitId === msg.unitId) this.moveLeft = msg.moveLeft;
  }

  onAngle(msg: MatchAngleMessage): void {
    const unit = this.unit(msg.unitId);
    if (unit) unit.angle = msg.deg;
  }

  onSelectShot(msg: MatchSelectShotMessage): void {
    if (this.turn?.unitId === msg.unitId) this.selectedSlot = msg.slot;
  }

  onItem(msg: MatchItemMessage): void {
    const unit = this.unit(msg.unitId);
    if (unit) {
      const i = unit.items.indexOf(msg.item);
      if (i >= 0) unit.items.splice(i, 1);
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

  /** Units still in play: the current one first, then by delay (ties: who waited longer). */
  order(): UnitState[] {
    const currentId = this.turn?.unitId;
    return this.units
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
        const unit = this.unit(e.unitId);
        if (unit) unit.hp = e.hpAfter;
        break;
      }
      case 'fall': {
        const unit = this.unit(e.unitId);
        if (unit && e.toY !== null) unit.y = e.toY;
        break;
      }
      case 'death': {
        const unit = this.unit(e.unitId);
        if (!unit) break;
        unit.alive = false;
        if (e.cause === 'forfeit') unit.forfeited = true;
        break;
      }
      case 'teleport': {
        const unit = this.unit(e.unitId);
        if (unit) {
          unit.x = e.x;
          unit.y = e.y;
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
