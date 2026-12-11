import { WEAPONS, weaponInfo, type ShotEvent, type ShotSlot, type VehicleId, type WeaponId } from '@game/shared';
import type { Bend } from './time-warp';

/**
 * The impact plan: a shot's server events become a list of impacts and the time bends (hit-stops,
 * one slow-motion window) the presentation clock plays. Pure and deterministic: it depends only
 * on the events and the enemy units' positions at shot start. Times are presentation ms, which
 * equal the event `t`.
 */
export interface Impact {
  t: number;
  kind: 'explosion' | 'strike';
  x: number;
  y: number;
  radius: number;
  weapon: WeaponId;
  vehicle: VehicleId;
  slot: ShotSlot;
  direct: boolean;
  /** 0-based position in the shot's impact list. */
  index: number;
  /** 0-based run index: a shot has a second run when a Double Shot item or sudden death fires again. */
  run: number;
  /** The run's first SS explosion: the one that gets the SS blast ring (a strike never does). */
  ssLayer: boolean;
  /** The run's first SS-or-direct impact (a strike included): it gets the comic word and the screen flash. */
  headline: boolean;
}

/**
 * The quiet gap before a second run: a mirror of shared's `DOUBLE_GAP_MS` in shot.ts, which the
 * shared package does not export and this client-only pass may not change.
 */
export const DOUBLE_GAP_MS = 500;
export const HIT_STOP_MS: Record<ShotSlot, number> = { s1: 60, s2: 80, ss: 140 };
export const DIRECT_STOP_MS = 40;
export const FREEZE_GAP_MS = 150;
export const SLOW_RANGE = 140;
export const SLOW_LEAD_MS = 250;
export const SLOW_FACTOR = 0.6;

/**
 * Explosions and strikes in event order. A strike's point is (x, fromY) with radius 0.
 * `direct` is true when a `damage` event with `direct: true` shares the impact's `t`; if several
 * impacts share that `t`, only the first of them carries the flag.
 *
 * A new run starts at a `projectile` event with no `parent` that is at least DOUBLE_GAP_MS past
 * every earlier event (and is not the first event). The server starts a second run at
 * `endT + DOUBLE_GAP_MS`, while the gaps inside a run stay under that: volley shells are at most
 * 300 ms apart and split children carry a `parent`. `ssLayer` and `headline` are given once per run.
 */
export function findImpacts(events: readonly ShotEvent[]): Impact[] {
  const directAt = new Set<number>();
  for (const e of events) if (e.type === 'damage' && e.direct) directAt.add(e.t);
  const out: Impact[] = [];
  let run = 0;
  let maxT = -Infinity;
  let ssGiven = false;
  let headlineGiven = false;
  for (const [i, e] of events.entries()) {
    if (e.type === 'projectile' && e.parent === undefined && i > 0 && e.t >= maxT + DOUBLE_GAP_MS) {
      run++;
      ssGiven = false;
      headlineGiven = false;
    }
    maxT = Math.max(maxT, e.t);
    if (e.type !== 'explosion' && e.type !== 'strike') continue;
    const direct = directAt.delete(e.t);
    const { vehicle, slot } = weaponInfo(e.weapon);
    const ssLayer = e.type === 'explosion' && slot === 'ss' && !ssGiven;
    const headline = (slot === 'ss' || direct) && !headlineGiven;
    if (ssLayer) ssGiven = true;
    if (headline) headlineGiven = true;
    const base = { t: e.t, weapon: e.weapon, vehicle, slot, direct, index: out.length, run, ssLayer, headline };
    out.push(e.type === 'explosion'
      ? { ...base, kind: 'explosion', x: e.x, y: e.y, radius: e.radius }
      : { ...base, kind: 'strike', x: e.x, y: e.fromY, radius: 0 });
  }
  return out;
}

/**
 * A freeze per impact (slot length, +DIRECT_STOP_MS on a direct hit), skipping any within
 * FREEZE_GAP_MS of the previous kept freeze; plus one slow window [t - SLOW_LEAD_MS, t] before
 * the first impact point within SLOW_RANGE of an enemy unit's position at shot start.
 */
export function planBends(
  impacts: readonly Impact[],
  enemies: readonly { x: number; y: number }[],
): Bend[] {
  const bends: Bend[] = [];
  let lastFreeze = -Infinity;
  let slowed = false;
  for (const im of impacts) {
    if (im.t - lastFreeze >= FREEZE_GAP_MS) {
      bends.push({ kind: 'freeze', at: im.t, ms: HIT_STOP_MS[im.slot] + (im.direct ? DIRECT_STOP_MS : 0) });
      lastFreeze = im.t;
    }
    if (!slowed && enemies.some((c) => Math.hypot(c.x - im.x, c.y - im.y) <= SLOW_RANGE)) {
      bends.push({ kind: 'slow', from: im.t - SLOW_LEAD_MS, to: im.t, factor: SLOW_FACTOR });
      slowed = true;
    }
  }
  return bends;
}

/**
 * The bends still ahead for a viewer joining `elapsedMs` into the shot: freezes before that time
 * are dropped and a slow window is cut to start there (dropped once it is over), so presentation
 * starts level with real time instead of replaying lag the viewer never saw.
 */
export function bendsAfter(bends: readonly Bend[], elapsedMs: number): Bend[] {
  const out: Bend[] = [];
  for (const b of bends) {
    if (b.kind === 'freeze') {
      if (b.at >= elapsedMs) out.push(b);
    } else if (b.to > elapsedMs) {
      out.push(b.from >= elapsedMs ? b : { ...b, from: elapsedMs });
    }
  }
  return out;
}

/** A drill carve this close to its tunnel's last one continues it (they are 8 units apart). */
const TUNNEL_GAP = 24;

type TerrainEvent = Extract<ShotEvent, { type: 'terrain' }>;
type ExplosionEvent = Extract<ShotEvent, { type: 'explosion' }>;

/** A drill's tunnel: its first carve (where it bites in) and the drill's burst at its tip (null: none seen). */
export interface DrillTunnel { entry: TerrainEvent; burst: ExplosionEvent | null }

/**
 * The shot's drill tunnels, in order. A drill carves a circle every few units as it tunnels, then
 * bursts at its tip. A carve that is not an explosion's crater continues the open tunnel whose last
 * carve is within TUNNEL_GAP, or else starts a new one; a drill weapon's explosion ends the open
 * tunnel whose last carve is nearest it (within TUNNEL_GAP), so a later run never joins it.
 */
export function drillTunnels(events: readonly ShotEvent[]): DrillTunnel[] {
  const craters = new Set<string>();
  for (const e of events) if (e.type === 'explosion') craters.add(`${e.x},${e.y}`);
  const tunnels: { entry: TerrainEvent; burst: ExplosionEvent | null; x: number; y: number }[] = [];
  const nearestOpen = (x: number, y: number) => {
    let best: (typeof tunnels)[number] | null = null;
    let bestD = TUNNEL_GAP;
    for (const t of tunnels) {
      const d = Math.hypot(t.x - x, t.y - y);
      if (!t.burst && d < bestD) {
        best = t;
        bestD = d;
      }
    }
    return best;
  };
  for (const e of events) {
    if (e.type === 'explosion') {
      if (WEAPONS[e.weapon].behavior.kind !== 'drill') continue;
      const t = nearestOpen(e.x, e.y);
      if (t) t.burst = e;
      continue;
    }
    if (e.type !== 'terrain' || e.change.kind !== 'circle') continue;
    const { x, y } = e.change;
    if (craters.has(`${x},${y}`)) continue;
    const t = nearestOpen(x, y);
    if (t) {
      t.x = x;
      t.y = y;
    } else {
      tunnels.push({ entry: e, burst: null, x, y });
    }
  }
  return tunnels.map(({ entry, burst }) => ({ entry, burst }));
}

/** Where each drill bites into the ground: every tunnel's first carve. The events themselves, for the scene to dust. */
export function drillEntries(events: readonly ShotEvent[]): Set<ShotEvent> {
  return new Set(drillTunnels(events).map((t) => t.entry));
}
