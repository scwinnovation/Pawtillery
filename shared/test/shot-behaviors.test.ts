import { test, expect } from 'vitest';
import { MAT, type Terrain } from '../src/terrain';
import { WEAPONS, type WeaponDef } from '../src/weapons';
import type { Vec2 } from '../src/math';
import { type UnitState, UNIT_COLLISION_HEIGHT } from '../src/unit';
import { type ShotContext, Sim, runSim, simulateShot } from '../src/shot';
import { GROUND, SLAB, input, makeUnit, makeCtx, ofType } from './shot-helpers';

/** Spawns one projectile by hand (shooter = first unit) and runs it to the end. */
function fire(ctx: ShotContext, weapon: WeaponDef, pos: Vec2, vel: Vec2, opts: { powerSpice?: boolean; teleport?: boolean } = {}): Sim {
  const sim = new Sim(ctx, ctx.units[0]!, opts.powerSpice ?? false);
  if (opts.teleport) sim.teleport = 'armed';
  sim.spawn(weapon, pos, vel);
  runSim(sim);
  return sim;
}

/** The slab with extra polygons painted on top. */
function slabWith(...polys: { pts: [number, number][]; mat: 0 | 1 | 2 }[]): Terrain {
  const t = SLAB.clone();
  for (const p of polys) t.fillPolygon(p.pts, p.mat);
  return t;
}
const rect = (x0: number, y0: number, x1: number, y1: number, mat: 0 | 1 | 2) =>
  ({ pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][], mat });

const far = () => makeUnit('a', 'A', 200); // a shooter well away from the action

// --- bounce -----------------------------------------------------------------

test('bouncy-pea bounces twice then explodes', () => {
  // Dropped from rest 100 units above flat ground: falls straight, bounces straight up.
  const sim = fire(makeCtx([far()]), WEAPONS['bouncy-pea'], { x: 1000, y: 700 }, { x: 0, y: 0 });
  const kinds = sim.events.filter((e) => e.type === 'bounce' || e.type === 'explosion').map((e) => e.type);
  expect(kinds).toEqual(['bounce', 'bounce', 'explosion']);

  const [b1, b2] = ofType(sim.events, 'bounce');
  const [ex] = ofType(sim.events, 'explosion');
  for (const e of [b1!, b2!, ex!]) {
    expect(e.x).toBe(1000);
    expect(e.y).toBeGreaterThanOrEqual(GROUND);
    expect(e.y).toBeLessThanOrEqual(GROUND + 1);
  }
  // Free fall of 100 units takes ~0.71 s.
  expect(b1!.t).toBeGreaterThan(690);
  expect(b1!.t).toBeLessThan(740);
  expect(b1!.t).toBeLessThan(b2!.t);
  expect(b2!.t).toBeLessThan(ex!.t);
  expect(ex).toMatchObject({ radius: WEAPONS['bouncy-pea'].blastRadius });
  expect(sim.terrainChanges).toEqual([{ kind: 'circle', x: ex!.x, y: ex!.y, r: WEAPONS['bouncy-pea'].craterRadius }]);

  // Restitution 0.6: the rebound rises 0.6² × 100 = 36 units. The ball resumes from the last
  // free point, so it never sits inside the ground.
  const path = ofType(sim.events, 'projectile')[0]!.path;
  const turn = path.findIndex(([, y], i) => i > 0 && y < path[i - 1]![1]); // first sample going up
  const top = Math.min(...path.slice(turn).map(([, y]) => y));
  expect(top).toBeGreaterThanOrEqual(GROUND - 36 - 3);
  expect(top).toBeLessThanOrEqual(GROUND - 36 + 3);
  for (const [, y] of path) expect(y).toBeLessThanOrEqual(GROUND + 1);
});

test('bounce reflects about the terrain normal of a slope', () => {
  // A 45° ramp rising to the right: its surface faces up-left, so a straight drop kicks left.
  const ramp = { pts: [[900, GROUND], [1100, GROUND - 200], [1100, GROUND]] as [number, number][], mat: MAT.Dirt };
  const sim = fire(makeCtx([far()], slabWith(ramp)), WEAPONS['bouncy-pea'], { x: 1000, y: 600 }, { x: 0, y: 0 });
  const [b1, b2] = ofType(sim.events, 'bounce');
  expect(b1!.x).toBe(1000);
  expect(b1!.y).toBeGreaterThanOrEqual(699);
  expect(b1!.y).toBeLessThanOrEqual(701);
  expect(b2!.x).toBeLessThan(990); // went left…
  expect(b2!.y).toBeGreaterThan(b1!.y); // …and landed lower down the ramp
});

test('a grazing bounce resumes from the last free point, not inside the ground', () => {
  // Skims the slab: the reflected velocity barely rises, so resuming from the contact sample
  // (inside the ground) would touch again at once and burn the next bounce on the spot.
  const sim = fire(makeCtx([far()]), WEAPONS['bouncy-pea'], { x: 1000, y: 799.45 }, { x: 600, y: 20 });
  const [b1, b2] = ofType(sim.events, 'bounce');
  expect(b1).toMatchObject({ x: 1002, y: GROUND });
  expect(b2!.x - b1!.x).toBeGreaterThanOrEqual(15);
  expect(b2!.t - b1!.t).toBeGreaterThanOrEqual(50);
  const path = ofType(sim.events, 'projectile')[0]!.path;
  expect(path.slice(0, -1).every(([, y]) => y < GROUND)).toBe(true); // only the final point touches
});

test('a bouncing weapon explodes on a unit at once', () => {
  const ctx = makeCtx([far(), makeUnit('b', 'B', 1000)]);
  const sim = fire(ctx, WEAPONS['bouncy-pea'], { x: 1000, y: 650 }, { x: 0, y: 0 });
  expect(ofType(sim.events, 'bounce')).toEqual([]);
  expect(ofType(sim.events, 'explosion')).toHaveLength(1);
  expect(ofType(sim.events, 'damage')).toEqual([expect.objectContaining({ unitId: 'b', amount: 252, direct: true })]); // 210 × 1.2
});

test('giant-pea explodes on each of 3 contacts', () => {
  const sim = fire(makeCtx([far()]), WEAPONS['giant-pea'], { x: 1000, y: 700 }, { x: 0, y: 0 });
  const kinds = sim.events.filter((e) => e.type === 'bounce' || e.type === 'explosion').map((e) => e.type);
  expect(kinds).toEqual(['bounce', 'explosion', 'bounce', 'explosion', 'explosion']);
  const bounces = ofType(sim.events, 'bounce');
  const blasts = ofType(sim.events, 'explosion');
  // Each bounce blast happens where and when the bounce does.
  for (const i of [0, 1]) expect(blasts[i]).toMatchObject({ t: bounces[i]!.t, x: bounces[i]!.x, y: bounces[i]!.y, radius: 45 });
  expect(sim.terrainChanges).toHaveLength(3);
  for (const c of sim.terrainChanges) expect(c).toMatchObject({ kind: 'circle', r: 40, x: 1000 });
  // Each crater lets the next contact sit deeper.
  expect(blasts[1]!.y).toBeGreaterThan(blasts[0]!.y);
  expect(blasts[2]!.y).toBeGreaterThan(blasts[1]!.y);
});

// --- roll -------------------------------------------------------------------

/** Touches the ground at x 1000.5 in the first step, moving right. */
const ROLL_START = { pos: { x: 1000, y: 799.4 }, vel: { x: 30, y: 0.01 } };
const IMPACT_X = 1000.5;

test('rolling-onion rolls up to 150 units then explodes', () => {
  const sim = fire(makeCtx([far()]), WEAPONS['rolling-onion'], ROLL_START.pos, ROLL_START.vel);
  const [ex] = ofType(sim.events, 'explosion');
  expect(ofType(sim.events, 'explosion')).toHaveLength(1);
  expect(ex!.x).toBe(Math.round(IMPACT_X + 150)); // explosion points are rounded
  expect(ex!.y).toBe(GROUND);
  // 150 units at 120 units/s.
  expect(ex!.t).toBeGreaterThanOrEqual(1250);
  expect(ex!.t).toBeLessThanOrEqual(1290);
  // It hugs the surface the whole way.
  const path = ofType(sim.events, 'projectile')[0]!.path;
  expect(path.slice(1).every(([, y]) => y === GROUND)).toBe(true);
  expect(path.at(-1)).toEqual([ex!.x, ex!.y]);

  // Up a 30° ramp: still 150 units of horizontal travel, ending higher.
  const ramp = { pts: [[1050, GROUND], [1300, GROUND - 144], [1300, GROUND]] as [number, number][], mat: MAT.Dirt };
  const up = fire(makeCtx([far()], slabWith(ramp)), WEAPONS['rolling-onion'], ROLL_START.pos, ROLL_START.vel);
  const [ex2] = ofType(up.events, 'explosion');
  expect(ex2!.x).toBe(Math.round(IMPACT_X + 150)); // explosion points are rounded
  expect(ex2!.y).toBeGreaterThanOrEqual(GROUND - 60);
  expect(ex2!.y).toBeLessThanOrEqual(GROUND - 56);
});

test('rolling-onion stops at a steep step and at a unit', () => {
  // A vertical wall 80 units ahead.
  const wall = fire(makeCtx([far()], slabWith(rect(1080, 700, 1200, GROUND, MAT.Dirt))), WEAPONS['rolling-onion'], ROLL_START.pos, ROLL_START.vel);
  const [w] = ofType(wall.events, 'explosion');
  expect(ofType(wall.events, 'explosion')).toHaveLength(1);
  expect(w!.x).toBeGreaterThanOrEqual(1077);
  expect(w!.x).toBeLessThanOrEqual(1080);
  expect(w!.y).toBe(GROUND);

  // Steps of 2 rows per column (63°) are too steep; 1 row per column (45°) is climbable.
  const steep = { pts: [[1050, GROUND], [1100, GROUND - 100], [1100, GROUND]] as [number, number][], mat: MAT.Dirt };
  const s = fire(makeCtx([far()], slabWith(steep)), WEAPONS['rolling-onion'], ROLL_START.pos, ROLL_START.vel);
  expect(ofType(s.events, 'explosion')[0]!.x).toBeLessThanOrEqual(1052);
  const climb = { pts: [[1050, GROUND], [1250, GROUND - 200], [1250, GROUND]] as [number, number][], mat: MAT.Dirt };
  const c = fire(makeCtx([far()], slabWith(climb)), WEAPONS['rolling-onion'], ROLL_START.pos, ROLL_START.vel);
  const [cx] = ofType(c.events, 'explosion');
  expect(cx!.x).toBeGreaterThanOrEqual(1140);
  expect(cx!.y).toBeLessThan(GROUND - 80);

  // A unit 80 units ahead: direct hit when the ball reaches its hitbox (x 1050).
  const ctx = makeCtx([far(), makeUnit('b', 'B', 1080)]);
  const unit = fire(ctx, WEAPONS['rolling-onion'], ROLL_START.pos, ROLL_START.vel);
  const [hit] = ofType(unit.events, 'explosion');
  expect(ofType(unit.events, 'explosion')).toHaveLength(1);
  expect(hit!.x).toBeGreaterThanOrEqual(1049);
  expect(hit!.x).toBeLessThanOrEqual(1051);
  expect(ofType(unit.events, 'damage')).toEqual([expect.objectContaining({ unitId: 'b', amount: 336, direct: true })]); // 280 × 1.2
});

test('rolling-onion falls off a ledge and explodes on the next contact', () => {
  // A 100-deep pit starts 60 units ahead: no surface within reach, so it flies again.
  const pit = slabWith(rect(1060, GROUND, 1200, 900, MAT.Empty));
  const sim = fire(makeCtx([far()], pit), WEAPONS['rolling-onion'], ROLL_START.pos, ROLL_START.vel);
  const blasts = ofType(sim.events, 'explosion');
  expect(blasts).toHaveLength(1); // it does not roll again on the pit floor
  expect(blasts[0]!.y).toBeGreaterThanOrEqual(900);
  expect(blasts[0]!.y).toBeLessThanOrEqual(901);
  // Horizontal speed 120 while falling 100 units (~0.7 s): lands ~85 past the edge.
  expect(blasts[0]!.x).toBeGreaterThan(1130);
  expect(blasts[0]!.x).toBeLessThan(1160);

  // Off the end of the world's land: falls into the void, nothing explodes.
  const edge = slabWith(rect(1060, GROUND, 2400, 1100, MAT.Empty));
  const v = fire(makeCtx([far()], edge), WEAPONS['rolling-onion'], ROLL_START.pos, ROLL_START.vel);
  expect(ofType(v.events, 'explosion')).toEqual([]);
  expect(ofType(v.events, 'projectile')[0]!.path.at(-1)![1]).toBeGreaterThan(1250);
});

// --- split / rain -----------------------------------------------------------

test('popcorn splits into 3 at apex, mega into 5, storm into 8', () => {
  const cases = [['s1', 'popcorn', 3, 60], ['s2', 'mega-popcorn', 5, 90], ['ss', 'popcorn-storm', 8, 140]] as const;
  for (const [slot, id, count, spreadSpeed] of cases) {
    const ctx = makeCtx([makeUnit('a', 'A', 400, { vehicle: 'popcorn-mortar' }), makeUnit('b', 'B', 2300)]);
    const out = simulateShot(ctx, input({ slot, angle: 60, power: 50 }));
    const projs = ofType(out.events, 'projectile');
    expect(projs).toHaveLength(1 + count);
    expect(projs.every((p) => p.weapon === id)).toBe(true);
    const [parent, ...kids] = projs;
    expect(kids.map((k) => k.id)).toEqual(Array.from({ length: count }, (_, i) => i + 1));

    // The parent ends at the top of its arc; vy0 = 450 sin 60° → apex after ~0.97 s.
    const apex = parent!.path.at(-1)!;
    expect(apex[1]).toBe(Math.min(...parent!.path.map(([, y]) => y)));
    const apexMs = ((450 * Math.sin(Math.PI / 3)) / 400) * 1000;
    for (const k of kids) {
      expect(k.t).toBe(kids[0]!.t);
      expect(k.path[0]).toEqual(apex);
    }
    expect(Math.abs(kids[0]!.t - apexMs)).toBeLessThanOrEqual(20);

    // Every child lands and explodes with the weapon's own blast.
    const blasts = ofType(out.events, 'explosion');
    expect(blasts).toHaveLength(count);
    expect(blasts.every((b) => b.radius === WEAPONS[id].blastRadius)).toBe(true);
    // Child i gets vx + spreadSpeed × (2i/(count−1) − 1): landings evenly spaced in id order,
    // spanning 2 × spreadSpeed × fall time.
    const xs = blasts.map((b) => b.x);
    const fallS = (blasts[0]!.t - kids[0]!.t) / 1000;
    const gap = (2 * spreadSpeed * fallS) / (count - 1);
    for (let i = 1; i < count; i++) expect(Math.abs(xs[i]! - xs[i - 1]! - gap)).toBeLessThanOrEqual(3);
  }
});

test('seed-rain drops 5 bones spread over 200 units', () => {
  const ctx = makeCtx([makeUnit('a', 'A', 400, { vehicle: 'salad-slinger' }), makeUnit('b', 'B', 2300)]);
  ctx.wind = { angleDeg: 0, strength: 12 }; // full wind: the bones ignore it
  const out = simulateShot(ctx, input({ slot: 'ss', angle: 60, power: 50 }));
  const [parent, ...bones] = ofType(out.events, 'projectile');
  expect(bones).toHaveLength(5);
  expect(bones.every((b) => b.weapon === 'seed-rain' && b.t === bones[0]!.t)).toBe(true);
  const [ax, ay] = parent!.path.at(-1)!;
  expect(ay).toBe(Math.min(...parent!.path.map(([, y]) => y)));
  // Evenly spaced over 200 units centered on the apex x, all at the apex height.
  expect(bones.map((b) => b.path[0])).toEqual([0, 1, 2, 3, 4].map((i) => [ax - 100 + 50 * i, ay]));
  // Velocity (0, 0), wind factor 0: each falls straight down.
  for (const b of bones) {
    expect(b.path.every(([x]) => x === b.path[0]![0])).toBe(true);
    expect(b.path.at(-1)![1]).toBeGreaterThan(ay);
  }
  const blasts = ofType(out.events, 'explosion');
  expect(blasts.map((b) => b.x)).toEqual(bones.map((b) => b.path[0]![0]));
  expect(blasts.every((b) => b.y >= GROUND && b.y <= GROUND + 1 && b.radius === 38)).toBe(true);
});

test('split and rain children name their parent', () => {
  // Seed Rain: the packet, then five seeds that name it.
  const rain = simulateShot(
    makeCtx([makeUnit('a', 'A', 400, { vehicle: 'salad-slinger' }), makeUnit('b', 'B', 2300)]),
    input({ slot: 'ss', angle: 60, power: 50 }),
  );
  const [packet, ...seeds] = ofType(rain.events, 'projectile');
  expect(packet).not.toHaveProperty('parent');
  expect(seeds).toHaveLength(5);
  expect(seeds.every((s) => s.parent === packet!.id)).toBe(true);

  // Popcorn: three sub-shells name the shell.
  const pop = simulateShot(
    makeCtx([makeUnit('a', 'A', 400, { vehicle: 'popcorn-mortar' }), makeUnit('b', 'B', 2300)]),
    input({ slot: 's1', angle: 60, power: 50 }),
  );
  const [shell, ...kids] = ofType(pop.events, 'projectile');
  expect(shell).not.toHaveProperty('parent');
  expect(kids).toHaveLength(3);
  expect(kids.every((k) => k.parent === shell!.id)).toBe(true);

  // A double shot launches two projectiles, neither a child.
  const twice = simulateShot(
    makeCtx([makeUnit('a', 'A', 400, { vehicle: 'crate-tank' }), makeUnit('b', 'B', 2300)]),
    input({ power: 40 }, { double: true }),
  );
  const launched = ofType(twice.events, 'projectile');
  expect(launched).toHaveLength(2);
  for (const p of launched) expect(p).not.toHaveProperty('parent');
});

// --- drill ------------------------------------------------------------------

test('drill stops at hard terrain', () => {
  // A hard band 20 units inside the dirt, under the drop point.
  const t = slabWith(rect(900, 820, 1100, 840, MAT.Hard));
  const sim = fire(makeCtx([far()], t), WEAPONS['radish-drill'], { x: 1000, y: 790 }, { x: 0, y: 300 });
  const blasts = ofType(sim.events, 'explosion');
  expect(blasts).toHaveLength(1);
  expect(blasts[0]!.x).toBe(1000);
  expect(blasts[0]!.y).toBeGreaterThanOrEqual(817);
  expect(blasts[0]!.y).toBeLessThan(820); // before the hard cells
  // Tunnel circles every 8 units from the entry, then the crater.
  expect(sim.terrainChanges.map((c) => c.kind === 'circle' && [c.x, c.y, c.r])).toEqual([
    [1000, 800, 14], [1000, 808, 14], [1000, 816, 14], [1000, blasts[0]!.y, 36],
  ]);
  expect(ofType(sim.events, 'terrain')).toHaveLength(4);
  for (let y = 820; y < 840; y++) for (let x = 900; x < 1100; x += 7) expect(t.get(x, y)).toBe(MAT.Hard);

  // Without the band it drills its full 60 units of dirt, then explodes.
  const free = fire(makeCtx([far()]), WEAPONS['radish-drill'], { x: 1000, y: 790 }, { x: 0, y: 300 });
  const [ex] = ofType(free.events, 'explosion');
  expect(ex!.y).toBeGreaterThanOrEqual(GROUND + 59);
  expect(ex!.y).toBeLessThanOrEqual(GROUND + 61);
  expect(free.terrainChanges).toHaveLength(8 + 1); // marks 0, 8, …, 56 and the crater

  // It keeps its direction: a 45° entry ends 60/√2 ≈ 42 units right and down of the entry.
  const diag = fire(makeCtx([far()]), WEAPONS['radish-drill'], { x: 1000, y: 799.2 }, { x: 300, y: 300 });
  const entry = diag.terrainChanges[0]!;
  const [dx] = ofType(diag.events, 'explosion');
  expect(entry.kind === 'circle' && Math.abs(dx!.x - entry.x - 42.4) <= 2 && Math.abs(dx!.y - entry.y - 42.4) <= 2).toBe(true);

  // Out the bottom of a 30-unit floating ledge: stops on exiting into air.
  const ledge = makeCtx([far()], slabWith(rect(900, 600, 1100, 630, MAT.Dirt)));
  const out = fire(ledge, WEAPONS['deep-root'], { x: 1000, y: 590 }, { x: 0, y: 300 });
  const [lx] = ofType(out.events, 'explosion');
  expect(lx!.y).toBeGreaterThanOrEqual(628);
  expect(lx!.y).toBeLessThanOrEqual(630);
});

/**
 * Unit b stands at x 1000 at the bottom of a narrow pit (feet 880); dirt fills its hitbox sides.
 * Its collision box (x 970–1030) reaches above the ground, so drills run down at x 968, just
 * outside it, and only their tunnel circles (r 14) reach into it underground.
 */
function pitCtx(): ShotContext {
  const t = slabWith(rect(995, GROUND, 1005, 880, MAT.Empty));
  return makeCtx([far(), makeUnit('b', 'B', 1000)], t);
}

test('deep root damages units it passes', () => {
  const ctx = pitCtx();
  const b = ctx.units[1]!;
  expect(b.y).toBe(880);
  // Straight down at x 968: dirt from 800, beside b's hitbox (830–880), to 940.
  const sim = fire(ctx, WEAPONS['deep-root'], { x: 968, y: 790 }, { x: 0, y: 400 });
  const blasts = ofType(sim.events, 'explosion');
  expect(blasts).toHaveLength(1);
  expect(blasts[0]!.x).toBe(968);
  expect(blasts[0]!.y).toBeGreaterThanOrEqual(938);
  expect(blasts[0]!.y).toBeLessThanOrEqual(941);
  // passDamage once (not once per unit inside the hitbox), not direct; the end blast is out of reach.
  const dmg = ofType(sim.events, 'damage');
  expect(dmg).toEqual([{ t: dmg[0]!.t, type: 'damage', unitId: 'b', amount: 120, hpAfter: 880, direct: false }]);
  expect(dmg[0]!.t).toBeLessThan(blasts[0]!.t);
  expect(b.y).toBe(880);
  expect(sim.dealtToEnemies).toBe(120);

  // Power spice scales the pass damage.
  const spice = fire(pitCtx(), WEAPONS['deep-root'], { x: 968, y: 790 }, { x: 0, y: 400 }, { powerSpice: true });
  expect(ofType(spice.events, 'damage').map((d) => d.amount)).toEqual([150]);

  // radish-drill has no pass damage: the same path (60 units, ends at 860 beside the hitbox) only splashes.
  const bit = fire(pitCtx(), WEAPONS['radish-drill'], { x: 968, y: 790 }, { x: 0, y: 400 });
  expect(ofType(bit.events, 'damage')).toEqual([expect.objectContaining({ unitId: 'b', direct: false })]);
  expect(ofType(bit.events, 'explosion')).toHaveLength(1);
});

test('deep root damages a unit when its tunnel passes just under the feet', () => {
  // A pit on the left exposes a dirt wall at x 1100; the drill enters it almost horizontally at
  // y ≈ 810, 10 units under b's feet, so the tunnel circles (r 14) reach into b's hitbox.
  const t = slabWith(rect(900, GROUND, 1100, 900, MAT.Empty));
  const ctx = makeCtx([far(), makeUnit('b', 'B', 1150)], t);
  const b = ctx.units[1]!;
  const sim = fire(ctx, WEAPONS['deep-root'], { x: 1090, y: 810 }, { x: 600, y: 0 });
  const dmg = ofType(sim.events, 'damage');
  expect(dmg).toEqual([expect.objectContaining({ unitId: 'b', amount: 120, hpAfter: 880, direct: false })]);
  const blasts = ofType(sim.events, 'explosion');
  expect(blasts).toHaveLength(1);
  // 140 units of dirt from the wall at 1100; the blast is out of reach of b.
  expect(blasts[0]!.x).toBeGreaterThanOrEqual(1238);
  expect(blasts[0]!.x).toBeLessThanOrEqual(1242);
  expect(blasts[0]!.y).toBeGreaterThanOrEqual(809);
  expect(blasts[0]!.y).toBeLessThanOrEqual(814);
  expect(dmg[0]!.t).toBeLessThan(blasts[0]!.t);
  expect(b.alive).toBe(true);
  expect(b.hp).toBe(880);

  // radish-drill (no pass damage) on the same line: b only takes the end blast's splash (60 units in).
  const ctx2 = makeCtx([far(), makeUnit('b', 'B', 1150)], slabWith(rect(900, GROUND, 1100, 900, MAT.Empty)));
  const bit = fire(ctx2, WEAPONS['radish-drill'], { x: 1090, y: 810 }, { x: 600, y: 0 });
  const [bitBlast] = ofType(bit.events, 'explosion');
  expect(ofType(bit.events, 'damage')).toEqual([expect.objectContaining({ t: bitBlast!.t, unitId: 'b', direct: false })]);
});

test('a drill that never touches terrain explodes on its first unit', () => {
  const ctx = makeCtx([far(), makeUnit('b', 'B', 1500)]);
  const sim = fire(ctx, WEAPONS['radish-drill'], { x: 1500, y: 650 }, { x: 0, y: 100 });
  const [ex] = ofType(sim.events, 'explosion');
  expect(ofType(sim.events, 'explosion')).toHaveLength(1);
  expect([GROUND - UNIT_COLLISION_HEIGHT, GROUND - UNIT_COLLISION_HEIGHT + 1]).toContain(ex!.y); // the collision box top
  expect(ofType(sim.events, 'damage')).toEqual([expect.objectContaining({ unitId: 'b', amount: 276, direct: true })]); // 230 × 1.2
  expect(sim.terrainChanges).toEqual([{ kind: 'circle', x: 1500, y: ex!.y, r: 36 }]);
});

// --- beam --------------------------------------------------------------------

/**
 * Under x 1000: dirt from 800, then a cave (815–910) deep enough that the units' collision boxes
 * (105 tall) stay underground. b stands on its dirt floor at 910; c, a step further right, stands
 * on the hard layer at 920–940, so its box top is 10 lower than b's. Below the hard layer, dirt,
 * then cave 3 (960–1080, d stands on its dirt floor). The hard layer is 120 below the surface,
 * the full shaft depth.
 */
function beamWorld(): { ctx: ShotContext; t: Terrain; b: UnitState; c: UnitState; d: UnitState } {
  const t = slabWith(
    rect(940, 815, 1060, 910, MAT.Empty),
    rect(1005, 910, 1060, 920, MAT.Empty),
    rect(900, 920, 1100, 940, MAT.Hard),
    rect(940, 960, 1060, 1080, MAT.Empty),
  );
  const b = makeUnit('b', 'B', 1000);
  const c = makeUnit('c', 'B', 1010);
  const d = makeUnit('d', 'B', 995);
  const ctx = makeCtx([far(), b, c, d], t);
  b.y = 910; c.y = 920; d.y = 1080; // place them in their caves (settle drops from the hitbox top)
  return { ctx, t, b, c, d };
}

test('beam carves a shaft that stops at hard and strikes the first unit below', () => {
  const { ctx, t, b, c, d } = beamWorld();
  const sim = fire(ctx, WEAPONS['chili-beam'], { x: 1000, y: 790 }, { x: 0, y: 100 });
  const kinds = sim.events.map((e) => e.type);
  expect(kinds).toEqual(['projectile', 'strike', 'terrain', 'damage', 'fall']);
  const [strike] = ofType(sim.events, 'strike');
  expect(strike).toMatchObject({ x: 1000, fromY: GROUND, toY: 920 });
  expect(sim.terrainChanges).toEqual([{ kind: 'column', x: 1000, halfWidth: 12, fromY: GROUND, toY: 920 }]);
  // The shaft is open down to the hard floor, which is untouched.
  for (let y = GROUND; y < 920; y++) {
    expect(t.get(988, y)).toBe(MAT.Empty);
    expect(t.get(1012, y)).toBe(MAT.Empty);
  }
  expect(t.get(1000, 920)).toBe(MAT.Hard);
  expect(t.get(987, 805)).toBe(MAT.Dirt); // narrow: only halfWidth 12 either side
  expect(t.get(987, 915)).toBe(MAT.Dirt);
  // b is the nearest unit below the impact; c (farther) and d (under the hard layer) are not hit.
  expect(ofType(sim.events, 'damage')).toEqual([expect.objectContaining({ unitId: 'b', amount: 450, hpAfter: 550, direct: false })]);
  expect(c.hp).toBe(1000);
  expect(d.hp).toBe(1000);
  // b's floor was in the shaft: it falls to the hard floor.
  expect(ofType(sim.events, 'fall')).toEqual([expect.objectContaining({ unitId: 'b', fromY: 910, toY: 920 })]);
  expect([b.hp, b.y]).toEqual([550, 920]);
  expect(ofType(sim.events, 'explosion')).toEqual([]);

  // A unit under the hard layer is out of the strike's reach even when it is the only one.
  const below = beamWorld();
  below.b.alive = false;
  below.c.alive = false;
  const miss = fire(below.ctx, WEAPONS['chili-beam'], { x: 1000, y: 790 }, { x: 0, y: 100 });
  expect(ofType(miss.events, 'strike')).toEqual([expect.objectContaining({ toY: 920 })]);
  expect(ofType(miss.events, 'damage')).toEqual([]);
  expect(below.d.hp).toBe(1000);

  // Power spice: 450 × 1.25 = 562.5 → 563.
  const spice = fire(beamWorld().ctx, WEAPONS['chili-beam'], { x: 1000, y: 790 }, { x: 0, y: 100 }, { powerSpice: true });
  expect(ofType(spice.events, 'damage').map((e) => e.amount)).toEqual([563]);
});

test('beam shaft stops 120 below the impact', () => {
  const ctx = makeCtx([far()]);
  const sim = fire(ctx, WEAPONS['chili-beam'], { x: 1000, y: 790 }, { x: 0, y: 100 });
  expect(ofType(sim.events, 'strike')).toEqual([expect.objectContaining({ x: 1000, fromY: GROUND, toY: GROUND + 120 })]);
  expect(sim.terrainChanges).toEqual([{ kind: 'column', x: 1000, halfWidth: 12, fromY: GROUND, toY: GROUND + 120 }]);
  expect(ctx.terrain.get(1000, GROUND + 119)).toBe(MAT.Empty);
  expect(ctx.terrain.get(1000, GROUND + 120)).toBe(MAT.Dirt);
  expect(ctx.terrain.get(1012, GROUND + 119)).toBe(MAT.Empty);
  expect(ctx.terrain.get(1013, GROUND + 60)).toBe(MAT.Dirt);
});

test('beam on a unit drops it into a pit, not the void', () => {
  // The slab is 300 thick, more than the 120 shaft.
  const ctx = makeCtx([far(), makeUnit('e', 'B', 1500)]);
  const e = ctx.units[1]!;
  const hit = fire(ctx, WEAPONS['chili-beam'], { x: 1500, y: 650 }, { x: 0, y: 100 }); // from above the collision box
  const [s] = ofType(hit.events, 'strike');
  expect([GROUND - UNIT_COLLISION_HEIGHT, GROUND - UNIT_COLLISION_HEIGHT + 1]).toContain(s!.fromY); // landed on the collision box top
  expect(s).toMatchObject({ x: 1500, toY: s!.fromY + 120 });
  // Struck directly (no direct-hit bonus), then it drops to the bottom of the shaft, alive.
  expect(ofType(hit.events, 'damage')).toEqual([expect.objectContaining({ unitId: 'e', amount: 450, hpAfter: 550, direct: true })]);
  expect(ofType(hit.events, 'fall')).toEqual([expect.objectContaining({ unitId: 'e', fromY: GROUND, toY: s!.toY })]);
  expect(ofType(hit.events, 'death')).toEqual([]);
  expect([e.alive, e.hp, e.y]).toEqual([true, 550, s!.toY]);
});

// --- teleport token, shooter grace, second run ----------------------------

test('teleport with a split weapon teleports to the first child landing; the others do nothing', () => {
  // A platform on the right catches the right-hand child well before the others reach the ground.
  const t = slabWith(rect(1040, 700, 1100, GROUND, MAT.Dirt));
  const ctx = makeCtx([far(), makeUnit('b', 'B', 2200)], t);
  const a = ctx.units[0]!;
  const sim = fire(ctx, WEAPONS.popcorn, { x: 1000, y: 600 }, { x: 0, y: -100 }, { teleport: true });
  const [parent, ...kids] = ofType(sim.events, 'projectile');
  expect(kids).toHaveLength(3);
  const tp = ofType(sim.events, 'teleport');
  expect(tp).toHaveLength(1);
  const right = kids[2]!.path.at(-1)!;
  expect(right[0]).toBeGreaterThanOrEqual(1040);
  expect(right[1]).toBeLessThanOrEqual(701);
  expect(tp[0]).toMatchObject({ unitId: 'a', x: right[0], y: 700 });
  expect([a.x, a.y]).toEqual([right[0], 700]);
  // The other children reached the ground later and did nothing there.
  for (const k of kids.slice(0, 2)) expect(k.path.at(-1)![1]).toBeGreaterThanOrEqual(GROUND - 1);
  expect(sim.endT).toBeGreaterThan(tp[0]!.t);
  expect(parent!.path.at(-1)).toEqual(kids[0]!.path[0]);
  expect(ofType(sim.events, 'explosion')).toEqual([]);
  expect(ofType(sim.events, 'damage')).toEqual([]);
  expect(sim.terrainChanges).toEqual([]);

  // End to end: a bouncing weapon teleports on its first contact instead of bouncing.
  const ctx2 = makeCtx([makeUnit('a', 'A', 400, { vehicle: 'pod-launcher' }), makeUnit('b', 'B', 2300)]);
  const out2 = simulateShot(ctx2, input({}, { teleport: true }));
  expect(out2.events.map((e) => e.type)).toEqual(['projectile', 'teleport']);
});

test('shooter grace counts from the run launch, so split children can hit the shooter', () => {
  // The parent starts inside the shooter's collision box, 15 below its top (grace lets it out:
  // it rises 17.5 by 0.25 s), peaks at 0.3 s just above the box, and its children fall back into
  // the shooter 0.2 s after they spawn.
  const ctx = makeCtx([makeUnit('a', 'A', 1000), makeUnit('b', 'B', 2200)]);
  const sim = fire(ctx, WEAPONS.popcorn, { x: 1000, y: GROUND - UNIT_COLLISION_HEIGHT + 15 }, { x: 0, y: -120 });
  const kids = ofType(sim.events, 'projectile').slice(1);
  expect(kids).toHaveLength(3);
  expect(kids[0]!.t).toBeGreaterThanOrEqual(290);
  const direct = ofType(sim.events, 'damage').filter((d) => d.unitId === 'a' && d.direct);
  expect(direct).toHaveLength(3);
  expect(direct.map((d) => d.amount)).toEqual([132, 132, 132]); // popcorn damage per child: 110 × 1.2
  for (const d of direct) expect(d.t - kids[0]!.t).toBeLessThan(250); // inside a per-child window
});

test('behaviors work unchanged in the second run (double shot and sudden death)', () => {
  // Double bouncy-pea: two full bounce sequences.
  const ctx = makeCtx([makeUnit('a', 'A', 400, { vehicle: 'pod-launcher' }), makeUnit('b', 'B', 2300)]);
  const out = simulateShot(ctx, input({ power: 40 }, { double: true }));
  expect(out.events.filter((e) => e.type === 'bounce' || e.type === 'explosion').map((e) => e.type))
    .toEqual(['bounce', 'bounce', 'explosion', 'bounce', 'bounce', 'explosion']);

  // Sudden death popcorn with teleport: run 0 teleports (children inert), run 1 splits and explodes.
  const ctx2 = makeCtx([makeUnit('a', 'A', 400, { vehicle: 'popcorn-mortar' }), makeUnit('b', 'B', 2300)]);
  ctx2.suddenDeath = true;
  const out2 = simulateShot(ctx2, input({ angle: 60 }, { teleport: true }));
  const projs = ofType(out2.events, 'projectile');
  expect(projs).toHaveLength(8);
  const tp = ofType(out2.events, 'teleport');
  expect(tp).toHaveLength(1);
  const blasts = ofType(out2.events, 'explosion');
  expect(blasts).toHaveLength(3);
  expect(blasts.every((b) => b.t > projs[4]!.t)).toBe(true); // all from the second run
  expect(projs[4]!.t).toBeGreaterThan(tp[0]!.t);
});
