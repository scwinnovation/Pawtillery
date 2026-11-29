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

  test('UNIT_VISUAL_TOP covers the tallest decoration', async () => {
    const { UNIT_VISUAL_TOP } = await import('../src/art');
    const tallest = Math.max(...CHARACTERS.map((id) => chars.CHARACTER_ART[id].decorationTop));
    expect(UNIT_VISUAL_TOP).toBeLessThanOrEqual(-tallest);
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
});
