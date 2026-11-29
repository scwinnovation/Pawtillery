/** Projectiles, one recognisable piece of produce per weapon. World units, centred on the shot position. */
import type { WeaponId } from '@game/shared';
import { C, OUTLINE } from './palette';
import { circle, ellipse, line, paint, path, roundRect, TAU, withAlpha } from './draw';

type Ctx = CanvasRenderingContext2D;
/**
 * Draws at the origin. `heading` is the travel direction in radians; `t` is seconds. `falling` is true
 * for a shot with no sideways speed that is not rising: a Seed Rain seed, which drops straight down.
 */
type ShotArt = (ctx: Ctx, t: number, heading: number, falling: boolean) => void;

const STREAKS = path('M-4 0 l-14 0 M-2 5 l-10 0 M-2 -5 l-9 -2');

/** Speed lines trailing behind a shot of radius `r`. */
function streaks(ctx: Ctx, heading: number, r: number): void {
  ctx.save();
  ctx.rotate(heading);
  ctx.translate(-r, 0);
  ctx.lineCap = 'round';
  withAlpha(ctx, 0.75, () => line(ctx, STREAKS(), C.white, 2.5));
  ctx.restore();
}

// --- Shared sticker pieces. ---

/** Inside the current clip: a cel-shade crescent on the bottom-right of a round body of radius `r` at the origin. */
function crescent(ctx: Ctx, r: number, color: string): void {
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.8, 0, TAU);
  ctx.moveTo(-r * 0.2 + r * 0.95, -r * 0.24);
  ctx.arc(-r * 0.2, -r * 0.24, r * 0.95, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill('evenodd');
}

/** The double highlight: a soft oval and a small dot, `s` = 1 for a body of radius about 8. */
function shine(ctx: Ctx, x: number, y: number, s: number): void {
  ellipse(ctx, x, y, 1.9 * s, 1.15 * s, 'rgba(255,255,255,.9)', 0, -0.7);
  circle(ctx, x - 0.6 * s, y + 2 * s, 0.6 * s, 'rgba(255,255,255,.9)');
}

/** A shaded ball of radius `r`, inked; `marks` paints spinning details inside it before the outline. */
function ball(ctx: Ctx, r: number, base: string, shade: string, lw: number, marks?: () => void): void {
  circle(ctx, 0, 0, r, base);
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.clip();
  crescent(ctx, r, shade);
  marks?.();
  ctx.restore();
  circle(ctx, 0, 0, r, null, lw);
}

/** SVG path data for a ring of `n` rounded lobes: valleys at `valley`, each bulge pulled out by `peak(i)`. */
function lobesD(n: number, valley: number, peak: (i: number) => number): string {
  const pt = (r: number, a: number) => `${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`;
  let d = `M${pt(valley, 0)}`;
  for (let i = 1; i <= n; i++) {
    const a = (i / n) * TAU;
    d += ` Q${pt(peak(i), a - Math.PI / n)} ${pt(valley, a)}`;
  }
  return `${d}Z`;
}

/** A leafy tuft trailing behind (-x) from `x`, the leaves fluttering with `t`. */
const TUFT = path('M0 -0.8 C-3 -5 -8 -6.5 -9.5 -4 C-8.5 -1.5 -4 -1 0 -0.8Z M0 0.8 C-3 5 -8 6.5 -9.5 4 C-8.5 1.5 -4 1 0 0.8Z M0 0 C-3 -1 -7 -0.5 -10.5 0 C-7 0.5 -3 1 0 0Z');
const TUFT_VEINS = path('M-1 -1.2 Q-5 -3.4 -8 -4 M-1 1.2 Q-5 3.4 -8 4');

function tuft(ctx: Ctx, x: number, k: number, t: number): void {
  ctx.save();
  ctx.translate(x, 0);
  ctx.rotate(Math.sin(t * 22) * 0.12);
  ctx.scale(k, k);
  paint(ctx, TUFT(), C.leaf, 1.6 / k);
  ctx.lineCap = 'round';
  line(ctx, TUFT_VEINS(), C.leafShade, 0.9 / k);
  ctx.restore();
}

// --- Crate Tank: round leafy greens, tumbling. ---
const BRASSICA_LEAVES = path(lobesD(7, 7.2, () => 10.2));
const BRASSICA_VEINS = path('M0 5.5 Q-0.5 0 -3 -4 M0 5.5 Q1.5 0.5 3.5 -3.5 M0 5.5 Q-3 3.5 -5 0.5 M0 5.5 Q3.5 3.5 5.5 1');
const BRASSICA_FOLDS = path('M-7 -1.5 Q-6 -5.5 -2 -7 M7 1.5 Q6 5.5 2 7');

interface Greens { outer: string; outerShade: string; head: string; headShade: string; vein: string }

/** A cabbage-like head of radius about 8.7 × `k`: a ring of leaves round a pale heart; `stem` adds a sprout's stalk. */
function brassica(ctx: Ctx, t: number, k: number, g: Greens, stem: boolean): void {
  const spin = t * 4;
  ctx.save();
  ctx.scale(k, k);
  ctx.save();
  ctx.rotate(spin);
  if (stem) roundRect(ctx, 6.4, -2.2, 4.4, 4.4, 1.4, '#efe6b4', 1.4);
  const leaves = BRASSICA_LEAVES();
  paint(ctx, leaves, g.outer, 0);
  ctx.save();
  ctx.clip(leaves);
  ctx.rotate(-spin);
  crescent(ctx, 8.8, g.outerShade);
  ctx.restore();
  ctx.lineCap = 'round';
  line(ctx, BRASSICA_FOLDS(), OUTLINE, 1.2);
  ctx.restore();
  ctx.translate(-0.6, -0.6);
  ball(ctx, 5.4, g.head, g.headShade, 1.4, () => {
    ctx.rotate(spin);
    ctx.lineCap = 'round';
    line(ctx, BRASSICA_VEINS(), g.vein, 1.1);
  });
  ctx.translate(0.6, 0.6);
  ctx.save();
  ctx.rotate(spin);
  paint(ctx, leaves, null, 2.2);
  ctx.restore();
  shine(ctx, -3, -3.4, 0.8);
  ctx.restore();
}

const CABBAGE: Greens = { outer: '#8fd14f', outerShade: '#5ea832', head: '#d8f29c', headShade: '#a9d968', vein: '#f6fde0' };
const SPROUT: Greens = { outer: '#3f9a2e', outerShade: '#2a7020', head: '#86cf4a', headShade: '#5aa834', vein: '#c9f08e' };

const MELON_STRIPES = path('M-14 -6 q3.5 -2.2 7 0 t7 0 t7 0 t7 0 M-14 0 q3.5 -2.2 7 0 t7 0 t7 0 t7 0 M-14 6 q3.5 -2.2 7 0 t7 0 t7 0 t7 0');
const MELON_STEM = path('M12.6 -0.5 q3 -1 3.2 -3.6');

function megaMelon(ctx: Ctx, t: number): void {
  const spin = Math.sin(t * 3) * 0.5 + t * 1.5;
  ctx.save();
  ctx.rotate(spin);
  ctx.lineCap = 'round';
  line(ctx, MELON_STEM(), OUTLINE, 4);
  line(ctx, MELON_STEM(), '#9a6a2a', 2);
  ctx.beginPath();
  ctx.ellipse(0, 0, 13, 10.5, 0, 0, TAU);
  paint(ctx, null, '#7fd156', 0);
  ctx.save();
  ctx.clip();
  line(ctx, MELON_STRIPES(), '#23743a', 3);
  ctx.rotate(-spin);
  crescent(ctx, 12, 'rgba(20,70,30,.35)');
  ctx.restore();
  ctx.beginPath();
  ctx.ellipse(0, 0, 13, 10.5, 0, 0, TAU);
  paint(ctx, null, null, 2.4);
  ctx.rotate(-spin);
  shine(ctx, -5, -5, 1.15);
  ctx.restore();
}

// --- Pod Launcher: peas (and an onion) with a curly pea tendril. ---
const TENDRIL = path('M-9 2 q-6 4 -11 0 q-4 -4 -9 -1 q-4 3 -1 5 q3 1 3 -2');

/** A pea of radius `r`, rolling, with its tendril trailing behind. */
function pea(ctx: Ctx, t: number, heading: number, r: number, base: string, shade: string): void {
  ctx.save();
  ctx.save();
  ctx.rotate(heading);
  ctx.scale(r / 10, r / 10);
  ctx.lineCap = 'round';
  line(ctx, TENDRIL(), OUTLINE, 4.2);
  line(ctx, TENDRIL(), '#6cc93a', 2.2);
  ctx.restore();
  ball(ctx, r, base, shade, 2.2, () => {
    ctx.rotate(t * 7);
    ellipse(ctx, r * 0.62, 0, r * 0.2, r * 0.12, '#e6f7a6');
  });
  shine(ctx, -r * 0.36, -r * 0.4, r / 7);
  ctx.restore();
}

const ONION = path('M0 -11.5 Q1.2 -8.4 4.5 -6.6 C8.6 -4.6 9.2 1 7.6 4.6 C6 8 2.6 9 0 9 C-2.6 9 -6 8 -7.6 4.6 C-9.2 1 -8.6 -4.6 -4.5 -6.6 Q-1.2 -8.4 0 -11.5Z');
const ONION_LINES = path('M0 -8.5 C-2.6 -4.6 -3.6 3 -1.4 8.4 M0 -8.5 C2.6 -4.6 3.6 3 1.4 8.4 M-1.2 -7.6 C-6 -4 -7 3 -4.8 7.2 M1.2 -7.6 C6 -4 7 3 4.8 7.2');
const ONION_SHOOT = path('M0 -10.5 q-0.8 -3.2 1.6 -4.6 q2.2 -1.2 3 1.2');
const ONION_ROOTS = path('M-1.8 8.8 l-1.2 2.4 M0 9 l0 2.8 M1.8 8.8 l1.2 2.4');

function rollingOnion(ctx: Ctx, t: number): void {
  ctx.save();
  ctx.rotate(t * 7);
  ctx.lineCap = 'round';
  line(ctx, ONION_ROOTS(), OUTLINE, 2.8);
  line(ctx, ONION_ROOTS(), '#f6e6c4', 1.3);
  line(ctx, ONION_SHOOT(), OUTLINE, 3.6);
  line(ctx, ONION_SHOOT(), '#6cc93a', 1.8);
  const bulb = ONION();
  paint(ctx, bulb, '#b23a72', 0);
  ctx.save();
  ctx.clip(bulb);
  line(ctx, ONION_LINES(), '#e590bb', 1.1);
  ctx.rotate(-t * 7);
  crescent(ctx, 8.5, 'rgba(90,10,50,.38)');
  ctx.restore();
  paint(ctx, bulb, null, 2.2);
  ctx.rotate(-t * 7);
  shine(ctx, -3.2, -3, 0.85);
  ctx.restore();
}

// --- Salad Slinger: thrown from the salad bowl, pointed ones point first. ---
const CARROT = path('M13 0 C8 1.6 0 4.4 -6 4.4 Q-8.4 4.4 -8.4 0 Q-8.4 -4.4 -6 -4.4 C0 -4.4 8 -1.6 13 0Z');
const CARROT_RIDGES = path('M7 -1.8 l0.6 1.4 M2 -3.2 l0.8 1.6 M-3 2 l0.9 1.9 M3.5 1.4 l0.6 1.2 M-4.2 -4 l0.8 1.6');

function carrotDart(ctx: Ctx, t: number, heading: number): void {
  ctx.save();
  ctx.rotate(heading);
  tuft(ctx, -7.6, 0.9, t);
  const body = CARROT();
  paint(ctx, body, '#ff8a1e', 0);
  ctx.save();
  ctx.clip(body);
  ctx.fillStyle = '#e0610f';
  ctx.fillRect(-9, 1.4, 23, 4);
  ctx.lineCap = 'round';
  line(ctx, CARROT_RIDGES(), '#b8480a', 1.1);
  ctx.restore();
  paint(ctx, body, null, 2);
  ellipse(ctx, -2, -2.2, 4, 0.9, 'rgba(255,255,255,.75)', 0, 0.06);
  ctx.restore();
}

function pickleJar(ctx: Ctx, t: number): void {
  ctx.save();
  ctx.rotate(t * 6);
  roundRect(ctx, -7.5, -6, 15, 14, 3.5, '#dff5e8', 0);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(-7.5, -6, 15, 14, 3.5);
  ctx.clip();
  ctx.fillStyle = '#b6dc6a';
  ctx.fillRect(-8, -3.4, 16, 12);
  ellipse(ctx, -2.6, 2.4, 2.4, 5, '#4a8f2a', 1.1, 0.25);
  ellipse(ctx, 2.8, 2.8, 2.3, 4.8, '#5fa834', 1.1, -0.2);
  circle(ctx, -3, 0.6, 0.7, '#a6dc6a');
  circle(ctx, -2, 4, 0.7, '#a6dc6a');
  circle(ctx, 3.2, 1.4, 0.7, '#b4e47a');
  roundRect(ctx, -6, -4.6, 2, 10.4, 1, 'rgba(255,255,255,.75)');
  ctx.restore();
  roundRect(ctx, -7.5, -6, 15, 14, 3.5, null, 2);
  roundRect(ctx, -8.5, -9.5, 17, 4.6, 1.6, C.gold, 0);
  ctx.fillStyle = C.goldShade;
  ctx.fillRect(-8, -6.6, 16, 1.6);
  ctx.beginPath();
  for (const x of [-5.5, -2.5, 0.5, 3.5, 6.5]) {
    ctx.moveTo(x - 0.5, -8.6);
    ctx.lineTo(x - 0.5, -6);
  }
  line(ctx, null, C.goldShade, 1);
  roundRect(ctx, -8.5, -9.5, 17, 4.6, 1.6, null, 2);
  ctx.restore();
}

/** Seed Rain's packet: a cream paper packet with a sprout picture, tumbling until it bursts. */
const PACKET_CRIMP = path('M-6.5 -6.2 l1.3 -1.2 l1.3 1.2 l1.3 -1.2 l1.3 1.2 l1.3 -1.2 l1.3 1.2 l1.3 -1.2 l1.3 1.2 l1.3 -1.2 l1.3 1.2');
const PACKET_SPROUT = path('M0 3.2 L0 -0.4 M0 -0.4 C-1 -2.8 -3.4 -3 -3.6 -1.4 C-2.8 0 -1.2 0 0 -0.4Z M0 -0.4 C1 -2.8 3.4 -3 3.6 -1.4 C2.8 0 1.2 0 0 -0.4Z');

function seedPacket(ctx: Ctx, t: number): void {
  ctx.save();
  ctx.rotate(Math.sin(t * 5) * 0.5 + t * 2);
  ctx.scale(1.15, 1.15);
  roundRect(ctx, -6.5, -8.5, 13, 17, 1.4, '#fff3d6', 0);
  ctx.fillStyle = '#ecd7a8';
  ctx.fillRect(-6.5, -8.5, 13, 2.6);
  ctx.fillStyle = '#ff6b5a';
  ctx.fillRect(-6.5, 5, 13, 3.5);
  roundRect(ctx, -4.6, -4.4, 9.2, 8.6, 2, '#bfe6ff', 1);
  ctx.beginPath();
  ctx.ellipse(0, 4.2, 4.6, 1.8, 0, Math.PI, TAU);
  paint(ctx, null, '#9a6436', 0);
  ctx.lineJoin = 'round';
  paint(ctx, PACKET_SPROUT(), C.leaf, 0.9);
  line(ctx, PACKET_CRIMP(), '#c9ad74', 0.9);
  roundRect(ctx, -6.5, -8.5, 13, 17, 1.4, null, 1.9);
  ctx.restore();
}

/** A sunflower seed, point first: what Seed Rain's packet bursts into. */
const SEED = path('M8 0 C5 3.8 -4 4.4 -6 1.8 Q-7 0 -6 -1.8 C-4 -4.4 5 -3.8 8 0Z');
const SEED_STRIPES = path('M6 0 L-5 0 M5 -1.8 Q0 -3 -4.6 -2.4 M5 1.8 Q0 3 -4.6 2.4');

function seed(ctx: Ctx, heading: number): void {
  ctx.save();
  ctx.rotate(heading);
  const s = SEED();
  paint(ctx, s, '#3d3b46', 0);
  ctx.save();
  ctx.clip(s);
  ctx.lineCap = 'round';
  line(ctx, SEED_STRIPES(), '#efe6cc', 1.1);
  ctx.restore();
  paint(ctx, s, null, 1.8);
  ctx.restore();
}

// --- Chili Blaster: red-hot chilis, glowing. ---
function heat(ctx: Ctx, r: number): void {
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  g.addColorStop(0, 'rgba(255,214,110,.8)');
  g.addColorStop(0.4, 'rgba(255,80,40,.45)');
  g.addColorStop(1, 'rgba(255,40,40,0)');
  circle(ctx, 0, 0, r, g);
}

const CHILI = path('M-4 -2.6 C0 -3.6 5.6 -2.8 8 2.2 C4.6 1.2 0 3 -4 2.6 Q-5 0 -4 -2.6Z');
const CHILI_CALYX = path('M-3 -3.2 L-5.4 -2 L-4.5 0 L-5.4 2 L-3 3.2 Q-4.6 0 -3 -3.2Z');
const CHILI_STEM = path('M-5 0 Q-7.4 0 -8 -2.5');

function hotChili(ctx: Ctx, t: number, heading: number): void {
  heat(ctx, 9 * (1 + 0.12 * Math.sin(t * 20)));
  ctx.save();
  ctx.rotate(heading + Math.sin(t * 18) * 0.15);
  ctx.lineCap = 'round';
  line(ctx, CHILI_STEM(), OUTLINE, 3);
  line(ctx, CHILI_STEM(), C.leaf, 1.5);
  const body = CHILI();
  paint(ctx, body, '#ff2a2a', 0);
  ctx.save();
  ctx.clip(body);
  ctx.fillStyle = '#c0141e';
  ctx.fillRect(-5, 1, 14, 3);
  ctx.restore();
  paint(ctx, body, null, 1.4);
  paint(ctx, CHILI_CALYX(), C.leaf, 1.2);
  ellipse(ctx, 0.4, -1.6, 2.2, 0.75, 'rgba(255,255,255,.9)', 0, 0.05);
  ctx.restore();
}

const SPARKS = path('M8 0 l4 -3 l2 4 l5 -2 M-8 0 l-4 3 l-2 -4 l-5 2 M0 8 l3 4 l-4 2 l2 5 M0 -8 l-3 -4 l4 -2 l-2 -5');
const ORB_CALYX = path('M-2.8 -3.8 Q0 -5.8 2.8 -3.8 L1.4 -3.2 L0 -3.9 L-1.4 -3.2Z');
const ORB_STEM = path('M0 -4.8 q0.4 -2 2.2 -2.6');

/** Chili Beam's orb: a round red-hot pepper in a crackling glow. */
function chiliOrb(ctx: Ctx, t: number): void {
  const pulse = 1 + 0.15 * Math.sin(t * 20);
  heat(ctx, 15 * pulse);
  ctx.save();
  ctx.rotate(t * 9);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  line(ctx, SPARKS(), '#ff7a3a', 2.4);
  line(ctx, SPARKS(), '#fff0a0', 1);
  ctx.restore();
  ctx.lineCap = 'round';
  line(ctx, ORB_STEM(), OUTLINE, 3);
  line(ctx, ORB_STEM(), C.leaf, 1.5);
  ball(ctx, 4.8, '#ff2a2a', '#c0141e', 1.4);
  paint(ctx, ORB_CALYX(), C.leaf, 1.2);
  shine(ctx, -1.6, -1.2, 0.5);
}

// --- Popcorn Mortar: popped puffs, bigger and richer as the shot grows. ---
/** A puff's lobes, [x, y, radius] at a body radius of 1. */
type Lobe = readonly [number, number, number];
const PUFF_SMALL: Lobe[] = [[-0.38, -0.32, 0.54], [0.4, -0.34, 0.5], [0.02, 0.2, 0.6]];
const PUFF_FULL: Lobe[] = [[-0.46, -0.24, 0.5], [0.08, -0.52, 0.48], [0.54, -0.08, 0.48], [0.32, 0.46, 0.48], [-0.32, 0.42, 0.5], [0, 0, 0.55]];

interface Puff { lobes: Lobe[]; base: string; shade: string; hull: boolean; kernels: boolean }

function popcorn(ctx: Ctx, spin: number, r: number, p: Puff): void {
  ctx.save();
  ctx.rotate(spin);
  if (p.hull) {
    ctx.beginPath();
    ctx.ellipse(0, r * 0.58, r * 0.5, r * 0.36, 0, 0, TAU);
    paint(ctx, null, '#e8962a', 1.4);
  }
  for (const [x, y, lr] of p.lobes) circle(ctx, x * r, y * r, lr * r + 1.2, OUTLINE);
  for (const [x, y, lr] of p.lobes) circle(ctx, x * r, y * r, lr * r, p.shade);
  for (const [x, y, lr] of p.lobes) circle(ctx, (x - lr * 0.14) * r, (y - lr * 0.14) * r, lr * r * 0.8, p.base);
  if (p.hull) {
    ctx.beginPath();
    ctx.ellipse(0, r * 0.62, r * 0.36, r * 0.2, 0, 0.15, Math.PI - 0.15);
    paint(ctx, null, '#c46f12', 0);
  }
  ctx.restore();
  shine(ctx, -r * 0.4, -r * 0.42, r / 11);
  if (p.kernels) {
    ctx.save();
    ctx.rotate(-spin * 1.4);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU;
      ctx.save();
      ctx.translate(Math.cos(a) * r * 1.15, Math.sin(a) * r * 1.15);
      ctx.rotate(a);
      paint(ctx, KERNEL(), '#ffc23a', 1.2);
      circle(ctx, 1.2, 0, 0.9, '#fff3c4');
      ctx.restore();
    }
    ctx.restore();
  }
}

/** An unpopped kernel, pointing along +x. */
const KERNEL = path('M2.6 0 C2.6 1.8 0.6 2.4 -1 2 Q-2.6 0 -1 -2 C0.6 -2.4 2.6 -1.8 2.6 0Z');

const POPCORN: Puff = { lobes: PUFF_SMALL, base: '#fffaf0', shade: '#f0d49a', hull: true, kernels: false };
const MEGA_POPCORN: Puff = { lobes: PUFF_FULL, base: '#fff0a8', shade: '#f2c24a', hull: false, kernels: false };
const POPCORN_STORM: Puff = { lobes: PUFF_FULL, base: '#f7be5e', shade: '#d98a2a', hull: false, kernels: true };

// --- Root Drill: roots that spin point first. ---
interface Root {
  body: ReturnType<typeof path>;
  /** Where the tail of the root starts, and its tail and tuft. */
  tailX: number;
  tail: ReturnType<typeof path>;
  tuftX: number;
  tuftK: number;
  base: string;
  shade: string;
  /** The pale tip (radish) or green shoulder (long root): a colour over x > tipX, or x < tipX when negative. */
  band: { x: number; color: string; forward: boolean };
  twist: string;
  extra?: ReturnType<typeof path>;
}

const RADISH = path('M11 0 C8 1 5 3.4 2.2 5 C-1 6.6 -7 6 -8 2 Q-8.8 0 -8 -2 C-7 -6 -1 -6.6 2.2 -5 C5 -3.4 8 -1 11 0Z');
const RADISH_TAIL = path('M10.5 0 Q13 0.2 15 1.2');
const LONG_ROOT = path('M17 0 C12 1.5 4 4.5 -6 5 Q-10 5 -10.5 0 Q-10 -5 -6 -5 C4 -4.5 12 -1.5 17 0Z');
const LONG_ROOT_TAIL = path('M16.5 0 Q19 0.4 21 1.6');
const LONG_ROOT_RINGS = path('M-1.5 -4.6 q1.4 4.6 0 9.2 M4.5 -3.8 q1.2 3.8 0 7.6 M10 -2.2 q0.8 2.2 0 4.4 M2 4.6 l1 2.2 M7.5 3 l1.4 2 M5.5 -3.6 l1 -2');

const ROOTS: Record<'radish' | 'long', Root> = {
  radish: {
    body: RADISH, tailX: 10.5, tail: RADISH_TAIL, tuftX: -7.8, tuftK: 0.85,
    base: '#e8334f', shade: '#b81f3a', band: { x: 5, color: '#fff0ec', forward: true }, twist: 'rgba(120,10,30,.45)',
  },
  long: {
    body: LONG_ROOT, tailX: 16.5, tail: LONG_ROOT_TAIL, tuftX: -10.2, tuftK: 1.05,
    base: '#f3dfae', shade: '#d4b475', band: { x: -5, color: '#b5dc6a', forward: false }, twist: 'rgba(130,95,40,.4)',
    extra: LONG_ROOT_RINGS,
  },
};

function root(ctx: Ctx, t: number, heading: number, k: number, kind: Root): void {
  ctx.save();
  ctx.rotate(heading);
  ctx.scale(k, k);
  ctx.lineCap = 'round';
  line(ctx, kind.tail(), OUTLINE, 1.4);
  tuft(ctx, kind.tuftX, kind.tuftK, t);
  const body = kind.body();
  paint(ctx, body, kind.base, 0);
  ctx.save();
  ctx.clip(body);
  ctx.fillStyle = kind.band.color;
  if (kind.band.forward) ctx.fillRect(kind.band.x, -8, 20, 16);
  else ctx.fillRect(kind.band.x - 20, -8, 20, 16);
  ctx.fillStyle = kind.shade;
  ctx.globalAlpha = 0.55;
  ctx.fillRect(-12, 2, 32, 6);
  ctx.globalAlpha = 1;
  // Spinning: twist lines scroll along the body.
  const phase = (t * 40) % 4;
  ctx.beginPath();
  for (let x = -12 + phase; x < 20; x += 4) {
    ctx.moveTo(x, -6);
    ctx.lineTo(x + 3, 6);
  }
  line(ctx, null, kind.twist, 1.2);
  ctx.restore();
  if (kind.extra) line(ctx, kind.extra(), OUTLINE, 1);
  paint(ctx, body, null, 2);
  ellipse(ctx, -2.4, -2.6, 3.4, 1, 'rgba(255,255,255,.8)', 0, -0.05);
  ctx.restore();
}

const GNARL_PEAKS = [15.2, 16.8, 14, 16.2, 14.6, 17, 14.2, 15.8, 14.8];
const ROOT_BALL = path(lobesD(9, 10.5, (i) => GNARL_PEAKS[i - 1]!));
const ROOT_BALL_STRANDS = path('M-11 -3 C-6 -10 0 -2 4 -8 S11 -3 11 2 M-10 6 C-5 2 0 10 6 4');
const ROOT_BALL_ENDS = path('M12.5 -4 q2.5 -1 3.5 -3.5 M-5 12.5 q-0.5 2.6 -2.5 3.6');
const GROUNDBREAKER_RINGS = path('M-22 -11 q-6 11 0 22 M-28 -15 q-8 15 0 30');

function groundbreaker(ctx: Ctx, t: number, heading: number): void {
  ctx.save();
  ctx.rotate(heading);
  ctx.lineCap = 'round';
  withAlpha(ctx, 0.5 + 0.3 * Math.sin(t * 16), () => line(ctx, GROUNDBREAKER_RINGS(), '#ffcf3a', 3));
  ctx.restore();
  const spin = t * 2.5;
  ctx.save();
  ctx.rotate(spin);
  const ball = ROOT_BALL();
  paint(ctx, ball, '#7a4c2a', 0);
  ctx.save();
  ctx.clip(ball);
  ctx.lineCap = 'round';
  ctx.lineCap = 'round';
  line(ctx, ROOT_BALL_STRANDS(), OUTLINE, 3.8);
  line(ctx, ROOT_BALL_STRANDS(), '#e2b27a', 2.2);
  circle(ctx, 5, -1, 1.6, '#4a2c16');
  circle(ctx, -6, 2, 1.3, '#4a2c16');
  circle(ctx, 0, 8, 1.2, '#4a2c16');
  ctx.rotate(-spin);
  crescent(ctx, 13, 'rgba(50,25,8,.4)');
  ctx.restore();
  paint(ctx, ball, null, 2.4);
  ctx.lineCap = 'round';
  line(ctx, ROOT_BALL_ENDS(), OUTLINE, 4.4);
  line(ctx, ROOT_BALL_ENDS(), '#e2b27a', 2.4);
  ctx.rotate(Math.PI / 2);
  tuft(ctx, -12, 0.75, t);
  ctx.restore();
  shine(ctx, -5, -6, 1);
}

const SHOTS: Record<WeaponId, { r: number; draw: ShotArt }> = {
  'cabbage': { r: 8, draw: (ctx, t) => brassica(ctx, t, 0.92, CABBAGE, false) },
  'twin-sprouts': { r: 7, draw: (ctx, t) => brassica(ctx, t, 0.74, SPROUT, true) },
  'mega-melon': { r: 12, draw: (ctx, t) => megaMelon(ctx, t) },
  'bouncy-pea': { r: 7, draw: (ctx, t, h) => pea(ctx, t, h, 7, '#8fdc3e', '#55a82a') },
  'rolling-onion': { r: 8, draw: (ctx, t) => rollingOnion(ctx, t) },
  'giant-pea': { r: 13, draw: (ctx, t, h) => pea(ctx, t, h, 13, '#74cc38', '#3f9a28') },
  'carrot-dart': { r: 10, draw: (ctx, t, h) => carrotDart(ctx, t, h) },
  'pickle-jar': { r: 10, draw: (ctx, t) => pickleJar(ctx, t) },
  'seed-rain': { r: 9, draw: (ctx, t, h, falling) => (falling ? seed(ctx, h) : seedPacket(ctx, t)) },
  'hot-chili': { r: 4, draw: (ctx, t, h) => hotChili(ctx, t, h) },
  'double-chili': { r: 4, draw: (ctx, t, h) => hotChili(ctx, t, h) },
  'chili-beam': { r: 5, draw: (ctx, t) => chiliOrb(ctx, t) },
  'popcorn': { r: 7, draw: (ctx, t) => popcorn(ctx, t * 5, 7, POPCORN) },
  'mega-popcorn': { r: 9, draw: (ctx, t) => popcorn(ctx, t * 5, 9, MEGA_POPCORN) },
  'popcorn-storm': { r: 10, draw: (ctx, t) => popcorn(ctx, t * 5, 10, POPCORN_STORM) },
  'radish-drill': { r: 8, draw: (ctx, t, h) => root(ctx, t, h, 1, ROOTS.radish) },
  'deep-root': { r: 10, draw: (ctx, t, h) => root(ctx, t, h, 0.9, ROOTS.long) },
  'groundbreaker': { r: 13, draw: (ctx, t, h) => groundbreaker(ctx, t, h) },
};

/** Each weapon's shot radius in world units: the body's size, and where its speed streaks start. */
export const SHOT_RADIUS = Object.fromEntries(
  Object.entries(SHOTS).map(([id, shot]) => [id, shot.r]),
) as Readonly<Record<WeaponId, number>>;

export function drawProjectile(ctx: Ctx, weapon: WeaponId, x: number, y: number, vx: number, vy: number, t: number): void {
  const shot = SHOTS[weapon];
  const heading = vx === 0 && vy === 0 ? 0 : Math.atan2(vy, vx);
  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = 'round';
  streaks(ctx, heading, shot.r);
  shot.draw(ctx, t, heading, vx === 0 && vy >= 0);
  ctx.restore();
}
