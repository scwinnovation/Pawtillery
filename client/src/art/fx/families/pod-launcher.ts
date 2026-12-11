/**
 * The pod family (Bouncy Pea, Rolling Onion, Giant Pea): three staggered springy rings out to the
 * blast radius and vine curls. Giant Pea's payoff: a glowing vine thread grows from each bounce to
 * the next as the pea hops there, and every thread snaps (a burst of fibres) at the last impact.
 * Its dust: pale green puffs and leaf fibres.
 */
import type { BattleFx } from '../../../battle/fx';
import type { Impact } from '../../../battle/impact-plan';
import { spawnDebris } from '../blast';
import { linkPoint } from '../marks';
import type { DustLook, FamilyFx } from './base';
import { DEFAULT_FAMILY, spawnDust } from './base';

const LEAF = ['#4fa83a', '#8fdc3e', '#c4ec7a'] as const;
/** The springy rings start this long after the impact. */
const RING_STAGGER_MS = [0, 80, 160] as const;
const CURLS = 12;
const CURL_SIZE = 12;
const CURL_DRAG = 2.5;
/** Fibres each thread breaks into when it snaps. */
const SNAP_FIBRES = 6;
/** At most this many threads in one shot. */
const MAX_THREADS = 8;
export const POD_DUST: DustLook = { puff: '#dcefc0', kind: 'fibre', bits: LEAF };

const at = { x: 0, y: 0 };

export const POD_FX: FamilyFx = {
  ...DEFAULT_FAMILY,
  /** A green splat: fat lobes and droplets flung to the rim. */
  blast: { shape: 'splat', fire: ['#e9ff9a', '#8fdc3e', '#3f8f2a'], smoke: '#dcefc0', shock: '#f2ffd0' },
  trail: 'vine',
  dust(fx, x, y) {
    spawnDust(fx, x, y, POD_DUST);
  },
  onImpact(fx, imp, now) {
    spawnDebris(fx.particles, imp.x, imp.y, imp.slot, fx.terrainColors, fx.rand);
    if (imp.kind !== 'explosion' || !(imp.radius > 0)) return;
    const { x, y, radius: r } = imp;
    fx.pulse('spring', x, y, r, now);
    for (let i = 1; i < RING_STAGGER_MS.length; i++) fx.later(now + RING_STAGGER_MS[i]!, (t) => fx.pulse('spring', x, y, r, t));
    // Vine curls unfurling out to about r (drag stops them at v / CURL_DRAG).
    const rand = fx.rand;
    for (let i = 0; i < CURLS; i++) {
      const a = -Math.PI * 1.1 + (Math.PI * 1.2 * (i + rand())) / CURLS;
      const v = r * CURL_DRAG * (0.6 + 0.5 * rand());
      fx.particles.spawn({
        kind: 'fibre', x, y: y - 4, vx: Math.cos(a) * v, vy: Math.sin(a) * v, lifeMs: 800, size: CURL_SIZE,
        color: LEAF[i % LEAF.length]!, drag: CURL_DRAG, gravity: 120, spin: (rand() * 2 - 1) * 6, fadeFrom: 0.5,
      });
    }
  },
  onShotStart(fx, impacts, start) {
    const pts = impacts.filter((i) => i.weapon === 'giant-pea').slice(0, MAX_THREADS + 1);
    if (pts.length < 2) return;
    const last = pts[pts.length - 1]!;
    const until = start + last.t;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      fx.later(start + a.t, () => fx.link(a.x, a.y, b.x, b.y, start + b.t, until));
    }
    fx.later(until, () => snap(fx, pts));
  },
};

/** Every thread breaks into fibres along its arch. */
function snap(fx: BattleFx, pts: readonly Impact[]): void {
  const rand = fx.rand;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    for (let k = 0; k < SNAP_FIBRES; k++) {
      linkPoint(a.x, a.y, b.x, b.y, (k + 0.5) / SNAP_FIBRES, at);
      fx.particles.spawn({
        kind: 'fibre', x: at.x, y: at.y, vx: (rand() * 2 - 1) * 120, vy: -60 - rand() * 120, lifeMs: 700, size: 10,
        color: LEAF[k % LEAF.length]!, gravity: 700, spin: (rand() * 2 - 1) * 10, fadeFrom: 0.4,
      });
    }
  }
}
