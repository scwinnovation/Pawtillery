/**
 * The one cat rig, ported from the approved art sample (art-style-v3). Rig units: the origin is the
 * seat floor the cat sits on, the cat faces +x, the chin is at y = -66 and the ear tips at y = -148.
 */
import { C, OUTLINE, type CatColors } from './palette';
import { circle, ellipse, line, paint, path, TAU, withAlpha } from './draw';

type Ctx = CanvasRenderingContext2D;

/**
 * The cat's face. `focus` while charging, `shout` on release, `hurt` when damaged, `dizzy` after a
 * direct hit.
 */
export type Expression = 'idle' | 'focus' | 'shout' | 'hurt' | 'dizzy';

export interface Face {
  /** Closes the eyes for idle, focus and shout; hurt and dizzy draw their own eyes. */
  blink: boolean;
  expression: Expression;
  /** Seconds, for scarf flutter and the dizzy spiral spin. */
  t: number;
}

const HEAD = path(
  'M-34 -96 C-36 -122 -18 -134 0 -134 C18 -134 36 -122 34 -96 C36 -90 40 -86 34 -82 C30 -72 14 -66 0 -66 C-14 -66 -30 -72 -34 -82 C-40 -86 -36 -90 -34 -96Z',
);
const HEAD_SHADE = path(
  'M34 -96 C36 -90 40 -86 34 -82 C30 -72 14 -66 0 -66 C16 -72 27 -82 27 -98 C28 -110 24 -120 18 -128 C30 -122 36 -110 34 -96Z',
);
/** Rig y of the ear tips, the highest drawn point of the cat. */
export const EAR_TIP_Y = -148;
// The left ear in rig space; the right ear is its mirror image. Each tilts about its base midpoint.
const EAR = path('M-30 -110 L-38 -148 L-6 -128Z');
const EAR_IN = path('M-27 -115 L-32 -139 L-13 -127Z');
const EAR_BASE = { x: -18, y: -119 } as const;
/** Focus flattens the ears outward by this much, each about its base. */
const EAR_TILT_FOCUS = (8 * Math.PI) / 180;
const STRIPES = path('M-6 -134 L-3 -121 L0 -134Z M6 -134 L5 -123 L11 -132Z M-14 -132 L-10 -122 L-8 -133Z');
const CHEEK_STRIPES = path('M-36 -92 L-26 -90 M-37 -86 L-27 -86 M38 -90 L30 -89');
const STRAP = path('M-33 -110 C-15 -120 15 -120 33 -110');
const LENS_GLINT = path('M-15 -121 a5 5 0 0 1 5 -2 M7 -121 a5 5 0 0 1 5 -2');
const NOSE = path('M2 -85 L9 -85 L5.5 -81Z');
const MOUTH = path('M-1 -78 q3.2 4 6.5 0 q3.2 4 6.5 0');
const WHISKERS = path('M-26 -80 l-14 -3 M-26 -76 l-13 2 M32 -80 l12 -3 M32 -76 l11 2');
const SCARF_TAIL = path('M-22 -66 C-40 -64 -52 -76 -70 -70 L-64 -58 C-50 -64 -40 -56 -22 -58Z');
const SCARF_TAIL_SHADE = path('M-50 -66 C-56 -68 -62 -66 -66 -64 L-64 -60 C-56 -63 -52 -60 -46 -60Z');
const SCARF_WRAP = path('M-28 -72 C-10 -62 10 -62 28 -72 L26 -62 C10 -54 -10 -54 -26 -62Z');
const SCARF_WRAP_SHADE = path('M8 -60 C16 -61 22 -63 26 -66 L26 -62 C18 -57 12 -56 6 -56Z');
const SCARF_KNOT = path('M-30 -70 C-34 -66 -32 -60 -26 -59 C-22 -61 -21 -67 -24 -71Z');
// Closed eyes (blink) and squeezed eyes (hurt), plus the hurt mouth and sweat drop.
const EYES_SHUT = path('M-16 -94 Q-9 -88 -2 -94 M9 -94 Q16 -88 23 -94');
const EYES_HURT = path('M-15 -102 L-4 -95 L-15 -88 M22 -102 L11 -95 L22 -88');
const SWEAT = path('M40 -122 C36 -114 34 -110 38 -107 C42 -105 45 -109 43 -114Z');
// Focus: eyes narrowed by a lid slanting down toward the nose, under brows angled the same way.
const EYES_FOCUS = path(
  'M-16.5 -100 L-1.5 -95 C-1 -88 -4 -84.5 -9 -84.5 C-14 -84.5 -17 -89 -16.5 -100Z ' +
  'M23.5 -100 L8.5 -95 C8 -88 11 -84.5 16 -84.5 C21 -84.5 24 -89 23.5 -100Z',
);
const BROWS_FOCUS = path('M-19 -106 L-3 -100.5 M26 -106 L10 -100.5');
// Shout: brows arched high over wide eyes, and an open "O" mouth.
const BROWS_SHOUT = path('M-18 -106 Q-10 -113 -2 -108 M9 -108 Q17 -113 25 -106');
// Dizzy: a wobbly mouth under the spiral eyes.
const MOUTH_DIZZY = path('M-2 -76 q2 -3 4 0 q2 3 4 0 q2 -3 4 0');
/** Dizzy spiral: 2 turns, spinning at this many radians per second. */
const SPIRAL_TURNS = 2;
const SPIRAL_STEPS = 32;
const SPIRAL_SPIN = 5;
const TAIL = path('M-36 -46 C-62 -48 -74 -76 -60 -92 C-55 -98 -45 -94 -50 -86 C-60 -72 -54 -58 -34 -56Z');
const TAIL_STRIPES = path('M-58 -84 l7 4 M-62 -72 l8 1 M-58 -60 l7 -3');
const TAIL_SHADE = path('M-36 -46 C-62 -48 -74 -76 -60 -92 C-66 -78 -62 -58 -36 -52Z');
const TOES = path('M-17 -58 v-3 M-11 -58 v-3 M11 -58 v-3 M17 -58 v-3');

/**
 * Idle blink timing for `UnitPose.blink`: each cat blinks for 120 ms once per 3–5 s period, the
 * period and phase set by `seed` (any number, e.g. a hash of the player id) so units don't sync.
 */
export function isBlinking(t: number, seed: number): boolean {
  const k = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
  const period = 3 + 2 * k;
  return (t + k * period) % period < 0.12;
}

/** Tail and torso: drawn before the vehicle body, which hides the cat's lower half. */
export function drawCatBack(ctx: Ctx, c: CatColors, t: number): void {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Tail swish: rotate about the tail root.
  ctx.translate(-36, -50);
  ctx.rotate(Math.sin(t * 2) * 0.14);
  ctx.translate(36, 50);
  paint(ctx, TAIL(), c.fur, 0);
  paint(ctx, TAIL_SHADE(), c.shade, 0);
  line(ctx, TAIL_STRIPES(), c.stripe, 3);
  paint(ctx, TAIL(), null, 3);
  ctx.restore();
  ellipse(ctx, 0, -64, 26, 18, c.fur, 3);
}

/** Front paws resting on the vehicle rim. */
export function drawCatPaws(ctx: Ctx, c: CatColors): void {
  ellipse(ctx, -14, -61, 9, 6.5, c.paw, 2.5);
  ellipse(ctx, 14, -61, 9, 6.5, c.paw, 2.5);
  ctx.lineCap = 'round';
  line(ctx, TOES(), OUTLINE, 1.5);
}

/** Head with goggles, face and scarf. */
export function drawCatHead(ctx: Ctx, c: CatColors, scarf: string, face: Face): void {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Scarf tail flutters behind the head, pivoting at the knot.
  ctx.save();
  ctx.translate(-24, -64);
  const flap = Math.sin(face.t * 6);
  ctx.rotate(flap * 0.08);
  ctx.scale(1, 1 + flap * 0.12);
  ctx.translate(24, 64);
  paint(ctx, SCARF_TAIL(), scarf, 2.5);
  paint(ctx, SCARF_TAIL_SHADE(), 'rgba(0,0,0,.18)', 0);
  ctx.restore();

  // Ears, then the head fill, cel shade crescent, highlight and stripes, then the outline.
  const tilt = face.expression === 'focus' ? EAR_TILT_FOCUS : 0;
  drawEar(ctx, c, -tilt);
  ctx.save();
  ctx.scale(-1, 1);
  drawEar(ctx, c, -tilt);
  ctx.restore();
  const head = HEAD();
  paint(ctx, head, c.fur, 0);
  paint(ctx, HEAD_SHADE(), c.shade, 0);
  ellipse(ctx, -17, -121, 9, 4, c.light, 0, (-25 * Math.PI) / 180);
  paint(ctx, STRIPES(), c.stripe, 0);
  line(ctx, CHEEK_STRIPES(), c.stripe, 2.5);
  paint(ctx, head, null, 3);

  // Goggles pushed up on the forehead.
  line(ctx, STRAP(), C.strap, 5);
  circle(ctx, -11, -117, 8.5, C.lens, 3.5, C.goggleRim);
  circle(ctx, 11, -117, 8.5, C.lens, 3.5, C.goggleRim);
  line(ctx, LENS_GLINT(), C.white, 2);

  ellipse(ctx, 5, -80, 13, 8, c.muzzle);

  drawEyes(ctx, c, face);

  // Blush, nose, mouth, whiskers.
  withAlpha(ctx, 0.65, () => {
    ellipse(ctx, -20, -82, 5.5, 2.8, C.blush);
    ellipse(ctx, 28, -82, 5.5, 2.8, C.blush);
  });
  paint(ctx, NOSE(), C.nose, 1.3);
  switch (face.expression) {
    case 'hurt':
      ellipse(ctx, 5.5, -75.5, 3.6, 3, C.mouth, 1.5);
      paint(ctx, SWEAT(), C.lens, 1.5);
      break;
    case 'shout':
      ellipse(ctx, 5.5, -74.5, 5.5, 6.5, C.mouth, 2.2);
      ellipse(ctx, 5.5, -70.5, 3.2, 1.9, C.tongue);
      break;
    case 'dizzy':
      line(ctx, MOUTH_DIZZY(), OUTLINE, 2);
      break;
    default:
      line(ctx, MOUTH(), OUTLINE, 1.7);
  }
  line(ctx, WHISKERS(), OUTLINE, 1.3);

  // Scarf wrap and knot over the neck.
  paint(ctx, SCARF_WRAP(), scarf, 2.5);
  paint(ctx, SCARF_WRAP_SHADE(), 'rgba(0,0,0,.18)', 0);
  paint(ctx, SCARF_KNOT(), scarf, 2.5);
  ctx.restore();
}

/** The left ear, rotated by `tilt` radians about its base (negative tips it outward). */
function drawEar(ctx: Ctx, c: CatColors, tilt: number): void {
  if (tilt !== 0) {
    ctx.save();
    ctx.translate(EAR_BASE.x, EAR_BASE.y);
    ctx.rotate(tilt);
    ctx.translate(-EAR_BASE.x, -EAR_BASE.y);
  }
  paint(ctx, EAR(), c.fur, 3);
  paint(ctx, EAR_IN(), C.earPink, 0);
  if (tilt !== 0) ctx.restore();
}

function drawEyes(ctx: Ctx, c: CatColors, face: Face): void {
  const ex = face.expression;
  if (ex === 'hurt') {
    line(ctx, EYES_HURT(), OUTLINE, 3);
    return;
  }
  if (ex === 'dizzy') {
    spiralEye(ctx, -9, -95, face.t * SPIRAL_SPIN, 1);
    spiralEye(ctx, 16, -95, -face.t * SPIRAL_SPIN, -1);
    return;
  }
  if (ex === 'focus') line(ctx, BROWS_FOCUS(), OUTLINE, 4);
  else if (ex === 'shout') line(ctx, BROWS_SHOUT(), OUTLINE, 3.5);

  if (face.blink) {
    line(ctx, EYES_SHUT(), OUTLINE, 3);
  } else if (ex === 'focus') {
    paint(ctx, EYES_FOCUS(), C.eye, 1.5);
    ellipse(ctx, -8, -89.5, 4.6, 4.2, c.iris);
    ellipse(ctx, 17, -89.5, 4.6, 4.2, c.iris);
    circle(ctx, -10.5, -92, 2.2, C.white);
    circle(ctx, 14.5, -92, 2.2, C.white);
  } else {
    ellipse(ctx, -9, -95, 7.5, 10.5, C.eye, 1.5);
    ellipse(ctx, 16, -95, 7.5, 10.5, C.eye, 1.5);
    ellipse(ctx, -8, -91, 5.5, 6, c.iris);
    ellipse(ctx, 17, -91, 5.5, 6, c.iris);
    circle(ctx, -10, -99, 3.4, C.white);
    circle(ctx, 15, -99, 3.4, C.white);
    circle(ctx, -6, -89, 1.5, C.white);
    circle(ctx, 19, -89, 1.5, C.white);
  }
}

/**
 * A white eye with a 2-turn ink spiral, turned by `spin` radians. `dir` −1 winds it the other way,
 * so the two eyes mirror each other. Built point by point into the current path (no allocation).
 */
function spiralEye(ctx: Ctx, cx: number, cy: number, spin: number, dir: 1 | -1): void {
  ellipse(ctx, cx, cy, 8.5, 10, C.white, 2);
  const end = SPIRAL_TURNS * TAU;
  ctx.beginPath();
  for (let i = 0; i <= SPIRAL_STEPS; i++) {
    const th = (i / SPIRAL_STEPS) * end;
    const r = (th / end) * 7;
    const a = dir * th + spin;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r * 1.15;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  line(ctx, null, OUTLINE, 2.4);
}

/** Square portrait framing: the head centred in a 112-unit box. */
const PORTRAIT_BOX = { x: -56, y: -158, size: 112 };

/** Draws the head (with scarf) fitted into a `size`×`size` square at the current origin. */
export function drawCatPortrait(ctx: Ctx, c: CatColors, scarf: string, size: number, expression: Expression = 'idle'): void {
  ctx.save();
  const k = size / PORTRAIT_BOX.size;
  ctx.scale(k, k);
  ctx.translate(-PORTRAIT_BOX.x, -PORTRAIT_BOX.y);
  drawCatHead(ctx, c, scarf, { blink: false, expression, t: 0 });
  ctx.restore();
}
