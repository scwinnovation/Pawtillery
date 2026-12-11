/**
 * Dev-only gallery for the art kit (client/art.html). Shows every vehicle with every character (also at
 * phone scale), the characters close up (every expression, the reference outfit, every vehicle, phone
 * scale and portraits), the projectiles in flight with their trails (also at phone scale), blast and lettering frames, the three backgrounds and the rank badges.
 * `?debug` overlays hitboxes, barrel tips and hat fits; `?t=<seconds>` freezes time.
 */
import {
  CHARACTER_NAMES, CHARACTERS, GAME_NAME, RANK_TIERS, UNIT_COLLISION_HEIGHT, VEHICLE_IDS, VEHICLES,
  WEAPON_IDS, WEAPONS, barrelTip, weaponInfo,
  type CharacterId, type Look, type MapTheme, type RankBadge, type Vec2, type VehicleId, type WeaponId,
} from '@game/shared';
import {
  art, isBlinking, PHONE_OUTLINE_BOOST, rankBadgeLabel, SHOT_SCALE, SS_SHOT_SCALE, UNIT_VISUAL_TOP,
  type ProjectileLook, type UnitPose,
} from './art';
import { AIM_MS, BEAM_MS, drawAimLine, drawBeam } from './art/fx/beam';
import { FAMILY_FX } from './art/fx/families';
import { TRAIL_LIFE, TRAIL_STYLES, TrailBuffer, drawTrail, type TrailStyle } from './art/fx/trails';
import { MAX_BODY_R, projectileScale } from './art/projectiles';
import { CHARACTER_ART, drawCharacterPortrait } from './art/characters';
import { BEANIE_GREEN, BEANIE_RED, FIT, drawReferenceOutfit, hatOutline } from './art/characters/fit';
import { drawRiderUnit, type Rider } from './art/vehicles';
import { RIG_SCALE } from './art/vehicles/rig';
import { rankBadgeEl } from './rank-badge';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');
const FROZEN = params.has('t') ? Number(params.get('t')) : null;
const INK = '#2a1a10';

document.title = `${GAME_NAME} art kit`;
document.getElementById('page-title')!.textContent = `${GAME_NAME} art kit`;

const root = document.getElementById('gallery')!;

interface Panel { title: string; note: string; w: number; h: number; draw(ctx: CanvasRenderingContext2D, t: number): void }

const panels: { ctx: CanvasRenderingContext2D; panel: Panel }[] = [];

function addPanels(row: Panel[]): void {
  const wrap = document.createElement('div');
  wrap.className = 'row';
  for (const panel of row) {
    const fig = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = panel.title;
    const note = document.createElement('p');
    note.textContent = panel.note;
    const canvas = document.createElement('canvas');
    const dpr = window.devicePixelRatio || 1;
    canvas.width = panel.w * dpr;
    canvas.height = panel.h * dpr;
    canvas.style.width = `${panel.w}px`;
    canvas.style.height = `${panel.h}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(dpr, dpr);
    fig.append(title, note, canvas);
    wrap.append(fig);
    panels.push({ ctx, panel });
  }
  root.append(wrap);
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  ctx.font = '700 12px ui-rounded, Nunito, system-ui, sans-serif';
  ctx.textAlign = 'center';
  const w = ctx.measureText(text).width + 16;
  ctx.fillStyle = 'rgba(29,26,46,.72)';
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 11, w, 20, 10);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillText(text, x, y + 4);
}

/** A strip of island ground for units to stand on (screen space, scaled like the world). */
function ground(ctx: CanvasRenderingContext2D, x0: number, x1: number, y: number, theme: MapTheme): void {
  const s = art.terrainStyle(theme);
  ctx.fillStyle = s.dirt;
  ctx.fillRect(x0, y, x1 - x0, 26);
  ctx.fillStyle = s.dirtShade;
  ctx.fillRect(x0, y + 16, x1 - x0, 10);
  ctx.lineCap = 'round';
  for (const [c, w, dy] of [[INK, 14, 0], [s.grass, 9, 0], [s.grassLight, 3, -2]] as const) {
    ctx.strokeStyle = c;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0 + 8, y + dy);
    ctx.lineTo(x1 - 8, y + dy);
    ctx.stroke();
  }
}

function pose(x: number, y: number, t: number, seed: number, over: Partial<UnitPose> = {}): UnitPose {
  return {
    x, y, facing: 1, angle: 40, recoil: 0, t, blink: isBlinking(t, seed), expression: 'idle',
    squashX: 1, squashY: 1, charge: 0, sweat: false, tint: 0, ...over,
  };
}

function debugUnit(ctx: CanvasRenderingContext2D, p: UnitPose): void {
  if (!DEBUG) return;
  ctx.save();
  ctx.strokeStyle = '#ff00aa';
  ctx.lineWidth = 1;
  ctx.strokeRect(p.x - 30, p.y - 50, 60, 50);
  const tip = barrelTip(p, p.angle);
  ctx.fillStyle = '#ff00aa';
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---- Vehicles × characters on the sunny sky ----
const CELL_W = 330;
const CELL_H = 196;
const UNIT_ZOOM = 1.3;
addPanels([{
  title: 'Vehicles × characters',
  note: 'Through art.drawUnit, as the game draws them: facing right, angle 40, on the sunny background. Blink and bob animate.',
  w: CELL_W * 4,
  h: CELL_H * VEHICLE_IDS.length,
  draw(ctx, t) {
    art.drawBackground(ctx, 'sunny', { x: 0, y: 0, zoom: 1 }, CELL_W * 4, CELL_H * VEHICLE_IDS.length, t);
    VEHICLE_IDS.forEach((vehicle, row) => {
      const gy = row * CELL_H + CELL_H - 30;
      ground(ctx, 0, CELL_W * 4, gy, 'sunny');
      CHARACTERS.forEach((character, col) => {
        const look: Look = { character };
        const cx = col * CELL_W + CELL_W / 2 - 10;
        ctx.save();
        ctx.translate(cx, gy);
        ctx.scale(UNIT_ZOOM, UNIT_ZOOM);
        const p = pose(0, 0, t, row * 4 + col);
        art.drawUnit(ctx, vehicle, look, p);
        debugUnit(ctx, p);
        ctx.restore();
      });
      label(ctx, VEHICLES[vehicle].name, 70, row * CELL_H + 22);
    });
  },
}]);

/** Phone scale: 0.55 px per world unit, a unit about 65 CSS px tall as in a phone match (the head about 30 px). */
const PHONE_ZOOM = 0.55;
const PHONE_GRID_W = 92;
const PHONE_GRID_H = 84;
addPanels([{
  title: 'Vehicles × characters at phone scale',
  note: 'The same grid at zoom 0.55 (a unit about 65 px tall), rows by vehicle; each vehicle at its min, mid and max angle across the last three columns.',
  w: PHONE_GRID_W * 7,
  h: PHONE_GRID_H * VEHICLE_IDS.length,
  draw(ctx, t) {
    art.drawBackground(ctx, 'sunny', { x: 600, y: 0, zoom: 1 }, PHONE_GRID_W * 7, PHONE_GRID_H * VEHICLE_IDS.length, t);
    VEHICLE_IDS.forEach((vehicle, row) => {
      const gy = row * PHONE_GRID_H + PHONE_GRID_H - 12;
      ground(ctx, 0, PHONE_GRID_W * 7, gy, 'sunny');
      const v = VEHICLES[vehicle];
      const cells: [CharacterId, number][] = [
        ...CHARACTERS.map((c): [CharacterId, number] => [c, 40]),
        ['avocado', v.angleMin], ['tomato', (v.angleMin + v.angleMax) / 2], ['corn', v.angleMax],
      ];
      cells.forEach(([character, angle], col) => {
        ctx.save();
        ctx.translate(col * PHONE_GRID_W + PHONE_GRID_W / 2 - 6, gy);
        ctx.scale(PHONE_ZOOM, PHONE_ZOOM);
        const p = pose(0, 0, t, 100 + row * 7 + col, { angle });
        art.drawUnit(ctx, vehicle, { character }, p);
        debugUnit(ctx, p);
        ctx.restore();
      });
    });
  },
}]);

// ---- Poses ----
const POSES: { vehicle: (typeof VEHICLE_IDS)[number]; look: Look; over: Partial<UnitPose>; text: string }[] = [
  { vehicle: 'crate-tank', look: { character: 'avocado' }, over: { facing: -1, angle: 20 }, text: 'facing left, 20°' },
  { vehicle: 'pod-launcher', look: { character: 'tomato' }, over: { angle: 75, recoil: 14 }, text: 'recoil 14, 75°' },
  { vehicle: 'popcorn-mortar', look: { character: 'corn' }, over: { angle: 85, blink: true }, text: 'blink, 85°' },
  { vehicle: 'chili-blaster', look: { character: 'mushroom' }, over: { angle: 0, charge: 1, expression: 'focus' }, text: 'charge 1, 0°' },
  { vehicle: 'salad-slinger', look: { character: 'avocado' }, over: { facing: -1, angle: 89, squashX: 1.08, squashY: 0.92 }, text: 'squash 1.08/0.92, 89°' },
  { vehicle: 'root-drill', look: { character: 'tomato' }, over: { facing: -1, angle: 10, tint: 0.6 }, text: 'tint 0.6, 10°' },
];
const EXPRESSIONS: { expression: UnitPose['expression']; look: Look }[] = [
  { expression: 'idle', look: { character: 'tomato' } },
  { expression: 'focus', look: { character: 'avocado' } },
  { expression: 'shout', look: { character: 'corn' } },
  { expression: 'hurt', look: { character: 'mushroom' } },
  { expression: 'dizzy', look: { character: 'tomato' } },
];
addPanels([{
  title: 'Poses',
  note: 'Mirroring, angle extremes, recoil, blink, charge, squash and tint; then the five expressions large and at phone size (face ≈ 30 px).',
  w: 1320,
  h: 430,
  draw(ctx, t) {
    art.drawBackground(ctx, 'garden', { x: 200, y: 0, zoom: 1 }, 1320, 430, t);
    ground(ctx, 0, 1320, 180, 'garden');
    POSES.forEach((s, i) => {
      const cx = 110 + i * 220;
      ctx.save();
      ctx.translate(cx, 180);
      ctx.scale(1.15, 1.15);
      const p = pose(0, 0, t, 30 + i, s.over);
      art.drawUnit(ctx, s.vehicle, s.look, p);
      debugUnit(ctx, p);
      ctx.restore();
      label(ctx, s.text, cx, 196);
    });
    ground(ctx, 0, 1320, 400, 'garden');
    EXPRESSIONS.forEach((s, i) => {
      const cx = 100 + i * 264;
      // Large, with the same unit at phone size beside it.
      for (const [dx, zoom] of [[0, 1.6], [125, PHONE_ZOOM]] as const) {
        ctx.save();
        ctx.translate(cx + dx, 400);
        ctx.scale(zoom, zoom);
        art.drawUnit(ctx, 'crate-tank', s.look, pose(0, 0, t, 40 + i, { angle: 30, expression: s.expression }));
        ctx.restore();
      }
      label(ctx, s.expression, cx + 40, 416);
    });
  },
}]);

// ---- Vegetable characters ----

/**
 * Character `id` as a rider, optionally in the reference beanie and shades (the tomato's beanie is
 * green). Under ?debug it also outlines its limits and, in the outfit, the hat fit.
 */
function riderFor(id: CharacterId, outfit: boolean): Rider {
  const c = CHARACTER_ART[id];
  if (!outfit && !DEBUG) return c;
  return {
    back: (ctx, t) => c.back(ctx, t),
    body(ctx, face) {
      c.body(ctx, face);
      if (outfit) drawReferenceOutfit(ctx, id, id === 'tomato' ? BEANIE_GREEN : BEANIE_RED);
      if (DEBUG && outfit) fitGuide(ctx, id);
      if (DEBUG) limitGuide(ctx, id);
    },
    front: (ctx) => c.front(ctx),
  };
}

/**
 * Debug, seat space: the body limit (107 up, ±35 across, orange), the decoration limit at body + 20
 * (dashed) and the character's measured body top and decoration top (thin green).
 */
function limitGuide(ctx: CanvasRenderingContext2D, id: CharacterId): void {
  const c = CHARACTER_ART[id];
  const k = 1 / RIG_SCALE;
  ctx.save();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = '#ff8a00';
  ctx.strokeRect(-35 * k, -107 * k, 70 * k, 107 * k);
  ctx.setLineDash([3, 2]);
  ctx.beginPath();
  ctx.moveTo(-35 * k, -(c.bodyTop + 20) * k);
  ctx.lineTo(35 * k, -(c.bodyTop + 20) * k);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = '#0a8a2a';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  for (const y of [c.bodyTop, c.decorationTop]) {
    ctx.moveTo(-c.halfWidth * k, -y * k);
    ctx.lineTo(c.halfWidth * k, -y * k);
  }
  ctx.moveTo(-c.halfWidth * k, -c.bodyTop * k);
  ctx.lineTo(-c.halfWidth * k, -40);
  ctx.moveTo(c.halfWidth * k, -c.bodyTop * k);
  ctx.lineTo(c.halfWidth * k, -40);
  ctx.stroke();
  ctx.restore();
}

/** Debug: keep-visible zones (green, red when covered) and the reference hat's outline (blue). */
function fitGuide(ctx: CanvasRenderingContext2D, id: CharacterId): void {
  ctx.save();
  ctx.lineWidth = 1.2;
  ctx.setLineDash([3, 2]);
  for (const z of FIT[id].keepVisible) {
    ctx.strokeStyle = '#0a8a2a';
    ctx.strokeRect(z.x, z.y, z.w, z.h);
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = '#1060e0';
  ctx.beginPath();
  for (const p of hatOutline(FIT[id])) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

/** Debug, world units around the feet: the collision box (magenta) and UNIT_VISUAL_TOP (blue). */
function debugCharacter(ctx: CanvasRenderingContext2D, p: UnitPose): void {
  if (!DEBUG) return;
  debugUnit(ctx, p);
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#ff00aa';
  ctx.strokeRect(p.x - 30, p.y - UNIT_COLLISION_HEIGHT, 60, UNIT_COLLISION_HEIGHT);
  ctx.strokeStyle = '#1060e0';
  ctx.beginPath();
  ctx.moveTo(p.x - 40, p.y + UNIT_VISUAL_TOP);
  ctx.lineTo(p.x + 40, p.y + UNIT_VISUAL_TOP);
  ctx.stroke();
  ctx.restore();
}

function drawCharacter(ctx: CanvasRenderingContext2D, vehicle: VehicleId, id: CharacterId, p: UnitPose, outfit = false): void {
  drawRiderUnit(ctx, vehicle, riderFor(id, outfit), p);
  debugCharacter(ctx, p);
}

const FACE_CELLS: { text: string; over: Partial<UnitPose>; outfit?: boolean }[] = [
  { text: 'idle', over: {} },
  { text: 'blink', over: { blink: true } },
  { text: 'focus', over: { expression: 'focus', charge: 0.6 } },
  { text: 'shout', over: { expression: 'shout' } },
  { text: 'hurt', over: { expression: 'hurt' } },
  { text: 'dizzy', over: { expression: 'dizzy' } },
  { text: 'beanie + shades', over: {}, outfit: true },
];
const CHAR_CELL_W = 188;
const CHAR_CELL_H = 196;
const CHAR_ZOOM = 1.25;
addPanels([{
  title: 'Characters × expressions',
  note: 'Crate Tank, facing right, angle 40: every expression, then the reference beanie and shades placed by each fit. ?debug: collision box (magenta) and UNIT_VISUAL_TOP (blue) about the feet; about the seat, the 107 / ±35 body limit (orange), body + 20 (dashed) and the measured extents (green); keep-visible zones and the hat outline.',
  w: CHAR_CELL_W * FACE_CELLS.length,
  h: CHAR_CELL_H * CHARACTERS.length,
  draw(ctx, t) {
    const w = CHAR_CELL_W * FACE_CELLS.length;
    art.drawBackground(ctx, 'sunny', { x: 400, y: 0, zoom: 1 }, w, CHAR_CELL_H * CHARACTERS.length, t);
    CHARACTERS.forEach((id, row) => {
      const gy = row * CHAR_CELL_H + CHAR_CELL_H - 26;
      ground(ctx, 0, w, gy, 'sunny');
      FACE_CELLS.forEach((cell, col) => {
        const cx = col * CHAR_CELL_W + CHAR_CELL_W / 2 - 6;
        ctx.save();
        ctx.translate(cx, gy);
        ctx.scale(CHAR_ZOOM, CHAR_ZOOM);
        drawCharacter(ctx, 'crate-tank', id, pose(0, 0, t, row * 8 + col, { blink: false, ...cell.over }), cell.outfit);
        ctx.restore();
        label(ctx, cell.text, cx, gy + 16);
      });
      label(ctx, CHARACTER_NAMES[id], 48, row * CHAR_CELL_H + 18);
    });
  },
}]);

const VEH_CELL_W = 220;
const VEH_CELL_H = 150;
const VEH_ZOOM = 0.95;
addPanels([{
  title: 'Characters × vehicles',
  note: 'Each character on every vehicle (garden background): the body sits in the tub, the hull hides its lower half and narrow hulls show it behind them.',
  w: VEH_CELL_W * VEHICLE_IDS.length,
  h: VEH_CELL_H * CHARACTERS.length,
  draw(ctx, t) {
    const w = VEH_CELL_W * VEHICLE_IDS.length;
    art.drawBackground(ctx, 'garden', { x: 0, y: 0, zoom: 1 }, w, VEH_CELL_H * CHARACTERS.length, t);
    CHARACTERS.forEach((id, row) => {
      const gy = row * VEH_CELL_H + VEH_CELL_H - 22;
      ground(ctx, 0, w, gy, 'garden');
      VEHICLE_IDS.forEach((vehicle, col) => {
        const cx = col * VEH_CELL_W + VEH_CELL_W / 2 - 8;
        ctx.save();
        ctx.translate(cx, gy);
        ctx.scale(VEH_ZOOM, VEH_ZOOM);
        drawCharacter(ctx, vehicle, id, pose(0, 0, t, 60 + row * 6 + col, { angle: 20 + col * 12 }));
        ctx.restore();
        if (row === 0) label(ctx, VEHICLES[vehicle].name, cx, 14);
      });
    });
  },
}]);

/** Phone zoom: 0.55 px per world unit, a unit about 65 CSS px tall as in a phone match. */
const PHONE_CELLS: { theme: MapTheme; over: Partial<UnitPose>; outfit?: boolean; text: string }[] = [
  { theme: 'kitchen', over: {}, text: 'kitchen' },
  { theme: 'kitchen', over: { expression: 'shout' }, text: 'shout' },
  { theme: 'sunny', over: {}, text: 'sunny' },
  { theme: 'sunny', over: {}, outfit: true, text: 'outfit' },
  { theme: 'garden', over: {}, text: 'garden' },
  { theme: 'garden', over: { expression: 'hurt' }, text: 'hurt' },
];
const PHONE_W = 104;
const PHONE_H = 100;
addPanels(CHARACTERS.map((id) => ({
  title: `${CHARACTER_NAMES[id]} at phone scale`,
  note: 'Zoom 0.55: a unit is about 65 px tall.',
  w: PHONE_W * 3,
  h: PHONE_H * 2,
  draw(ctx: CanvasRenderingContext2D, t: number) {
    PHONE_CELLS.forEach((cell, i) => {
      const x0 = (i % 3) * PHONE_W;
      const y0 = Math.floor(i / 3) * PHONE_H;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, PHONE_W, PHONE_H);
      ctx.clip();
      ctx.translate(x0, y0);
      art.drawBackground(ctx, cell.theme, { x: 300 + i * 90, y: 0, zoom: 1 }, PHONE_W, PHONE_H, t);
      ground(ctx, -10, PHONE_W + 10, PHONE_H - 14, cell.theme);
      ctx.translate(PHONE_W / 2 - 6, PHONE_H - 14);
      ctx.scale(PHONE_ZOOM, PHONE_ZOOM);
      drawCharacter(ctx, VEHICLE_IDS[i % VEHICLE_IDS.length]!, id, pose(0, 0, t, 80 + i, { blink: false, ...cell.over }), cell.outfit);
      ctx.restore();
    });
  },
})));

addPanels([{
  title: 'Character portraits',
  note: 'drawCharacterPortrait at 128, 64 and 34 px (menus), then shout and hurt at 64 px (cut-in).',
  w: 1320,
  h: 150,
  draw(ctx) {
    ctx.fillStyle = '#fff9ec';
    ctx.fillRect(0, 0, 1320, 150);
    CHARACTERS.forEach((id, i) => {
      const x0 = 14 + i * 330;
      for (const [size, dx] of [[128, 0], [64, 136], [34, 206]] as const) portraitDisc(ctx, id, x0 + dx, 75 - size / 2, size, 'idle');
      portraitDisc(ctx, id, x0 + 244, 10, 64, 'shout');
      portraitDisc(ctx, id, x0 + 244, 80, 64, 'hurt');
    });
  },
}]);

/** A portrait in the menus' round frame with its top-left at (x, y). */
function portraitDisc(ctx: CanvasRenderingContext2D, id: CharacterId, x: number, y: number, size: number, expression: UnitPose['expression']): void {
  const r = size / 2;
  const g = ctx.createRadialGradient(x + r, y + size * 0.4, 0, x + r, y + r, r);
  g.addColorStop(0, '#fff7d6');
  g.addColorStop(1, '#ffd98a');
  ctx.fillStyle = g;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x + r, y + r, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.translate(x, y);
  drawCharacterPortrait(ctx, id, size, expression);
  ctx.restore();
  ctx.beginPath();
  ctx.arc(x + r, y + r, r, 0, Math.PI * 2);
  ctx.stroke();
}

// ---- Projectiles ----
const THEMES: MapTheme[] = ['sunny', 'kitchen', 'garden'];
/** WEAPON_IDS run three per vehicle, in VEHICLE_IDS order: column = vehicle, row = slot (S1, S2, SS). */
const SHOT_COLS = VEHICLE_IDS.length;
const SHOT_ROWS = 3;
/** The gallery's flight: across at FLY_SPEED units/s, weaving FLY_WEAVE units up and down. */
const FLY_SPEED = 260;
const FLY_WEAVE = 10;
const FLY_HZ = 0.5;
type Flight = (s: number, out: Vec2) => Vec2;
/** Level flight that weaves gently, so the trail curves and the shot turns. */
const level: Flight = (s, out) => {
  out.x = FLY_SPEED * s;
  out.y = FLY_WEAVE * Math.sin(s * FLY_HZ * Math.PI * 2);
  return out;
};
/** Straight down: a Seed Rain seed. */
const falling: Flight = (s, out) => {
  out.x = 0;
  out.y = FLY_SPEED * 0.7 * s;
  return out;
};
const trailBuffers = Object.fromEntries(TRAIL_STYLES.map((st) => [st, new TrailBuffer(TRAIL_LIFE[st])])) as Record<TrailStyle, TrailBuffer>;
const here = { x: 0, y: 0 };
const then = { x: 0, y: 0 };

/**
 * One shot at the origin `t` seconds into `flight`, as a match draws it: its family's trail (rebuilt
 * from the flight's last moments, 16 ms apart), then the shot at the match look.
 */
function shotInFlight(ctx: CanvasRenderingContext2D, weapon: WeaponId, t: number, flight: Flight, look: ProjectileLook, child: boolean): void {
  const style = FAMILY_FX[weaponInfo(weapon).vehicle].trail;
  const buf = trailBuffers[style];
  const now = t * 1000;
  flight(t, here);
  buf.clear();
  for (let ms = TRAIL_LIFE[style] + 32; ms >= 0; ms -= 16) {
    flight(t - ms / 1000, then);
    buf.push(0, then.x - here.x, then.y - here.y, now - ms);
  }
  drawTrail(ctx, style, buf.points(0, now), now);
  flight(t + 0.01, then);
  art.drawProjectile(ctx, weapon, 0, 0, then.x - here.x, then.y - here.y, t, look, child);
}

/**
 * Every weapon in flight as a match draws it: 1.6× (SS 2×, with its aura), capped so the solid body
 * stays inside MAX_BODY_R (`guide` dashes that circle), with its family's trail. Seed Rain shows its
 * packet and one falling seed.
 */
function drawShotGrid(
  ctx: CanvasRenderingContext2D, t: number, colW: number, rowH: number, zoom: number, outlineBoost: number, guide: boolean,
): void {
  WEAPON_IDS.forEach((weapon, i) => {
    const col = Math.floor(i / SHOT_ROWS);
    const row = i % SHOT_ROWS;
    const ss = row === 2;
    const look: ProjectileLook = { scale: ss ? SS_SHOT_SCALE : SHOT_SCALE, ss, outlineBoost };
    const x = colW * col + colW * 0.62;
    const y = rowH * row + rowH * (guide ? 0.4 : 0.5);
    const seedRain = weapon === 'seed-rain';
    ctx.save();
    ctx.beginPath();
    ctx.rect(colW * col, rowH * row, colW, rowH);
    ctx.clip();
    ctx.translate(seedRain ? x - colW * 0.16 : x, y);
    ctx.scale(zoom, zoom);
    shotInFlight(ctx, weapon, t, level, look, false);
    if (guide) radiusGuide(ctx, 0, 0, MAX_BODY_R);
    if (seedRain) {
      ctx.translate((colW * 0.34) / zoom, -rowH * 0.1 / zoom);
      shotInFlight(ctx, weapon, t, falling, look, true);
      if (guide) radiusGuide(ctx, 0, 0, MAX_BODY_R);
    }
    ctx.restore();
    if (guide) {
      const scale = projectileScale(weapon, look, false).toFixed(2);
      label(ctx, seedRain ? `Seed Rain + seed ${scale}×` : `${WEAPONS[weapon].name} ${scale}×`, colW * col + colW / 2, y + 48);
    }
  });
}

const SHOT_DESK_W = 1320;
const SHOT_DESK_ROW = 130;
addPanels([{
  title: 'Projectiles in flight',
  note: 'As a match draws them (zoom 2): 1.6×, SS 2× with its glow, capped so the solid body stays inside the dashed 12-unit circle (the label is the drawn scale). Each family leaves its own trail: smoke, vine, juice, heat, popcorn bits, root spiral. One vehicle per column (S1, S2, SS down); Seed Rain shows its packet and a falling seed.',
  w: SHOT_DESK_W,
  h: SHOT_DESK_ROW * SHOT_ROWS,
  draw(ctx, t) {
    const sky = ctx.createLinearGradient(0, 0, 0, SHOT_DESK_ROW * SHOT_ROWS);
    sky.addColorStop(0, '#2b6fd6');
    sky.addColorStop(1, '#a8dcff');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, SHOT_DESK_W, SHOT_DESK_ROW * SHOT_ROWS);
    drawShotGrid(ctx, t, SHOT_DESK_W / SHOT_COLS, SHOT_DESK_ROW, 2, 0, true);
  },
}]);

const SHOT_PHONE_COL = 96;
const SHOT_PHONE_ROW = 56;
addPanels(THEMES.map((theme) => ({
  title: `Projectiles at phone scale: ${theme}`,
  note: 'Zoom 0.55, as in a phone match, over the map sky; outlines 2 units thicker; same grid.',
  w: SHOT_PHONE_COL * SHOT_COLS,
  h: SHOT_PHONE_ROW * SHOT_ROWS,
  draw(ctx: CanvasRenderingContext2D, t: number) {
    art.drawBackground(ctx, theme, { x: 400, y: 0, zoom: 1 }, SHOT_PHONE_COL * SHOT_COLS, SHOT_PHONE_ROW * SHOT_ROWS, t);
    drawShotGrid(ctx, t, SHOT_PHONE_COL, SHOT_PHONE_ROW, PHONE_ZOOM, PHONE_OUTLINE_BOOST, false);
  },
})));

// ---- Effects ----
/** Blast ages (ms) across its 900 ms life; while animating, each frame loops through it. */
const BLAST_AGES = [20, 60, 140, 240, 420, 640, 840];
const blastAge = (age: number, t: number): number => (FROZEN === null ? (t * 1000 * 0.6 + age) % 900 : age);
addPanels([{
  title: 'Blast r40',
  note: 'drawBlast r = 40 at 20 / 60 / 140 / 240 / 420 / 640 / 840 ms. The dashed circle is the real blast radius: fire core and ring stay inside it.',
  w: 1320,
  h: 230,
  draw(ctx, t) {
    ctx.fillStyle = '#7cc6ff';
    ctx.fillRect(0, 0, 1320, 230);
    ground(ctx, 0, 1320, 170, 'sunny');
    BLAST_AGES.forEach((age, i) => {
      const x = 90 + i * 186;
      const a = blastAge(age, t);
      art.drawBlast(ctx, x, 150, 40, a);
      radiusGuide(ctx, x, 150, 40);
      label(ctx, `${Math.round(a)} ms`, x, 212);
    });
  },
}]);
addPanels([{
  title: 'Blast r75',
  note: 'drawBlast r = 75 at 20 / 140 / 240 / 420 / 640 ms; the shockwave line and the smoke reach past r.',
  w: 1320,
  h: 320,
  draw(ctx, t) {
    ctx.fillStyle = '#7cc6ff';
    ctx.fillRect(0, 0, 1320, 320);
    ground(ctx, 0, 1320, 250, 'sunny');
    [20, 140, 240, 420, 640].forEach((age, i) => {
      const x = 140 + i * 260;
      const a = blastAge(age, t);
      art.drawBlast(ctx, x, 220, 75, a);
      radiusGuide(ctx, x, 220, 75);
      label(ctx, `${Math.round(a)} ms`, x, 302);
    });
  },
}]);
addPanels([{
  title: 'Chili Beam and lettering',
  note: 'The Chili Beam\'s targeting line and beam (core exactly 24 across, glow 48), and comic lettering at 40 / 80 / 120 / 400 ms (pop 0.4 → 1.25 → 1.0, then the fade).',
  w: 1320,
  h: 220,
  draw(ctx, t) {
    ctx.fillStyle = '#7cc6ff';
    ctx.fillRect(0, 0, 1320, 220);
    ground(ctx, 0, 1320, 174, 'sunny');
    const loop = (t * 1000 * 0.8) % (AIM_MS + BEAM_MS);
    const age = FROZEN === null ? loop : AIM_MS + 150;
    if (age < AIM_MS) drawAimLine(ctx, 90, 0, 174, '#3ea8ff', AIM_MS - age);
    else drawBeam(ctx, 90, 0, 174, 214, 12, age - AIM_MS);
    label(ctx, 'chili beam', 90, 202);
    const words = ['THWOMP!', 'SPLAT!', 'SIZZLE!', 'KER-SPROUT!'];
    [40, 80, 120, 400].forEach((age, i) => {
      const x = 330 + i * 270;
      const a = FROZEN === null ? (t * 1000 * 0.5 + age) % 620 : age;
      art.drawLettering(ctx, words[i]!, x, 90, a, 40);
      label(ctx, `${Math.round(a)} ms`, x, 202);
    });
  },
}]);

/** A dashed circle at the blast radius. */
function radiusGuide(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.save();
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(42, 26, 16, 0.6)';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// ---- Backgrounds ----
addPanels(THEMES.map((theme) => ({
  title: `Background: ${theme}`,
  note: 'Camera pans to show parallax.',
  w: 430,
  h: 250,
  draw(ctx: CanvasRenderingContext2D, t: number) {
    const cam = { x: 300 + Math.sin(t * 0.3) * 300, y: 0, zoom: 1 };
    art.drawBackground(ctx, theme, cam, 430, 250, t);
    const s = art.terrainStyle(theme);
    ctx.save();
    ctx.translate(-cam.x, 0);
    ground(ctx, cam.x - 20, cam.x + 450, 214, theme);
    ctx.fillStyle = s.hard;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.rect(560, 160, 60, 54);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = s.hardShade;
    ctx.fillRect(600, 162, 18, 50);
    ctx.restore();
  },
})));

// ---- Rank badges ----
const BADGES: RankBadge[] = [
  ...RANK_TIERS.map((t): RankBadge => ({ tier: t.id, unranked: false })),
  { tier: 'seed', unranked: true },
];
const BADGE_COL = 146;
const BADGE_ROWS = [[128, 78], [64, 196], [32, 254], [20, 292]] as const;
addPanels([{
  title: 'Rank badges',
  note: 'drawRankBadge for every tier, climbing left to right, then unranked; at 128, 64, 32 and 20 px, and 16 px (the battle name-plate size) on a dark plate.',
  w: 1320,
  h: 370,
  draw(ctx) {
    ctx.fillStyle = '#fff9ec';
    ctx.fillRect(0, 0, 1320, 370);
    ctx.fillStyle = 'rgba(29,26,46,.72)';
    ctx.fillRect(0, 316, 1320, 54);
    BADGES.forEach((badge, i) => {
      const x = 76 + i * BADGE_COL;
      for (const [size, y] of BADGE_ROWS) art.drawRankBadge(ctx, badge, x, y, size);
      art.drawRankBadge(ctx, badge, x, 334, 16);
      ctx.font = '700 12px ui-rounded, Nunito, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff';
      ctx.fillText(rankBadgeLabel(badge), x, 361);
      ctx.fillStyle = INK;
      ctx.fillText(rankBadgeLabel(badge), x, 162);
    });
  },
}]);

// The DOM helper as the menus use it: rankBadgeEl (a cached 20 px canvas) beside a name.
{
  const strip = document.createElement('div');
  strip.className = 'row badge-strip';
  for (const badge of BADGES) {
    const plate = document.createElement('span');
    plate.className = 'plate';
    plate.append(rankBadgeEl(badge), rankBadgeLabel(badge));
    strip.append(plate);
  }
  const title = document.createElement('h2');
  title.textContent = 'Rank badges in the DOM';
  const note = document.createElement('p');
  note.textContent = 'rankBadgeEl(badge): the cached 20 px canvas in a span, tier name on hover.';
  root.append(title, note, strip);
}

function frame(ms: number): void {
  const t = FROZEN ?? ms / 1000;
  for (const { ctx, panel } of panels) {
    ctx.clearRect(0, 0, panel.w, panel.h);
    panel.draw(ctx, t);
  }
  if (FROZEN === null) requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
