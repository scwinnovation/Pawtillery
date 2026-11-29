/**
 * The one face every rider shares: eyes, brows, mouths and blush for each expression, lifted from
 * the cat so every character has the same expression set. Shapes are authored for a cat-size eye
 * (10.5 units tall radius) around each eye's centre and scaled by `eyeRadius / 10.5`, ink included.
 */
import type { Vec2 } from '@game/shared';
import { C, OUTLINE } from '../palette';
import { circle, ellipse, line, paint, path, TAU, withAlpha } from '../draw';

type Ctx = CanvasRenderingContext2D;

/**
 * The rider's face. `focus` while charging, `shout` on release, `hurt` when damaged, `dizzy` after
 * a direct hit.
 */
export type Expression = 'idle' | 'focus' | 'shout' | 'hurt' | 'dizzy';

export interface Face {
  /** Closes the eyes for idle, focus and shout; hurt and dizzy draw their own eyes. */
  blink: boolean;
  expression: Expression;
  /** Seconds, for idle motion and the dizzy spiral spin. */
  t: number;
}

/** Where a face sits on a body, in the body's drawing units. */
export interface FaceLayout {
  eyeL: Vec2;
  eyeR: Vec2;
  /** The open eye's vertical radius; 10.5 is the cat's. Every face part scales with it. */
  eyeRadius: number;
  /** The mouth's centre line. */
  mouth: Vec2;
  iris: string;
  /** Cheek blush colour; no blush when absent. */
  blush?: string;
}

/** The authored eye's vertical radius: shapes below are drawn for this size. */
const EYE_R = 10.5;

/**
 * Idle blink timing for `UnitPose.blink`: each rider blinks for 120 ms once per 3–5 s period, the
 * period and phase set by `seed` (any number, e.g. a hash of the player id) so units don't sync.
 */
export function isBlinking(t: number, seed: number): boolean {
  const k = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
  const period = 3 + 2 * k;
  return (t + k * period) % period < 0.12;
}

// Eye parts around the eye centre. The left eye's inner side is +x; mirrored parts come in pairs.
const SHUT = path('M-7 1 Q0 7 7 1');
const HURT_L = path('M-6 -7 L5 0 L-6 7');
const HURT_R = path('M6 -7 L-5 0 L6 7');
// Focus: the eye narrowed by a lid slanting down toward the nose, under a brow angled the same way.
const FOCUS_L = path('M-7.5 -5 L7.5 0 C8 7 5 10.5 0 10.5 C-5 10.5 -8 6 -7.5 -5Z');
const FOCUS_R = path('M7.5 -5 L-7.5 0 C-8 7 -5 10.5 0 10.5 C5 10.5 8 6 7.5 -5Z');
const BROW_FOCUS_L = path('M-10 -11 L6 -5.5');
const BROW_FOCUS_R = path('M10 -11 L-6 -5.5');
// Shout: brows arched high over wide eyes.
const BROW_SHOUT_L = path('M-9 -11 Q-1 -18 7 -13');
const BROW_SHOUT_R = path('M9 -11 Q1 -18 -7 -13');
/** Hurt: a sweat drop, around the right eye's centre. */
const SWEAT = path('M24 -27 C20 -19 18 -15 22 -12 C26 -10 29 -14 27 -19Z');
// Mouths around the mouth point.
const SMILE = path('M-5.5 -1 Q0 0.5 5.5 -1 Q5 6 0 6.5 Q-5 6 -5.5 -1Z');
const MOUTH_FOCUS = path('M-4.5 1 Q0 -1.5 4.5 1');
const MOUTH_DIZZY = path('M-6 0 q2 -3 4 0 q2 3 4 0 q2 -3 4 0');
/** Dizzy spiral: 2 turns, spinning at this many radians per second. */
const SPIRAL_TURNS = 2;
const SPIRAL_STEPS = 32;
const SPIRAL_SPIN = 5;

/** Blush, eyes and brows, mouth, and the hurt sweat drop. */
export function drawFace(ctx: Ctx, layout: FaceLayout, face: Face): void {
  const s = layout.eyeRadius / EYE_R;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (layout.blush) {
    const blush = layout.blush;
    withAlpha(ctx, 0.6, () => {
      ellipse(ctx, layout.eyeL.x - 11 * s, layout.eyeL.y + 13 * s, 6 * s, 3 * s, blush);
      ellipse(ctx, layout.eyeR.x + 11 * s, layout.eyeR.y + 13 * s, 6 * s, 3 * s, blush);
    });
  }
  drawEyes(ctx, layout, face);

  ctx.translate(layout.mouth.x, layout.mouth.y);
  ctx.scale(s, s);
  switch (face.expression) {
    case 'shout':
      ellipse(ctx, 0, 1, 5.5, 6.5, C.mouth, 2.2);
      ellipse(ctx, 0, 5, 3.2, 1.9, C.tongue);
      break;
    case 'hurt':
      ellipse(ctx, 0, 1.5, 3.6, 3, C.mouth, 1.5);
      break;
    case 'dizzy':
      line(ctx, MOUTH_DIZZY(), OUTLINE, 2);
      break;
    case 'focus':
      line(ctx, MOUTH_FOCUS(), OUTLINE, 2.2);
      break;
    default:
      paint(ctx, SMILE(), C.mouth, 1.8);
      ellipse(ctx, 0, 4.4, 2.6, 1.4, C.tongue);
  }
  ctx.restore();

  if (face.expression === 'hurt') drawSweat(ctx, layout);
}

/** The hurt sweat drop beside the right eye (drawn by `drawFace`; again by anything drawn over it). */
export function drawSweat(ctx: Ctx, layout: FaceLayout): void {
  const s = layout.eyeRadius / EYE_R;
  ctx.save();
  ctx.translate(layout.eyeR.x, layout.eyeR.y);
  ctx.scale(s, s);
  ctx.lineJoin = 'round';
  paint(ctx, SWEAT(), C.lens, 1.5);
  ctx.restore();
}

/** The eyes and brows alone (the cat draws its own muzzle and mouth). */
export function drawEyes(ctx: Ctx, layout: FaceLayout, face: Face): void {
  const s = layout.eyeRadius / EYE_R;
  eye(ctx, layout.eyeL, s, 1, layout.iris, face);
  eye(ctx, layout.eyeR, s, -1, layout.iris, face);
}

/** One eye at `at`, scale `s`; `m` is 1 for the left eye and −1 for the mirrored right eye. */
function eye(ctx: Ctx, at: Vec2, s: number, m: 1 | -1, iris: string, face: Face): void {
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.scale(s, s);
  const ex = face.expression;
  const left = m === 1;
  if (ex === 'hurt') {
    line(ctx, (left ? HURT_L : HURT_R)(), OUTLINE, 3);
  } else if (ex === 'dizzy') {
    spiralEye(ctx, face.t * SPIRAL_SPIN * m, m);
  } else {
    if (ex === 'focus') line(ctx, (left ? BROW_FOCUS_L : BROW_FOCUS_R)(), OUTLINE, 4);
    else if (ex === 'shout') line(ctx, (left ? BROW_SHOUT_L : BROW_SHOUT_R)(), OUTLINE, 3.5);
    if (face.blink) {
      line(ctx, SHUT(), OUTLINE, 3);
    } else if (ex === 'focus') {
      paint(ctx, (left ? FOCUS_L : FOCUS_R)(), C.eye, 1.5);
      ellipse(ctx, 1, 5.5, 4.6, 4.2, iris);
      circle(ctx, -1.5, 3, 2.2, C.white);
    } else {
      // Big eyes with double highlights.
      ellipse(ctx, 0, 0, 7.5, 10.5, C.eye, 1.5);
      ellipse(ctx, 1, 4, 5.5, 6, iris);
      circle(ctx, -1, -4, 3.4, C.white);
      circle(ctx, 3, 6, 1.5, C.white);
    }
  }
  ctx.restore();
}

/**
 * A white eye with a 2-turn ink spiral, turned by `spin` radians. `dir` −1 winds it the other way,
 * so the two eyes mirror each other. Built point by point into the current path (no allocation).
 */
function spiralEye(ctx: Ctx, spin: number, dir: 1 | -1): void {
  ellipse(ctx, 0, 0, 8.5, 10, C.white, 2);
  const end = SPIRAL_TURNS * TAU;
  ctx.beginPath();
  for (let i = 0; i <= SPIRAL_STEPS; i++) {
    const th = (i / SPIRAL_STEPS) * end;
    const r = (th / end) * 7;
    const a = dir * th + spin;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r * 1.15;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  line(ctx, null, OUTLINE, 2.4);
}
