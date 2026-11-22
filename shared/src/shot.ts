import type { Vec2 } from './math';
import type { Terrain, TerrainChange } from './terrain';
import { VEHICLES, type ShotSlot } from './vehicles';
import { WEAPONS, type WeaponDef, type WeaponId } from './weapons';
import {
  SIM_DT, MAX_SIM_SECONDS, type Wind,
  barrelTip, isOutOfWorld, launchVelocity, stepBody,
} from './physics';
import { type CatState, CAT_HEIGHT, catHitbox, settleCat } from './cat';

export type ShotEvent =
  | { t: number; type: 'projectile'; id: number; weapon: WeaponId; path: [number, number][] }
  | { t: number; type: 'explosion'; x: number; y: number; radius: number }
  | { t: number; type: 'terrain'; change: TerrainChange }
  | { t: number; type: 'damage'; catId: string; amount: number; hpAfter: number; direct: boolean }
  | { t: number; type: 'fall'; catId: string; fromY: number; toY: number | null }
  | { t: number; type: 'death'; catId: string; cause: 'hp' | 'void' | 'forfeit' }
  | { t: number; type: 'teleport'; catId: string; x: number; y: number }
  | { t: number; type: 'heal'; catId: string; amount: number; hpAfter: number }
  | { t: number; type: 'bounce'; x: number; y: number }
  | { t: number; type: 'strike'; x: number; fromY: number; toY: number };

/** A ShotEvent without its time; Sim.emit stamps the current t. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type ShotEventBody = DistributiveOmit<ShotEvent, 't'>;

export interface ShotInput {
  shooterId: string;
  slot: ShotSlot;
  angle: number;
  power: number;
  mods: { double: boolean; teleport: boolean; powerClaw: boolean };
}

export interface ShotContext { terrain: Terrain; cats: CatState[]; wind: Wind; suddenDeath: boolean }

export interface ShotOutcome {
  events: ShotEvent[];
  durationMs: number;
  terrainChanges: TerrainChange[];
  dealtToEnemies: number;
  /** Applied damage per cat that took any (friend, foe or self). */
  takenByCat: Record<string, number>;
}

export const DIRECT_HIT_BONUS = 1.2;
export const POWER_CLAW_FACTOR = 1.25;
/** The shooter's own hitbox does not block a projectile for this long after it spawns. */
export const SHOOTER_GRACE_S = 0.25;
/** Gap between the end of the first run and the start of the second (double shot / sudden death). */
export const DOUBLE_GAP_MS = 500;
/** Time added after the last thing happens, so the client can finish animating. */
export const SETTLE_TAIL_MS = 600;
const MAX_STEPS = Math.round(MAX_SIM_SECONDS / SIM_DT);

/**
 * normal: behaves by its weapon. teleport: on impact moves the shooter there instead.
 * inert: the other projectiles of a teleport shot; vanish on impact.
 */
export type ProjectileRole = 'normal' | 'teleport' | 'inert';

export interface Projectile {
  id: number;
  weapon: WeaponDef;
  pos: Vec2;
  vel: Vec2;
  /** Per-projectile physics factors (default to the weapon's; rain children override them). */
  windFactor: number;
  gravityFactor: number;
  role: ProjectileRole;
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
  kind: 'terrain' | 'cat';
  catId?: string;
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
  /** Pass through terrain (drilling): only cats can be contacted. */
  ignoreTerrain?: boolean;
  /** Cats that cannot be contacted (e.g. ones a drill already passed). */
  ignoreCatIds?: ReadonlySet<string>;
}

export interface SpawnOptions {
  /** Start later than now (multi interval). The projectile event is emitted when it starts. */
  delayMs?: number;
  role?: ProjectileRole;
  windFactor?: number;
  gravityFactor?: number;
}

/**
 * The state of one shot simulation (all runs of a double shot).
 * Internal API for weapon behaviors (Task 7); not re-exported from index.ts.
 */
export class Sim {
  readonly events: ShotEvent[] = [];
  readonly terrainChanges: TerrainChange[] = [];
  readonly takenByCat: Record<string, number> = {};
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
  private nextId = 0;

  constructor(readonly ctx: ShotContext, readonly shooter: CatState, readonly powerClaw: boolean) {}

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
      role: opts.role ?? 'normal',
      age: 0,
      done: false,
      event: { t: 0, type: 'projectile', id: 0, weapon: weapon.id, path: [] },
      sampledAge: 0,
    };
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
    this.terrainChanges.push(change);
    this.emit({ type: 'terrain', change });
  }

  /** Emits a damage event with the raw amount; stats count only the applied part. Does not kill. */
  hurt(cat: CatState, amount: number, direct: boolean): void {
    const applied = Math.min(amount, cat.hp);
    cat.hp = Math.max(0, cat.hp - amount);
    this.emit({ type: 'damage', catId: cat.id, amount, hpAfter: cat.hp, direct });
    this.takenByCat[cat.id] = (this.takenByCat[cat.id] ?? 0) + applied;
    if (cat.team !== this.shooter.team) {
      this.shooter.stats.damageDealt += applied;
      this.dealtToEnemies += applied;
    }
  }

  kill(cat: CatState, cause: 'hp' | 'void'): void {
    cat.alive = false;
    this.emit({ type: 'death', catId: cat.id, cause });
    if (cat.team !== this.shooter.team) this.shooter.stats.kills += 1;
  }

  /** Drops every alive cat onto the terrain; cats with nothing below die. */
  settleAll(): void {
    for (const cat of this.ctx.cats) {
      if (!cat.alive) continue;
      const { fromY, toY } = settleCat(cat, this.ctx.terrain);
      if (toY === fromY) continue;
      this.emit({ type: 'fall', catId: cat.id, fromY, toY });
      if (toY === null) this.kill(cat, 'void');
    }
  }

  outcome(): ShotOutcome {
    return {
      events: [...this.events].sort((a, b) => a.t - b.t), // stable: same-t causal order kept
      durationMs: this.endT + SETTLE_TAIL_MS,
      terrainChanges: this.terrainChanges,
      dealtToEnemies: this.dealtToEnemies,
      takenByCat: this.takenByCat,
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

/**
 * Explosion at (x, y): explosion event → crater → damage → hp deaths → settle cats.
 * `damage` overrides the weapon's base damage; `directCatId` takes the full direct-hit damage.
 */
export function explode(
  sim: Sim, x: number, y: number, weapon: WeaponDef,
  opts: { damage?: number; directCatId?: string } = {},
): void {
  const ex = Math.round(x);
  const ey = Math.round(y);
  sim.emit({ type: 'explosion', x: ex, y: ey, radius: weapon.blastRadius });
  if (weapon.craterRadius > 0) sim.carve({ kind: 'circle', x: ex, y: ey, r: weapon.craterRadius });

  const base = opts.damage ?? weapon.damage;
  const claw = sim.powerClaw ? POWER_CLAW_FACTOR : 1;
  const hurt: CatState[] = [];
  for (const cat of sim.ctx.cats) {
    if (!cat.alive) continue;
    const direct = cat.id === opts.directCatId;
    let raw: number;
    if (direct) {
      raw = base * DIRECT_HIT_BONUS;
    } else {
      const dist = Math.hypot(cat.x - ex, cat.y - CAT_HEIGHT / 2 - ey);
      if (dist >= weapon.blastRadius) continue;
      raw = base * (1 - dist / weapon.blastRadius);
    }
    const amount = Math.round(raw * claw);
    if (amount <= 0) continue;
    sim.hurt(cat, amount, direct);
    hurt.push(cat);
  }
  for (const cat of hurt) if (cat.hp <= 0) sim.kill(cat, 'hp');
  sim.settleAll();
}

// ---------------------------------------------------------------------------
// Weapon behavior hooks. Task 7 dispatches the other behavior kinds here
// (bounce, roll, split-apex, rain-apex, drill, zap).

/** Called once per step for a projectile that is still flying after movement and contact checks. */
function onStep(_sim: Sim, _proj: Projectile): void {
  // explode / multi: nothing per step.
}

/**
 * Called when a normal ballistic projectile touches terrain or a cat. proj.pos is hit.at.
 * To keep going ('continue'), a behavior either changes vel and resumes from hit.free (bounce)
 * or sets proj.move to take over movement (roll, drill).
 */
function onContact(sim: Sim, proj: Projectile, hit: Contact): ContactResult {
  switch (proj.weapon.behavior.kind) {
    // 'explode', 'multi', and (until Task 7) every other kind: explode on contact.
    default:
      explode(sim, proj.pos.x, proj.pos.y, proj.weapon, { directCatId: hit.catId });
      return 'remove';
  }
}

// ---------------------------------------------------------------------------

/**
 * Walks the segment from → to in ≤ 1-unit samples (from itself is not tested) and returns the
 * first contact, or null. A sample touches an alive cat inside its hitbox (checked first), or
 * terrain solid at the rounded point. The shooter is skipped while the projectile is young.
 * Does not move the projectile.
 */
export function findContact(
  sim: Sim, proj: Projectile, from: Vec2, to: Vec2, opts: ContactOptions = {},
): Contact | null {
  const { terrain, cats } = sim.ctx;
  const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y)));
  const shooterGrace = proj.age * SIM_DT < SHOOTER_GRACE_S;
  let free = { x: from.x, y: from.y };
  for (let i = 1; i <= n; i++) {
    const at = { x: from.x + ((to.x - from.x) * i) / n, y: from.y + ((to.y - from.y) * i) / n };
    for (const cat of cats) {
      if (!cat.alive || (shooterGrace && cat === sim.shooter) || opts.ignoreCatIds?.has(cat.id)) continue;
      const b = catHitbox(cat);
      if (at.x >= b.x0 && at.x <= b.x1 && at.y >= b.y0 && at.y <= b.y1) {
        return { kind: 'cat', catId: cat.id, at, free };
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
  const { toY } = settleCat(s, sim.ctx.terrain);
  sim.emit({ type: 'teleport', catId: s.id, x: s.x, y: s.y });
  if (toY === null) sim.kill(s, 'void');
}

function contact(sim: Sim, proj: Projectile, hit: Contact): ContactResult {
  if (proj.role === 'teleport') {
    teleportShooter(sim, proj.pos);
    return 'remove';
  }
  if (proj.role === 'inert') return 'remove';
  return onContact(sim, proj, hit);
}

/** Default movement: gravity + wind, then the first contact along the way. */
function ballisticMove(sim: Sim, proj: Projectile): void {
  const from = { x: proj.pos.x, y: proj.pos.y };
  stepBody(proj.pos, proj.vel, sim.ctx.wind, proj, SIM_DT);
  const hit = findContact(sim, proj, from, proj.pos);
  if (!hit) return;
  proj.pos = { x: hit.at.x, y: hit.at.y };
  if (contact(sim, proj, hit) === 'remove') sim.finish(proj);
}

/** One fixed step for one projectile: move (ballistic or custom), out-of-world, behavior step, path sample. */
function advance(sim: Sim, proj: Projectile): void {
  const { terrain } = sim.ctx;
  proj.age += 1;
  if (proj.move) proj.move(sim, proj);
  else ballisticMove(sim, proj);
  if (proj.done) return;
  if (isOutOfWorld(proj.pos, terrain.width, terrain.height)) {
    sim.finish(proj);
    return;
  }
  onStep(sim, proj);
  if (!proj.done && proj.age % 2 === 0) sim.sample(proj);
}

/** Fires the input's weapon from the shooter's current barrel. */
function launch(sim: Sim, input: ShotInput, teleport: boolean): void {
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

  volley.forEach(({ angleOffset, delayMs }, i) => {
    const vel = launchVelocity(input.angle + angleOffset, shooter.facing, input.power, maxSpeed);
    const role: ProjectileRole = !teleport ? 'normal' : i === 0 ? 'teleport' : 'inert';
    sim.spawn(weapon, origin, vel, { delayMs, role });
  });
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
 * Authoritative shot simulation. Mutates ctx.terrain and ctx.cats (hp, alive, x/y, angle, stats).
 */
export function simulateShot(ctx: ShotContext, input: ShotInput): ShotOutcome {
  const shooter = ctx.cats.find((c) => c.id === input.shooterId);
  if (!shooter) throw new Error(`unknown shooter ${input.shooterId}`);
  shooter.angle = input.angle;
  shooter.stats.shotsFired += 1;

  const sim = new Sim(ctx, shooter, input.mods.powerClaw);
  const runs = input.mods.double || ctx.suddenDeath ? 2 : 1;
  for (let r = 0; r < runs && shooter.alive; r++) {
    if (r > 0) sim.startRun(sim.endT + DOUBLE_GAP_MS);
    launch(sim, input, input.mods.teleport && r === 0);
    runSim(sim);
  }
  return sim.outcome();
}
