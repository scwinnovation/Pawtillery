import { describe, expect, test } from 'vitest';
import {
  MAPS, MOVE_GAUGE, SS_INTRO_MS, SS_MAX, SUDDEN_DEATH_TURN, START_DELAY_MAX, TIMEOUT_DELAY, TURN_MS,
  Match, createRng, randInt, rollWind, simulateShot, terrainFromMap,
  type UnitState, type MatchConfig, type MatchPlayerConfig,
} from '../src/index';
import { ofType } from './shot-helpers';

const player = (playerId: string, team: 'A' | 'B', over: Partial<MatchPlayerConfig> = {}): MatchPlayerConfig => ({
  playerId, nickname: `cat_${playerId}`, team, vehicle: 'crate-tank',
  look: { coat: 'orange', scarf: 'red' },
  items: ['double-shot', 'herb-heal', 'power-spice', 'teleport'],
  ...over,
});

/** 2-player sunny-isles, seed 1. p1 (A) spawns at x 200, p2 (B) at x 1600. */
const cfg: MatchConfig = {
  mapId: 'sunny-isles', seed: 1, mode: 'teamDeathmatch',
  players: [player('p1', 'A'), player('p2', 'B')],
};

/** 2v2: p1, p3 on A (x 200, 400); p2, p4 on B (x 1600, 1800). */
const cfg4: MatchConfig = {
  ...cfg,
  players: [player('p1', 'A'), player('p2', 'B'), player('p3', 'A'), player('p4', 'B')],
};

/** Test-only path into engine state (to set up geometry or gauges the public API can't reach quickly). */
const liveUnits = (m: Match): UnitState[] => m['units'];
const unit = (m: Match, id: string): UnitState => m.snapshot().units.find((c) => c.id === id)!;
const current = (m: Match): string => m.currentUnit()!.playerId;
const other = (m: Match): string => (current(m) === 'p1' ? 'p2' : 'p1');
const turn = (m: Match) => m.snapshot().turn!;

/** Times out turns until `playerId` is up. */
function skipTo(m: Match, playerId: string, now = 0): void {
  for (let i = 0; i < 10 && current(m) !== playerId; i++) m.timeout(now);
  expect(current(m)).toBe(playerId);
}

describe('Match', () => {
  test('initial snapshot: units on ground, turn 1 to lowest delay, wind in range', () => {
    const m = new Match(cfg, 1000);
    const s = m.snapshot();
    expect(s.mapId).toBe('sunny-isles');
    expect(s.units.map((c) => [c.id, c.playerId, c.team, c.x])).toEqual([
      ['p1', 'p1', 'A', MAPS['sunny-isles'].spawnXs.A[0]],
      ['p2', 'p2', 'B', MAPS['sunny-isles'].spawnXs.B[0]],
    ]);
    for (const c of s.units) {
      // Feet rest on the surface: solid at y, empty just above.
      expect(m.terrain.isSolid(c.x, c.y)).toBe(true);
      expect(m.terrain.isSolid(c.x, c.y - 1)).toBe(false);
      expect(c.y).toBe(m.terrain.surfaceBelow(c.x, 0));
      expect(c).toMatchObject({
        hp: 1000, maxHp: 1000, angle: 45, ss: 0, alive: true, connected: true, forfeited: false,
        lastTurnIndex: 0, stats: { damageDealt: 0, kills: 0, shotsFired: 0 },
        items: ['double-shot', 'herb-heal', 'power-spice', 'teleport'],
      });
      expect(c.delay).toBeGreaterThanOrEqual(0);
      expect(c.delay).toBeLessThanOrEqual(START_DELAY_MAX);
    }
    // Facing toward the map center.
    expect(s.units.map((c) => c.facing)).toEqual([1, -1]);

    // RNG order: start delays in player order, then the turn-1 wind.
    const rng = createRng(1);
    const delays = [randInt(rng, 0, START_DELAY_MAX), randInt(rng, 0, START_DELAY_MAX)];
    expect(s.units.map((c) => c.delay)).toEqual(delays);
    const first = delays[0]! <= delays[1]! ? 'p1' : 'p2';
    expect(s.turn).toEqual({
      unitId: first, wind: rollWind(rng), turnNumber: 1,
      startsAt: 1000, deadline: 1000 + TURN_MS, suddenDeath: false,
    });
    expect(s.turn!.wind.angleDeg).toBeGreaterThanOrEqual(0);
    expect(s.turn!.wind.angleDeg).toBeLessThanOrEqual(359);
    expect(s.turn!.wind.strength).toBeGreaterThanOrEqual(0);
    expect(s.turn!.wind.strength).toBeLessThanOrEqual(12);
    expect(m.currentUnit()!.id).toBe(first);
    expect(s).toMatchObject({
      moveLeft: MOVE_GAUGE, selectedSlot: 's1', itemUsedThisTurn: null, result: null, terrainChanges: [],
    });

    // Deterministic for a seed.
    expect(new Match(cfg, 1000).snapshot()).toEqual(s);
  });

  test('turnMs option sets every deadline', () => {
    const m = new Match(cfg, 1000, { turnMs: 5000 });
    expect(turn(m).deadline).toBe(6000);
    m.timeout(7000);
    expect(turn(m)).toMatchObject({ startsAt: 7000, deadline: 12000 });
  });

  test('snapshot and currentUnit are copies', () => {
    const m = new Match(cfg, 0);
    const s = m.snapshot();
    s.units[0]!.hp = 1;
    s.units[0]!.items.length = 0;
    s.turn!.turnNumber = 99;
    m.currentUnit()!.hp = 2;
    const again = m.snapshot();
    expect(again.units.map((c) => c.hp)).toEqual([1000, 1000]);
    expect(again.units[0]!.items).toHaveLength(4);
    expect(again.turn!.turnNumber).toBe(1);
    // Config items are copied too.
    liveUnits(m)[0]!.items.pop();
    expect(cfg.players[0]!.items).toHaveLength(4);
  });

  test('actions from the wrong player are rejected', () => {
    const m = new Match(cfg, 0);
    const nope = { ok: false, error: 'not-your-turn' };
    for (const p of [other(m), 'stranger']) {
      expect(m.setAngle(p, 30, 100)).toEqual(nope);
      expect(m.selectShot(p, 's2', 100)).toEqual(nope);
      expect(m.useItem(p, 'herb-heal', 100)).toEqual(nope);
      expect(m.walk(p, 1, 10, 100)).toEqual(nope);
      expect(m.fire(p, 50, 100)).toEqual(nope);
    }
    // Nothing changed.
    expect(m.snapshot()).toEqual(new Match(cfg, 0).snapshot());

    // The right player can't act before the turn starts (e.g. during the last shot's animation).
    const early = new Match(cfg, 5000);
    expect(early.setAngle(current(early), 30, 4999)).toEqual(nope);
    expect(early.setAngle(current(early), 30, 5000)).toEqual({ ok: true, value: 30 });
  });

  test('second fire in same turn is rejected', () => {
    const m = new Match(cfg, 0);
    const p = m.currentUnit()!.playerId;
    expect(m.fire(p, 60, 5000).ok).toBe(true);
    expect(m.fire(p, 60, 5001)).toEqual({ ok: false, error: 'not-your-turn' });
  });

  test('fire validates power', () => {
    const m = new Match(cfg, 0);
    const p = current(m);
    for (const power of [-1, 100.5, NaN, Infinity]) {
      expect(m.fire(p, power, 100)).toEqual({ ok: false, error: 'bad-power' });
    }
    expect(m.fire(p, 0, 100).ok).toBe(true);
  });

  test('delay accumulates and decides the next turn', () => {
    const m = new Match(cfg, 0);
    const a = current(m);
    const b = other(m);
    const aDelay = unit(m, a).delay;
    const bDelay = unit(m, b).delay;

    // a walks 10 units, uses power spice (+100) and fires s2 (850) after 5 s (+50).
    expect(m.walk(a, a === 'p1' ? 1 : -1, 10, 1000).ok).toBe(true);
    expect(m.selectShot(a, 's2', 1000)).toEqual({ ok: true, value: 's2' });
    expect(m.useItem(a, 'power-spice', 1000).ok).toBe(true);
    const r1 = m.fire(a, 60, 5000);
    if (!r1.ok) throw new Error(r1.error);
    expect(unit(m, a).delay).toBe(aDelay + 850 + 100 + 10 + 50);
    expect(unit(m, a).lastTurnIndex).toBe(1);
    expect(r1.value.durationMs).toBeGreaterThan(0);
    expect(r1.value.result).toBeNull();
    expect(r1.value.next).toEqual(m.snapshot().turn);
    expect(r1.value.next).toMatchObject({
      unitId: b, turnNumber: 2, suddenDeath: false,
      startsAt: 5000 + r1.value.durationMs, deadline: 5000 + r1.value.durationMs + TURN_MS,
    });
    // Per-turn state reset.
    expect(m.snapshot()).toMatchObject({ moveLeft: MOVE_GAUGE, selectedSlot: 's1', itemUsedThisTurn: null });

    // b takes longer than the turn: secondsUsed is capped at 20 s (+200).
    const t2 = turn(m).startsAt;
    const r2 = m.fire(b, 60, t2 + 30_000);
    if (!r2.ok) throw new Error(r2.error);
    expect(unit(m, b).delay).toBe(bDelay + 700 + 200);
    expect(unit(m, b).lastTurnIndex).toBe(2);
    // Turn 3 goes to whoever now has the lowest delay.
    const s = m.snapshot();
    const lowest = [...s.units].sort((x, y) => x.delay - y.delay || x.lastTurnIndex - y.lastTurnIndex)[0]!;
    expect(s.turn).toMatchObject({ unitId: lowest.id, turnNumber: 3 });
    expect(lowest.id).toBe(unit(m, a).delay < unit(m, b).delay ? a : b);
  });

  test('angle clamps to vehicle range', () => {
    const m = new Match(cfg, 0);
    const p = current(m);
    // crate-tank: 10–80
    expect(m.setAngle(p, 5, 0)).toEqual({ ok: true, value: 10 });
    expect(unit(m, p).angle).toBe(10);
    expect(m.setAngle(p, 120, 0)).toEqual({ ok: true, value: 80 });
    expect(m.setAngle(p, 33.5, 0)).toEqual({ ok: true, value: 33.5 });
    expect(m.setAngle(p, NaN, 0)).toEqual({ ok: false, error: 'bad-angle' });
    expect(unit(m, p).angle).toBe(33.5);

    // Other vehicles clamp to their own range (chili-blaster: 0–60).
    const blaster = new Match({ ...cfg, players: [player('p1', 'A', { vehicle: 'chili-blaster' }), player('p2', 'B')] }, 0);
    expect(unit(blaster, 'p1').angle).toBe(45);
    skipTo(blaster, 'p1');
    expect(blaster.setAngle('p1', 75, 0)).toEqual({ ok: true, value: 60 });
  });

  test('ss requires full gauge and resets after firing', () => {
    const m = new Match(cfg, 0);
    const p = current(m);
    expect(m.selectShot(p, 'ss', 0)).toEqual({ ok: false, error: 'ss-not-ready' });
    liveUnits(m).find((c) => c.id === p)!.ss = SS_MAX - 0.5;
    expect(m.selectShot(p, 'ss', 0)).toEqual({ ok: false, error: 'ss-not-ready' });
    liveUnits(m).find((c) => c.id === p)!.ss = SS_MAX;
    expect(m.selectShot(p, 'ss', 0)).toEqual({ ok: true, value: 'ss' });
    // Double shot is not allowed with the special shot selected.
    expect(m.useItem(p, 'double-shot', 0)).toEqual({ ok: false, error: 'item-not-allowed' });
    const before = unit(m, p).delay;
    const r = m.fire(p, 60, 0);
    if (!r.ok) throw new Error(r.error);
    expect(ofType(r.value.events, 'projectile').map((e) => e.weapon)).toEqual(['mega-melon']);
    expect(unit(m, p).delay).toBe(before + 1100);
    // Emptied first, then this shot's own gauge gain (if any) is added.
    const after = unit(m, p);
    expect(after.ss).toBeCloseTo(Math.min(SS_MAX, after.stats.damageDealt / 10 + (1000 - after.hp) / 15));
    expect(unit(m, p).ss).toBeLessThan(SS_MAX);
  });

  test('ss shots start after the intro', () => {
    const m = new Match(cfg, 0);
    const p = current(m);
    const c = liveUnits(m).find((x) => x.id === p)!;
    c.ss = SS_MAX;
    expect(m.selectShot(p, 'ss', 0)).toEqual({ ok: true, value: 'ss' });
    // The same shot simulated directly, on a copy of the pre-shot state.
    const snap = m.snapshot();
    const direct = simulateShot(
      { terrain: m.terrain.clone(), units: structuredClone(liveUnits(m)), wind: snap.turn!.wind, suddenDeath: snap.turn!.suddenDeath },
      { shooterId: c.id, slot: 'ss', angle: c.angle, power: 60, mods: { double: false, teleport: false, powerSpice: false } },
    );
    const now = 1500;
    const r = m.fire(p, 60, now);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.events.length).toBe(direct.events.length);
    for (const e of r.value.events) expect(e.t).toBeGreaterThanOrEqual(SS_INTRO_MS);
    r.value.events.forEach((e, i) => expect(e.t).toBe(direct.events[i]!.t + SS_INTRO_MS));
    expect(r.value.durationMs).toBe(direct.durationMs + SS_INTRO_MS);
    expect(r.value.next!.startsAt).toBe(now + r.value.durationMs);
  });

  test('s1 shots are not shifted', () => {
    const m = new Match(cfg, 0);
    const r = m.fire(current(m), 60, 0);
    if (!r.ok) throw new Error(r.error);
    expect(ofType(r.value.events, 'projectile')[0]!.t).toBe(0);
  });

  test('selecting ss after double shot is not allowed', () => {
    const m = new Match(cfg, 0);
    const p = current(m);
    liveUnits(m).find((c) => c.id === p)!.ss = SS_MAX;
    expect(m.useItem(p, 'double-shot', 0).ok).toBe(true);
    expect(m.selectShot(p, 'ss', 0)).toEqual({ ok: false, error: 'item-not-allowed' });
    expect(m.snapshot().selectedSlot).toBe('s1');
    const r = m.fire(p, 60, 0);
    if (!r.ok) throw new Error(r.error);
    expect(ofType(r.value.events, 'projectile')).toHaveLength(2);
  });

  test('fire charges ss from damage dealt and taken', () => {
    // Scan powers with fresh (deterministic) matches until turn 1's shot hits the enemy.
    let hit: { m: Match; shooter: string; target: string } | null = null;
    for (let power = 30; power <= 100 && !hit; power += 0.5) {
      const m = new Match(cfg, 0);
      const shooter = current(m);
      const target = other(m);
      const r = m.fire(shooter, power, 0);
      if (!r.ok) throw new Error(r.error);
      if (ofType(r.value.events, 'damage').some((e) => e.unitId === target)) hit = { m, shooter, target };
    }
    expect(hit).not.toBeNull();
    const { m, shooter, target } = hit!;
    const dealt = unit(m, shooter).stats.damageDealt;
    const taken = 1000 - unit(m, target).hp;
    expect(dealt).toBeGreaterThan(0);
    expect(taken).toBe(dealt);
    const selfTaken = 1000 - unit(m, shooter).hp;
    expect(unit(m, shooter).ss).toBeCloseTo(Math.min(SS_MAX, dealt / 10 + selfTaken / 15));
    expect(unit(m, target).ss).toBeCloseTo(Math.min(SS_MAX, taken / 15));
  });

  test('terrainChanges accumulate every shot in order and rebuild the terrain', () => {
    const m = new Match(cfg, 0);
    const r1 = m.fire(current(m), 60, 0);
    if (!r1.ok) throw new Error(r1.error);
    const r2 = m.fire(current(m), 60, turn(m).startsAt);
    if (!r2.ok) throw new Error(r2.error);
    const changes = [...r1.value.events, ...r2.value.events].flatMap((e) => (e.type === 'terrain' ? [e.change] : []));
    expect(changes.length).toBeGreaterThanOrEqual(2);
    expect(m.snapshot().terrainChanges).toEqual(changes);
    // Replaying them onto a fresh map rebuilds the live terrain (cell-by-cell: toEqual on 2.9M cells is slow).
    const pristine = terrainFromMap(MAPS['sunny-isles']);
    const rebuilt = pristine.clone();
    for (const c of m.snapshot().terrainChanges) rebuilt.apply(c);
    const diff = (a: Uint8Array, b: Uint8Array) => a.reduce((n, v, i) => n + (v !== b[i] ? 1 : 0), 0);
    expect(diff(rebuilt.cells, m.terrain.cells)).toBe(0);
    expect(diff(pristine.cells, m.terrain.cells)).toBeGreaterThan(0);
  });

  test('one item per turn; double-shot not allowed in sudden death', () => {
    const m = new Match(cfg, 0);
    const p = current(m);
    expect(m.useItem(p, 'team-heal', 0)).toEqual({ ok: false, error: 'item-unavailable' });
    expect(m.useItem(p, 'power-spice', 0)).toEqual({ ok: true, value: [] });
    expect(m.useItem(p, 'herb-heal', 0)).toEqual({ ok: false, error: 'item-already-used' });
    expect(m.snapshot().itemUsedThisTurn).toBe('power-spice');
    expect(unit(m, p).items).toEqual(['double-shot', 'herb-heal', 'teleport']);
    m.timeout(0);
    // Each entry is a single use.
    skipTo(m, p);
    expect(m.useItem(p, 'power-spice', 0)).toEqual({ ok: false, error: 'item-unavailable' });

    // Sudden death: every shot already fires twice.
    while (turn(m).turnNumber < SUDDEN_DEATH_TURN) m.timeout(0);
    const q = current(m);
    expect(turn(m).suddenDeath).toBe(true);
    expect(m.useItem(q, 'double-shot', 0)).toEqual({ ok: false, error: 'item-not-allowed' });
    expect(unit(m, q).items).toContain('double-shot');
    expect(m.snapshot().itemUsedThisTurn).toBeNull();
    // Another item is still fine.
    expect(m.useItem(q, 'teleport', 0).ok).toBe(true);
  });

  test('heals apply immediately, capped at maxHp', () => {
    const m = new Match(cfg4, 0);
    const p = current(m);
    const me = liveUnits(m).find((c) => c.id === p)!;
    me.hp = 500;
    expect(m.useItem(p, 'herb-heal', 0)).toEqual({
      ok: true, value: [{ t: 0, type: 'heal', unitId: p, amount: 300, hpAfter: 800 }],
    });
    expect(unit(m, p).hp).toBe(800);
    m.timeout(0);

    // Team heal: every alive teammate including self, capped at maxHp; enemies untouched.
    const teamCfg: MatchConfig = {
      ...cfg4,
      players: cfg4.players.map((pl) => ({ ...pl, items: ['team-heal', 'herb-heal'] })),
    };
    const t = new Match(teamCfg, 0);
    const healer = t.currentUnit()!;
    const live = liveUnits(t);
    const mates = live.filter((c) => c.team === healer.team);
    const enemy = live.find((c) => c.team !== healer.team)!;
    const mate = mates.find((c) => c.id !== healer.id)!;
    live.find((c) => c.id === healer.id)!.hp = 900;
    mate.hp = 400;
    enemy.hp = 400;
    const r = t.useItem(healer.playerId, 'team-heal', 0);
    expect(r).toEqual({
      ok: true,
      value: mates.map((c) => ({
        t: 0, type: 'heal', unitId: c.id,
        amount: c.id === healer.id ? 100 : 150, hpAfter: c.id === healer.id ? 1000 : 550,
      })),
    });
    expect(unit(t, enemy.id).hp).toBe(400);
    expect(t.snapshot().itemUsedThisTurn).toBe('team-heal');
  });

  test('items set this turn\'s mods and add their delay', () => {
    const m = new Match(cfg, 0);
    const p = current(m);
    const before = unit(m, p).delay;
    expect(m.useItem(p, 'double-shot', 0).ok).toBe(true);
    const r = m.fire(p, 60, 0);
    if (!r.ok) throw new Error(r.error);
    expect(ofType(r.value.events, 'projectile')).toHaveLength(2);
    expect(unit(m, p).delay).toBe(before + 700 + 300);

    const t = new Match(cfg, 0);
    const q = current(t);
    expect(t.useItem(q, 'teleport', 0).ok).toBe(true);
    const rt = t.fire(q, 60, 0);
    if (!rt.ok) throw new Error(rt.error);
    expect(ofType(rt.value.events, 'teleport').map((e) => e.unitId)).toEqual([q]);
    expect(ofType(rt.value.events, 'explosion')).toHaveLength(0);
  });

  test('timeout adds 900 and passes turn', () => {
    const m = new Match(cfg, 0);
    const p = current(m);
    const q = other(m);
    const before = unit(m, p).delay;
    expect(m.walk(p, p === 'p1' ? 1 : -1, 30, 0).ok).toBe(true);
    expect(m.useItem(p, 'power-spice', 0).ok).toBe(true);
    const end = m.timeout(20_000);
    expect(unit(m, p).delay).toBe(before + TIMEOUT_DELAY);
    expect(unit(m, p).lastTurnIndex).toBe(1);
    expect(end).toEqual({ events: [], durationMs: 0, next: m.snapshot().turn, result: null });
    expect(end!.next).toMatchObject({ unitId: q, turnNumber: 2, startsAt: 20_000, deadline: 20_000 + TURN_MS });
    expect(m.snapshot()).toMatchObject({ moveLeft: MOVE_GAUGE, selectedSlot: 's1', itemUsedThisTurn: null });
    // A new wind is rolled from the match RNG every turn.
    const rng = createRng(1);
    randInt(rng, 0, START_DELAY_MAX);
    randInt(rng, 0, START_DELAY_MAX);
    rollWind(rng);
    expect(end!.next!.wind).toEqual(rollWind(rng));
  });

  test('timeout before the turn starts is a no-op; from startsAt it works even before the deadline', () => {
    const m = new Match(cfg, 0);
    const r = m.fire(current(m), 60, 0);
    if (!r.ok) throw new Error(r.error);
    const next = r.value.next!;
    expect(next.startsAt).toBeGreaterThan(0);
    const before = m.snapshot();
    // A stale timer firing during the shot animation.
    expect(m.timeout(next.startsAt - 1)).toBeNull();
    expect(m.snapshot()).toEqual(before);
    // At startsAt (well before the deadline) the turn can be skipped.
    const end = m.timeout(next.startsAt);
    expect(end).toMatchObject({ events: [], durationMs: 0, result: null });
    expect(end!.next).toMatchObject({ turnNumber: next.turnNumber + 1, startsAt: next.startsAt });
    expect(unit(m, next.unitId).delay).toBe(before.units.find((c) => c.id === next.unitId)!.delay + TIMEOUT_DELAY);
  });

  test('TurnEnd events are copies: mutating them does not touch the terrain history', () => {
    const m = new Match(cfg4, 0);
    const r = m.fire(current(m), 60, 0);
    if (!r.ok) throw new Error(r.error);
    const terrainEvents = r.value.events.filter((e) => e.type === 'terrain');
    expect(terrainEvents.length).toBeGreaterThan(0);
    const history = m.snapshot().terrainChanges;
    for (const e of terrainEvents) Object.assign(e.change, { x: -999 });
    expect(m.snapshot().terrainChanges).toEqual(history);

    // Off-turn forfeit that ends the match returns its own copy too.
    const solo = new Match(cfg, 0);
    const end = solo.forfeit(other(solo), 0)!;
    end.events.push({ t: 0, type: 'death', unitId: 'x', cause: 'void' });
    end.result!.players.length = 0;
    expect(solo.snapshot().result!.players).toHaveLength(2);
  });

  test('walk deducts the move gauge and can only turn when it is empty', () => {
    const m = new Match(cfg, 0);
    skipTo(m, 'p1');
    const x0 = unit(m, 'p1').x;
    const r = m.walk('p1', 1, 50, 0);
    expect(r).toEqual({ ok: true, value: { x: x0 + 50, y: unit(m, 'p1').y, facing: 1, moveLeft: MOVE_GAUGE - 50 } });
    // Asking for more than is left walks only what is left.
    const r2 = m.walk('p1', 1, 500, 0);
    expect(r2.ok && r2.value).toMatchObject({ x: x0 + MOVE_GAUGE, moveLeft: 0 });
    expect(m.walk('p1', -1, 1, 0)).toEqual({ ok: false, error: 'no-move-left' });
    // Turning in place is always allowed.
    const r3 = m.walk('p1', -1, 0, 0);
    expect(r3.ok && r3.value).toMatchObject({ x: x0 + MOVE_GAUGE, facing: -1, moveLeft: 0 });
    expect(unit(m, 'p1').facing).toBe(-1);
  });

  test('walking into the void kills and passes the turn', () => {
    // p1 spawns at x 200; the left island's edge is x 100, so a full gauge walking left
    // carries it off the edge. 2v2 so the match goes on.
    const m = new Match(cfg4, 0);
    skipTo(m, 'p1');
    const turnNumber = turn(m).turnNumber;
    const r = m.walk('p1', -1, MOVE_GAUGE, 3000);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.facing).toBe(-1);
    expect(r.value.x).toBeLessThan(100);
    expect(r.value.y).toBeGreaterThan(m.terrain.height);
    expect(r.value.turnEnd).toEqual({
      events: [{ t: 0, type: 'death', unitId: 'p1', cause: 'void' }],
      durationMs: 800,
      next: m.snapshot().turn,
      result: null,
    });
    expect(r.value.turnEnd!.next).toMatchObject({ turnNumber: turnNumber + 1, startsAt: 3800, deadline: 3800 + TURN_MS });
    expect(r.value.turnEnd!.next!.unitId).not.toBe('p1');
    expect(unit(m, 'p1').alive).toBe(false);

    // With one unit per team, the fall ends the match.
    const solo = new Match(cfg, 0);
    skipTo(solo, 'p1');
    const rs = solo.walk('p1', -1, MOVE_GAUGE, 3000);
    if (!rs.ok) throw new Error(rs.error);
    expect(rs.value.turnEnd).toMatchObject({ next: null, result: { winner: 'B' } });
    expect(solo.snapshot().turn).toBeNull();
  });

  test('forfeit of last enemy ends match with winner', () => {
    const m = new Match(cfg, 0);
    const p = current(m);
    const q = other(m);
    const pTeam = unit(m, p).team;
    expect(m.fire(p, 60, 0).ok).toBe(true);
    const turns = turn(m).turnNumber;
    // p forfeits during q's turn.
    const end = m.forfeit(p, 100);
    expect(end).toEqual({
      events: [{ t: 0, type: 'death', unitId: p, cause: 'forfeit' }],
      durationMs: 0,
      next: null,
      result: {
        winner: pTeam === 'A' ? 'B' : 'A',
        turns,
        players: cfg.players.map((pl) => ({
          playerId: pl.playerId, nickname: pl.nickname, team: pl.team,
          damageDealt: unit(m, pl.playerId).stats.damageDealt,
          kills: unit(m, pl.playerId).stats.kills,
          shotsFired: pl.playerId === p ? 1 : 0,
        })),
      },
    });
    const s = m.snapshot();
    expect(s.turn).toBeNull();
    expect(m.currentUnit()).toBeNull();
    expect(s.result).toEqual(end!.result);
    expect(unit(m, p)).toMatchObject({ alive: false, forfeited: true });

    // Everything is over now.
    const over = { ok: false, error: 'match-over' };
    expect(m.setAngle(q, 30, 200)).toEqual(over);
    expect(m.selectShot(q, 's2', 200)).toEqual(over);
    expect(m.useItem(q, 'herb-heal', 200)).toEqual(over);
    expect(m.walk(q, 1, 1, 200)).toEqual(over);
    expect(m.fire(q, 50, 200)).toEqual(over);
    expect(m.forfeit(q, 200)).toBeNull();
    expect(m.timeout(200)).toEqual({ events: [], durationMs: 0, next: null, result: s.result });
    expect(m.snapshot()).toEqual(s);
  });

  test('forfeit on own turn passes the turn; otherwise only ends the match', () => {
    const m = new Match(cfg4, 0);
    const p = current(m);
    const end = m.forfeit(p, 4000);
    expect(end).toEqual({
      events: [{ t: 0, type: 'death', unitId: p, cause: 'forfeit' }],
      durationMs: 0, next: m.snapshot().turn, result: null,
    });
    expect(end!.next).toMatchObject({ turnNumber: 2, startsAt: 4000, deadline: 4000 + TURN_MS });
    expect(end!.next!.unitId).not.toBe(p);

    // Someone else's turn, match goes on: no TurnEnd, the turn is unchanged.
    const cur = m.currentUnit()!;
    const ids = cfg4.players.map((pl) => pl.playerId);
    const curMate = ids.find((id) => id !== cur.id && unit(m, id).team === cur.team)!;
    const before = m.snapshot().turn;
    expect(m.forfeit(curMate, 5000)).toBeNull();
    expect(m.snapshot().turn).toEqual(before);
    expect(unit(m, curMate)).toMatchObject({ alive: false, forfeited: true });
    // Forfeiting twice does nothing.
    expect(m.forfeit(curMate, 5500)).toBeNull();

    // The last enemy of the current unit leaves during its turn: match over.
    const lastEnemy = ids.find((id) => unit(m, id).team !== cur.team && unit(m, id).alive)!;
    const end2 = m.forfeit(lastEnemy, 6000);
    expect(end2).toMatchObject({
      events: [{ t: 0, type: 'death', unitId: lastEnemy, cause: 'forfeit' }],
      next: null, result: { winner: cur.team, turns: 2 },
    });
  });

  test('sudden death starts at turn 40', () => {
    const m = new Match(cfg, 0);
    for (let n = 1; n < SUDDEN_DEATH_TURN; n++) {
      expect(turn(m)).toMatchObject({ turnNumber: n, suddenDeath: false });
      m.timeout(n * 1000);
    }
    expect(turn(m)).toMatchObject({ turnNumber: SUDDEN_DEATH_TURN, suddenDeath: true });
    // Every shot fires twice.
    const r = m.fire(current(m), 60, turn(m).startsAt);
    if (!r.ok) throw new Error(r.error);
    expect(ofType(r.value.events, 'projectile')).toHaveLength(2);
    if (r.value.next) expect(r.value.next.suddenDeath).toBe(true);
  });

  test('setConnected flips the flag only', () => {
    const m = new Match(cfg, 0);
    const t = m.snapshot().turn;
    m.setConnected('p2', false);
    expect(unit(m, 'p2').connected).toBe(false);
    expect(m.snapshot().turn).toEqual(t);
    m.setConnected('p2', true);
    expect(unit(m, 'p2').connected).toBe(true);
  });
});
