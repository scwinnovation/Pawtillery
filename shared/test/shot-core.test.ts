import { test, expect } from 'vitest';
import { MAT } from '../src/terrain';
import { WEAPONS } from '../src/weapons';
import { SIM_DT, MAX_SIM_SECONDS } from '../src/physics';
import { type UnitState, UNIT_COLLISION_HEIGHT, unitCollisionBox, unitHitbox, settleUnit } from '../src/unit';
import { SETTLE_TAIL_MS, Sim, explode, findContact, runSim, simulateShot } from '../src/shot';
import { GROUND, SLAB, input, makeUnit, makeCtx, ofType, scanPower } from './shot-helpers';

test('unit hitbox is 60 × 50 with feet at bottom center; settleUnit drops to the surface', () => {
  const c = makeUnit('a', 'A', 300);
  c.y = 500;
  expect(unitHitbox(c)).toEqual({ x0: 270, y0: 450, x1: 330, y1: 500 });
  const t = SLAB.clone();
  expect(settleUnit(c, t)).toEqual({ fromY: 500, toY: GROUND });
  expect(c.y).toBe(GROUND);
  // Already standing: no change.
  expect(settleUnit(c, t)).toEqual({ fromY: GROUND, toY: GROUND });
  // Nothing below: void, y left alone for the caller.
  const off = makeUnit('o', 'A', -100);
  off.y = 500;
  expect(settleUnit(off, t)).toEqual({ fromY: 500, toY: null });
  expect(off.y).toBe(500);
});

test('projectiles collide with the taller collision box, so shells hit the head', () => {
  const c = makeUnit('b', 'B', 1000);
  const ctx = makeCtx([makeUnit('a', 'A', 200), c]); // settles both onto the ground
  expect(c.y).toBe(GROUND);
  expect(UNIT_COLLISION_HEIGHT).toBe(105);
  expect(unitCollisionBox(c)).toEqual({ x0: 970, y0: GROUND - 105, x1: 1030, y1: GROUND });
  // Hull hitbox unchanged (walking, settling and the damage centre use it).
  expect(unitHitbox(c)).toEqual({ x0: 970, y0: GROUND - 50, x1: 1030, y1: GROUND });

  // A flat shot at head height (above the 50-tall hull, inside the 105-tall box) hits the unit.
  const sim = new Sim(ctx, ctx.units[0]!, false);
  const head = findContact(sim, { x: 900, y: GROUND - 80 }, { x: 1100, y: GROUND - 80 });
  expect(head).toMatchObject({ kind: 'unit', unitId: 'b', at: { x: 970, y: GROUND - 80 } });
  // Just over the box it flies past.
  expect(findContact(sim, { x: 900, y: GROUND - 106 }, { x: 1100, y: GROUND - 106 })).toBeNull();
});

test('cannonball direct hit deals 300 and carves a crater', () => {
  const build = () => makeCtx([makeUnit('a', 'A', 600), makeUnit('b', 'B', 1200)]);
  const { ctx, out } = scanPower(build, {}, {}, (ev) =>
    ofType(ev, 'damage').some((d) => d.unitId === 'b' && d.direct));
  const [a, b] = ctx.units as [UnitState, UnitState];

  const dmg = ofType(out.events, 'damage');
  expect(dmg).toContainEqual(expect.objectContaining({ unitId: 'b', amount: 300, hpAfter: 700, direct: true }));
  expect(dmg.filter((d) => d.unitId === 'a')).toEqual([]);
  expect(b.hp).toBe(700);
  expect(out.terrainChanges).toHaveLength(1);
  expect(out.terrainChanges[0]).toMatchObject({ kind: 'circle', r: WEAPONS.cannonball.craterRadius });
  expect(ofType(out.events, 'terrain')).toHaveLength(1);
  expect(out.dealtToEnemies).toBe(300);
  expect(out.takenByUnit).toEqual({ b: 300 });
  expect(a.stats).toEqual({ damageDealt: 300, kills: 0, shotsFired: 1 });
  expect(a.angle).toBe(45);

  // Event order inside the explosion, and projectile path shape.
  const types = out.events.map((e) => e.type);
  expect(types.slice(0, 4)).toEqual(['projectile', 'explosion', 'terrain', 'damage']);
  const proj = ofType(out.events, 'projectile')[0]!;
  expect(proj).toMatchObject({ t: 0, id: 0, weapon: 'cannonball' });
  const ex = ofType(out.events, 'explosion')[0]!;
  expect(proj.path.at(-1)).toEqual([ex.x, ex.y]);
  for (const [x, y] of proj.path) { expect(Number.isInteger(x)).toBe(true); expect(Number.isInteger(y)).toBe(true); }
  // Sampled every 2nd step: the explosion happens at roughly 2 × (path length − 1) steps.
  const steps = ex.t / (1000 * SIM_DT);
  expect(proj.path.length).toBe(Math.floor(Math.round(steps) / 2) + 1 + (Math.round(steps) % 2));
  expect(out.durationMs).toBe(ex.t + SETTLE_TAIL_MS);
  // Events are sorted by t.
  for (let i = 1; i < out.events.length; i++) expect(out.events[i]!.t).toBeGreaterThanOrEqual(out.events[i - 1]!.t);
});

test('splash damage falls off linearly', () => {
  const ctx = makeCtx([makeUnit('a', 'A', 300), makeUnit('b', 'B', 1200), makeUnit('c', 'B', 1500)]);
  const [a, b, c] = ctx.units as [UnitState, UnitState, UnitState];
  const sim = new Sim(ctx, a, false);
  // 20 units right of b's hitbox center (1200, 775); blast radius 40 → half damage.
  explode(sim, 1220, GROUND - 25, WEAPONS.cannonball);
  expect(ofType(sim.events, 'damage')).toEqual([{ t: 0, type: 'damage', unitId: 'b', amount: 125, hpAfter: 875, direct: false }]);
  expect(b.hp).toBe(875);

  // Exactly at / beyond the radius: nothing, and no 0-damage events.
  explode(sim, 1540, GROUND - 25, WEAPONS.cannonball);
  explode(sim, 1500, GROUND - 25 - 41, WEAPONS.cannonball);
  expect(ofType(sim.events, 'damage')).toHaveLength(1);
  expect(c.hp).toBe(1000);

  // explosion → terrain order per explode, crater recorded each time.
  expect(sim.events.slice(0, 3).map((e) => e.type)).toEqual(['explosion', 'terrain', 'damage']);
  expect(sim.terrainChanges).toHaveLength(3);
  expect(sim.dealtToEnemies).toBe(125);
});

test('power claw multiplies by 1.25', () => {
  const ctx = makeCtx([makeUnit('a', 'A', 300), makeUnit('b', 'B', 1200), makeUnit('c', 'B', 1800)]);
  const [a, b, c] = ctx.units as [UnitState, UnitState, UnitState];
  const sim = new Sim(ctx, a, true);
  explode(sim, 1220, GROUND - 25, WEAPONS.cannonball); // 125 × 1.25 = 156.25 → 156
  explode(sim, 1800, GROUND - 25, WEAPONS.cannonball, { directUnitId: 'c' }); // 250 × 1.2 × 1.25
  const dmg = ofType(sim.events, 'damage');
  expect(dmg.map((d) => [d.unitId, d.amount, d.direct])).toEqual([['b', 156, false], ['c', 375, true]]);
  expect(b.hp).toBe(844);
  expect(c.hp).toBe(625);

  // End to end through simulateShot: the scanned direct hit becomes 375.
  const build = () => makeCtx([makeUnit('a', 'A', 600), makeUnit('b', 'B', 1200)]);
  const { out } = scanPower(build, {}, { powerClaw: true }, (ev) =>
    ofType(ev, 'damage').some((d) => d.unitId === 'b' && d.direct));
  expect(ofType(out.events, 'damage')).toContainEqual(expect.objectContaining({ unitId: 'b', amount: 375, direct: true }));
});

test('friendly fire damages teammates but does not add to damageDealt', () => {
  const ctx = makeCtx([
    makeUnit('a', 'A', 300), makeUnit('a2', 'A', 900, { hp: 100 }), makeUnit('b', 'B', 1500, { hp: 100 }),
  ]);
  const [a, a2, b] = ctx.units as [UnitState, UnitState, UnitState];
  const sim = new Sim(ctx, a, false);

  explode(sim, 900, GROUND - 25, WEAPONS.cannonball, { directUnitId: 'a2' });
  expect(ofType(sim.events, 'damage')).toEqual([{ t: 0, type: 'damage', unitId: 'a2', amount: 300, hpAfter: 0, direct: true }]);
  expect(a2.alive).toBe(false);
  expect(ofType(sim.events, 'death')).toEqual([{ t: 0, type: 'death', unitId: 'a2', cause: 'hp' }]);
  expect(a.stats.damageDealt).toBe(0);
  expect(a.stats.kills).toBe(0);
  expect(sim.dealtToEnemies).toBe(0);
  // Applied damage (Ruling 6): only the 100 hp a2 had.
  expect(sim.takenByUnit).toEqual({ a2: 100 });

  // Dead units are ignored from then on.
  explode(sim, 900, GROUND - 25, WEAPONS.cannonball);
  expect(ofType(sim.events, 'damage')).toHaveLength(1);

  // Enemy: raw amount in the event, applied amount in stats, +1 kill.
  explode(sim, 1500, GROUND - 25, WEAPONS.cannonball, { directUnitId: 'b' });
  expect(ofType(sim.events, 'damage')[1]).toMatchObject({ unitId: 'b', amount: 300, hpAfter: 0 });
  expect(b.alive).toBe(false);
  expect(a.stats.damageDealt).toBe(100);
  expect(a.stats.kills).toBe(1);
  expect(sim.dealtToEnemies).toBe(100);
  expect(sim.takenByUnit).toEqual({ a2: 100, b: 100 });

  // Self damage counts as taken, not dealt.
  explode(sim, 300, GROUND - 25, WEAPONS.cannonball);
  expect(sim.takenByUnit.a).toBe(250);
  expect(a.stats.damageDealt).toBe(100);
});

test('crater under a unit makes it fall; over void it dies', () => {
  const ctx = makeCtx([makeUnit('a', 'A', 300), makeUnit('b', 'B', 1200)]);
  const [a, b] = ctx.units as [UnitState, UnitState];
  const sim = new Sim(ctx, a, false);
  explode(sim, 1200, GROUND + 10, WEAPONS.cannonball);
  const fall = ofType(sim.events, 'fall');
  expect(fall).toHaveLength(1); // a did not move, so no event for it
  expect(fall[0]).toMatchObject({ unitId: 'b', fromY: GROUND });
  expect(fall[0]!.toY).toBeGreaterThan(GROUND);
  expect(b.y).toBe(fall[0]!.toY);
  expect(ctx.terrain.isSolid(1200, b.y)).toBe(true);
  expect(ctx.terrain.isSolid(1200, b.y - 1)).toBe(false);
  // explosion → terrain → damage → fall
  expect(sim.events.map((e) => e.type)).toEqual(['explosion', 'terrain', 'damage', 'fall']);

  // A thin 20-unit floor over a shaft to the void.
  const t = SLAB.clone();
  t.fillPolygon([[1150, 820], [1250, 820], [1250, 1100], [1150, 1100]], MAT.Empty);
  const ctx2 = makeCtx([makeUnit('a', 'A', 300), makeUnit('b', 'B', 1200)], t);
  const [a2, b2] = ctx2.units as [UnitState, UnitState];
  const sim2 = new Sim(ctx2, a2, false);
  explode(sim2, 1200, GROUND + 10, WEAPONS.cannonball);
  expect(b2.alive).toBe(false);
  expect(b2.hp).toBeGreaterThan(0);
  expect(ofType(sim2.events, 'fall')).toEqual([{ t: 0, type: 'fall', unitId: 'b', fromY: GROUND, toY: null }]);
  expect(ofType(sim2.events, 'death')).toEqual([{ t: 0, type: 'death', unitId: 'b', cause: 'void' }]);
  expect(sim2.events.map((e) => e.type).slice(-2)).toEqual(['fall', 'death']);
  expect(a2.stats.kills).toBe(1); // void kill of an enemy is credited
});

test('simulation terminates for shots that leave the world or hang', () => {
  const ctx = makeCtx([makeUnit('a', 'A', 600), makeUnit('b', 'B', 2000)]);
  ctx.wind = { angleDeg: 90, strength: 12 };
  const out = simulateShot(ctx, input({ angle: 89, power: 100 }));
  expect(out.durationMs).toBeLessThanOrEqual(20_000 + SETTLE_TAIL_MS);
  expect(out.durationMs).toBeGreaterThan(SETTLE_TAIL_MS);

  // Fired left off the edge of the map: no explosion, but the flight still counts toward duration.
  const ctx2 = makeCtx([makeUnit('a', 'A', 100, { facing: -1 }), makeUnit('b', 'B', 2000)]);
  const out2 = simulateShot(ctx2, input({ angle: 30, power: 100 }));
  expect(out2.events.map((e) => e.type)).toEqual(['projectile']);
  expect(out2.terrainChanges).toEqual([]);
  const path = ofType(out2.events, 'projectile')[0]!.path;
  expect(path.at(-1)![0]).toBeLessThan(-200);
  const flightMs = (path.length - 1) * 2 * 1000 * SIM_DT;
  expect(out2.durationMs).toBeGreaterThanOrEqual(Math.round(flightMs - 1000 * SIM_DT) + 600);
  expect(out2.durationMs).toBeLessThanOrEqual(Math.round(flightMs) + SETTLE_TAIL_MS);
  expect(ctx2.units[0]!.stats.shotsFired).toBe(1);
});

test('double mod fires twice, second starts after first; suddenDeath behaves the same', () => {
  const build = () => makeCtx([makeUnit('a', 'A', 600), makeUnit('b', 'B', 2000)]);
  const single = simulateShot(build(), input());
  const firstEnd = single.durationMs - SETTLE_TAIL_MS;

  for (const mode of ['mod', 'suddenDeath'] as const) {
    const ctx = build();
    ctx.suddenDeath = mode === 'suddenDeath';
    const out = simulateShot(ctx, input({}, { double: mode === 'mod' }));
    const projs = ofType(out.events, 'projectile');
    const explosions = ofType(out.events, 'explosion');
    expect(projs.map((p) => p.t)).toEqual([0, firstEnd + 500]);
    expect(projs.map((p) => p.id)).toEqual([0, 1]);
    expect(explosions).toHaveLength(2);
    expect(explosions[0]!.t).toBeLessThan(projs[1]!.t);
    expect(out.terrainChanges).toHaveLength(2);
    expect(ctx.units[0]!.stats.shotsFired).toBe(1);
    // The second shell starts from the same barrel (shooter did not move) and lands in the first crater.
    expect(projs[1]!.path[0]).toEqual(projs[0]!.path[0]);
    expect(explosions[1]!.y).toBeGreaterThan(explosions[0]!.y);
  }

  // A shooter that dies during the first run does not fire again: a near-vertical shot on itself.
  const ctx = makeCtx([makeUnit('a', 'A', 600, { hp: 1 }), makeUnit('b', 'B', 2000)]);
  const out = simulateShot(ctx, input({ angle: 89, power: 30 }, { double: true }));
  expect(ofType(out.events, 'projectile')).toHaveLength(1);
  expect(ofType(out.events, 'damage')).toContainEqual(expect.objectContaining({ unitId: 'a', direct: true, hpAfter: 0 }));
  expect(ofType(out.events, 'death')).toEqual([expect.objectContaining({ unitId: 'a', cause: 'hp' })]);
  expect(ctx.units[0]!.stats.kills).toBe(0); // no credit for a self kill
});

test('teleport moves shooter to first impact instead of exploding', () => {
  const ctx = makeCtx([makeUnit('a', 'A', 600), makeUnit('b', 'B', 2000)]);
  const [a, b] = ctx.units as [UnitState, UnitState];
  const out = simulateShot(ctx, input({}, { teleport: true }));
  expect(ofType(out.events, 'explosion')).toEqual([]);
  expect(out.terrainChanges).toEqual([]);
  const tp = ofType(out.events, 'teleport');
  expect(tp).toHaveLength(1);
  const landing = ofType(out.events, 'projectile')[0]!.path.at(-1)!;
  expect(tp[0]).toMatchObject({ unitId: 'a', x: landing[0], y: GROUND });
  expect(a.x).toBe(landing[0]);
  expect(a.x).toBeGreaterThan(1000);
  expect(a.y).toBe(GROUND);
  expect(b.hp).toBe(1000);
  expect(out.durationMs).toBe(tp[0]!.t + SETTLE_TAIL_MS);

  // Multi shot: only the first projectile teleports, the other does nothing.
  const ctx2 = makeCtx([makeUnit('a', 'A', 600), makeUnit('b', 'B', 2000)]);
  const out2 = simulateShot(ctx2, input({ slot: 's2' }, { teleport: true }));
  expect(ofType(out2.events, 'projectile')).toHaveLength(2);
  expect(ofType(out2.events, 'teleport')).toHaveLength(1);
  expect(ofType(out2.events, 'explosion')).toEqual([]);
  expect(out2.terrainChanges).toEqual([]);

  // Leaving the world: nothing happens.
  const ctx3 = makeCtx([makeUnit('a', 'A', 100, { facing: -1 }), makeUnit('b', 'B', 2000)]);
  const out3 = simulateShot(ctx3, input({ angle: 30, power: 100 }, { teleport: true }));
  expect(out3.events.map((e) => e.type)).toEqual(['projectile']);
  expect(ctx3.units[0]!.x).toBe(100);

  // Landing on a unit that overhangs a chasm puts the shooter over the void: it dies.
  const gap = () => {
    const t = SLAB.clone();
    t.fillPolygon([[1000, GROUND], [1100, GROUND], [1100, 1100], [1000, 1100]], MAT.Empty);
    return makeCtx([makeUnit('a', 'A', 600), makeUnit('b', 'B', 1110)], t);
  };
  const { ctx: ctx4, out: out4 } = scanPower(gap, { angle: 10 }, { teleport: true }, (ev) =>
    ofType(ev, 'death').length > 0);
  const tp4 = ofType(out4.events, 'teleport')[0]!;
  expect(tp4.x).toBeGreaterThanOrEqual(1000);
  expect(tp4.x).toBeLessThan(1100);
  expect(out4.events.map((e) => e.type).slice(-2)).toEqual(['teleport', 'death']);
  expect(ofType(out4.events, 'death')).toEqual([expect.objectContaining({ unitId: 'a', cause: 'void' })]);
  expect(ctx4.units[0]!.alive).toBe(false);
  expect(ctx4.units[1]!.hp).toBe(1000);
});

test('multi spawns count projectiles with even spread and interval delays', () => {
  // twin-balls: 2 balls, spread 4°, no delay → both at t 0 with different launch directions.
  const ctx = makeCtx([makeUnit('a', 'A', 600), makeUnit('b', 'B', 2000)]);
  const out = simulateShot(ctx, input({ slot: 's2' }));
  const projs = ofType(out.events, 'projectile');
  expect(projs.map((p) => [p.t, p.weapon])).toEqual([[0, 'twin-balls'], [0, 'twin-balls']]);
  expect(projs[0]!.path[0]).toEqual(projs[1]!.path[0]);
  // The ±2° spread sends them to different spots.
  const ends = projs.map((p) => p.path.at(-1)![0]);
  expect(ends[0]).not.toBe(ends[1]);
  expect(ofType(out.events, 'explosion')).toHaveLength(2);

  // double-dot: 2 dots 300 ms apart, same direction.
  const ctx2 = makeCtx([makeUnit('a', 'A', 600, { vehicle: 'laser-pointer' }), makeUnit('b', 'B', 2000)]);
  const out2 = simulateShot(ctx2, input({ slot: 's2', angle: 20, power: 60 }));
  const dots = ofType(out2.events, 'projectile');
  expect(dots.map((p) => [p.t, p.weapon])).toEqual([[0, 'double-dot'], [300, 'double-dot']]);
  expect(dots[1]!.path[1]).toEqual(dots[0]!.path[1]);
});

// --- Behavior seam (internal API for Task 7) ---

test('seam: a custom mover replaces ballistic flight and can hand back to it', () => {
  const ctx = makeCtx([makeUnit('a', 'A', 300), makeUnit('b', 'B', 2000)]);
  const sim = new Sim(ctx, ctx.units[0]!, false);
  const proj = sim.spawn(WEAPONS.cannonball, { x: 1000, y: 500 }, { x: 0, y: 0 });
  let calls = 0;
  proj.move = (_sim, p) => {
    calls++;
    p.pos.x += 5; // no gravity, no stepBody
    if (calls === 10) p.move = undefined;
  };
  runSim(sim);
  expect(calls).toBe(10);
  expect(proj.event.path.slice(0, 6)).toEqual([[1000, 500], [1010, 500], [1020, 500], [1030, 500], [1040, 500], [1050, 500]]);
  // Back to ballistic: falls from rest straight onto the slab and explodes there.
  expect(ofType(sim.events, 'explosion')).toEqual([expect.objectContaining({ x: 1050, y: GROUND })]);
  expect(proj.done).toBe(true);
});

test('seam: a mover can pass through terrain and units with findContact options', () => {
  const ctx = makeCtx([makeUnit('a', 'A', 300), makeUnit('b', 'B', 1200)]);
  const sim = new Sim(ctx, ctx.units[0]!, false);
  const proj = sim.spawn(WEAPONS.cannonball, { x: 1200, y: 700 }, { x: 0, y: 0 });
  const passed: string[] = [];
  const seen = new Set<string>();
  proj.move = (s, p) => {
    const from = { ...p.pos };
    const to = { x: p.pos.x, y: p.pos.y + 20 };
    for (let hit; (hit = findContact(s, from, to, { ignoreTerrain: true, ignoreUnitIds: seen }));) {
      seen.add(hit.unitId!);
      passed.push(hit.unitId!);
    }
    p.pos = to;
  };
  runSim(sim);
  expect(passed).toEqual(['b']);
  expect(sim.events.map((e) => e.type)).toEqual(['projectile']); // no explosion, nothing carved
  expect(proj.done).toBe(true);
  expect(proj.event.path.at(-1)).toEqual([1200, 1260]); // removed once out of the world (below 1250)
});

test('seam: a contact reports the touching sample and the last free one', () => {
  const ctx = makeCtx([makeUnit('a', 'A', 300), makeUnit('b', 'B', 1200)]);
  const t = ctx.terrain;
  const sim = new Sim(ctx, ctx.units[0]!, false);
  const proj = sim.spawn(WEAPONS.cannonball, { x: 500, y: 500 }, { x: 0, y: 0 });
  const solid = (p: { x: number; y: number }) => t.isSolid(Math.round(p.x), Math.round(p.y));

  for (const [from, to] of [[{ x: 500, y: 780 }, { x: 500, y: 830 }], [{ x: 600, y: 770 }, { x: 640, y: 815 }]] as const) {
    const hit = findContact(sim, from, to)!;
    expect(hit.kind).toBe('terrain');
    expect(solid(hit.at)).toBe(true);
    expect(solid(hit.free)).toBe(false);
    expect(Math.hypot(hit.at.x - hit.free.x, hit.at.y - hit.free.y)).toBeLessThanOrEqual(1);
  }

  // Units are checked before terrain; free is outside the hitbox.
  const seg = [{ x: 1150, y: 700 }, { x: 1200, y: 850 }] as const;
  const unit = findContact(sim, ...seg)!;
  expect(unit).toMatchObject({ kind: 'unit', unitId: 'b' });
  expect(unit.free.x < 1170 || unit.free.y < 750).toBe(true);
  expect(findContact(sim, ...seg, { ignoreUnitIds: new Set(['b']) })!.kind).toBe('terrain');
  expect(findContact(sim, ...seg, { ignoreUnitIds: new Set(['b']), ignoreTerrain: true })).toBeNull();

  // When the very first sample touches, free is the segment start.
  expect(findContact(sim, { x: 500, y: 799 }, { x: 500, y: 810 })!.free).toEqual({ x: 500, y: 799 });
  // Probing never moves the projectile.
  expect(proj.pos).toEqual({ x: 500, y: 500 });
});

test('runSim stops a projectile that never lands at MAX_SIM_SECONDS', () => {
  const ctx = makeCtx([makeUnit('a', 'A', 300), makeUnit('b', 'B', 2000)]);
  const sim = new Sim(ctx, ctx.units[0]!, false);
  const proj = sim.spawn(WEAPONS.cannonball, { x: 1000, y: 300 }, { x: 0, y: 0 }, { gravityFactor: 0, windFactor: 0 });
  runSim(sim);
  expect(proj.done).toBe(true);
  expect(sim.step).toBe(Math.round(MAX_SIM_SECONDS / SIM_DT));
  expect(proj.event.path).toHaveLength(Math.round(MAX_SIM_SECONDS / SIM_DT) / 2 + 1); // no duplicate final point
  expect(sim.outcome().durationMs).toBe(MAX_SIM_SECONDS * 1000 + SETTLE_TAIL_MS);
});

test('explosion events carry the weapon', () => {
  const ctx = makeCtx([makeUnit('a', 'A', 600), makeUnit('b', 'B', 1200)]);
  const out = simulateShot(ctx, input({ angle: 45, power: 50 }));
  const ex = ofType(out.events, 'explosion');
  expect(ex.length).toBeGreaterThan(0);
  for (const e of ex) expect(e.weapon).toBe('cannonball');
});

test('beam strike carries the weapon', () => {
  // Scan powers until the beam lands on the map.
  for (let power = 20; power <= 100; power += 5) {
    const ctx = makeCtx([makeUnit('a', 'A', 600, { vehicle: 'laser-pointer' }), makeUnit('b', 'B', 1200)]);
    const out = simulateShot(ctx, input({ slot: 'ss', angle: 45, power }));
    const strikes = ofType(out.events, 'strike');
    if (strikes.length === 0) continue;
    expect(strikes).toHaveLength(1);
    expect(strikes[0]!.weapon).toBe('zap');
    return;
  }
  throw new Error('no beam landed');
});

test('settle tail is 900', () => {
  expect(SETTLE_TAIL_MS).toBe(900);
  const ctx = makeCtx([makeUnit('a', 'A', 600), makeUnit('b', 'B', 1200)]);
  const out = simulateShot(ctx, input({ angle: 45, power: 50 }));
  expect(out.durationMs).toBe(out.events.at(-1)!.t + 900);
});
