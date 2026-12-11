/**
 * Projectiles, one recognisable piece of produce per weapon. World units, centred on the shot position.
 *
 * Shots draw bigger in flight (`ProjectileLook`), but a shot hits as a single point, so the solid,
 * outlined body is capped: its measured extent (`bodyExtent`, from the art's own path data) times the
 * drawn scale never passes MAX_BODY_R. A Special Shot's aura is a translucent glow, never body.
 */
import type { Vec2, WeaponId } from '@game/shared';
import { C, OUTLINE } from './palette';
import { circle, ellipse, inkBoost, line, paint, path, pathReach, roundRect, TAU, withAlpha, withInkBoost, type PathRef } from './draw';
import { particleSprite, SPRITE_SCALE } from './fx/sprites';

type Ctx = CanvasRenderingContext2D;
/**
 * Draws at the origin. `heading` is the travel direction in radians; `t` is seconds. `child` is true
 * for a projectile split from another (a Seed Rain seed, a popcorn sub-shell). `scale` is the scale
 * `drawProjectile` draws at, for pieces kept at a fixed world size.
 */
type ShotArt = (ctx: Ctx, t: number, heading: number, child: boolean, scale: number) => void;

/** How a shot is drawn in flight. */
export interface ProjectileLook {
  /** The wanted size: SHOT_SCALE, or SS_SHOT_SCALE for a Special Shot (capped by MAX_BODY_R). */
  scale: number;
  /** A Special Shot: drawn with its aura. */
  ss: boolean;
  /** Extra ink width in world units: PHONE_OUTLINE_BOOST on phones, else 0. */
  outlineBoost: number;
}

export const SHOT_SCALE = 1.6;
export const SS_SHOT_SCALE = 2;
export const PHONE_OUTLINE_BOOST = 2;
/** The most a shot's solid body may reach from the shot point, in world units, after scaling. */
export const MAX_BODY_R = 12;
/** The SS aura: up to AURA_R times the drawn body radius, peak alpha AURA_ALPHA, pulsing at AURA_HZ. */
export const AURA_R = 2.2;
export const AURA_ALPHA = 0.35;
export const AURA_HZ = 8;
/** The aura is a soft puff sprite this many units across, drawn scaled to size. */
export const AURA_SPRITE = 24;
const AURA_COLOR = '#ffe27a';
/** The aura's puff sprite, fetched once. */
let auraSprite: HTMLCanvasElement | null = null;

/**
 * One filled, outlined piece of a shot's body, as drawn at scale 1 (before `drawProjectile` scales it).
 * - path: the Path2D scaled by `k` (default 1) about the origin, then moved by `at`;
 * - circle, ellipse: centred on `at`;
 * - roundRect: `ctx.roundRect(x, y, w, h, r)` scaled by `k` about the origin.
 */
export type BodyPart =
  | { kind: 'path'; ref: PathRef; k?: number; at?: Vec2 }
  | { kind: 'circle'; r: number; at?: Vec2 }
  | { kind: 'ellipse'; rx: number; ry: number; at?: Vec2 }
  | { kind: 'roundRect'; x: number; y: number; w: number; h: number; r: number; k?: number };

interface Rect { x: number; y: number; w: number; h: number; r: number }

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

/** A leafy tuft: decoration, drawn but not measured as body. */
export const TUFT = path('M0 -0.8 C-3 -5 -8 -6.5 -9.5 -4 C-8.5 -1.5 -4 -1 0 -0.8Z M0 0.8 C-3 5 -8 6.5 -9.5 4 C-8.5 1.5 -4 1 0 0.8Z M0 0 C-3 -1 -7 -0.5 -10.5 0 C-7 0.5 -3 1 0 0Z');
const TUFT_VEINS = path('M-1 -1.2 Q-5 -3.4 -8 -4 M-1 1.2 Q-5 3.4 -8 4');

/** A leafy tuft trailing behind (-x) from `x`, the leaves fluttering with `t`. */
function tuft(ctx: Ctx, x: number, k: number, t: number): void {
  ctx.save();
  ctx.translate(x, 0);
  ctx.rotate(Math.sin(t * 22) * 0.12);
  ctx.scale(k, k);
  withInkBoost(inkBoost() / k, () => {
    paint(ctx, TUFT(), C.leaf, 1.6 / k);
    ctx.lineCap = 'round';
    line(ctx, TUFT_VEINS(), C.leafShade, 0.9 / k);
  });
  ctx.restore();
}

// --- Crate Tank: round leafy greens, tumbling. ---
const BRASSICA_LEAVES = path(lobesD(7, 7.2, () => 10.2));
const BRASSICA_VEINS = path('M0 5.5 Q-0.5 0 -3 -4 M0 5.5 Q1.5 0.5 3.5 -3.5 M0 5.5 Q-3 3.5 -5 0.5 M0 5.5 Q3.5 3.5 5.5 1');
const BRASSICA_FOLDS = path('M-7 -1.5 Q-6 -5.5 -2 -7 M7 1.5 Q6 5.5 2 7');
/** The pale heart, and a sprout's stalk. */
const BRASSICA_HEART = { r: 5.4, at: { x: -0.6, y: -0.6 } };
const BRASSICA_STALK: Rect = { x: 6.4, y: -2.2, w: 4.4, h: 4.4, r: 1.4 };

export interface Greens { outer: string; outerShade: string; head: string; headShade: string; vein: string }

/** A cabbage-like head of radius about 8.7 × `k`: a ring of leaves round a pale heart; `stem` adds a sprout's stalk. */
function brassica(ctx: Ctx, t: number, k: number, g: Greens, stem: boolean): void {
  ctx.save();
  ctx.scale(k, k);
  withInkBoost(inkBoost() / k, () => brassicaHead(ctx, t, g, stem));
  ctx.restore();
}

/** `brassica` at scale 1. */
function brassicaHead(ctx: Ctx, t: number, g: Greens, stem: boolean): void {
  const spin = t * 4;
  ctx.save();
  ctx.rotate(spin);
  if (stem) roundRect(ctx, BRASSICA_STALK.x, BRASSICA_STALK.y, BRASSICA_STALK.w, BRASSICA_STALK.h, BRASSICA_STALK.r, '#efe6b4', 1.4);
  const leaves = BRASSICA_LEAVES();
  paint(ctx, leaves, g.outer, 0);
  ctx.save();
  ctx.clip(leaves);
  ctx.rotate(-spin);
  crescent(ctx, 8.8, g.outerShade);
  ctx.restore();
  ctx.lineCap = 'round';
  line(ctx, BRASSICA_FOLDS(), OUTLINE, 1.2, true);
  ctx.restore();
  const heart = BRASSICA_HEART.at;
  ctx.translate(heart.x, heart.y);
  ball(ctx, BRASSICA_HEART.r, g.head, g.headShade, 1.4, () => {
    ctx.rotate(spin);
    ctx.lineCap = 'round';
    line(ctx, BRASSICA_VEINS(), g.vein, 1.1);
  });
  ctx.translate(-heart.x, -heart.y);
  ctx.save();
  ctx.rotate(spin);
  paint(ctx, leaves, null, 2.2);
  ctx.restore();
  shine(ctx, -3, -3.4, 0.8);
}

/** The leaves and heart at scale `k`, and the stalk. */
function brassicaBody(k: number, stem: boolean): BodyPart[] {
  const { r, at } = BRASSICA_HEART;
  const parts: BodyPart[] = [
    { kind: 'path', ref: BRASSICA_LEAVES, k },
    { kind: 'circle', r: r * k, at: { x: at.x * k, y: at.y * k } },
  ];
  if (stem) parts.push({ kind: 'roundRect', ...BRASSICA_STALK, k });
  return parts;
}

const CABBAGE: Greens = { outer: '#8fd14f', outerShade: '#5ea832', head: '#d8f29c', headShade: '#a9d968', vein: '#f6fde0' };
const SPROUT: Greens = { outer: '#3f9a2e', outerShade: '#2a7020', head: '#86cf4a', headShade: '#5aa834', vein: '#c9f08e' };

const MELON_STRIPES = path('M-14 -6 q3.5 -2.2 7 0 t7 0 t7 0 t7 0 M-14 0 q3.5 -2.2 7 0 t7 0 t7 0 t7 0 M-14 6 q3.5 -2.2 7 0 t7 0 t7 0 t7 0');
const MELON_STEM = path('M12.6 -0.5 q3 -1 3.2 -3.6');
const MELON = { rx: 13, ry: 10.5 };

function megaMelon(ctx: Ctx, t: number): void {
  const spin = Math.sin(t * 3) * 0.5 + t * 1.5;
  ctx.save();
  ctx.rotate(spin);
  ctx.lineCap = 'round';
  line(ctx, MELON_STEM(), OUTLINE, 4);
  line(ctx, MELON_STEM(), '#9a6a2a', 2);
  ctx.beginPath();
  ctx.ellipse(0, 0, MELON.rx, MELON.ry, 0, 0, TAU);
  paint(ctx, null, '#7fd156', 0);
  ctx.save();
  ctx.clip();
  line(ctx, MELON_STRIPES(), '#23743a', 3);
  ctx.rotate(-spin);
  crescent(ctx, 12, 'rgba(20,70,30,.35)');
  ctx.restore();
  ctx.beginPath();
  ctx.ellipse(0, 0, MELON.rx, MELON.ry, 0, 0, TAU);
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
  withInkBoost(inkBoost() / (r / 10), () => {
    ctx.lineCap = 'round';
    line(ctx, TENDRIL(), OUTLINE, 4.2);
    line(ctx, TENDRIL(), '#6cc93a', 2.2);
  });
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

const JAR: Rect = { x: -7.5, y: -6, w: 15, h: 14, r: 3.5 };
const JAR_LID: Rect = { x: -8.5, y: -9.5, w: 17, h: 4.6, r: 1.6 };
/** The ridges on the lid: an inner detail, inside the lid. */
const LID_RIDGES = path('M-6 -8.6 L-6 -6 M-3 -8.6 L-3 -6 M0 -8.6 L0 -6 M3 -8.6 L3 -6 M6 -8.6 L6 -6');

function pickleJar(ctx: Ctx, t: number): void {
  ctx.save();
  ctx.rotate(t * 6);
  roundRect(ctx, JAR.x, JAR.y, JAR.w, JAR.h, JAR.r, '#dff5e8', 0);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(JAR.x, JAR.y, JAR.w, JAR.h, JAR.r);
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
  roundRect(ctx, JAR.x, JAR.y, JAR.w, JAR.h, JAR.r, null, 2);
  roundRect(ctx, JAR_LID.x, JAR_LID.y, JAR_LID.w, JAR_LID.h, JAR_LID.r, C.gold, 0);
  ctx.fillStyle = C.goldShade;
  ctx.fillRect(-8, -6.6, 16, 1.6);
  line(ctx, LID_RIDGES(), C.goldShade, 1);
  roundRect(ctx, JAR_LID.x, JAR_LID.y, JAR_LID.w, JAR_LID.h, JAR_LID.r, null, 2);
  ctx.restore();
}

/** Seed Rain's packet: a cream paper packet with a sprout picture, tumbling until it bursts. The crimp is an inner detail. */
const PACKET_CRIMP = path('M-6.5 -6.2 l1.3 -1.2 l1.3 1.2 l1.3 -1.2 l1.3 1.2 l1.3 -1.2 l1.3 1.2 l1.3 -1.2 l1.3 1.2 l1.3 -1.2 l1.3 1.2');
/** The sprout pictured on the packet: an inner detail, drawn inside the packet's measured outline. */
export const PACKET_SPROUT = path('M0 3.2 L0 -0.4 M0 -0.4 C-1 -2.8 -3.4 -3 -3.6 -1.4 C-2.8 0 -1.2 0 0 -0.4Z M0 -0.4 C1 -2.8 3.4 -3 3.6 -1.4 C2.8 0 1.2 0 0 -0.4Z');

const PACKET: Rect = { x: -6.5, y: -8.5, w: 13, h: 17, r: 1.4 };
const PACKET_K = 1.15;

function seedPacket(ctx: Ctx, t: number): void {
  ctx.save();
  ctx.rotate(Math.sin(t * 5) * 0.5 + t * 2);
  ctx.scale(PACKET_K, PACKET_K);
  withInkBoost(inkBoost() / PACKET_K, () => packet(ctx));
  ctx.restore();
}

/** The packet at scale 1. */
function packet(ctx: Ctx): void {
  roundRect(ctx, PACKET.x, PACKET.y, PACKET.w, PACKET.h, PACKET.r, '#fff3d6', 0);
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
  roundRect(ctx, PACKET.x, PACKET.y, PACKET.w, PACKET.h, PACKET.r, null, 1.9);
}

/** A sunflower seed, point first: what Seed Rain's packet bursts into. */
export const SEED = path('M8 0 C5 3.8 -4 4.4 -6 1.8 Q-7 0 -6 -1.8 C-4 -4.4 5 -3.8 8 0Z');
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

export const SPARKS = path('M8 0 l4 -3 l2 4 l5 -2 M-8 0 l-4 3 l-2 -4 l-5 2 M0 8 l3 4 l-4 2 l2 5 M0 -8 l-3 -4 l4 -2 l-2 -5');
const ORB_CALYX = path('M-2.8 -3.8 Q0 -5.8 2.8 -3.8 L1.4 -3.2 L0 -3.9 L-1.4 -3.2Z');
const ORB_STEM = path('M0 -4.8 q0.4 -2 2.2 -2.6');
const ORB_R = 4.8;
/** The orb's crackle: translucent, at a fixed world size (about 19 units) whatever the shot's scale. */
const SPARK_ALPHA = 0.6;

/** Chili Beam's orb: a round red-hot pepper in a crackling glow; `scale` is the shot's drawn scale. */
function chiliOrb(ctx: Ctx, t: number, scale: number): void {
  const pulse = 1 + 0.15 * Math.sin(t * 20);
  heat(ctx, 15 * pulse);
  ctx.save();
  ctx.rotate(t * 9);
  ctx.scale(1 / scale, 1 / scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const alpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha * SPARK_ALPHA;
  line(ctx, SPARKS(), '#ff7a3a', 2.4);
  line(ctx, SPARKS(), '#fff0a0', 1);
  ctx.globalAlpha = alpha;
  ctx.restore();
  ctx.lineCap = 'round';
  line(ctx, ORB_STEM(), OUTLINE, 3);
  line(ctx, ORB_STEM(), C.leaf, 1.5);
  ball(ctx, ORB_R, '#ff2a2a', '#c0141e', 1.4);
  paint(ctx, ORB_CALYX(), C.leaf, 1.2);
  shine(ctx, -1.6, -1.2, 0.5);
}

// --- Popcorn Mortar: popped puffs, bigger and richer as the shot grows. ---
/** A puff's lobes, [x, y, radius] at a body radius of 1. */
type Lobe = readonly [number, number, number];
const PUFF_SMALL: Lobe[] = [[-0.38, -0.32, 0.54], [0.4, -0.34, 0.5], [0.02, 0.2, 0.6]];
const PUFF_FULL: Lobe[] = [[-0.46, -0.24, 0.5], [0.08, -0.52, 0.48], [0.54, -0.08, 0.48], [0.32, 0.46, 0.48], [-0.32, 0.42, 0.5], [0, 0, 0.55]];

export interface Puff { lobes: Lobe[]; base: string; shade: string; hull: boolean; kernels: boolean }

/** The husk under a small puff, at a body radius of 1. */
const HULL = { y: 0.58, rx: 0.5, ry: 0.36 };
/** The Popcorn Storm's three orbiting kernels, at this many body radii out. */
const KERNEL_ORBIT = 1.15;
const KERNELS = 3;

function popcorn(ctx: Ctx, spin: number, r: number, p: Puff): void {
  ctx.save();
  ctx.rotate(spin);
  if (p.hull) {
    ctx.beginPath();
    ctx.ellipse(0, r * HULL.y, r * HULL.rx, r * HULL.ry, 0, 0, TAU);
    paint(ctx, null, '#e8962a', 1.4);
  }
  // The lobes' ink is a disc under each, 1.2 wider (half the boost wider on phones).
  const rim = 1.2 + inkBoost() / 2;
  for (const [x, y, lr] of p.lobes) circle(ctx, x * r, y * r, lr * r + rim, OUTLINE);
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
    for (let i = 0; i < KERNELS; i++) {
      const a = (i / KERNELS) * TAU;
      ctx.save();
      ctx.translate(Math.cos(a) * r * KERNEL_ORBIT, Math.sin(a) * r * KERNEL_ORBIT);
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

/** The lobes (their ink not counted), the husk and the orbiting kernels at body radius `r`. */
function popcornBody(r: number, p: Puff): BodyPart[] {
  const parts: BodyPart[] = p.lobes.map(([x, y, lr]) => ({ kind: 'circle', r: lr * r, at: { x: x * r, y: y * r } }));
  if (p.hull) parts.push({ kind: 'ellipse', rx: r * HULL.rx, ry: r * HULL.ry, at: { x: 0, y: r * HULL.y } });
  if (p.kernels) {
    for (let i = 0; i < KERNELS; i++) {
      const a = (i / KERNELS) * TAU;
      parts.push({ kind: 'path', ref: KERNEL, at: { x: Math.cos(a) * r * KERNEL_ORBIT, y: Math.sin(a) * r * KERNEL_ORBIT } });
    }
  }
  return parts;
}

const POPCORN: Puff = { lobes: PUFF_SMALL, base: '#fffaf0', shade: '#f0d49a', hull: true, kernels: false };
const MEGA_POPCORN: Puff = { lobes: PUFF_FULL, base: '#fff0a8', shade: '#f2c24a', hull: false, kernels: false };
const POPCORN_STORM: Puff = { lobes: PUFF_FULL, base: '#f7be5e', shade: '#d98a2a', hull: false, kernels: true };

// --- Root Drill: roots that spin point first. ---
interface Root {
  body: PathRef;
  /** The drawn scale (its body and its drawing both use it). */
  k: number;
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
    body: RADISH, k: 1, tailX: 10.5, tail: RADISH_TAIL, tuftX: -7.8, tuftK: 0.85,
    base: '#e8334f', shade: '#b81f3a', band: { x: 5, color: '#fff0ec', forward: true }, twist: 'rgba(120,10,30,.45)',
  },
  long: {
    body: LONG_ROOT, k: 0.9, tailX: 16.5, tail: LONG_ROOT_TAIL, tuftX: -10.2, tuftK: 1.05,
    base: '#f3dfae', shade: '#d4b475', band: { x: -5, color: '#b5dc6a', forward: false }, twist: 'rgba(130,95,40,.4)',
    extra: LONG_ROOT_RINGS,
  },
};

function root(ctx: Ctx, t: number, heading: number, kind: Root): void {
  ctx.save();
  ctx.rotate(heading);
  ctx.scale(kind.k, kind.k);
  withInkBoost(inkBoost() / kind.k, () => rootAt1(ctx, t, kind));
  ctx.restore();
}

/** `root` at scale 1, pointing along +x. */
function rootAt1(ctx: Ctx, t: number, kind: Root): void {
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
  if (kind.extra) line(ctx, kind.extra(), OUTLINE, 1, true);
  paint(ctx, body, null, 2);
  ellipse(ctx, -2.4, -2.6, 3.4, 1, 'rgba(255,255,255,.8)', 0, -0.05);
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
  // Translucent shock rings, never solid (peak alpha 0.6).
  withAlpha(ctx, 0.4 + 0.2 * Math.sin(t * 16), () => line(ctx, GROUNDBREAKER_RINGS(), '#ffcf3a', 3));
  ctx.restore();
  const spin = t * 2.5;
  ctx.save();
  ctx.rotate(spin);
  const body = ROOT_BALL();
  paint(ctx, body, '#7a4c2a', 0);
  ctx.save();
  ctx.clip(body);
  ctx.lineCap = 'round';
  line(ctx, ROOT_BALL_STRANDS(), OUTLINE, 3.8, true);
  line(ctx, ROOT_BALL_STRANDS(), '#e2b27a', 2.2);
  circle(ctx, 5, -1, 1.6, '#4a2c16');
  circle(ctx, -6, 2, 1.3, '#4a2c16');
  circle(ctx, 0, 8, 1.2, '#4a2c16');
  ctx.rotate(-spin);
  crescent(ctx, 13, 'rgba(50,25,8,.4)');
  ctx.restore();
  paint(ctx, body, null, 2.4);
  ctx.lineCap = 'round';
  line(ctx, ROOT_BALL_ENDS(), OUTLINE, 4.4);
  line(ctx, ROOT_BALL_ENDS(), '#e2b27a', 2.4);
  ctx.rotate(Math.PI / 2);
  tuft(ctx, -12, 0.75, t);
  ctx.restore();
  shine(ctx, -5, -6, 1);
}

/** Each weapon's art: `r` (SHOT_RADIUS), its body, and Seed Rain's seed as `childBody`. */
export interface Shot {
  readonly r: number;
  readonly body: readonly BodyPart[];
  /** A child's body where it differs (Seed Rain's seed). */
  readonly childBody?: readonly BodyPart[];
  readonly draw: ShotArt;
  /** `bodyExtent` for the body and for a child, measured once. */
  readonly extent: number;
  readonly childExtent: number;
}

const ORIGIN: Vec2 = { x: 0, y: 0 };

/** The farthest point of an `rx`×`ry` ellipse centred on `c` from the origin (sampled finely). */
function ellipseReach(c: Vec2, rx: number, ry: number): number {
  let reach = 0;
  for (let i = 0; i < 720; i++) {
    const a = (i / 720) * TAU;
    reach = Math.max(reach, Math.hypot(c.x + Math.cos(a) * rx, c.y + Math.sin(a) * ry));
  }
  return reach;
}

/** How far one part reaches from the shot point (a distance, as shots spin and turn). */
function partReach(p: BodyPart): number {
  switch (p.kind) {
    case 'path': {
      const at = p.at ?? ORIGIN;
      return Math.hypot(at.x, at.y) + pathReach(p.ref.d) * (p.k ?? 1);
    }
    case 'circle': {
      const at = p.at ?? ORIGIN;
      return Math.hypot(at.x, at.y) + p.r;
    }
    case 'ellipse':
      return ellipseReach(p.at ?? ORIGIN, p.rx, p.ry);
    case 'roundRect': {
      // The farthest rounded corner: its centre's distance plus the corner radius.
      const cx = Math.max(Math.abs(p.x + p.r), Math.abs(p.x + p.w - p.r));
      const cy = Math.max(Math.abs(p.y + p.r), Math.abs(p.y + p.h - p.r));
      return (Math.hypot(cx, cy) + p.r) * (p.k ?? 1);
    }
  }
}

const extentOf = (parts: readonly BodyPart[]): number => parts.reduce((m, p) => Math.max(m, partReach(p)), 0);

function shot(r: number, body: BodyPart[], draw: ShotArt, childBody?: BodyPart[]): Shot {
  const extent = extentOf(body);
  return { r, body, childBody, draw, extent, childExtent: childBody ? extentOf(childBody) : extent };
}

// Shots whose size is a parameter: one value feeds both the measured body and the drawing.

/** Leafy greens at scale `k` (`stem`: a sprout's stalk). */
export function brassicaShot(r: number, k: number, g: Greens, stem: boolean): Shot {
  return shot(r, brassicaBody(k, stem), (ctx, t) => brassica(ctx, t, k, g, stem));
}

/** A pea of radius `size`. */
export function peaShot(r: number, size: number, base: string, shade: string): Shot {
  return shot(r, [{ kind: 'circle', r: size }], (ctx, t, h) => pea(ctx, t, h, size, base, shade));
}

/** A popcorn puff of body radius `size`. */
export function popcornShot(r: number, size: number, p: Puff): Shot {
  return shot(r, popcornBody(size, p), (ctx, t) => popcorn(ctx, t * 5, size, p));
}

/** A root at its own scale `kind.k`. */
function rootShot(r: number, kind: Root): Shot {
  return shot(r, [{ kind: 'path', ref: kind.body, k: kind.k }], (ctx, t, h) => root(ctx, t, h, kind));
}

/** Stroke-only decorations (and the tuft's veins): drawn opaque, scaled with the shot, not body. */
export const DECORATIONS: readonly PathRef[] = [
  TUFT_VEINS, MELON_STEM, TENDRIL, ONION_SHOOT, ONION_ROOTS, CHILI_STEM, ORB_STEM,
  RADISH_TAIL, LONG_ROOT_TAIL, ROOT_BALL_ENDS,
];
/** Details drawn inside a measured part without a clip. */
export const INNER_DETAILS: readonly PathRef[] = [PACKET_SPROUT, PACKET_CRIMP, LID_RIDGES];
/** Ink detail lines over a shape: no phone ink boost. */
export const INTERIOR_LINES: readonly PathRef[] = [BRASSICA_FOLDS, LONG_ROOT_RINGS, ROOT_BALL_STRANDS];

/**
 * Every weapon's art. The body is each filled, outlined shape: the produce and the solid pieces on it
 * (a stalk, a calyx, a lid, orbiting kernels). Leafy tufts and stroke-only stems, tendrils and tails
 * are decoration; glows, sparks, rings and highlights are neither. Outline ink is not counted.
 */
export const SHOTS: Readonly<Record<WeaponId, Shot>> = {
  'cabbage': brassicaShot(8, 0.92, CABBAGE, false),
  'twin-sprouts': brassicaShot(7, 0.74, SPROUT, true),
  'mega-melon': shot(12, [{ kind: 'ellipse', ...MELON }], (ctx, t) => megaMelon(ctx, t)),
  'bouncy-pea': peaShot(7, 7, '#8fdc3e', '#55a82a'),
  'rolling-onion': shot(8, [{ kind: 'path', ref: ONION }], (ctx, t) => rollingOnion(ctx, t)),
  'giant-pea': peaShot(13, 13, '#74cc38', '#3f9a28'),
  'carrot-dart': shot(10, [{ kind: 'path', ref: CARROT }], (ctx, t, h) => carrotDart(ctx, t, h)),
  'pickle-jar': shot(10, [{ kind: 'roundRect', ...JAR }, { kind: 'roundRect', ...JAR_LID }], (ctx, t) => pickleJar(ctx, t)),
  'seed-rain': shot(
    9, [{ kind: 'roundRect', ...PACKET, k: PACKET_K }],
    (ctx, t, h, child) => (child ? seed(ctx, h) : seedPacket(ctx, t)),
    [{ kind: 'path', ref: SEED }],
  ),
  'hot-chili': shot(4, [{ kind: 'path', ref: CHILI }, { kind: 'path', ref: CHILI_CALYX }], (ctx, t, h) => hotChili(ctx, t, h)),
  'double-chili': shot(4, [{ kind: 'path', ref: CHILI }, { kind: 'path', ref: CHILI_CALYX }], (ctx, t, h) => hotChili(ctx, t, h)),
  'chili-beam': shot(5, [{ kind: 'circle', r: ORB_R }, { kind: 'path', ref: ORB_CALYX }], (ctx, t, _h, _c, s) => chiliOrb(ctx, t, s)),
  'popcorn': popcornShot(7, 7, POPCORN),
  'mega-popcorn': popcornShot(9, 9, MEGA_POPCORN),
  'popcorn-storm': popcornShot(10, 10, POPCORN_STORM),
  'radish-drill': rootShot(8, ROOTS.radish),
  'deep-root': rootShot(10, ROOTS.long),
  'groundbreaker': shot(13, [{ kind: 'path', ref: ROOT_BALL }], (ctx, t, h) => groundbreaker(ctx, t, h)),
};

/** Each weapon's recorded shot radius in world units (kept as recorded; it no longer sets the cap). */
export const SHOT_RADIUS = Object.fromEntries(
  Object.entries(SHOTS).map(([id, s]) => [id, s.r]),
) as Readonly<Record<WeaponId, number>>;

/** The farthest body point from the shot point at scale 1, ink not counted; `child` measures Seed Rain's seed. */
export function bodyExtent(weapon: WeaponId, child = false): number {
  const s = SHOTS[weapon];
  return child ? s.childExtent : s.extent;
}

/** The scale a shot draws at: the look's, capped so its body reaches at most MAX_BODY_R. */
export function projectileScale(weapon: WeaponId, look: ProjectileLook, child = false): number {
  return Math.min(look.scale, MAX_BODY_R / bodyExtent(weapon, child));
}

/** A Special Shot's soft glow, `bodyR` being the drawn body radius: unoutlined, translucent, pulsing. */
function aura(ctx: Ctx, bodyR: number, t: number): void {
  const pulse = 0.5 + 0.5 * Math.sin(t * TAU * AURA_HZ);
  const glow = bodyR * AURA_R * (0.82 + 0.18 * pulse);
  const img = (auraSprite ??= particleSprite('puff', AURA_COLOR, AURA_SPRITE));
  // The puff fills AURA_SPRITE units of a bitmap SPRITE_SCALE px per unit.
  const half = (glow * img.width) / (AURA_SPRITE * SPRITE_SCALE);
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * AURA_ALPHA * (0.7 + 0.3 * pulse);
  ctx.drawImage(img, -half, -half, half * 2, half * 2);
  ctx.globalAlpha = prev;
}

/**
 * The shot of `weapon` at (x, y), turned along (vx, vy), `t` seconds into its flight, drawn at the
 * look's scale capped by its measured body (`projectileScale`); `child` draws a Seed Rain seed.
 */
export function drawProjectile(
  ctx: Ctx, weapon: WeaponId, x: number, y: number, vx: number, vy: number, t: number, look: ProjectileLook, child: boolean,
): void {
  const shot = SHOTS[weapon];
  const heading = vx === 0 && vy === 0 ? 0 : Math.atan2(vy, vx);
  const s = projectileScale(weapon, look, child);
  ctx.save();
  ctx.translate(x, y);
  if (look.ss) aura(ctx, bodyExtent(weapon, child) * s, t);
  ctx.scale(s, s);
  ctx.lineJoin = 'round';
  try {
    withInkBoost(look.outlineBoost / s, () => shot.draw(ctx, t, heading, child, s));
  } finally {
    ctx.restore();
  }
}
