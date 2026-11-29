/** Projectiles, one recognisable look per weapon. World units, centred on the shot position. */
import type { WeaponId } from '@game/shared';
import { C, OUTLINE } from './palette';
import { circle, ellipse, line, paint, path, roundRect, withAlpha } from './draw';

type Ctx = CanvasRenderingContext2D;
/** Draws at the origin. `heading` is the travel direction in radians; `t` is seconds. */
type ShotArt = (ctx: Ctx, t: number, heading: number) => void;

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

// --- Bombs (Cabbage, Twin Sprouts), ported from the art sample's shot in flight. Unit: r = 11. ---
const BOMB_SHADE = path('M0 -2 a11 11 0 0 0 9 8 a11 11 0 0 1 -18 0z');
const FUSE = path('M8 -8 q4 -6 10 -4');

function bomb(ctx: Ctx, t: number, k: number, body: string, shade: string, emblem: string): void {
  ctx.save();
  ctx.scale(k, k);
  circle(ctx, 0, 0, 11, body, 2.5);
  paint(ctx, BOMB_SHADE(), shade, 0);
  circle(ctx, -4, -4, 3, '#8a8aa0');
  circle(ctx, 2, 3, 2.4, emblem);
  circle(ctx, -1, -1.5, 1.1, emblem);
  circle(ctx, 2, -2.5, 1.1, emblem);
  circle(ctx, 5, -1.5, 1.1, emblem);
  ctx.lineCap = 'round';
  line(ctx, FUSE(), OUTLINE, 2);
  const flick = 1 + 0.25 * Math.sin(t * 40);
  circle(ctx, 19, -12, 3 * flick, '#ff7a2e');
  circle(ctx, 19, -12, 1.4 * flick, '#fff36b');
  ctx.restore();
}

// --- Yarn family. ---
const YARN_WRAP = path('M-7 -6 q7 5 14 0 M-9.5 0 q9.5 6 19 0 M-7 6 q7 -5 14 0 M-2 -9.5 q-5 9.5 0 19');
const YARN_LOOPS = path('M8 -6 c8 -6 10 4 3 4 M-8 6 c-8 6 -11 -4 -3 -4 M2 9 c2 7 8 5 6 0');
const YARN_STRAND = path('M-8 4 q-8 4 -12 -2 q-5 -6 -12 0');

function yarn(ctx: Ctx, t: number, heading: number, r: number, base: string, ink: string, loops = false): void {
  ctx.save();
  ctx.save();
  ctx.rotate(heading);
  ctx.scale(r / 10, r / 10);
  ctx.lineCap = 'round';
  line(ctx, YARN_STRAND(), base, 2.5);
  ctx.restore();
  ctx.rotate(t * 7);
  ctx.scale(r / 10, r / 10);
  circle(ctx, 0, 0, 10, base, 2.5);
  ctx.beginPath();
  ctx.arc(0, 0, 8.5, 0.2, Math.PI - 0.2);
  line(ctx, null, ink, 2.5);
  line(ctx, YARN_WRAP(), ink, 1.8);
  if (loops) line(ctx, YARN_LOOPS(), base, 2.2);
  circle(ctx, -3.5, -5, 2, 'rgba(255,255,255,.6)');
  ctx.restore();
}

// --- Fish family (pointing along +x). ---
const SKULL = path('M4 -6 C10 -6 14 -2 14 0 C14 2 10 6 4 6 C2 3 2 -3 4 -6Z');
const SPINE = path('M4 0 L-14 0 M0 -6 L-2 0 L0 6 M-5 -5 L-7 0 L-5 5 M-10 -4 L-12 0 L-10 4');
const BONE_TAIL = path('M-14 0 L-20 -6 L-18 0 L-20 6Z');
const FISH = path('M-10 0 C-6 -7 6 -8 12 -1 C13 0 13 1 12 2 C6 8 -6 7 -10 0Z');
const FISH_TAIL = path('M-9 0 L-16 -6 L-14 0 L-16 6Z');
const FISH_FIN = path('M-2 -5 L2 -10 L5 -5Z');

function carrotDart(ctx: Ctx, heading: number): void {
  ctx.save();
  ctx.rotate(heading);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  line(ctx, SPINE(), OUTLINE, 4.5);
  line(ctx, SPINE(), '#fffaf0', 2.2);
  paint(ctx, BONE_TAIL(), '#fffaf0', 2);
  paint(ctx, SKULL(), '#fffaf0', 2);
  circle(ctx, 9, -1.5, 1.6, OUTLINE);
  ctx.restore();
}

function fish(ctx: Ctx, t: number, heading: number): void {
  ctx.save();
  ctx.rotate(heading + Math.sin(t * 14) * 0.12);
  ctx.lineJoin = 'round';
  paint(ctx, FISH_TAIL(), '#ff9d2e', 2);
  paint(ctx, FISH_FIN(), '#ff9d2e', 1.8);
  paint(ctx, FISH(), '#ffb347', 0);
  ellipse(ctx, 0, 3, 9, 2.5, '#e0741a');
  paint(ctx, FISH(), null, 2);
  circle(ctx, 7, -1.5, 2, C.white, 1.2);
  circle(ctx, 7.4, -1.3, 0.9, C.eye);
  ctx.restore();
}

function pickleJar(ctx: Ctx, t: number): void {
  ctx.save();
  ctx.rotate(t * 6);
  roundRect(ctx, -10, -7, 20, 14, 2, '#d5dcea', 2);
  ctx.fillStyle = C.blue;
  ctx.fillRect(-9, -3.5, 18, 7);
  ctx.fillStyle = C.blueShade;
  ctx.fillRect(-9, 1.5, 18, 2);
  ctx.fillStyle = '#8e99ad';
  ctx.fillRect(-9, 4, 18, 2);
  ellipse(ctx, 0, -0.2, 4, 2, C.white);
  ctx.beginPath();
  ctx.moveTo(3.5, 0);
  ctx.lineTo(6, -2);
  ctx.lineTo(6, 2);
  ctx.closePath();
  paint(ctx, null, C.white, 0);
  roundRect(ctx, -10, -7, 20, 14, 2, null, 2);
  ctx.beginPath();
  ctx.moveTo(-10, -4.5);
  ctx.lineTo(10, -4.5);
  ctx.moveTo(-10, 4.5);
  ctx.lineTo(10, 4.5);
  line(ctx, null, OUTLINE, 1);
  ctx.restore();
}

// --- Laser dots. ---
function glow(ctx: Ctx, r: number, core: string, rim: string): void {
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  g.addColorStop(0, core);
  g.addColorStop(0.35, rim);
  g.addColorStop(1, 'rgba(255,40,60,0)');
  circle(ctx, 0, 0, r, g);
}

const SPARKS = path('M8 0 l4 -3 l2 4 l5 -2 M-8 0 l-4 3 l-2 -4 l-5 2 M0 8 l3 4 l-4 2 l2 5 M0 -8 l-3 -4 l4 -2 l-2 -5');

function hotChili(ctx: Ctx, t: number, r: number, beam: boolean): void {
  const pulse = 1 + 0.15 * Math.sin(t * 20);
  glow(ctx, r * 3 * pulse, 'rgba(255,255,255,.95)', 'rgba(255,50,70,.6)');
  if (beam) {
    ctx.save();
    ctx.rotate(t * 9);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    line(ctx, SPARKS(), '#ff6b7a', 2.4);
    line(ctx, SPARKS(), '#fff0a0', 1);
    ctx.restore();
  }
  circle(ctx, 0, 0, r, '#ff2d48', 1.5);
  circle(ctx, -r * 0.3, -r * 0.3, r * 0.4, C.white);
}

// --- Hairballs: a fuzzy outline built once at radius 10. ---
function fuzzD(): string {
  const n = 14;
  const pt = (r: number, a: number) => `${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`;
  let d = `M${pt(9, 0)}`;
  for (let i = 1; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    d += ` Q${pt(13, a - Math.PI / n)} ${pt(9, a)}`;
  }
  return `${d}Z`;
}
const FUZZ = path(fuzzD());
const FUZZ_CURLS = path('M-5 0 l3 -2 M-1 5 l3 -1.5 M2 -2 l3 -2 M-2 -5 l2 -1');

/** A fuzzy hairball of radius `r` at the origin, spun by `spin` radians. Also loads the mortar. */
export function drawPopcorn(ctx: Ctx, spin: number, r: number, base: string, shade: string, light: string): void {
  ctx.save();
  ctx.rotate(spin);
  ctx.scale(r / 10, r / 10);
  const fuzz = FUZZ();
  paint(ctx, fuzz, base, 0);
  ctx.beginPath();
  ctx.arc(1.5, 1.5, 8, 0, Math.PI * 2);
  paint(ctx, null, shade, 0);
  circle(ctx, -0.5, -0.5, 7.5, base);
  ctx.lineCap = 'round';
  line(ctx, FUZZ_CURLS(), shade, 1.6);
  circle(ctx, -3.5, -4, 2, light);
  paint(ctx, fuzz, null, 2.2);
  ctx.restore();
}

// --- Drills (pointing along +x). ---
const DRILL_CONE = path('M-2 -6 L12 0 L-2 6Z');

function drill(ctx: Ctx, t: number, heading: number, k: number, housing: string, housingShade: string): void {
  ctx.save();
  ctx.rotate(heading);
  ctx.scale(k, k);
  roundRect(ctx, -12, -6.5, 11, 13, 3, housing, 2);
  ctx.fillStyle = housingShade;
  ctx.fillRect(-11, 1.5, 9, 3.5);
  const cone = DRILL_CONE();
  paint(ctx, cone, '#d5dcea', 0);
  ctx.save();
  ctx.clip(cone);
  ctx.fillStyle = '#8e99ad';
  ctx.fillRect(-2, 1, 14, 6);
  const phase = (t * 40) % 4;
  ctx.beginPath();
  for (let x = -4 + phase; x < 14; x += 4) {
    ctx.moveTo(x, -6);
    ctx.lineTo(x + 3, 6);
  }
  line(ctx, null, '#6b768a', 1.3);
  ctx.restore();
  paint(ctx, cone, null, 2);
  ctx.restore();
}

const GROUNDBREAKER_RINGS = path('M-20 -10 q-6 10 0 20 M-26 -14 q-8 14 0 28');

const MEGA_MELON_FLAPS = path('M-11 -9 L-15 -16 L-4 -9Z M11 -9 L15 -16 L4 -9Z');

function megaMelon(ctx: Ctx, t: number): void {
  ctx.save();
  ctx.rotate(Math.sin(t * 3) * 0.5 + t * 1.5);
  ctx.lineJoin = 'round';
  paint(ctx, MEGA_MELON_FLAPS(), C.cardFlap, 2);
  ctx.beginPath();
  ctx.rect(-11, -9, 22, 18);
  paint(ctx, null, C.card, 0);
  ctx.fillStyle = C.cardShade;
  ctx.fillRect(4, -8, 6, 16);
  ctx.fillStyle = C.cardLight;
  ctx.fillRect(-11, -3, 22, 4);
  ctx.beginPath();
  ctx.rect(-11, -9, 22, 18);
  paint(ctx, null, null, 2);
  circle(ctx, -4, 5, 2, C.cardInk);
  circle(ctx, -7, 2.5, 0.9, C.cardInk);
  circle(ctx, -4, 1.8, 0.9, C.cardInk);
  circle(ctx, -1, 2.5, 0.9, C.cardInk);
  ctx.restore();
}

const SHOTS: Record<WeaponId, { r: number; draw: ShotArt }> = {
  'cabbage': { r: 8, draw: (ctx, t) => bomb(ctx, t, 0.72, '#3a3a4a', '#22222e', C.gold) },
  'twin-sprouts': { r: 7, draw: (ctx, t) => bomb(ctx, t, 0.6, '#3a4a6a', '#24304a', C.lens) },
  'mega-melon': { r: 12, draw: (ctx, t) => megaMelon(ctx, t) },
  'bouncy-pea': { r: 7, draw: (ctx, t, h) => yarn(ctx, t, h, 7, C.yarn, C.yarnLine) },
  'rolling-onion': { r: 8, draw: (ctx, t, h) => yarn(ctx, t, h, 8, C.pink, C.pinkShade, true) },
  'giant-pea': { r: 13, draw: (ctx, t, h) => yarn(ctx, t, h, 13, '#ff9d2e', '#d9731a', true) },
  'carrot-dart': { r: 10, draw: (ctx, _t, h) => carrotDart(ctx, h) },
  'pickle-jar': { r: 10, draw: (ctx, t) => pickleJar(ctx, t) },
  'seed-rain': { r: 9, draw: (ctx, t, h) => fish(ctx, t, h) },
  'hot-chili': { r: 4, draw: (ctx, t) => hotChili(ctx, t, 3.5, false) },
  'double-chili': { r: 4, draw: (ctx, t) => hotChili(ctx, t, 3.5, false) },
  'chili-beam': { r: 5, draw: (ctx, t) => hotChili(ctx, t, 4.5, true) },
  'popcorn': { r: 7, draw: (ctx, t) => drawPopcorn(ctx, t * 5, 7, '#c9a27a', '#9a7552', '#ecd2b0') },
  'mega-popcorn': { r: 9, draw: (ctx, t) => drawPopcorn(ctx, t * 5, 9, '#ff9a2a', '#e0741a', '#ffc777') },
  'popcorn-storm': { r: 10, draw: (ctx, t) => drawPopcorn(ctx, t * 5, 10, '#9aa3b5', '#717a8e', '#cdd4e2') },
  'radish-drill': { r: 8, draw: (ctx, t, h) => drill(ctx, t, h, 1, '#ff9d2e', '#d9731a') },
  'deep-root': { r: 10, draw: (ctx, t, h) => drill(ctx, t, h, 1.35, C.blue, C.blueShade) },
  'groundbreaker': {
    r: 13,
    draw: (ctx, t, h) => {
      ctx.save();
      ctx.rotate(h);
      ctx.lineCap = 'round';
      withAlpha(ctx, 0.5 + 0.3 * Math.sin(t * 16), () => line(ctx, GROUNDBREAKER_RINGS(), '#ffcf3a', 3));
      ctx.restore();
      drill(ctx, t, h, 1.7, '#ff4d5e', '#c8283a');
    },
  },
};

export function drawProjectile(ctx: Ctx, weapon: WeaponId, x: number, y: number, vx: number, vy: number, t: number): void {
  const shot = SHOTS[weapon];
  const heading = vx === 0 && vy === 0 ? 0 : Math.atan2(vy, vx);
  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = 'round';
  streaks(ctx, heading, shot.r);
  shot.draw(ctx, t, heading);
  ctx.restore();
}
