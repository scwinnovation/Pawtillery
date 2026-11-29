/**
 * Hat fit specs, stored now for the outfit shop. Every hat is drawn for one reference head (the
 * cat-size beanie: 74 units wide, crown point at its local origin); a character's fit says where
 * that crown point goes in seat space, how wide the hat is, its tilt, and what it must never cover.
 * Values were measured on the characters at their final, in-hitbox size.
 */
import type { CharacterId, Vec2 } from '@game/shared';
import { C, OUTLINE } from '../palette';
import { circle, ellipse, line, paint, path, withAlpha } from '../draw';
import type { FaceLayout } from './face';
import type { CharacterDesign } from './rig';
import { avocado } from './avocado';
import { tomato } from './tomato';
import { corn } from './corn';
import { mushroom } from './mushroom';

type Ctx = CanvasRenderingContext2D;

export interface Rect { x: number; y: number; w: number; h: number }

export interface FitSpec {
  /** The hat's crown point, seat space. */
  hatAnchor: Vec2;
  /** Hat scale; 1 = the reference beanie. Ink stays 3 units at any scale. */
  hatScale: number;
  /** Radians; positive tips the hat toward the facing side. */
  hatTilt: number;
  /** Seat-space rectangles a hat must not overlap; the eyes and brows are always the first. */
  keepVisible: readonly Rect[];
  /** The signature topper (calyx, silk) is drawn again on top of the hat, poking through. */
  topperOverHat: boolean;
}

/** The eyes-and-brows zone of a face: shout brows reach 18 eye-units above the eye centres. */
function eyeZone(f: FaceLayout): Rect {
  const s = f.eyeRadius / 10.5;
  const x0 = f.eyeL.x - 9.5 * s;
  const x1 = f.eyeR.x + 9.5 * s;
  const y = f.eyeL.y - 19 * s;
  return { x: x0, y, w: x1 - x0, h: 31 * s };
}

const DESIGNS: Record<CharacterId, CharacterDesign> = { avocado, tomato, corn, mushroom };

export const FIT: Record<CharacterId, FitSpec> = {
  avocado: {
    hatAnchor: { x: 0, y: -141 },
    hatScale: 0.7,
    hatTilt: 0,
    keepVisible: [eyeZone(avocado.face), /* the pit */ { x: -13, y: -86, w: 26, h: 22.5 }],
    topperOverHat: false,
  },
  tomato: {
    hatAnchor: { x: 0, y: -136 },
    hatScale: 0.9,
    hatTilt: 0,
    keepVisible: [eyeZone(tomato.face)],
    topperOverHat: true,
  },
  corn: {
    hatAnchor: { x: 0, y: -136 },
    hatScale: 0.66,
    hatTilt: 0,
    keepVisible: [eyeZone(corn.face)],
    topperOverHat: true,
  },
  mushroom: {
    hatAnchor: { x: 3, y: -138 },
    hatScale: 0.45,
    hatTilt: 0.18,
    keepVisible: [
      eyeZone(mushroom.face),
      /* the ring of cap spots below the hat */ { x: -37, y: -119, w: 74, h: 15 },
    ],
    topperOverHat: false,
  },
};

// ---- The reference beanie, in hat space (crown point at the origin) ----

type Bezier = readonly [Vec2, Vec2, Vec2];
/** The dome: two cubic segments from (−33, 14) over the top to (33, 14). */
const DOME_START: Vec2 = { x: -33, y: 14 };
const DOME: readonly Bezier[] = [
  [{ x: -35, y: -6 }, { x: -20, y: -18 }, { x: 0, y: -18 }],
  [{ x: 20, y: -18 }, { x: 35, y: -6 }, { x: 33, y: 14 }],
];
/** The ribbed band under the dome. */
const BAND = { x: -37, y: 11, w: 74, h: 15, r: 7 };
/** Where a re-seated topper's base goes: just inside the top of the dome. */
const HAT_CROWN: Vec2 = { x: 0, y: -16 };
const BEANIE = path('M-33 14 C-35 -6 -20 -18 0 -18 C20 -18 35 -6 33 14Z');
const BEANIE_SHADE = path('M33 14 C35 -6 20 -18 0 -18 C14 -14 24 -4 24 14Z');
const BEANIE_RIBS = path('M-28 12 v12 M-19 12 v13 M-10 12 v13 M-1 12 v13 M8 12 v13 M17 12 v13 M26 12 v12');
const BEZIER_STEPS = 8;

/** The reference beanie's outline (dome and band, no pompom) placed by `fit`, seat space. */
export function hatOutline(fit: FitSpec): readonly Vec2[] {
  const local: Vec2[] = [{ x: BAND.x, y: BAND.y + BAND.h }, { x: BAND.x, y: DOME_START.y }, DOME_START];
  let p0 = DOME_START;
  for (const [c1, c2, p3] of DOME) {
    for (let i = 1; i <= BEZIER_STEPS; i++) {
      const t = i / BEZIER_STEPS;
      const u = 1 - t;
      local.push({
        x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x,
        y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p3.y,
      });
    }
    p0 = p3;
  }
  local.push({ x: BAND.x + BAND.w, y: DOME_START.y }, { x: BAND.x + BAND.w, y: BAND.y + BAND.h });
  const cos = Math.cos(fit.hatTilt);
  const sin = Math.sin(fit.hatTilt);
  return local.map(({ x, y }) => ({
    x: fit.hatAnchor.x + (x * cos - y * sin) * fit.hatScale,
    y: fit.hatAnchor.y + (x * sin + y * cos) * fit.hatScale,
  }));
}

export interface HatColour { base: string; shade: string; light: string; rib: string }
export const BEANIE_RED: HatColour = { base: '#ff4d5e', shade: '#c8283a', light: '#ff8a96', rib: '#b8202f' };
export const BEANIE_GREEN: HatColour = { base: '#4fbf3c', shade: '#2f8a2a', light: '#93e07e', rib: '#2a7a24' };

/**
 * The reference beanie placed by `fit`, in seat space. A pompom tops it unless the fit re-seats the
 * character's topper there instead (the caller draws the topper at `HAT_CROWN`).
 */
function drawReferenceBeanie(ctx: Ctx, fit: FitSpec, col: HatColour): void {
  const k = 1 / fit.hatScale;
  ctx.save();
  ctx.translate(fit.hatAnchor.x, fit.hatAnchor.y);
  ctx.rotate(fit.hatTilt);
  ctx.scale(fit.hatScale, fit.hatScale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  paint(ctx, BEANIE(), col.base, 0);
  paint(ctx, BEANIE_SHADE(), col.shade, 0);
  ellipse(ctx, -14, -8, 8, 3.5, col.light, 0, (-25 * Math.PI) / 180);
  paint(ctx, BEANIE(), null, 3 * k);
  ctx.beginPath();
  ctx.roundRect(BAND.x, BAND.y, BAND.w, BAND.h, BAND.r);
  paint(ctx, null, col.base, 0);
  line(ctx, BEANIE_RIBS(), col.rib, 1.6 * k);
  ctx.beginPath();
  ctx.roundRect(BAND.x, BAND.y, BAND.w, BAND.h, BAND.r);
  paint(ctx, null, null, 3 * k);
  if (!fit.topperOverHat) {
    circle(ctx, 0, -21, 8.5, '#fff4e6', 3 * k);
    circle(ctx, -2.5, -23.5, 3, C.white);
  }
  ctx.restore();
}

const LENS_L = path('M-25 -10 L-1.5 -10 L-2.5 1 C-3.5 8 -8 11 -13.5 11 C-19.5 11 -24 8 -25 1Z');
const LENS_R = path('M25 -10 L1.5 -10 L2.5 1 C3.5 8 8 11 13.5 11 C19.5 11 24 8 25 1Z');
const GLINT = path('M-21 -5 l6 -3 M-19 -1 l3 -1.5 M5 -5 l6 -3 M7 -1 l3 -1.5');
const ARM = path('M-25 -8 L-36 -5');
const BRIDGE = path('M-2 -7 Q0 -9 2 -7');

/** The reference sunglasses, centred between the eyes of `face` and sized to them. */
function drawReferenceShades(ctx: Ctx, face: FaceLayout): void {
  const s = face.eyeRadius / 10.5;
  ctx.save();
  ctx.translate((face.eyeL.x + face.eyeR.x) / 2, (face.eyeL.y + face.eyeR.y) / 2);
  ctx.scale(s, s);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  line(ctx, ARM(), OUTLINE, 4);
  line(ctx, BRIDGE(), OUTLINE, 4);
  paint(ctx, LENS_L(), C.eye, 3);
  paint(ctx, LENS_R(), C.eye, 3);
  withAlpha(ctx, 0.85, () => line(ctx, GLINT(), C.white, 2));
  ctx.restore();
}

/**
 * The reference outfit on character `id`, seat space, drawn after its body: the shades, then the
 * beanie, then (when the fit says so) the topper again, poking out of the top of the hat.
 */
export function drawReferenceOutfit(ctx: Ctx, id: CharacterId, hat: HatColour): void {
  const d = DESIGNS[id];
  const fit = FIT[id];
  drawReferenceShades(ctx, d.face);
  drawReferenceBeanie(ctx, fit, hat);
  if (fit.topperOverHat && d.topper) {
    ctx.save();
    ctx.translate(fit.hatAnchor.x, fit.hatAnchor.y);
    ctx.rotate(fit.hatTilt);
    ctx.translate(HAT_CROWN.x * fit.hatScale, HAT_CROWN.y * fit.hatScale);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    d.topper.draw(ctx);
    ctx.restore();
  }
}
