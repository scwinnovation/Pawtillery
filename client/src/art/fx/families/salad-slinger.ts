/**
 * The salad family (Carrot Dart, Pickle Jar, Seed Rain): a juice-splash crown thrown up within the
 * blast radius, bubbles and leaf shreds; the Pickle Jar's lid spins up 120 units. Seed Rain's
 * payoff: a cloud forms at the apex as the packet bursts there, and a shadow darkens on the ground
 * for the 250 ms before each seed lands. Its dust: creamy puffs and juice droplets.
 */
import type { ShotEvent } from '@game/shared';
import type { BattleFx } from '../../../battle/fx';
import { spawnDebris } from '../blast';
import type { DustLook, FamilyFx } from './base';
import { DEFAULT_FAMILY, spawnDust } from './base';

/** Carrot juice and pickle brine: the brine reads against the fire. */
const JUICE = ['#ffb347', '#9ad84a'] as const;
const BRINE_BUBBLE = '#e8fbd0';
const LEAF_SHRED = ['#6cc93a', '#a8e05a'] as const;
const LID = '#e0b84a';
const CLOUD = '#e4eadc';
const CLOUD_TOP = '#ffffff';
const CLOUD_PUFF = 44;
const CLOUD_TOP_PUFF = 34;
/** Puffs sit at most this far apart, so they merge into one cloud. */
const CLOUD_STEP = 26;
const GRAVITY = 1400;
/** The crown hangs longer than debris, so it outlasts the fire ring. */
const CROWN_GRAVITY = 700;
const DROPS = 8;
const BUBBLES = 6;
const SHREDS = 4;
/** Droplets land at most this far out and peak at most this high (fractions of r). */
const CROWN_REACH = 0.8;
const CROWN_HEIGHT = 0.85;
const LID_RISE = 120;
const SHADOW_LEAD_MS = 250;
const SHADOW_R = 0.6;
/** The cloud lingers until this long after the last seed lands. */
const CLOUD_TAIL_MS = 400;
const CLOUD_MIN_MS = 600;
const CLOUD_MAX_MS = 3000;
/** Half the cloud's width when the seeds don't say (a single seed). */
const CLOUD_HALF = 40;
export const SALAD_DUST: DustLook = { puff: '#f6ecd2', kind: 'droplet', bits: JUICE };

type Projectile = Extract<ShotEvent, { type: 'projectile' }>;

export const SALAD_FX: FamilyFx = {
  ...DEFAULT_FAMILY,
  /** A crown of leaves, juice into leaf. */
  blast: { shape: 'leafy', fire: ['#fff3b0', '#ffb347', '#6cc93a'], smoke: '#efe8d0', shock: '#fff8d6' },
  trail: 'juice',
  dust(fx, x, y) {
    spawnDust(fx, x, y, SALAD_DUST);
  },
  onImpact(fx, imp) {
    spawnDebris(fx.particles, imp.x, imp.y, imp.slot, fx.terrainColors, fx.rand);
    if (imp.kind !== 'explosion' || !(imp.radius > 0)) return;
    const { x, y, radius: r } = imp;
    const rand = fx.rand;
    const p = fx.particles;
    // The crown: each droplet flies a parabola landing back at the impact's height, so it never
    // leaves r (lands within 0.8r, peaks within 0.85r, the outer ones lower).
    for (let i = 0; i < DROPS; i++) {
      const d = r * CROWN_REACH * ((2 * i) / (DROPS - 1) - 1) * (0.7 + 0.3 * rand());
      const h = r * CROWN_HEIGHT * (1 - (0.45 * Math.abs(d)) / r) * (0.8 + 0.2 * rand());
      const vy = -Math.sqrt(2 * CROWN_GRAVITY * h);
      const flight = (-2 * vy) / CROWN_GRAVITY;
      p.spawn({
        kind: 'droplet', x, y, vx: d / flight, vy, lifeMs: flight * 1000, size: 9,
        color: JUICE[i % JUICE.length]!, gravity: CROWN_GRAVITY, fadeFrom: 0.6,
      });
    }
    for (let i = 0; i < BUBBLES; i++) {
      p.spawn({
        kind: 'bubble', x: x + (rand() * 2 - 1) * r * 0.5, y: y - rand() * r * 0.3, vx: (rand() * 2 - 1) * 20,
        vy: -25 - rand() * 25, lifeMs: 900 + rand() * 400, size: i % 2 ? 9 : 6, color: BRINE_BUBBLE, drag: 1.2, fadeFrom: 0.4,
      });
    }
    for (let i = 0; i < SHREDS; i++) {
      const a = -Math.PI * (0.15 + 0.7 * rand());
      const v = 250 + rand() * 150;
      p.spawn({
        kind: 'shard', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, lifeMs: 900, size: 8,
        color: LEAF_SHRED[i % LEAF_SHRED.length]!, gravity: GRAVITY, spin: (rand() * 2 - 1) * 10, bounce: 0.3, fadeFrom: 0.6,
      });
    }
    if (imp.weapon === 'pickle-jar') {
      // The lid pops straight up LID_RISE units, spinning.
      p.spawn({
        kind: 'shard', x, y, vx: 0, vy: -Math.sqrt(2 * GRAVITY * LID_RISE), lifeMs: 1100, size: 13, color: LID,
        gravity: GRAVITY, spin: 14, bounce: 0.35, fadeFrom: 0.8,
      });
    }
  },
  onShotStart(fx, impacts, start, events) {
    let lastT = -Infinity;
    for (const s of impacts) {
      if (s.weapon !== 'seed-rain') continue;
      lastT = Math.max(lastT, s.t);
      const landAt = start + s.t;
      fx.later(landAt - SHADOW_LEAD_MS, () => fx.decal('shadow', s.x, s.y, s.radius * SHADOW_R, landAt));
    }
    if (lastT === -Infinity) return;
    // The packet bursts at the top of its path, when its seeds are launched.
    const packet = events.find((e): e is Projectile => e.type === 'projectile' && e.weapon === 'seed-rain' && e.parent === undefined);
    if (!packet || !packet.path.length) return;
    const seeds = events.filter((e): e is Projectile => e.type === 'projectile' && e.parent === packet.id);
    if (!seeds.length) return;
    let apexX = 0;
    let apexY = Infinity;
    for (const [px, py] of packet.path) {
      if (py < apexY) {
        apexX = px;
        apexY = py;
      }
    }
    let half = 0;
    for (const s of seeds) if (s.path.length) half = Math.max(half, Math.abs(s.path[0]![0] - apexX));
    const width = half > 0 ? half : CLOUD_HALF;
    const goneAt = start + lastT + CLOUD_TAIL_MS;
    fx.later(start + seeds[0]!.t, (now) => cloud(fx, apexX, apexY, width, goneAt - now));
  },
};

/** A cloud of overlapping puffs `half` wide either side of (x, y), lasting about `lifeMs`. */
function cloud(fx: BattleFx, x: number, y: number, half: number, lifeMs: number): void {
  const life = Math.max(CLOUD_MIN_MS, Math.min(CLOUD_MAX_MS, lifeMs));
  const rand = fx.rand;
  const n = Math.max(3, Math.min(9, Math.ceil((2 * half) / CLOUD_STEP) + 1));
  for (let i = 0; i < n; i++) {
    const k = (2 * i) / (n - 1) - 1;
    fx.particles.spawn({
      kind: 'puff', x: x + half * k, y: y + 4, vx: (rand() * 2 - 1) * 6, vy: 0, lifeMs: life, size: CLOUD_PUFF,
      color: CLOUD, drag: 1, grow: 0.2, fadeFrom: 0.7,
    });
    // A smaller, brighter row on top, inset from the ends.
    if (i === 0 || i === n - 1) continue;
    fx.particles.spawn({
      kind: 'puff', x: x + half * k * 0.8, y: y - 12, vx: (rand() * 2 - 1) * 6, vy: 0, lifeMs: life, size: CLOUD_TOP_PUFF,
      color: CLOUD_TOP, drag: 1, grow: 0.2, fadeFrom: 0.7,
    });
  }
}
