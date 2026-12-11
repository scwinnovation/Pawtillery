import type { Vec2 } from './math';
import type { Terrain, TerrainChange } from './terrain';
import { VEHICLES, type ShotSlot } from './vehicles';
import { WEAPONS, type WeaponDef, type WeaponId } from './weapons';
import {
  SIM_DT, MAX_SIM_SECONDS, type Wind,
  barrelTip, isOutOfWorld, launchVelocity, stepBody,
} from './physics';
import { type UnitState, UNIT_HEIGHT, unitCollisionBox, settleUnit } from './unit';
import { bounce, drill, explodeOnContact, rainAtApex, roll, splitAtApex, beam } from './shot-behaviors';

export type ShotEvent =
  /** `parent`: the projectile this one split from (Seed Rain's seeds, popcorn sub-shells); absent for a launched shot. */
  | { t: number; type: 'projectile'; id: number; weapon: WeaponId; path: [number, number][]; parent?: number }
  | { t: number; type: 'explosion'; x: number; y: number; radius: number; weapon: WeaponId }
  | { t: number; type: 'terrain'; change: TerrainChange }
  | { t: number; type: 'damage'; unitId: string; amount: number; hpAfter: number; direct: boolean }
  | { t: number; type: 'fall'; unitId: string; fromY: number; toY: number | null }
  | { t: number; type: 'death'; unitId: string; cause: 'hp' | 'void' | 'forfeit' }
  | { t: number; type: 'teleport'; unitId: string; x: number; y: number }
  | { t: number; type: 'heal'; unitId: string; amount: number; hpAfter: number }
  | { t: number; type: 'bounce'; x: number; y: number }
  | { t: number; type: 'strike'; x: number; fromY: number; toY: number; weapon: WeaponId };

/** A ShotEvent without its time; Sim.emit stamps the current t. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type ShotEventBody = DistributiveOmit<ShotEvent, 't'>;

export interface ShotInput {
  shooterId: string;
  slot: ShotSlot;
  angle: number;
  power: number;
  mods: { double: boolean; teleport: boolean; powerSpice: boolean };
}

export interface ShotContext { terrain: Terrain; units: UnitState[]; wind: Wind; suddenDeath: boolean }

export interface ShotOutcome {
  events: ShotEvent[];
  durationMs: number;
  terrainChanges: TerrainChange[];
  dealtToEnemies: number;
  /** Applied damage per unit that took any (friend, foe or self). */
  takenByUnit: Record<string, number>;
}

export const DIRECT_HIT_BONUS = 1.2;
export const POWER_SPICE_FACTOR = 1.25;
/**
 * The shooter's own hitbox does not block projectiles for this long after the run's launch
 * (measured from the launch, so children spawned later get no fresh window).
 */
export const SHOOTER_GRACE_S = 0.25;
/** Gap between the end of the first run and the start of the second (double shot / sudden death). */
export const DOUBLE_GAP_MS = 500;
/** Time added after the last thing happens, so the client can finish animating. */
export const SETTLE_TAIL_MS = 900;
const MAX_STEPS = Math.round(MAX_SIM_SECONDS / SIM_DT);

/**
 * The teleport item for the current run. armed: the first projectile to land (terrain or unit)
 * moves the shooter there instead of acting. spent: after that, every projectile of the run is
 * inert and vanishes on contact. off: projectiles behave by their weapon.
 */
export type TeleportState = 'off' | 'armed' | 'spent';

export interface Projectile {
  id: number;
  weapon: WeaponDef;
  pos: Vec2;
  vel: Vec2;
  /** Per-projectile physics factors (default to the weapon's; rain children override them). */
  windFactor: number;
  gravityFactor: number;
  /** Terrain contacts a behavior already answered with 'continue' (bounces, the roll start). */
  landings: number;
  /** Steps flown since it spawned. */
  age: number;
  done: boolean;
  /** Its `projectile` event; the path grows while it flies. */
  event: Extract<ShotEvent, { type: 'projectile' }>;
  /** The age of the last path sample, so the final point is never pushed twice. */
  sampledAge: number;
  /**
   * Custom movement (e.g. roll, drill). When set, it replaces the ballistic step: it moves
   * pos/vel itself and handles its own contacts (via findContact), explosions and finish.
   * Clear it to return to ballistic flight. The loop still removes the projectile if it
   * leaves the world, then calls onStep and samples the path as usual.
   */
  move?: Mover;
}

export type Mover = (sim: Sim, proj: Projectile) => void;

export interface Contact {
  kind: 'terrain' | 'unit';
  unitId?: string;
  /** The first sample that touched (inside the solid cell or the hitbox). */
  at: Vec2;
  /**
   * The last sample before `at`, which touched nothing the sweep checks (or the segment start
   * when the very first sample touched). A bounce can safely resume from here.
   */
  free: Vec2;
}
export type ContactResult = 'remove' | 'continue';

export interface ContactOptions {
  /** Pass through terrain (drilling): only units can be contacted. */
  ignoreTerrain?: boolean;
  /** Units that cannot be contacted (e.g. ones a drill already passed). */
  ignoreUnitIds?: ReadonlySet<string>;
}

export interface SpawnOptions {
  /** Start later than now (multi interval). The projectile event is emitted when it starts. */
  delayMs?: number;
  windFactor?: number;
  gravityFactor?: number;
  /** The id of the projectile this one split from; recorded on its event, nothing else. */
  parent?: number;
}

/**
 * The state of one shot simulation (all runs of a double shot).
 * Internal API for weapon behaviors (Task 7); not re-exported from index.ts.
 */
export class Sim {
  readonly events: ShotEvent[] = [];
  readonly terrainChanges: TerrainChange[] = [];
  readonly takenByUnit: Record<string, number> = {};
  dealtToEnemies = 0;
  /** Flying projectiles. */
  readonly projectiles: Projectile[] = [];
  /** Projectiles waiting for their start step. */
  private readonly pending: { proj: Projectile; startStep: number }[] = [];
  /** Steps taken in the current run. */
  step = 0;
  /** Start time of the current run, ms since shot start. */
  runOffsetMs = 0;
  /** Latest time of any event or projectile end. */
  endT = 0;
  teleport: TeleportState = 'off';
  private nextId = 0;

  constructor(readonly ctx: ShotContext, readonly shooter: UnitState, readonly powerSpice: boolean) {}

  now(): number {
    return Math.round(this.step * 1000 * SIM_DT) + this.runOffsetMs;
  }

  emit(body: ShotEventBody): void {
    const t = this.now();
    this.events.push({ t, ...body } as ShotEvent);
    this.endT = Math.max(this.endT, t);
  }

  startRun(offsetMs: number): void {
    this.step = 0;
    this.runOffsetMs = offsetMs;
  }

  /** True while the shooter's own hitbox is ignored (SHOOTER_GRACE_S since the run's launch). */
  shooterGrace(): boolean {
    return this.step * SIM_DT < SHOOTER_GRACE_S;
  }

  hasWork(): boolean {
    return this.projectiles.length > 0 || this.pending.length > 0;
  }

  /** Adds a projectile at pos. With no delay it starts now and moves from the next step. */
  spawn(weapon: WeaponDef, pos: Vec2, vel: Vec2, opts: SpawnOptions = {}): Projectile {
    const proj: Projectile = {
      id: this.nextId++,
      weapon,
      pos: { x: pos.x, y: pos.y },
      vel: { x: vel.x, y: vel.y },
      windFactor: opts.windFactor ?? weapon.windFactor,
      gravityFactor: opts.gravityFactor ?? weapon.gravityFactor,
      landings: 0,
      age: 0,
      done: false,
      event: { t: 0, type: 'projectile', id: 0, weapon: weapon.id, path: [] },
      sampledAge: 0,
    };
    if (opts.parent !== undefined) proj.event.parent = opts.parent;
    const delaySteps = Math.round((opts.delayMs ?? 0) / 1000 / SIM_DT);
    if (delaySteps > 0) this.pending.push({ proj, startStep: this.step + delaySteps });
    else this.start(proj);
    return proj;
  }

  /** Starts pending projectiles whose time has come. */
  startPending(): void {
    for (let i = 0; i < this.pending.length; ) {
      const p = this.pending[i]!;
      if (p.startStep <= this.step) {
        this.pending.splice(i, 1);
        this.start(p.proj);
      } else i++;
    }
  }

  /** Ends a projectile's flight: records its final position. Idempotent. */
  finish(proj: Projectile): void {
    if (proj.done) return;
    proj.done = true;
    const i = this.projectiles.indexOf(proj);
    if (i >= 0) this.projectiles.splice(i, 1);
    if (proj.sampledAge !== proj.age) this.sample(proj);
    this.endT = Math.max(this.endT, this.now());
  }

  /** Ends the run: projectiles still flying are cut off, pending ones never start. */
  abortAll(): void {
    for (const p of [...this.projectiles]) this.finish(p);
    this.pending.length = 0;
  }

  sample(proj: Projectile): void {
    proj.event.path.push([Math.round(proj.pos.x), Math.round(proj.pos.y)]);
    proj.sampledAge = proj.age;
  }

  /** Applies a terrain change and records it. */
  carve(change: TerrainChange): void {
    this.ctx.terrain.apply(change);
    this.record(change);
  }

  /** Records a change already applied to the terrain (terrainChanges + `terrain` event). */
  record(change: TerrainChange): void {
    this.terrainChanges.push(change);
    this.emit({ type: 'terrain', change });
  }

  /** Emits a damage event with the raw amount; stats count only the applied part. Does not kill. */
  hurt(unit: UnitState, amount: number, direct: boolean): void {
    const applied = Math.min(amount, unit.hp);
    unit.hp = Math.max(0, unit.hp - amount);
    this.emit({ type: 'damage', unitId: unit.id, amount, hpAfter: unit.hp, direct });
    this.takenByUnit[unit.id] = (this.takenByUnit[unit.id] ?? 0) + applied;
    if (unit.team !== this.shooter.team) {
      this.shooter.stats.damageDealt += applied;
      this.dealtToEnemies += applied;
    }
  }

  kill(unit: UnitState, cause: 'hp' | 'void'): void {
    unit.alive = false;
    this.emit({ type: 'death', unitId: unit.id, cause });
    if (unit.team !== this.shooter.team) this.shooter.stats.kills += 1;
  }

  /** Drops every alive unit onto the terrain; units with nothing below die. */
  settleAll(): void {
    for (const unit of this.ctx.units) {
      if (!unit.alive) continue;
      const { fromY, toY } = settleUnit(unit, this.ctx.terrain);
      if (toY === fromY) continue;
      this.emit({ type: 'fall', unitId: unit.id, fromY, toY });
      if (toY === null) this.kill(unit, 'void');
    }
  }

  outcome(): ShotOutcome {
    return {
      events: [...this.events].sort((a, b) => a.t - b.t), // stable: same-t causal order kept
      durationMs: this.endT + SETTLE_TAIL_MS,
      terrainChanges: this.terrainChanges,
      dealtToEnemies: this.dealtToEnemies,
      takenByUnit: this.takenByUnit,
    };
  }

  private start(proj: Projectile): void {
    proj.event.t = this.now();
    proj.event.id = proj.id;
    this.projectiles.push(proj);
    this.events.push(proj.event);
    this.endT = Math.max(this.endT, proj.event.t);
    this.sample(proj);
  }
}

/** Damage before the power spice and rounding. */
export interface DamageHit { unit: UnitState; raw: number; direct: boolean }

/**
 * Applies damage: × power spice, rounded, 0 skipped → damage events → hp deaths → settle units.
 * Settles even when nothing is hit (the caller may have carved terrain).
 */
export function applyDamage(sim: Sim, hits: readonly DamageHit[]): void {
  const spice = sim.powerSpice ? POWER_SPICE_FACTOR : 1;
  const hurt: UnitState[] = [];
  for (const { unit, raw, direct } of hits) {
    if (!unit.alive) continue;
    const amount = Math.round(raw * spice);
    if (amount <= 0) continue;
    sim.hurt(unit, amount, direct);
    hurt.push(unit);
  }
  for (const unit of hurt) if (unit.alive && unit.hp <= 0) sim.kill(unit, 'hp');
  sim.settleAll();
}

/**
 * Explosion at (x, y): explosion event → crater → damage → hp deaths → settle units.
 * `damage` overrides the weapon's base damage; `directUnitId` takes the full direct-hit damage.
 */
export function explode(
  sim: Sim, x: number, y: number, weapon: WeaponDef,
  opts: { damage?: number; directUnitId?: string } = {},
): void {
  const ex = Math.round(x);
  const ey = Math.round(y);
  sim.emit({ type: 'explosion', x: ex, y: ey, radius: weapon.blastRadius, weapon: weapon.id });
  if (weapon.craterRadius > 0) sim.carve({ kind: 'circle', x: ex, y: ey, r: weapon.craterRadius });

  const base = opts.damage ?? weapon.damage;
  const hits: DamageHit[] = [];
  for (const unit of sim.ctx.units) {
    if (!unit.alive) continue;
    if (unit.id === opts.directUnitId) {
      hits.push({ unit, raw: base * DIRECT_HIT_BONUS, direct: true });
      continue;
    }
    const dist = Math.hypot(unit.x - ex, unit.y - UNIT_HEIGHT / 2 - ey);
    if (dist < weapon.blastRadius) hits.push({ unit, raw: base * (1 - dist / weapon.blastRadius), direct: false });
  }
  applyDamage(sim, hits);
}

// ---------------------------------------------------------------------------
// Weapon behavior dispatch. The behaviors live in shot-behaviors.ts.

/**
 * Called once per step for a projectile that is still flying after movement and contact checks.
 * prevVy is its vertical velocity before this step's movement.
 */
function onStep(sim: Sim, proj: Projectile, prevVy: number): void {
  const b = proj.weapon.behavior;
  const apex = prevVy < 0 && proj.vel.y >= 0;
  if (!apex) return;
  if (b.kind === 'split-apex') splitAtApex(sim, proj, b);
  else if (b.kind === 'rain-apex') rainAtApex(sim, proj, b);
}

/**
 * Called when a ballistic projectile touches terrain or a unit (and teleport did not take the
 * contact). proj.pos is hit.at. To keep going ('continue'), a behavior either changes vel and
 * resumes from hit.free (bounce) or sets proj.move to take over movement (roll, drill).
 */
function onContact(sim: Sim, proj: Projectile, hit: Contact): ContactResult {
  const b = proj.weapon.behavior;
  switch (b.kind) {
    case 'bounce': return bounce(sim, proj, hit, b);
    case 'roll': return roll(sim, proj, hit, b);
    case 'drill': return drill(sim, proj, hit, b);
    case 'beam': return beam(sim, proj, hit, b);
    // explode, multi, and split/rain (and their children): explode on contact.
    default: return explodeOnContact(sim, proj, hit);
  }
}

// ---------------------------------------------------------------------------

/**
 * Walks the segment from → to in ≤ 1-unit samples (from itself is not tested) and returns the
 * first contact, or null. A sample touches an alive unit inside its collision box (checked first), or
 * terrain solid at the rounded point. The shooter is skipped during the run's launch grace.
 */
export function findContact(sim: Sim, from: Vec2, to: Vec2, opts: ContactOptions = {}): Contact | null {
  const { terrain, units } = sim.ctx;
  const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y)));
  const shooterGrace = sim.shooterGrace();
  let free = { x: from.x, y: from.y };
  for (let i = 1; i <= n; i++) {
    const at = { x: from.x + ((to.x - from.x) * i) / n, y: from.y + ((to.y - from.y) * i) / n };
    for (const unit of units) {
      if (!unit.alive || (shooterGrace && unit === sim.shooter) || opts.ignoreUnitIds?.has(unit.id)) continue;
      const b = unitCollisionBox(unit);
      if (at.x >= b.x0 && at.x <= b.x1 && at.y >= b.y0 && at.y <= b.y1) {
        return { kind: 'unit', unitId: unit.id, at, free };
      }
    }
    if (!opts.ignoreTerrain && terrain.isSolid(Math.round(at.x), Math.round(at.y))) {
      return { kind: 'terrain', at, free };
    }
    free = at;
  }
  return null;
}

function teleportShooter(sim: Sim, at: Vec2): void {
  const s = sim.shooter;
  s.x = Math.round(at.x);
  s.y = Math.round(at.y); // settles from impact y − 50
  const { toY } = settleUnit(s, sim.ctx.terrain);
  sim.emit({ type: 'teleport', unitId: s.id, x: s.x, y: s.y });
  if (toY === null) sim.kill(s, 'void');
}

function contact(sim: Sim, proj: Projectile, hit: Contact): ContactResult {
  if (sim.teleport === 'armed') {
    sim.teleport = 'spent';
    teleportShooter(sim, proj.pos);
    return 'remove';
  }
  if (sim.teleport === 'spent') return 'remove';
  return onContact(sim, proj, hit);
}

/** Default movement: gravity + wind, then the first contact along the way. */
function ballisticMove(sim: Sim, proj: Projectile): void {
  const from = { x: proj.pos.x, y: proj.pos.y };
  stepBody(proj.pos, proj.vel, sim.ctx.wind, proj, SIM_DT);
  const hit = findContact(sim, from, proj.pos);
  if (!hit) return;
  proj.pos = { x: hit.at.x, y: hit.at.y };
  if (contact(sim, proj, hit) === 'remove') sim.finish(proj);
}

/** One fixed step for one projectile: move (ballistic or custom), out-of-world, behavior step, path sample. */
function advance(sim: Sim, proj: Projectile): void {
  const { terrain } = sim.ctx;
  proj.age += 1;
  const prevVy = proj.vel.y;
  if (proj.move) proj.move(sim, proj);
  else ballisticMove(sim, proj);
  if (proj.done) return;
  if (isOutOfWorld(proj.pos, terrain.width, terrain.height)) {
    sim.finish(proj);
    return;
  }
  onStep(sim, proj, prevVy);
  if (!proj.done && proj.age % 2 === 0) sim.sample(proj);
}

/** Fires the input's weapon from the shooter's current barrel. */
function launch(sim: Sim, input: ShotInput): void {
  const shooter = sim.shooter;
  const vehicle = VEHICLES[shooter.vehicle];
  const weapon = WEAPONS[vehicle.shots[input.slot]];
  const origin = barrelTip(shooter, input.angle);
  const maxSpeed = vehicle.maxSpeed * weapon.speedFactor;

  const b = weapon.behavior;
  const volley = b.kind === 'multi'
    ? Array.from({ length: b.count }, (_, i) => ({
        angleOffset: b.count > 1 ? -b.spreadDeg / 2 + (b.spreadDeg * i) / (b.count - 1) : 0,
        delayMs: i * b.intervalMs,
      }))
    : [{ angleOffset: 0, delayMs: 0 }];

  for (const { angleOffset, delayMs } of volley) {
    const vel = launchVelocity(input.angle + angleOffset, shooter.facing, input.power, maxSpeed);
    sim.spawn(weapon, origin, vel, { delayMs });
  }
}

/** Runs the current run's projectiles until none remain or MAX_SIM_SECONDS passes. */
export function runSim(sim: Sim): void {
  while (sim.hasWork() && sim.step < MAX_STEPS) {
    sim.step += 1;
    for (const proj of [...sim.projectiles]) if (!proj.done) advance(sim, proj);
    sim.startPending();
  }
  sim.abortAll();
}

/**
 * Authoritative shot simulation. Mutates ctx.terrain and ctx.units (hp, alive, x/y, angle, stats).
 */
export function simulateShot(ctx: ShotContext, input: ShotInput): ShotOutcome {
  const shooter = ctx.units.find((c) => c.id === input.shooterId);
  if (!shooter) throw new Error(`unknown shooter ${input.shooterId}`);
  shooter.angle = input.angle;
  shooter.stats.shotsFired += 1;

  const sim = new Sim(ctx, shooter, input.mods.powerSpice);
  const runs = input.mods.double || ctx.suddenDeath ? 2 : 1;
  for (let r = 0; r < runs && shooter.alive; r++) {
    if (r > 0) sim.startRun(sim.endT + DOUBLE_GAP_MS);
    // Teleport replaces only the first run's shot (a sudden-death second run fires normally).
    sim.teleport = input.mods.teleport && r === 0 ? 'armed' : 'off';
    launch(sim, input);
    runSim(sim);
  }
  return sim.outcome();
}
