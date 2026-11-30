/**
 * The four vegetable riders. Each is a `CharacterArt` in seat space (rig units, the origin on the
 * seat floor, facing +x) that `drawRiderUnit` layers around a vehicle; their size is held inside the
 * unchanged hitbox (body top ≤ 107 world units, half-width ≤ 35, thin decorations ≤ +20 above).
 */
import type { CharacterId } from '@game/shared';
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

/**
 * Portrait framing, rig units: every head shot is the same `PORTRAIT_BOX` square around the face,
 * the face's centre (between the eye line and the mouth) at `PORTRAIT_FACE_AT` of the way down, so
 * the four faces come out the same size. What reaches past the square (the corn's silk, the top of
 * a tall cap or cob) is cropped, as round frames crop the sides anyway.
 */
const PORTRAIT_BOX = 80;
const PORTRAIT_FACE_AT = 0.6;

/**
 * The character's figure, face and topper (no vehicle, no hands), framed head and shoulders in a
 * `size`×`size` square at the current origin: the menus' and cut-in's head shot. Wide bodies run
 * off the square's sides, which round frames crop anyway.
 */
export function drawCharacterPortrait(ctx: Ctx, id: CharacterId, size: number, expression: Expression = 'idle'): void {
  const d = DESIGNS[id];
  const { eyeL, eyeR, mouth } = d.face;
  const faceX = (eyeL.x + eyeR.x) / 2;
  const faceY = ((eyeL.y + eyeR.y) / 2 + mouth.y) / 2;
  ctx.save();
  const k = size / PORTRAIT_BOX;
  ctx.scale(k, k);
  ctx.translate(PORTRAIT_BOX / 2 - faceX, PORTRAIT_BOX * PORTRAIT_FACE_AT - faceY);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  d.figure(ctx);
  drawFace(ctx, d.face, { blink: false, expression, t: 0 });
  if (d.topper) drawTopper(ctx, d.topper);
  ctx.restore();
}
