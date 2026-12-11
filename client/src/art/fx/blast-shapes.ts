/**
 * The blast's ring and core silhouettes, one per weapon family, so a family reads by shape alone
 * at phone size with the sound off:
 *
 * | shape   | ring                                                                    | core            |
 * |---------|-------------------------------------------------------------------------|-----------------|
 * | `fire`  | 9–12 jittered puffs round a centre puff (the crate's classic cloud)      | disc            |
 * | `splat` | 6–7 fat lobes, squashed, with 5–7 droplets flung to the rim              | 1 : 0.8 ellipse |
 * | `leafy` | a crown of 7–8 teardrop petals pointing outward                          | disc            |
 * | `heat`  | 10–12 flame tongues, alternately long and short, leaning as they flicker | disc            |
 * | `pop`   | 5–6 big round lobes (cauliflower)                                        | disc            |
 * | `soil`  | a low, wide, lumpy mound: 0.7 tall, at most 0.3rr below the centre line  | dome, flat base |
 *
 * Every path is centred on the origin and drawn with no transforms (rings from moveTo and arc;
 * cores add lineTo and ellipse), so its reach can be read straight off the path. Lobe sizes are
 * seeded from the index (no randomness) and nothing is allocated.
 */
import { TAU } from '../draw';

type Ctx = CanvasRenderingContext2D;

export type BlastShape = 'fire' | 'splat' | 'leafy' | 'heat' | 'pop' | 'soil';

/** The largest fire puff is this much bigger than the base size (jitter). */
export const PUFF_JITTER = 1.15;
/** The splat core's height over its width. */
const SPLAT_CORE = 0.8;
/** The soil mound's lumps sit on an ellipse this tall (fraction of its width). */
const SOIL_FLAT = 0.7;
/** How deep below the centre line the soil ring may reach, as a fraction of rr (its layout keeps to 0.2R + ink). */
export const SOIL_DEPTH = 0.3;

/** Seeded per-lobe size jitter in [0.85, PUFF_JITTER]. */
const jitter = (i: number): number => 0.85 + (PUFF_JITTER - 0.85) * (((i * 7) % 5) / 4);

/**
 * Adds a ring of `n` puffs (plus a centre puff) to the current path: centres at `d` from the
 * origin (flattened to 0.85 vertically), raised by `rise`, base size `pr`, each grown by `grow`;
 * shifted by (`dx`, `dy`)·pr with sizes times `k` (the base-tone pass).
 */
export function puffs(ctx: Ctx, n: number, d: number, pr: number, rise: number, grow: number, dx = 0, dy = 0, k = 1): void {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + 0.3;
    const cx = Math.cos(a) * d + dx * pr;
    const cy = Math.sin(a) * d * 0.85 - rise + dy * pr;
    const rr = pr * jitter(i) * k + grow;
    ctx.moveTo(cx + rr, cy);
    ctx.arc(cx, cy, rr, 0, TAU);
  }
  const rc = d * 0.95 * k + grow;
  ctx.moveTo(dx * pr + rc, -rise + dy * pr);
  ctx.arc(dx * pr, -rise + dy * pr, rc, 0, TAU);
}

// The pass being traced (set by traceShape): grown by G; each lobe shifted by (DX, DY) times its
// own size and scaled by K about its own centre.
let G = 0;
let DX = 0;
let DY = 0;
let K = 1;

/** A round lobe of radius `b` at (cx, cy), clockwise. */
function lobe(ctx: Ctx, cx: number, cy: number, b: number): void {
  const x = cx + DX * b;
  const y = cy + DY * b;
  const rad = K * b + G;
  ctx.moveTo(x + rad, y);
  ctx.arc(x, y, rad, 0, TAU);
}

/**
 * A teardrop, clockwise: a round end of radius `b` at (cx, cy) drawn to a point at (tx, ty). Grown
 * by G as a true outline: the round end by G, the point rounded off to radius G, the sides moved
 * out by G, so its reach grows by exactly G. The base-tone shift is (DX, DY) times `u`, and the
 * whole drop scales by K about its round end, so the point pulls in.
 */
function drop(ctx: Ctx, cx: number, cy: number, b: number, tx: number, ty: number, u: number): void {
  const x = cx + DX * u;
  const y = cy + DY * u;
  const px = x + K * (tx - cx);
  const py = y + K * (ty - cy);
  const a = Math.atan2(py - y, px - x);
  // The sides touch the round end where its normal is this far off the axis (cos φ = b / L).
  const phi = Math.acos(Math.min(1, b / Math.max(1e-9, Math.hypot(tx - cx, ty - cy))));
  ctx.moveTo(px + G * Math.cos(a - phi), py + G * Math.sin(a - phi));
  ctx.arc(px, py, G, a - phi, a + phi);
  ctx.arc(x, y, K * b + G, a + phi, a - phi + TAU);
}

/**
 * Adds the ring silhouette of `shape` to the current path, centred on the origin, with `n` (9–12)
 * seeding its lobe count. Laid out so that, grown by `ink`, its outer extent is `rr`; this pass is
 * grown by `grow` (the ink pass grows by `ink`, so `ink` defaults to `grow`). The base-tone pass
 * shifts each lobe by (`dx`, `dy`) times its size and scales it by `k`, staying inside the ink.
 */
export function traceShape(
  ctx: Ctx, shape: BlastShape, rr: number, grow: number, n: number, ink = grow, dx = 0, dy = 0, k = 1,
): void {
  if (shape === 'fire') {
    const pr = rr * 0.3;
    puffs(ctx, n, Math.max(0, rr - pr * PUFF_JITTER - ink), pr, 0, grow, dx, dy, k);
    return;
  }
  const R = rr - ink;
  if (!(R > 0)) return;
  G = grow;
  DX = dx;
  DY = dy;
  K = k;
  switch (shape) {
    case 'splat': {
      // Fat lobes, squashed, out to 0.8R...
      const m = 6 + (n % 2);
      const b = 0.32 * R;
      const d = 0.8 * R - b * PUFF_JITTER;
      for (let i = 0; i < m; i++) {
        const a = (i / m) * TAU + 0.4;
        lobe(ctx, Math.cos(a) * d, Math.sin(a) * d * 0.8, b * jitter(i));
      }
      lobe(ctx, 0, 0, d);
      // ...and droplets flung between them, out to the rim.
      const q = 5 + (n % 3);
      for (let i = 0; i < q; i++) {
        const a = ((i + 0.5) / q) * TAU + 0.4;
        const s = R * (0.075 + 0.01 * ((i * 3) % 4));
        const dd = R - s - 0.07 * R * ((i * 2) % 3) * 0.5;
        lobe(ctx, Math.cos(a) * dd, Math.sin(a) * dd * 0.85, s);
      }
      break;
    }
    case 'leafy': {
      // A crown of plump leaves round a small juicy middle, notched between, points reaching
      // 0.9–1 R and turned a little either way.
      const m = 7 + (n % 2);
      for (let i = 0; i < m; i++) {
        const a = (i / m) * TAU - Math.PI / 2 + 0.2;
        const c = 0.5 * R;
        const t = R * (0.9 + 0.1 * (((i * 3) % 4) / 3));
        const turn = 0.12 * (((i * 2) % 3) - 1);
        drop(ctx, Math.cos(a) * c, Math.sin(a) * c, 0.25 * R * jitter(i), Math.cos(a + turn) * t, Math.sin(a + turn) * t, 0.3 * R);
      }
      lobe(ctx, 0, 0, 0.4 * R);
      break;
    }
    case 'heat': {
      // Flame tongues, long and short in turn, the long ones tallest at the top, all licking
      // upward and flickering a little either way.
      const m = 10 + 2 * (n % 2);
      for (let i = 0; i < m; i++) {
        const a = (i / m) * TAU - Math.PI / 2;
        const long = i % 2 === 0;
        const c = (long ? 0.4 : 0.38) * R;
        const t = long ? R * (0.86 + 0.14 * Math.max(0, -Math.sin(a))) : 0.68 * R;
        const lean = -0.24 * Math.cos(a) + 0.1 * (((i * 5) % 3) - 1);
        const b = (long ? 0.17 : 0.13) * R;
        drop(ctx, Math.cos(a) * c, Math.sin(a) * c, b, Math.cos(a + lean) * t, Math.sin(a + lean) * t, 0.22 * R);
      }
      lobe(ctx, 0, 0, 0.5 * R);
      break;
    }
    case 'pop': {
      // Few, big, very round lobes.
      const m = 5 + (n % 2);
      for (let i = 0; i < m; i++) {
        const a = (i / m) * TAU - Math.PI / 2 + 0.3;
        const b = R * (0.4 + 0.02 * ((i * 2) % 3 - 1));
        const d = R - b;
        lobe(ctx, Math.cos(a) * d, Math.sin(a) * d, b);
      }
      lobe(ctx, 0, 0, 0.6 * R);
      break;
    }
    case 'soil': {
      // Lumps on the upper half of a flattened ellipse, the end ones on the centre line; a dome
      // and two base lumps fill it. Nothing reaches further than 0.2R below the centre line.
      const m = 7 + (n % 2);
      for (let i = 0; i < m; i++) {
        const a = Math.PI + (i / (m - 1)) * Math.PI;
        const b = i === 0 || i === m - 1 ? 0.2 * R : 0.24 * R * jitter(i);
        const d = R - b;
        lobe(ctx, Math.cos(a) * d, Math.sin(a) * d * SOIL_FLAT, b);
      }
      lobe(ctx, 0, -0.25 * R, 0.45 * R);
      lobe(ctx, -0.42 * R, 0, 0.2 * R);
      lobe(ctx, 0.42 * R, 0, 0.2 * R);
      break;
    }
  }
}

/** Adds the core silhouette of radius `cr` for `shape` to the current path, centred on the origin. */
export function traceCore(ctx: Ctx, shape: BlastShape, cr: number): void {
  if (shape === 'splat') ctx.ellipse(0, 0, cr, cr * SPLAT_CORE, 0, 0, TAU);
  else if (shape === 'soil') {
    // A dome on a flat base.
    ctx.moveTo(-cr, 0);
    ctx.arc(0, 0, cr, Math.PI, TAU);
    ctx.lineTo(-cr, 0);
  } else ctx.arc(0, 0, cr, 0, TAU);
}

/** Whether the core has a white-hot heart. */
export const hotCore = (shape: BlastShape): boolean => shape === 'fire' || shape === 'heat' || shape === 'pop';
