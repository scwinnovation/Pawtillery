/**
 * The root family (Radish Drill, Deep Root, Groundbreaker): a dirt geyser of 16 clods rising to
 * twice the blast radius (from the surface above, when a drill bursts underground), 6 rocks thrown
 * aside, and cracks in the ground under the impact. Groundbreaker's payoff: aftershocks at +250 and +550 ms, each shaking the screen (0.35 trauma)
 * and rolling a ring of dust out along the ground; the first shakes 8 puffs of dust off the nearest
 * terrain edges within 2r (the crater's rims, a cliff). The aftershocks are follow-ons: they play
 * even when they come due late. Its dust: soil.
 */
import type { BattleFx } from '../../../battle/fx';
import { drillTunnels, type Impact } from '../../../battle/impact-plan';
import type { DustLook, FamilyFx } from './base';
import { DEFAULT_FAMILY, spawnDust } from './base';

/** The soil colours: the geyser's clods and the family's dust. */
export const SOIL = ['#7a5230', '#a0703a', '#5c3a1e'] as const;
const ROCK = ['#8a8478', '#6e6a62'] as const;
const DUST = '#d8b48a';
const GEYSER = 16;
const GEYSER_GRAVITY = 1400;
/** The tallest clod rises exactly this many blast radii; the rest fall short by up to 45%. */
const GEYSER_RISE = 2;
const ROCKS = 6;
const CRACK_R = 0.9;
const CRACK_MS = 2000;
const AFTERSHOCK_MS = [250, 550] as const;
const AFTERSHOCK_TRAUMA = 0.35;
const RING_PUFFS = 6;
const EDGE_PUFFS = 8;
/** Edges are looked for this many blast radii either side, every EDGE_STEP units. */
const EDGE_REACH = 2;
const EDGE_STEP = 4;
/** A drop at least this steep between two samples is an edge. */
const EDGE_DROP = 10;
export const ROOT_DUST: DustLook = { puff: DUST, kind: 'chunk', bits: SOIL };

/**
 * Where each drill burst erupts from. By the burst a drill has dug its tunnel up to its tip, so the
 * ground it is buried in is read just before its tunnel's first carve (each run its own moment,
 * so an earlier run's crater is already counted). Every other root explosion reads the ground as
 * shown when it lands.
 */
const origins = new WeakMap<Impact, number>();
/** The origin is read this long before the tunnel's first carve plays, so never after it. */
const ENTRY_LEAD_MS = 1;

/** The lips found by `edges`: x, y and the side the ground falls away to (reused, no allocation per call). */
const lips = [
  { x: 0, y: 0, fall: 1 },
  { x: 0, y: 0, fall: 1 },
];

export const ROOT_FX: FamilyFx = {
  ...DEFAULT_FAMILY,
  /** A low, wide, lumpy mound of soil with a sandy core. */
  blast: { shape: 'soil', fire: ['#f0d29a', '#a0703a', '#5c3a1e'], smoke: '#d8b48a', shock: '#f6e2b8' },
  trail: 'spiral',
  onImpact(fx, imp, now) {
    if (imp.kind !== 'explosion' || !(imp.radius > 0)) return;
    const { x, y, radius: r } = imp;
    const rand = fx.rand;
    const p = fx.particles;
    // The geyser: clods thrown nearly straight up, the tallest to exactly 2r (v² = 2gh, no drag).
    // A drill bursts underground: its geyser erupts from the top of the ground it is buried in.
    const from = origins.get(imp) ?? fx.solidTop(x, y) ?? y;
    for (let i = 0; i < GEYSER; i++) {
      const h = GEYSER_RISE * r * (1 - (0.45 * (i + 0.5 * rand())) / GEYSER);
      const vy = -Math.sqrt(2 * GEYSER_GRAVITY * h);
      p.spawn({
        kind: 'chunk', x: x + (rand() * 2 - 1) * r * 0.2, y: from, vx: (rand() * 2 - 1) * 0.18 * -vy, vy, lifeMs: 1300,
        size: 5 + (i % 4), color: SOIL[i % SOIL.length]!, gravity: GEYSER_GRAVITY, spin: (rand() * 2 - 1) * 8,
        bounce: 0.3, fadeFrom: 0.75,
      });
    }
    // Rocks tumbling out to either side.
    for (let i = 0; i < ROCKS; i++) {
      const side = i % 2 ? 1 : -1;
      const a = -(0.15 + 0.3 * rand()) * Math.PI;
      const v = 260 + rand() * 160;
      p.spawn({
        kind: 'chunk', x, y, vx: side * Math.cos(a) * v, vy: Math.sin(a) * v, lifeMs: 1200, size: 8 + (i % 3),
        color: ROCK[i % ROCK.length]!, gravity: GEYSER_GRAVITY, spin: side * (4 + rand() * 6), bounce: 0.4, fadeFrom: 0.8,
      });
    }
    // Cracks on the crater floor, once the crater is dug (the terrain change follows the explosion).
    fx.later(now, (at) => {
      const ground = fx.groundBelow(x, y);
      if (ground !== null) fx.decal('crack', x, ground, r * CRACK_R, at + CRACK_MS);
    });
    if (imp.weapon !== 'groundbreaker') return;
    for (let i = 0; i < AFTERSHOCK_MS.length; i++) {
      fx.later(now + AFTERSHOCK_MS[i]!, () => aftershock(fx, x, y, r, i === 0), true);
    }
  },
  onShotStart(fx, impacts, start, events) {
    for (const { entry, burst } of drillTunnels(events)) {
      if (!burst) continue;
      const imp = impacts.find((i) => i.t === burst.t && i.x === burst.x && i.y === burst.y);
      if (!imp) continue;
      // A follow-on: even come due late it runs before the frame's events carve the tunnel.
      fx.later(start + entry.t - ENTRY_LEAD_MS, () => {
        const top = fx.solidTop(imp.x, imp.y);
        if (top !== null) origins.set(imp, top);
      }, true);
    }
  },
  dust(fx, x, y) {
    spawnDust(fx, x, y, ROOT_DUST);
  },
};

/** One aftershock: the shake, a ring of dust along the ground, and (`edgeDust`) dust off the edges. */
function aftershock(fx: BattleFx, x: number, y: number, r: number, edgeDust: boolean): void {
  fx.trauma.add(AFTERSHOCK_TRAUMA);
  const rand = fx.rand;
  // The ground over the impact: the top of the ground it is buried in, or (the crater dug) the
  // crater floor below it.
  const ground = fx.solidTop(x, y) ?? fx.groundBelow(x, y) ?? y;
  for (let i = 0; i < RING_PUFFS; i++) {
    const side = i % 2 ? 1 : -1;
    fx.particles.spawn({
      kind: 'puff', x: x + side * (4 + rand() * 8), y: ground - 4, vx: side * (150 + rand() * 120), vy: -20 - rand() * 25,
      lifeMs: 750, size: 22, color: DUST, drag: 2.5, grow: 0.7, fadeFrom: 0.35,
    });
  }
  if (!edgeDust) return;
  const n = edges(fx, x, y - EDGE_REACH * r, EDGE_REACH * r);
  if (n === 0) return;
  for (let i = 0; i < EDGE_PUFFS; i++) {
    const lip = lips[i % n]!;
    fx.particles.spawn({
      kind: 'puff', x: lip.x + lip.fall * rand() * 4, y: lip.y - 2, vx: lip.fall * (10 + rand() * 20), vy: 10 + rand() * 30,
      lifeMs: 1200, size: 14, color: DUST, gravity: 220, drag: 1, grow: 0.5, fadeFrom: 0.4,
    });
  }
}

/**
 * The nearest edge either side of x within `reach` (the ground seen from height `top` dropping by
 * EDGE_DROP or more between samples, or falling away into a gap), written into `lips`: the high
 * side's x and surface, and the way it falls. Returns how many were found (0–2).
 */
function edges(fx: BattleFx, x: number, top: number, reach: number): number {
  let n = 0;
  for (const dir of [-1, 1] as const) {
    let prev = fx.groundBelow(x, top);
    for (let d = EDGE_STEP; d <= reach; d += EDGE_STEP) {
      const cur = fx.groundBelow(x + dir * d, top);
      const gap = (prev === null) !== (cur === null);
      if (gap || (prev !== null && cur !== null && Math.abs(cur - prev) >= EDGE_DROP)) {
        if (prev !== null && (cur === null || cur > prev)) {
          // The ground falls away outward: the lip is the inner sample.
          set(lips[n]!, x + dir * (d - EDGE_STEP), prev, dir);
        } else {
          // It rises outward (a crater's far wall): the lip is the outer sample, falling inward.
          set(lips[n]!, x + dir * d, cur!, -dir);
        }
        n++;
        break;
      }
      prev = cur;
    }
  }
  return n;
}

function set(lip: { x: number; y: number; fall: number }, x: number, y: number, fall: number): void {
  lip.x = x;
  lip.y = y;
  lip.fall = fall;
}
