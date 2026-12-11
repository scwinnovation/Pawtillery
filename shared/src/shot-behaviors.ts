// Special weapon behaviors (spec 5.6), dispatched from shot.ts by behavior kind.
// shot.ts and this module import each other; every cross-reference is used inside functions only.
import type { Vec2 } from './math';
import { MAT, type Material, type Terrain } from './terrain';
import type { WeaponBehavior, WeaponDef } from './weapons';
import { SIM_DT } from './physics';
import { type UnitState, UNIT_COLLISION_HEIGHT, unitCollisionBox } from './unit';
import {
  type Contact, type ContactResult, type Projectile, type Sim,
  applyDamage, explode, findContact,
} from './shot';

type Behavior<K extends WeaponBehavior['kind']> = Extract<WeaponBehavior, { kind: K }>;

export const BOUNCE_RESTITUTION = 0.6;
/** The terrain normal is sampled in a (2 × reach + 1)² box: 5 × 5. */
const NORMAL_REACH = 2;

export const ROLL_SPEED = 120;
/** tan 60°: a column-to-column surface change steeper than this stops a roll (up) or drops it (down). */
export const ROLL_MAX_SLOPE = 1.73;
/** How many rows the landing point may sit from the surface the roll starts on. */
const ROLL_SNAP = 3;

export const DRILL_CARVE_EVERY = 8;
export const DRILL_CARVE_RADIUS = 14;
/** Air does not end a drill until it has gone this far (it passes through, not counted as dirt). */
export const DRILL_MIN_BEFORE_EXIT = 10;
/** Tunnel circles are carved this far behind the tip, so the drill never sees its own tunnel as air ahead. */
const DRILL_CARVE_LAG = DRILL_CARVE_RADIUS + 2;

const EPS = 1e-6;

/** The default contact: explode where the projectile is (direct on a touched unit) and remove it. */
export function explodeOnContact(sim: Sim, proj: Projectile, hit: Contact): ContactResult {
  explode(sim, proj.pos.x, proj.pos.y, proj.weapon, { directUnitId: hit.unitId });
  return 'remove';
}

/** For movers: explode at the current position and end the projectile. */
function explodeAndFinish(sim: Sim, proj: Projectile, directUnitId?: string): void {
  explode(sim, proj.pos.x, proj.pos.y, proj.weapon, { directUnitId });
  sim.finish(proj);
}

// --- bounce -----------------------------------------------------------------

/** Unit normal pointing out of the terrain at p (negative solidity gradient), or null if flat-filled/empty. */
export function terrainNormal(terrain: Terrain, p: Vec2): Vec2 | null {
  const cx = Math.round(p.x);
  const cy = Math.round(p.y);
  let gx = 0;
  let gy = 0;
  for (let j = -NORMAL_REACH; j <= NORMAL_REACH; j++) {
    for (let i = -NORMAL_REACH; i <= NORMAL_REACH; i++) {
      if (terrain.isSolid(cx + i, cy + j)) {
        gx += i;
        gy += j;
      }
    }
  }
  const len = Math.hypot(gx, gy);
  return len === 0 ? null : { x: -gx / len, y: -gy / len };
}

/**
 * A unit, or terrain once the bounces are used: explode. Otherwise reflect about the terrain
 * normal with restitution, emit `bounce` (plus a blast if explodeEachBounce) and resume from
 * the last free point.
 */
export function bounce(sim: Sim, proj: Projectile, hit: Contact, b: Behavior<'bounce'>): ContactResult {
  if (hit.kind === 'unit' || proj.landings >= b.bounces) return explodeOnContact(sim, proj, hit);
  proj.landings += 1;

  const v = proj.vel;
  const speed = Math.hypot(v.x, v.y);
  // No usable gradient: send it back the way it came.
  const n = terrainNormal(sim.ctx.terrain, hit.at) ?? (speed > 0 ? { x: -v.x / speed, y: -v.y / speed } : { x: 0, y: -1 });
  const dot = v.x * n.x + v.y * n.y;
  if (dot < 0) {
    v.x -= 2 * dot * n.x;
    v.y -= 2 * dot * n.y;
  }
  v.x *= BOUNCE_RESTITUTION;
  v.y *= BOUNCE_RESTITUTION;

  sim.emit({ type: 'bounce', x: Math.round(hit.at.x), y: Math.round(hit.at.y) });
  if (b.explodeEachBounce) explode(sim, hit.at.x, hit.at.y, proj.weapon);
  proj.pos = { x: hit.free.x, y: hit.free.y };
  return 'continue';
}

// --- roll -------------------------------------------------------------------

/**
 * The first terrain contact starts rolling along the surface in the direction of travel.
 * A unit, or any contact after the roll (it fell off a ledge), explodes.
 */
export function roll(sim: Sim, proj: Projectile, hit: Contact, b: Behavior<'roll'>): ContactResult {
  if (hit.kind === 'unit' || proj.landings > 0) return explodeOnContact(sim, proj, hit);
  const terrain = sim.ctx.terrain;
  const top = Math.floor(hit.at.y) - ROLL_SNAP;
  const surface = terrain.isSolid(hit.at.x, top) ? null : terrain.surfaceBelow(hit.at.x, top);
  // Ground under the contact point, or a wall face (no surface near it): a wall stops it at once.
  if (surface === null || surface > hit.at.y + ROLL_SNAP) return explodeOnContact(sim, proj, hit);

  proj.landings += 1;
  const dir = proj.vel.x < 0 ? -1 : 1;
  proj.pos = { x: hit.at.x, y: surface };
  proj.vel = { x: dir * ROLL_SPEED, y: 0 };
  const state = { left: b.distance };
  proj.move = (s, p) => rollStep(s, p, dir, state);
  return 'continue';
}

/**
 * Moves ROLL_SPEED × dt along the surface in ≤ 1-unit columns. pos.y is the surface row (the
 * top solid cell). Explodes on a rise steeper than ROLL_MAX_SLOPE, on a unit, or when the
 * distance is used up. Where the ground falls away more steeply (or not at all), it flies again.
 */
function rollStep(sim: Sim, proj: Projectile, dir: 1 | -1, state: { left: number }): void {
  const terrain = sim.ctx.terrain;
  for (let budget = ROLL_SPEED * SIM_DT; budget > EPS && state.left > EPS; ) {
    const step = Math.min(1, budget, state.left);
    budget -= step;
    const { x, y } = proj.pos;
    const nx = x + dir * step;
    // The highest surface row it may climb to is y − floor(slope × step); the row above must be clear.
    const top = y - Math.floor(ROLL_MAX_SLOPE * step) - 1;
    if (terrain.isSolid(nx, top)) return explodeAndFinish(sim, proj);
    const ny = terrain.surfaceBelow(nx, top);
    if (ny === null || ny - y > ROLL_MAX_SLOPE * step) {
      proj.pos = { x: nx, y: y - 1 }; // just above the old surface, in the open column
      proj.move = undefined;
      return;
    }
    const unit = findContact(sim, proj.pos, { x: nx, y: ny }, { ignoreTerrain: true });
    if (unit) {
      proj.pos = unit.at;
      return explodeAndFinish(sim, proj, unit.unitId);
    }
    proj.pos = { x: nx, y: ny };
    state.left -= step;
  }
  if (state.left <= EPS) explodeAndFinish(sim, proj);
}

// --- split / rain -----------------------------------------------------------

const EXPLODE: WeaponBehavior = { kind: 'explode' };

/** Children keep the weapon (id, damage, radii) but simply explode on contact. */
function childWeapon(weapon: WeaponDef): WeaponDef {
  return { ...weapon, behavior: EXPLODE };
}

/** Replaces the projectile with `count` children at its position, fanned out in vx. */
export function splitAtApex(sim: Sim, proj: Projectile, b: Behavior<'split-apex'>): void {
  sim.finish(proj);
  const weapon = childWeapon(proj.weapon);
  for (let i = 0; i < b.count; i++) {
    const dvx = b.count > 1 ? b.spreadSpeed * ((2 * i) / (b.count - 1) - 1) : 0;
    sim.spawn(weapon, proj.pos, { x: proj.vel.x + dvx, y: proj.vel.y },
      { windFactor: proj.windFactor, gravityFactor: proj.gravityFactor, parent: proj.event.id });
  }
}

/** Replaces the projectile with `count` children at rest, spread evenly over `spread` units. */
export function rainAtApex(sim: Sim, proj: Projectile, b: Behavior<'rain-apex'>): void {
  sim.finish(proj);
  const weapon = childWeapon(proj.weapon);
  for (let i = 0; i < b.count; i++) {
    const dx = b.count > 1 ? -b.spread / 2 + (b.spread * i) / (b.count - 1) : 0;
    sim.spawn(weapon, { x: proj.pos.x + dx, y: proj.pos.y }, { x: 0, y: 0 }, { windFactor: 0, gravityFactor: 1, parent: proj.event.id });
  }
}

// --- drill ------------------------------------------------------------------

/** Material at the rounded point, like findContact's terrain test. */
function materialAt(terrain: Terrain, p: Vec2): Material {
  return terrain.get(Math.round(p.x), Math.round(p.y));
}

/** True when the circle (c, r) overlaps the unit's collision box. */
function circleTouchesUnit(c: Vec2, r: number, unit: UnitState): boolean {
  const h = unitCollisionBox(unit);
  const dx = c.x - Math.max(h.x0, Math.min(c.x, h.x1));
  const dy = c.y - Math.max(h.y0, Math.min(c.y, h.y1));
  return dx * dx + dy * dy <= r * r;
}

/**
 * On the first terrain contact, tunnels straight on at the contact speed, carving a circle every
 * DRILL_CARVE_EVERY units, until `length` units of dirt are drilled, a Hard cell is next, or it
 * exits into air after DRILL_MIN_BEFORE_EXIT units; then explodes. A unit counts as passed when
 * one of the tunnel circles overlaps its collision box (checked as the tip reaches each circle's
 * center); each passed unit takes passDamage once. A unit contact before any terrain explodes as usual.
 */
export function drill(sim: Sim, proj: Projectile, hit: Contact, b: Behavior<'drill'>): ContactResult {
  const terrain = sim.ctx.terrain;
  const speed = Math.hypot(proj.vel.x, proj.vel.y);
  if (hit.kind === 'unit' || speed === 0 || materialAt(terrain, hit.at) === MAT.Hard) {
    return explodeOnContact(sim, proj, hit);
  }

  const dir = { x: proj.vel.x / speed, y: proj.vel.y / speed };
  const entry = { x: hit.at.x, y: hit.at.y };
  const passed = new Set<string>();
  let travel = 0; // along the tunnel, from the entry
  let dirt = 0; // the part of travel that went through dirt
  let marks = 0; // circles carved so far (at travel 0, 8, 16, …)
  let reached = 0; // circles whose center the tip has reached (checked for passed units)

  const mark = (i: number): Vec2 => ({
    x: Math.round(entry.x + dir.x * i * DRILL_CARVE_EVERY), y: Math.round(entry.y + dir.y * i * DRILL_CARVE_EVERY),
  });
  const carveTo = (d: number) => {
    for (; marks * DRILL_CARVE_EVERY <= d; marks++) sim.carve({ kind: 'circle', ...mark(marks), r: DRILL_CARVE_RADIUS });
  };
  const passUnits = (d: number) => {
    for (; reached * DRILL_CARVE_EVERY <= d; reached++) {
      if (b.passDamage <= 0) continue;
      const c = mark(reached);
      const hits = sim.ctx.units.filter((unit) => unit.alive && !passed.has(unit.id) && circleTouchesUnit(c, DRILL_CARVE_RADIUS, unit));
      for (const unit of hits) passed.add(unit.id);
      if (hits.length > 0) applyDamage(sim, hits.map((unit) => ({ unit, raw: b.passDamage, direct: false })));
    }
  };
  const stop = (p: Projectile) => {
    carveTo(travel);
    explodeAndFinish(sim, p);
  };

  passUnits(0); // the entry circle
  proj.move = (_s, p) => {
    for (let budget = speed * SIM_DT; budget > EPS; ) {
      const ds = Math.min(1, budget);
      budget -= ds;
      const next = { x: p.pos.x + dir.x * ds, y: p.pos.y + dir.y * ds };
      const m = materialAt(terrain, next);
      if (m === MAT.Hard || (m === MAT.Empty && travel >= DRILL_MIN_BEFORE_EXIT)) return stop(p);
      p.pos = next;
      travel += ds;
      if (m === MAT.Dirt) dirt += ds;
      passUnits(travel);
      carveTo(travel - DRILL_CARVE_LAG);
      if (dirt >= b.length) return stop(p);
    }
  };
  return 'continue';
}

// --- beam --------------------------------------------------------------------

/**
 * At the contact point: a lightning strike down a shaft (carveColumn, at most shaftDepth deep
 * and stopping at Hard), then
 * strikeDamage to the first unit in the shaft, then units settle. No regular explosion.
 */
export function beam(sim: Sim, proj: Projectile, hit: Contact, b: Behavior<'beam'>): ContactResult {
  const x = Math.round(proj.pos.x);
  const y = Math.round(proj.pos.y);
  const toY = sim.ctx.terrain.carveColumn(x, b.halfWidth, y, y + b.shaftDepth);
  sim.emit({ type: 'strike', x, fromY: y, toY, weapon: proj.weapon.id });
  sim.record({ kind: 'column', x, halfWidth: b.halfWidth, fromY: y, toY });
  const target = struckUnit(sim, x, y, toY);
  applyDamage(sim, target ? [{ unit: target, raw: b.strikeDamage, direct: target.id === hit.unitId }] : []);
  return 'remove';
}

/**
 * The nearest (highest) alive unit whose collision box spans x, with its top at or below
 * y − UNIT_COLLISION_HEIGHT (so a unit the beam landed on counts) and no lower than toY (the strike
 * stops at Hard).
 */
function struckUnit(sim: Sim, x: number, y: number, toY: number): UnitState | undefined {
  let best: { unit: UnitState; top: number } | undefined;
  for (const unit of sim.ctx.units) {
    if (!unit.alive) continue;
    const h = unitCollisionBox(unit);
    if (x < h.x0 || x > h.x1 || h.y0 < y - UNIT_COLLISION_HEIGHT || h.y0 > toY) continue;
    if (!best || h.y0 < best.top) best = { unit, top: h.y0 };
  }
  return best?.unit;
}
