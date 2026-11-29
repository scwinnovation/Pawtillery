/**
 * The four vegetable riders. Each is a `CharacterArt` in seat space (rig units, the origin on the
 * seat floor, facing +x) that `drawRiderUnit` layers around a vehicle; their size is held inside the
 * unchanged hitbox (body top ≤ 107 world units, half-width ≤ 35, thin decorations ≤ +20 above).
 */
import type { CharacterId } from '@game/shared';
import { RIG_SCALE } from '../vehicles/rig';
import { drawFace, type Expression } from './face';
import { drawTopper, makeCharacter, type CharacterArt, type CharacterDesign, type CharacterParts } from './rig';
import { avocado } from './avocado';
import { tomato } from './tomato';
import { corn } from './corn';
import { mushroom } from './mushroom';

export type { CharacterArt, CharacterParts, Part, Topper } from './rig';
export { drawFace, isBlinking, type Expression, type Face, type FaceLayout } from './face';

type Ctx = CanvasRenderingContext2D;

const DESIGNS: Record<CharacterId, CharacterDesign> = { avocado, tomato, corn, mushroom };

export const CHARACTER_ART: Record<CharacterId, CharacterArt> = {
  avocado: makeCharacter(avocado),
  tomato: makeCharacter(tomato),
  corn: makeCharacter(corn),
  mushroom: makeCharacter(mushroom),
};

/** The outlines each character's extents are measured from. */
export const CHARACTER_PARTS: Record<CharacterId, CharacterParts> = {
  avocado: avocado.parts,
  tomato: tomato.parts,
  corn: corn.parts,
  mushroom: mushroom.parts,
};

/** Portrait framing margin above the topper, rig units. */
const PORTRAIT_PAD = 5;
/** Seat-space y of the portrait square's bottom edge: the chest, under the mouth. */
const PORTRAIT_FLOOR = -54;

/**
 * The character's figure, face and topper (no vehicle, no hands), framed head and shoulders in a
 * `size`×`size` square at the current origin, centred: the menus' and cut-in's head shot. Wide
 * bodies run off the square's sides, which round frames crop anyway.
 */
export function drawCharacterPortrait(ctx: Ctx, id: CharacterId, size: number, expression: Expression = 'idle'): void {
  const d = DESIGNS[id];
  const art = CHARACTER_ART[id];
  const top = art.decorationTop / RIG_SCALE + PORTRAIT_PAD;
  const box = top + PORTRAIT_FLOOR;
  ctx.save();
  const k = size / box;
  ctx.scale(k, k);
  ctx.translate(box / 2, top);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  d.figure(ctx);
  drawFace(ctx, d.face, { blink: false, expression, t: 0 });
  if (d.topper) drawTopper(ctx, d.topper);
  ctx.restore();
}
