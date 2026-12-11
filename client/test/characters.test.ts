import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { CHARACTER_NAMES, CHARACTERS, type CharacterId, type Vec2 } from '@game/shared';
import { installFakePath2D, mockContext } from './mock-canvas';

type Characters = typeof import('../src/art/characters');
type Fit = typeof import('../src/art/characters/fit');
type Rect = Fit['FIT'][CharacterId]['keepVisible'][number];

const EXPRESSIONS = ['idle', 'focus', 'shout', 'hurt', 'dizzy'] as const;

let chars: Characters;
let fit: Fit;

beforeAll(async () => {
  installFakePath2D();
  chars = await import('../src/art/characters');
  fit = await import('../src/art/characters/fit');
});

const PAINT = new Set(['fill', 'stroke', 'fillRect', 'strokeRect']);
const paints = (calls: string[]) => calls.filter((c) => PAINT.has(c)).length;
const count = (calls: string[], name: string) => calls.filter((c) => c === name).length;

/** True when point `p` is inside the closed polygon `poly` (even-odd ray cast). */
function inPolygon(p: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function segmentsCross(p1: Vec2, p2: Vec2, q1: Vec2, q2: Vec2): boolean {
  const d = (a: Vec2, b: Vec2, c: Vec2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = d(q1, q2, p1);
  const d2 = d(q1, q2, p2);
  const d3 = d(p1, p2, q1);
  const d4 = d(p1, p2, q2);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Polygon-vs-rect overlap: a vertex of either inside the other, or crossing edges. */
function polygonHitsRect(poly: readonly Vec2[], r: Rect): boolean {
  const corners = [
    { x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h },
  ];
  const inRect = (p: Vec2) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  if (poly.some(inRect)) return true;
  if (corners.some((c) => inPolygon(c, poly))) return true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    for (let k = 0; k < 4; k++) if (segmentsCross(a, b, corners[k]!, corners[(k + 1) % 4]!)) return true;
  }
  return false;
}

describe('characters', () => {
  test('CHARACTERS has four ids with names', () => {
    expect(CHARACTERS).toEqual(['avocado', 'tomato', 'corn', 'mushroom']);
    expect(CHARACTER_NAMES).toEqual({ avocado: 'Avocado', tomato: 'Tomato', corn: 'Corn', mushroom: 'Mushroom' });
  });

  test.each(CHARACTERS)('%s draws every expression without throwing', (id) => {
    const c = chars.CHARACTER_ART[id];
    for (const expression of EXPRESSIONS) {
      for (const blink of [false, true]) {
        const { ctx, calls } = mockContext();
        c.back(ctx, 1.5);
        c.body(ctx, { blink, expression, t: 1.5 });
        c.front(ctx);
        expect(paints(calls)).toBeGreaterThan(20);
        expect(count(calls, 'save')).toBe(count(calls, 'restore'));
      }
    }
  });

  test.each(CHARACTERS)('%s fits the unchanged hitbox', (id) => {
    const c = chars.CHARACTER_ART[id];
    expect(c.bodyTop).toBeLessThanOrEqual(107);
    expect(c.bodyTop).toBeGreaterThan(90);
    expect(c.halfWidth).toBeLessThanOrEqual(35);
    expect(c.decorationTop).toBeGreaterThanOrEqual(c.bodyTop);
    expect(c.decorationTop).toBeLessThanOrEqual(c.bodyTop + 20);
  });

  test('the mushroom is a chanterelle: one trumpet outline, no dome cap over a stem, no spots', async () => {
    // A domed cap with round spots over a separate stem is the Super Mushroom's construction.
    const src = readFileSync(resolve(__dirname, '../src/art/characters/mushroom.ts'), 'utf8');
    expect(src).not.toMatch(/spot/i);
    expect(src).not.toMatch(/dome/i);
    // The cap flares out of the stem as one funnel, so the body is measured from a single outline.
    expect(chars.CHARACTER_PARTS.mushroom.body).toHaveLength(1);
  });

  test('UNIT_VISUAL_TOP covers the tallest decoration on every seat at the top of the bob', async () => {
    const { UNIT_VISUAL_TOP } = await import('../src/art');
    const { HEAD_BOB, VEHICLE_ART, unitVisualTop } = await import('../src/art/vehicles');
    const { RIG_SCALE } = await import('../src/art/vehicles/rig');
    const seats = Object.values(VEHICLE_ART).map((v) => v.seat.y);
    expect(seats.length).toBeGreaterThan(0);
    for (const id of CHARACTERS) {
      const top = chars.CHARACTER_ART[id].decorationTop;
      for (const seatY of seats) {
        // World y (feet = 0) of this character's highest point, on this seat, at the top of the bob.
        const reach = (seatY - HEAD_BOB) * RIG_SCALE - top;
        // The characters alone, and the constant the game uses.
        expect(unitVisualTop(top), `${id} seat ${seatY}`).toBeLessThanOrEqual(reach);
        expect(UNIT_VISUAL_TOP).toBeLessThanOrEqual(reach);
      }
    }
  });

  test('pathBounds measures a path from its points, absolute and relative', async () => {
    const { pathBounds } = await import('../src/art/draw');
    expect(pathBounds('M0 0 C10 -20 20 -20 30 0 l5 5 Q40 8 30 10 L-4 2Z')).toEqual({ x0: -4, y0: -20, x1: 40, y1: 10 });
    expect(pathBounds('M1 1 h4 v-6 c1 1 2 2 3 -1 q1 0 1 1 m-20 0 l1 1')).toEqual({ x0: -11, y0: -6, x1: 9, y1: 1 });
  });

  test.each(CHARACTERS)('%s extents are its drawn paths, not typed-in numbers', async (id) => {
    const { RIG_SCALE } = await import('../src/art/vehicles/rig');
    const c = chars.CHARACTER_ART[id];
    const m = chars.CHARACTER_PARTS[id];
    const top = (parts: typeof m.body) => Math.max(...parts.map((p) => -(p.bounds.y0 + p.at.y) + p.ink / 2));
    const wide = (parts: typeof m.body) =>
      Math.max(...parts.map((p) => Math.max(-(p.bounds.x0 + p.at.x), p.bounds.x1 + p.at.x) + p.ink / 2));
    expect(m.body.length).toBeGreaterThan(0);
    expect(c.bodyTop).toBeCloseTo(top(m.body) * RIG_SCALE, 6);
    expect(c.decorationTop).toBeCloseTo(Math.max(top(m.body), m.decorations.length ? top(m.decorations) : 0) * RIG_SCALE, 6);
    expect(c.halfWidth).toBeCloseTo(wide([...m.body, ...m.decorations]) * RIG_SCALE, 6);
  });

  test.each(CHARACTERS)('the reference hat never covers %s keep-visible zones', (id) => {
    const f = fit.FIT[id];
    const outline = fit.hatOutline(f);
    expect(outline.length).toBeGreaterThan(8);
    expect(f.keepVisible.length).toBeGreaterThan(0);
    for (const zone of f.keepVisible) expect(polygonHitsRect(outline, zone), JSON.stringify(zone)).toBe(false);
  });

  test('the overlap check catches a hat pulled over the eyes', () => {
    const f = fit.FIT.avocado;
    const eyes = f.keepVisible[0]!;
    const low = { ...f, hatAnchor: { x: eyes.x + eyes.w / 2, y: eyes.y + eyes.h / 2 } };
    expect(polygonHitsRect(fit.hatOutline(low), eyes)).toBe(true);
  });

  test('the overlap check catches a zone the hat crosses with no corner inside either', () => {
    const f = { ...fit.FIT.avocado, hatTilt: 0 };
    const s = f.hatScale;
    // A thin bar right across the band, between its top (14) and bottom (26) edges: no hat vertex is
    // in the bar and no bar corner is in the hat, only the band's side edges cross it.
    const bar = { x: f.hatAnchor.x - 100, y: f.hatAnchor.y + 19 * s, w: 200, h: 2 * s };
    const outline = fit.hatOutline(f);
    expect(outline.some((p) => p.x >= bar.x && p.x <= bar.x + bar.w && p.y >= bar.y && p.y <= bar.y + bar.h)).toBe(false);
    expect(polygonHitsRect(outline, bar)).toBe(true);
  });

  test.each(CHARACTERS)('%s portrait draws for every expression', (id) => {
    for (const expression of EXPRESSIONS) {
      const { ctx, calls } = mockContext();
      chars.drawCharacterPortrait(ctx, id, 64, expression);
      expect(paints(calls)).toBeGreaterThan(15);
      expect(count(calls, 'save')).toBe(count(calls, 'restore'));
    }
    const { ctx, calls } = mockContext();
    chars.drawCharacterPortrait(ctx, id, 34);
    expect(paints(calls)).toBeGreaterThan(15);
  });

  test('every portrait frames the face alike: one scale, the face centre at the same spot', () => {
    const size = 34;
    /** Where the portrait puts seat point `p`: the first scale then translate it applies. */
    const framing = (id: CharacterId) => {
      const { ctx, log } = mockContext();
      chars.drawCharacterPortrait(ctx, id, size);
      const [k] = log.find((c) => c.name === 'scale')!.args as [number];
      const [tx, ty] = log.find((c) => c.name === 'translate')!.args as [number, number];
      const f = chars.CHARACTER_ART[id].face;
      const centre = { x: (f.eyeL.x + f.eyeR.x) / 2, y: ((f.eyeL.y + f.eyeR.y) / 2 + f.mouth.y) / 2 };
      return { k, face: { x: k * (centre.x + tx), y: k * (centre.y + ty) } };
    };
    const all = CHARACTERS.map(framing);
    for (const [i, { k, face }] of all.entries()) {
      expect(k, CHARACTERS[i]).toBeCloseTo(all[0]!.k, 9);
      expect(face.x, CHARACTERS[i]).toBeCloseTo(size / 2, 9);
      expect(face.y, CHARACTERS[i]).toBeCloseTo(all[0]!.face.y, 9);
    }
    // A little below the middle, leaving the head above it; big enough to read at 34 px: the eyes'
    // centres are at least 8 px apart (the old topper-to-chest framing gave the corn 7.7).
    expect(all[0]!.face.y / size).toBeGreaterThan(0.5);
    expect(all[0]!.face.y / size).toBeLessThan(0.7);
    for (const id of CHARACTERS) {
      const f = chars.CHARACTER_ART[id].face;
      expect((f.eyeR.x - f.eyeL.x) * all[0]!.k, id).toBeGreaterThanOrEqual(8);
    }
  });

  test('the shared face draws every expression, blinking or not', async () => {
    const { drawFace } = await import('../src/art/characters/face');
    const layout = { eyeL: { x: -10, y: -90 }, eyeR: { x: 14, y: -90 }, eyeRadius: 9, mouth: { x: 2, y: -76 }, iris: '#29b8a3', blush: '#ff9fb0' };
    for (const expression of EXPRESSIONS) {
      for (const blink of [false, true]) {
        const { ctx, calls } = mockContext();
        drawFace(ctx, layout, { blink, expression, t: 0.4 });
        expect(paints(calls)).toBeGreaterThan(2);
        expect(count(calls, 'save')).toBe(count(calls, 'restore'));
      }
    }
  });

  test('sweat draws on a focus face', async () => {
    const { drawFace } = await import('../src/art/characters/face');
    const layout = { eyeL: { x: -10, y: -90 }, eyeR: { x: 14, y: -90 }, eyeRadius: 9, mouth: { x: 2, y: -76 }, iris: '#29b8a3', blush: '#ff9fb0' };
    const { ctx: c1, calls: a } = mockContext();
    drawFace(c1, layout, { blink: false, expression: 'focus', t: 0.4 });
    const { ctx: c2, calls: b } = mockContext();
    drawFace(c2, layout, { blink: false, expression: 'focus', t: 0.4, sweat: true });
    expect(paints(b)).toBeGreaterThan(paints(a));
    expect(count(b, 'save')).toBe(count(b, 'restore'));
  });
});
