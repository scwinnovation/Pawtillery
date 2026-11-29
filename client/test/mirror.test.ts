import { describe, expect, test } from 'vitest';
import {
  MAPS, Match, terrainFromMap, type UnitState, type MatchSnapshot, type Terrain, type ItemId, type MatchConfig, type MatchShotMessage, type ShotEvent, type TurnEnd,
} from '@game/shared';
import { MatchMirror } from '../src/battle/mirror';

const items: ItemId[] = ['catnip-heal', 'double-shot', 'power-claw'];
const config = (seed: number): MatchConfig => ({
  mapId: 'sunny-isles',
  seed,
  mode: 'teamDeathmatch',
  players: [
    { playerId: 'p1', nickname: 'Mochi', team: 'A', vehicle: 'box-tank', look: { coat: 'orange', scarf: 'red' }, items: [...items] },
    { playerId: 'p2', nickname: 'Tofu', team: 'B', vehicle: 'fishbone-catapult', look: { coat: 'grey', scarf: 'blue' }, items: [...items] },
    { playerId: 'p3', nickname: 'Miso', team: 'A', vehicle: 'yarn-launcher', look: { coat: 'cream', scarf: 'green' }, items: [] },
  ],
});

/** The fields the mirror derives; stats and connected are left to snapshots and results. */
const view = (c: UnitState) => ({
  id: c.id, x: c.x, y: c.y, facing: c.facing, angle: c.angle, hp: c.hp, alive: c.alive,
  delay: c.delay, ss: c.ss, items: c.items, lastTurnIndex: c.lastTurnIndex, forfeited: c.forfeited,
});

/** The engine's terrain, rebuilt from a snapshot's change history. */
const engineTerrain = (s: MatchSnapshot): Terrain => {
  const t = terrainFromMap(MAPS[s.mapId]);
  for (const c of s.terrainChanges) t.apply(c);
  return t;
};
const sameCells = (a: Terrain, b: Terrain) => Buffer.from(a.cells.buffer).equals(Buffer.from(b.cells.buffer));

/** Drives the real engine the way the match runner does and feeds the mirror the same messages. */
function harness(seed: number) {
  const match = new Match(config(seed), 1_000_000);
  const mirror = new MatchMirror(match.snapshot());
  let damage = 0;
  const check = () => {
    const s = match.snapshot();
    expect(mirror.units.map(view)).toEqual(s.units.map(view));
    expect(mirror.turn).toEqual(s.turn);
    expect(mirror.result).toEqual(s.result);
    if (s.result) return; // the engine leaves per-turn state as it was once the match is over
    expect(mirror.moveLeft).toBe(s.moveLeft);
    expect(mirror.selectedSlot).toBe(s.selectedSlot);
    expect(mirror.itemUsed).toBe(s.itemUsedThisTurn);
  };
  const count = (events: ShotEvent[]) => { damage += events.filter((e) => e.type === 'damage').length; };
  return {
    match, mirror, check,
    damage: () => damage,
    turn: () => match.snapshot().turn!,
    walk(pid: string, dir: 1 | -1, units: number, at: number) {
      const r = match.walk(pid, dir, units, at);
      if (!r.ok) return null;
      mirror.onWalk({ unitId: pid, x: r.value.x, y: r.value.y, facing: r.value.facing, moveLeft: r.value.moveLeft });
      if (r.value.turnEnd) {
        mirror.onEvents({ events: r.value.turnEnd.events });
        if (r.value.turnEnd.next) mirror.onTurn(r.value.turnEnd.next);
      }
      return r.value;
    },
    angle(pid: string, deg: number, at: number) {
      const r = match.setAngle(pid, deg, at);
      if (r.ok) mirror.onAngle({ unitId: pid, deg: r.value });
    },
    item(pid: string, item: ItemId, at: number) {
      const r = match.useItem(pid, item, at);
      if (r.ok) mirror.onItem({ unitId: pid, item, events: r.value });
      return r.ok;
    },
    select(pid: string, at: number) {
      const r = match.selectShot(pid, 'ss', at);
      if (r.ok) mirror.onSelectShot({ unitId: pid, slot: r.value });
    },
    fire(pid: string, power: number, at: number): TurnEnd {
      const before = match.snapshot();
      const r = match.fire(pid, power, at);
      if (!r.ok) throw new Error(r.error);
      const msg: MatchShotMessage = {
        unitId: pid, slot: before.selectedSlot, angle: before.units.find((c) => c.id === pid)!.angle, power,
        events: r.value.events, durationMs: r.value.durationMs, next: r.value.next, serverNow: at,
      };
      count(msg.events);
      mirror.onShot(msg);
      if (r.value.result) mirror.onEnd(r.value.result);
      return r.value;
    },
    timeout(at: number) {
      const end = match.timeout(at)!;
      if (end.next) mirror.onTurn(end.next);
      if (end.result) mirror.onEnd(end.result);
    },
  };
}

describe('MatchMirror', () => {
  test('starts as a copy of the snapshot', () => {
    const match = new Match(config(1), 0);
    const snap = match.snapshot();
    const mirror = new MatchMirror(snap);
    expect(mirror.units.map(view)).toEqual(snap.units.map(view));
    mirror.units[0]!.hp = 1;
    expect(snap.units[0]!.hp).not.toBe(1);
  });

  test('derives the engine state from the broadcast messages, turn after turn', () => {
    for (const seed of [1, 7, 42]) {
      const h = harness(seed);
      h.check();
      for (let n = 0; n < 48 && !h.match.snapshot().result; n++) {
        const turn = h.turn();
        const pid = turn.unitId;
        const t0 = turn.startsAt;
        const kind = n % 4;
        if (kind === 3) {
          // Ran out of time (or skipped): +900 delay.
          h.timeout(turn.deadline);
        } else {
          h.angle(pid, 38 + (n * 7) % 30, t0 + 200);
          if (kind === 1) h.walk(pid, n % 8 === 1 ? 1 : -1, 9.7, t0 + 900);
          if (kind === 2) {
            h.item(pid, items[(n >> 2) % items.length]!, t0 + 1000);
            h.select(pid, t0 + 1100); // only when charged
          }
          h.fire(pid, 62 + (n * 13) % 30, t0 + 500 + n * 377);
        }
        h.check();
      }
      // The scenario really exercised damage (ss gauges, hp).
      expect(h.damage()).toBeGreaterThan(0);
      // Craters too: the mirror's terrain mask (used to predict walking) carved like the engine's.
      const snap = h.match.snapshot();
      expect(snap.terrainChanges.length).toBeGreaterThan(0);
      expect(sameCells(h.mirror.terrain, engineTerrain(snap))).toBe(true);
    }
  });

  test('a resumed mirror starts from the snapshot terrain, craters included', () => {
    const h = harness(3);
    const t = h.turn();
    h.fire(t.unitId, 70, t.startsAt + 300);
    const snap = h.match.snapshot();
    expect(snap.terrainChanges.length).toBeGreaterThan(0);
    const resumed = new MatchMirror(snap);
    expect(sameCells(resumed.terrain, engineTerrain(snap))).toBe(true);
    expect(sameCells(resumed.terrain, terrainFromMap(MAPS[snap.mapId]))).toBe(false);
  });

  test('a forfeit by the current unit ends its turn without a timeout delay', () => {
    // A seed where a team A unit (which has a teammate, so the match goes on) starts.
    const seed = [1, 2, 3, 4, 5, 6, 7, 8].find((n) => harness(n).turn().unitId !== 'p2')!;
    const h = harness(seed);
    const turn = h.turn();
    const end = h.match.forfeit(turn.unitId, turn.startsAt + 100)!;
    h.mirror.onEvents({ events: end.events });
    expect(end.next).not.toBeNull();
    h.mirror.onTurn(end.next!);
    h.check();
    expect(h.mirror.units.find((c) => c.id === turn.unitId)).toMatchObject({ alive: false, forfeited: true });
  });

  test('order puts the current unit first, then the rest by delay; the dead are left out', () => {
    const h = harness(5);
    const first = h.turn().unitId;
    expect(h.mirror.order()[0]!.id).toBe(first);
    h.mirror.onEvents({ events: [{ t: 0, type: 'death', unitId: 'p3', cause: 'hp' }] });
    const order = h.mirror.order();
    expect(order.map((c) => c.id)).not.toContain('p3');
    const rest = order.slice(1);
    for (let i = 1; i < rest.length; i++) expect(rest[i]!.delay).toBeGreaterThanOrEqual(rest[i - 1]!.delay);
  });
});
