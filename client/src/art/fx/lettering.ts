/**
 * Comic lettering: a word on an inked starburst, shown once per run, on its first SS impact or
 * direct hit. Screen space (CSS px). It pops in 0.4 → 1.25 → 1.0 over LETTER_IN_MS, holds, then fades out.
 * The words are the game's own, one list per vehicle family.
 */
import type { VehicleId } from '@game/shared';
import { OUTLINE } from '../palette';
import { TAU } from '../draw';
import { easeOutQuad } from './ease';

type Ctx = CanvasRenderingContext2D;

export const LETTER_IN_MS = 120;
export const LETTER_HOLD_MS = 300;
export const LETTER_OUT_MS = 200;
/** A lettering's whole life. */
export const LETTER_MS = LETTER_IN_MS + LETTER_HOLD_MS + LETTER_OUT_MS;
/** The biggest the pop gets. */
export const LETTER_PEAK = 1.25;

export const WORDS: Record<VehicleId, readonly string[]> = {
  'crate-tank': ['THWOMP!', 'KA-CRATE!'],
  'pod-launcher': ['BOING!', 'POP-POP!'],
  'salad-slinger': ['SPLAT!', 'TOSS!'],
  'chili-blaster': ['SIZZLE!', 'HOT HOT!'],
  'popcorn-mortar': ['POP!', 'KER-POP!'],
  'root-drill': ['CRUNCH!', 'KER-SPROUT!'],
};

const FONT = 'ui-rounded, "Nunito", "Segoe UI Rounded", system-ui, sans-serif';
const BURST = '#ffcf3a';
const TEXT = '#ff4d5e';
const INK = 4;
const SPIKES = 14;
const TILT = -0.08;
/** Average glyph width of the heavy font, as a fraction of its px size (no measureText per frame). */
const GLYPH_W = 0.7;

/** The pop: 0.4 at 0, 1.25 at two thirds of LETTER_IN_MS, 1.0 from LETTER_IN_MS on. */
export function letterScale(ageMs: number): number {
  const peakAt = (LETTER_IN_MS * 2) / 3;
  if (!(ageMs > 0)) return 0.4;
  if (ageMs < peakAt) return 0.4 + (LETTER_PEAK - 0.4) * easeOutQuad(ageMs / peakAt);
  if (ageMs < LETTER_IN_MS) {
    const q = (ageMs - peakAt) / (LETTER_IN_MS - peakAt);
    return LETTER_PEAK - (LETTER_PEAK - 1) * q * q;
  }
  return 1;
}

export function letterAlpha(ageMs: number): number {
  const outAt = LETTER_IN_MS + LETTER_HOLD_MS;
  if (!(ageMs >= 0) || ageMs >= LETTER_MS) return 0;
  return ageMs < outAt ? 1 : 1 - (ageMs - outAt) / LETTER_OUT_MS;
}

/** Half the starburst's width at scale 1 (px), for keeping it inside the view. */
export function letterHalfW(text: string, px: number): number {
  return (text.length * px * GLYPH_W) / 2 + px * 0.9;
}

/** Half the starburst's height at scale 1 (px). */
export function letterHalfH(px: number): number {
  return px * 1.05;
}

let fontPx = -1;
let font = '';

/** The word centred on (x, y), `ageMs` into its life, `px` tall at scale 1. */
export function drawLettering(ctx: Ctx, text: string, x: number, y: number, ageMs: number, px: number): void {
  const a = letterAlpha(ageMs);
  if (a <= 0) return;
  const s = letterScale(ageMs);
  const hw = letterHalfW(text, px);
  const hh = letterHalfH(px);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(TILT);
  ctx.scale(s, s);
  ctx.globalAlpha *= a;
  ctx.lineJoin = 'round';

  ctx.beginPath();
  for (let i = 0; i < SPIKES * 2; i++) {
    const ang = (i / (SPIKES * 2)) * TAU;
    const k = i % 2 === 0 ? 1 : 0.8;
    const px2 = Math.cos(ang) * hw * k;
    const py2 = Math.sin(ang) * hh * k;
    if (i === 0) ctx.moveTo(px2, py2);
    else ctx.lineTo(px2, py2);
  }
  ctx.closePath();
  ctx.fillStyle = BURST;
  ctx.fill();
  ctx.lineWidth = INK;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();

  if (fontPx !== px) {
    fontPx = px;
    font = `900 ${px}px ${FONT}`;
  }
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = INK * 2; // half of the stroke sits under the fill: 4 units of ink show
  ctx.strokeText(text, 0, px * 0.05);
  ctx.fillStyle = TEXT;
  ctx.fillText(text, 0, px * 0.05);
  ctx.restore();
}
