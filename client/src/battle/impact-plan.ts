import { weaponInfo, type ShotEvent, type ShotSlot, type VehicleId, type WeaponId } from '@game/shared';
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
}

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
 */
export function findImpacts(events: readonly ShotEvent[]): Impact[] {
  const directAt = new Set<number>();
  for (const e of events) if (e.type === 'damage' && e.direct) directAt.add(e.t);
  const out: Impact[] = [];
  for (const e of events) {
    if (e.type !== 'explosion' && e.type !== 'strike') continue;
    const direct = directAt.delete(e.t);
    const { vehicle, slot } = weaponInfo(e.weapon);
    const base = { t: e.t, weapon: e.weapon, vehicle, slot, direct, index: out.length };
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

/** A drill carve this close to an earlier one continues that tunnel (they are 8 units apart). */
const TUNNEL_GAP = 24;

/**
 * Where each drill bites into the ground: the first carve of every tunnel. A drill carves a circle
 * every few units as it tunnels; a carve that is not an explosion's crater, with no earlier such
 * carve within TUNNEL_GAP, starts a tunnel. The events themselves, for the scene to dust.
 */
export function drillEntries(events: readonly ShotEvent[]): Set<ShotEvent> {
  const craters = new Set<string>();
  for (const e of events) if (e.type === 'explosion') craters.add(`${e.x},${e.y}`);
  const carves: { x: number; y: number }[] = [];
  const out = new Set<ShotEvent>();
  for (const e of events) {
    if (e.type !== 'terrain' || e.change.kind !== 'circle') continue;
    const { x, y } = e.change;
    if (craters.has(`${x},${y}`)) continue;
    if (!carves.some((c) => Math.hypot(c.x - x, c.y - y) < TUNNEL_GAP)) out.add(e);
    carves.push({ x, y });
  }
  return out;
}
