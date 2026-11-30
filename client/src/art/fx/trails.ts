/**
 * Projectile trails. Each projectile keeps a short history of where it was (a fixed ring per id),
 * stamped on the world clock that follows presentation time, so a trail holds still in a hit-stop.
 * Each family draws its history in its own style. Trails are translucent (alpha ≤ 0.6) and never
 * outlined, so they never read as part of the shot.
 */
import { TAU } from '../draw';
import { particleSprite } from './sprites';

/** crate (smoke), pod (vine), salad (juice), chili (glow), popcorn (kernels), root (spiral). */
export type TrailStyle = 'smoke' | 'vine' | 'juice' | 'glow' | 'kernels' | 'spiral';
export const TRAIL_STYLES: readonly TrailStyle[] = ['smoke', 'vine', 'juice', 'glow', 'kernels', 'spiral'];

/** How long a point stays in a trail. */
export const TRAIL_MS = 350;
/** Per style: the pod's vine lingers. */
export const TRAIL_LIFE: Readonly<Record<TrailStyle, number>> = {
  smoke: TRAIL_MS, vine: 1500, juice: TRAIL_MS, glow: TRAIL_MS, kernels: TRAIL_MS, spiral: TRAIL_MS,
};

/** Points are kept at least this far apart in time (only the newest moves), so a ring holds a lifetime at any frame rate. */
const STEP_MS = 16;
/** Trails one buffer tracks at once (a Popcorn Storm flies 9); past that, the stalest gives way. */
const SLOTS = 16;
const MAX_ALPHA = 0.6;

/**
 * The recent positions of up to SLOTS projectiles, by id. Fixed typed arrays: nothing is allocated
 * after construction. `points` and `ids` return views that stay valid until the next call.
 */
export class TrailBuffer {
  private readonly cap: number;
  private readonly slotIds = new Int32Array(SLOTS).fill(-1);
  /** Ring index of each slot's oldest point, and how many it holds. */
  private readonly heads = new Int32Array(SLOTS);
  private readonly counts = new Int32Array(SLOTS);
  /** x, y, t per point: slot s, ring index i at (s × cap + i) × 3. */
  private readonly data: Float64Array;
  private readonly out: Float64Array;
  /** views[n]: the first n points of `out`. */
  private readonly views: Float64Array[];
  private readonly idOut = new Int32Array(SLOTS);
  private readonly idViews: Int32Array[];

  constructor(readonly lifeMs: number = TRAIL_MS) {
    this.cap = Math.ceil(lifeMs / STEP_MS) + 2;
    this.data = new Float64Array(SLOTS * this.cap * 3);
    this.out = new Float64Array(this.cap * 3);
    this.views = Array.from({ length: this.cap + 1 }, (_, n) => this.out.subarray(0, n * 3));
    this.idViews = Array.from({ length: SLOTS + 1 }, (_, n) => this.idOut.subarray(0, n));
  }

  /** Records projectile `id` at (x, y) at world time `now` (never earlier than its last push). */
  push(id: number, x: number, y: number, now: number): void {
    let s = this.slotOf(id);
    if (s < 0) {
      s = this.claim();
      this.slotIds[s] = id;
      this.heads[s] = 0;
      this.counts[s] = 0;
    }
    const n = this.counts[s]!;
    let i: number;
    if (n >= 1 && (now <= this.timeAt(s, n - 1) || (n >= 2 && this.timeAt(s, n - 1) - this.timeAt(s, n - 2) < STEP_MS))) {
      // The clock stands still, or the newest point is still too close to the one before: it moves.
      i = n - 1;
    } else if (n === this.cap) {
      this.heads[s] = (this.heads[s]! + 1) % this.cap; // full: drop the oldest
      i = n - 1;
    } else {
      this.counts[s] = n + 1;
      i = n;
    }
    const o = this.offset(s, i);
    this.data[o] = x;
    this.data[o + 1] = y;
    this.data[o + 2] = now;
  }

  /** `id`'s points younger than the lifetime, oldest first, as x, y, t triples. */
  points(id: number, now: number): ArrayLike<number> {
    const s = this.slotOf(id);
    if (s < 0) return this.views[0]!;
    const n = this.counts[s]!;
    const oldest = now - this.lifeMs;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const o = this.offset(s, i);
      if (this.data[o + 2]! <= oldest) continue;
      this.out[k * 3] = this.data[o]!;
      this.out[k * 3 + 1] = this.data[o + 1]!;
      this.out[k * 3 + 2] = this.data[o + 2]!;
      k++;
    }
    return this.views[k]!;
  }

  /** The ids holding a trail. */
  ids(): ArrayLike<number> {
    let k = 0;
    for (let s = 0; s < SLOTS; s++) if (this.slotIds[s]! >= 0) this.idOut[k++] = this.slotIds[s]!;
    return this.idViews[k]!;
  }

  /** Frees the trails whose newest point has aged out. */
  prune(now: number): void {
    for (let s = 0; s < SLOTS; s++) {
      if (this.slotIds[s]! < 0) continue;
      const n = this.counts[s]!;
      if (n === 0 || this.timeAt(s, n - 1) <= now - this.lifeMs) this.free(s);
    }
  }

  clear(): void {
    for (let s = 0; s < SLOTS; s++) this.free(s);
  }

  private free(s: number): void {
    this.slotIds[s] = -1;
    this.counts[s] = 0;
  }

  private slotOf(id: number): number {
    for (let s = 0; s < SLOTS; s++) if (this.slotIds[s] === id) return s;
    return -1;
  }

  /** A free slot, else the one whose newest point is oldest. */
  private claim(): number {
    let best = 0;
    let bestT = Infinity;
    for (let s = 0; s < SLOTS; s++) {
      if (this.slotIds[s]! < 0) return s;
      const n = this.counts[s]!;
      const t = n ? this.timeAt(s, n - 1) : -Infinity;
      if (t < bestT) {
        bestT = t;
        best = s;
      }
    }
    return best;
  }

  private offset(s: number, i: number): number {
    return (s * this.cap + ((this.heads[s]! + i) % this.cap)) * 3;
  }

  private timeAt(s: number, i: number): number {
    return this.data[this.offset(s, i) + 2]!;
  }
}

/** One buffer per style (each with its lifetime): what the scene keeps for the shot in flight. */
export class Trails {
  private readonly buffers: Record<TrailStyle, TrailBuffer> = {
    smoke: new TrailBuffer(TRAIL_LIFE.smoke), vine: new TrailBuffer(TRAIL_LIFE.vine),
    juice: new TrailBuffer(TRAIL_LIFE.juice), glow: new TrailBuffer(TRAIL_LIFE.glow),
    kernels: new TrailBuffer(TRAIL_LIFE.kernels), spiral: new TrailBuffer(TRAIL_LIFE.spiral),
  };

  push(style: TrailStyle, id: number, x: number, y: number, now: number): void {
    this.buffers[style].push(id, x, y, now);
  }

  /** Every trail still showing at world time `now` (world space), dropping the ones that have faded. */
  draw(ctx: CanvasRenderingContext2D, now: number): void {
    for (let k = 0; k < TRAIL_STYLES.length; k++) {
      const style = TRAIL_STYLES[k]!;
      const buf = this.buffers[style];
      buf.prune(now);
      const ids = buf.ids();
      for (let i = 0; i < ids.length; i++) drawTrail(ctx, style, buf.points(ids[i]!, now), now);
    }
  }

  clear(): void {
    for (const style of TRAIL_STYLES) this.buffers[style].clear();
  }
}

// ---- drawing ------------------------------------------------------------------------------------

const SMOKE = '#efe9df';
const VINE = '#6cc93a';
const VINE_LEAF = '#8fdc3e';
const JUICE = '#ff9f2e';
const JUICE_DROP = '#ffc04d';
const GLOW = '#ff7a2a';
const GLOW_CORE = '#ffe066';
const BUTTER = '#ffcf4a';
const KERNEL = '#fffbe8';
const ROOT_DARK = '#a0703a';
const ROOT_LIGHT = '#e2b27a';
/** The smoke puff sprite's size (units); drawn scaled. */
const PUFF = 16;
/** The smoke puff sprite, fetched once. */
let smokeSprite: HTMLCanvasElement | null = null;

/** 1 for a point just laid down, falling to 0 as it reaches the style's lifetime. */
const fresh = (t: number, now: number, life: number): number => {
  const f = 1 - (now - t) / life;
  return f < 0 ? 0 : f > 1 ? 1 : f;
};

/** A cheap repeatable 0..1 from a point's time, for scatter. */
const hash01 = (t: number): number => {
  const s = Math.sin(t * 12.9898) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * Strokes the trail segment by segment, fading toward the tail: width `w0 + w1 × fresh`, alpha
 * `a × fresh`, each point pushed sideways by `wave(t)` units along the path normal.
 */
function strand(
  ctx: CanvasRenderingContext2D, pts: ArrayLike<number>, now: number, life: number,
  color: string, a: number, w0: number, w1: number, amp: number, hz: number, phase: number,
): void {
  const n = pts.length / 3;
  ctx.strokeStyle = color;
  let px = 0;
  let py = 0;
  for (let i = 0; i < n; i++) {
    const x = pts[i * 3]!;
    const y = pts[i * 3 + 1]!;
    const t = pts[i * 3 + 2]!;
    let qx = x;
    let qy = y;
    if (amp) {
      // The normal from the neighbours' chord.
      const j0 = i > 0 ? i - 1 : i;
      const j1 = i < n - 1 ? i + 1 : i;
      const dx = pts[j1 * 3]! - pts[j0 * 3]!;
      const dy = pts[j1 * 3 + 1]! - pts[j0 * 3 + 1]!;
      const len = Math.hypot(dx, dy) || 1;
      const off = amp * Math.sin((t / 1000) * hz * TAU + phase);
      qx += (-dy / len) * off;
      qy += (dx / len) * off;
    }
    if (i > 0) {
      const f = fresh(t, now, life);
      if (f > 0) {
        ctx.globalAlpha = Math.min(MAX_ALPHA, a * f);
        ctx.lineWidth = w0 + w1 * f;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(qx, qy);
        ctx.stroke();
      }
    }
    px = qx;
    py = qy;
  }
}

/** Filled dots at every `every`-th point, scattered up to `spread` units, radius `r`. */
function dots(
  ctx: CanvasRenderingContext2D, pts: ArrayLike<number>, now: number, life: number,
  color: string, a: number, r: number, every: number, spread: number,
): void {
  const n = pts.length / 3;
  ctx.fillStyle = color;
  for (let i = n - 2; i >= 0; i -= every) {
    const t = pts[i * 3 + 2]!;
    const f = fresh(t, now, life);
    if (f <= 0) continue;
    const h = hash01(t);
    const ang = h * TAU;
    const d = spread * hash01(t + 7.3);
    ctx.globalAlpha = Math.min(MAX_ALPHA, a * f);
    ctx.beginPath();
    ctx.arc(pts[i * 3]! + Math.cos(ang) * d, pts[i * 3 + 1]! + Math.sin(ang) * d, r * (0.6 + 0.4 * f), 0, TAU);
    ctx.fill();
  }
}

/**
 * Draws trail points `pts` (x, y, t triples, oldest first, from `TrailBuffer.points`) in `style`, at
 * world time `now`, in world units. Translucent (alpha ≤ 0.6), unoutlined; fewer than 2 points draw nothing.
 */
export function drawTrail(ctx: CanvasRenderingContext2D, style: TrailStyle, pts: ArrayLike<number>, now: number): void {
  const n = pts.length / 3;
  if (n < 2) return;
  const life = TRAIL_LIFE[style];
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (style) {
    case 'smoke': {
      // Puffs that swell and thin as they age.
      const img = (smokeSprite ??= particleSprite('puff', SMOKE, PUFF));
      for (let i = 0; i < n - 1; i++) {
        const f = fresh(pts[i * 3 + 2]!, now, life);
        if (f <= 0) continue;
        const r = 4 + 7 * (1 - f);
        const half = (r * (PUFF + 6)) / PUFF;
        ctx.globalAlpha = Math.min(MAX_ALPHA, 0.5 * f);
        ctx.drawImage(img, pts[i * 3]! - half, pts[i * 3 + 1]! - half, half * 2, half * 2);
      }
      break;
    }
    case 'vine':
      // A curling green tendril left hanging in the air, with leaf buds.
      strand(ctx, pts, now, life, VINE, 0.55, 1.2, 1.6, 3.5, 3, 0);
      dots(ctx, pts, now, life, VINE_LEAF, 0.55, 2.2, 6, 2);
      break;
    case 'juice':
      // A tapering streak of juice with droplets flung off it.
      strand(ctx, pts, now, life, JUICE, 0.45, 1, 5, 0, 0, 0);
      dots(ctx, pts, now, life, JUICE_DROP, 0.55, 1.6, 2, 5);
      break;
    case 'glow':
      // A hot tapering glow with a bright core.
      strand(ctx, pts, now, life, GLOW, 0.45, 1, 8, 0, 0, 0);
      strand(ctx, pts, now, life, GLOW_CORE, 0.6, 0.5, 3, 0, 0, 0);
      break;
    case 'kernels':
      // A buttery streak and scattered popped bits.
      strand(ctx, pts, now, life, BUTTER, 0.45, 1, 4, 0, 0, 0);
      dots(ctx, pts, now, life, KERNEL, 0.6, 2.2, 2, 6);
      break;
    case 'spiral':
      // Two strands twisting round the path, like a drill's wake.
      strand(ctx, pts, now, life, ROOT_DARK, 0.5, 1, 1.5, 4, 9, 0);
      strand(ctx, pts, now, life, ROOT_LIGHT, 0.5, 1, 1.5, 4, 9, Math.PI);
      break;
  }
  ctx.restore();
}
