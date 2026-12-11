/**
 * The FX lab's still sheets (dev only): the polish pass's shapes laid out so they read on a frame.
 * Blasts per family × {S1, SS layer} at r 40 and 75 and a few ages; the six muzzle bursts; the
 * charge telegraph at 0, 50, 75 and 100%. Drawn through the real art code, nothing copied.
 */
import { VEHICLE_IDS, VEHICLES, barrelTip, type Look } from '@game/shared';
import { art, type UnitPose } from './art';
import { drawBlast } from './art/fx/blast';
import { FAMILY_FX } from './art/fx/families';
import { BARREL_W, drawMuzzleFlash } from './art/fx/muzzle';
import { chargeCrouch, SWEAT_FROM } from './battle/charge';
import { h } from './dom';

const INK = '#2a1a10';
const BLAST_RADII = [40, 75] as const;
const BLAST_AGES = [60, 150, 300] as const;
/** Cell width per radius: the SS rings reach 2.2 r. */
const BLAST_CELL_W: Record<number, number> = { 40: 200, 75: 360 };
const BLAST_ROW_H = 360;
const MUZZLE_AGES = [20, 60, 110] as const;
const MUZZLE_CELL_W = 150;
const MUZZLE_CELL_H = 130;
const CHARGES = [0, 0.5, 0.75, 1] as const;
const CHARGE_CELL = 170;
const ANGLE = 30;

function canvas(w: number, ink: boolean, hgt: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = h('canvas', { width: w, height: hgt }) as HTMLCanvasElement;
  c.style.cssText = `display:block;border:2px solid ${INK};border-radius:8px;background:${ink ? '#9fd8ee' : '#fff'};max-width:100%`;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = ink ? '#9fd8ee' : '#fff';
  ctx.fillRect(0, 0, w, hgt);
  return [c, ctx];
}

function text(ctx: CanvasRenderingContext2D, s: string, x: number, y: number): void {
  ctx.save();
  ctx.fillStyle = INK;
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.fillText(s, x, y);
  ctx.restore();
}

function ground(ctx: CanvasRenderingContext2D, x: number, y: number, w: number): void {
  ctx.fillStyle = '#7fbf4a';
  ctx.fillRect(x, y, w, 6);
}

function pose(over: Partial<UnitPose>): UnitPose {
  return {
    x: 0, y: 0, facing: 1, angle: ANGLE, recoil: 0, t: 0.3, blink: false, expression: 'idle',
    squashX: 1, squashY: 1, charge: 0, sweat: false, tint: 0, ...over,
  };
}

function blastSheet(): HTMLElement {
  const width = BLAST_RADII.reduce((w, r) => w + BLAST_CELL_W[r]! * BLAST_AGES.length, 110);
  const [c, ctx] = canvas(width, true, VEHICLE_IDS.length * 2 * BLAST_ROW_H);
  VEHICLE_IDS.forEach((vehicle, vi) => {
    const style = FAMILY_FX[vehicle].blast;
    [false, true].forEach((ss, si) => {
      const row = vi * 2 + si;
      text(ctx, `${VEHICLES[vehicle].name} ${ss ? 'SS' : 'S1'}`, 6, row * BLAST_ROW_H + 18);
      let left = 110;
      for (const r of BLAST_RADII) {
        const w = BLAST_CELL_W[r]!;
        for (const age of BLAST_AGES) {
          const cx = left + w / 2;
          drawBlast(ctx, cx, row * BLAST_ROW_H + BLAST_ROW_H / 2, r, age, style, ss);
          text(ctx, `r${r} ${age}ms`, cx - 30, row * BLAST_ROW_H + BLAST_ROW_H - 6);
          left += w;
        }
      }
    });
  });
  return c;
}

function muzzleSheet(): HTMLElement {
  const [c, ctx] = canvas(MUZZLE_CELL_W * MUZZLE_AGES.length, true, MUZZLE_CELL_H * VEHICLE_IDS.length);
  const dir = -(ANGLE * Math.PI) / 180;
  VEHICLE_IDS.forEach((vehicle, row) => {
    MUZZLE_AGES.forEach((age, col) => {
      const ox = col * MUZZLE_CELL_W + 60;
      const oy = row * MUZZLE_CELL_H + MUZZLE_CELL_H - 24;
      const tip = barrelTip({ x: 0, y: 0, facing: 1 }, ANGLE);
      ctx.save();
      ctx.translate(ox, oy);
      ctx.scale(0.8, 0.8);
      art.drawUnit(ctx, vehicle, { character: 'tomato' } as Look, pose({ recoil: age < 80 ? 10 : 2 }));
      drawMuzzleFlash(ctx, vehicle, tip.x, tip.y, dir, BARREL_W, age, 1);
      ctx.restore();
      text(ctx, `${VEHICLES[vehicle].name} ${age}ms`, col * MUZZLE_CELL_W + 6, row * MUZZLE_CELL_H + 16);
    });
  });
  return c;
}

function chargeSheet(): HTMLElement {
  const [c, ctx] = canvas(CHARGE_CELL * CHARGES.length, true, CHARGE_CELL * VEHICLE_IDS.length);
  const sq: [number, number] = [1, 1];
  VEHICLE_IDS.forEach((vehicle, row) => {
    ground(ctx, 0, row * CHARGE_CELL + CHARGE_CELL - 30, CHARGE_CELL * CHARGES.length);
    CHARGES.forEach((charge, col) => {
      chargeCrouch(charge, sq);
      ctx.save();
      ctx.translate(col * CHARGE_CELL + CHARGE_CELL / 2 - 10, row * CHARGE_CELL + CHARGE_CELL - 30);
      ctx.scale(1.1, 1.1);
      art.drawUnit(ctx, vehicle, { character: 'tomato' } as Look, pose({
        charge, sweat: charge >= SWEAT_FROM, squashX: sq[0], squashY: sq[1], expression: charge > 0 ? 'focus' : 'idle',
      }));
      ctx.restore();
      text(ctx, `${VEHICLES[vehicle].name} ${Math.round(charge * 100)}%`, col * CHARGE_CELL + 6, row * CHARGE_CELL + 16);
    });
  });
  return c;
}

/** The sheets overlay, hidden until the lab's Sheets button (or `?sheets=1`) shows it. */
export function buildSheets(): { el: HTMLElement; toggle(): void } {
  const body = h('div', { class: 'fx-sheets-body' });
  const el = h('section', { class: 'fx-sheets', 'aria-label': 'FX sheets', hidden: true }, body);
  let built = false;
  const section = (title: string, c: HTMLElement): HTMLElement => h('div', null, h('h3', null, title), c);
  return {
    el,
    toggle(): void {
      if (!built) {
        built = true;
        body.append(
          section('Blasts: family × {S1, SS layer}, r 40 and 75, ages 60/150/300 ms', blastSheet()),
          section('Muzzle bursts × 6 (20/60/110 ms)', muzzleSheet()),
          section('Charge telegraph 0/50/75/100%', chargeSheet()),
        );
      }
      el.hidden = !el.hidden;
    },
  };
}
