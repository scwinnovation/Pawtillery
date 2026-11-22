import { beforeAll, describe, expect, test } from 'vitest';
import { COATS, MAP_IDS, MAPS, SCARVES, VEHICLE_IDS, WEAPON_IDS } from '@paw/shared';
import type { ArtKit, UnitPose } from '../src/art';

/**
 * A recording stand-in for CanvasRenderingContext2D: every method call is logged by name,
 * property writes are kept, and gradient/pattern factories return a stub with addColorStop.
 */
function mockContext() {
  const calls: string[] = [];
  const props: Record<string | symbol, unknown> = {};
  const gradient = { addColorStop: () => {} };
  const ctx = new Proxy(props, {
    get(target, key) {
      if (key in target) return target[key];
      return (...args: unknown[]) => {
        calls.push(String(key));
        if (key === 'measureText') return { width: String(args[0] ?? '').length * 6 };
        if (key === 'getTransform') return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
        return gradient;
      };
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

const PAINT = new Set(['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage']);
const paintCount = (calls: string[]) => calls.filter((c) => PAINT.has(c)).length;
const balanced = (calls: string[]) =>
  calls.filter((c) => c === 'save').length === calls.filter((c) => c === 'restore').length;

class FakePath2D {
  constructor(public readonly d?: unknown) {}
}
for (const m of ['moveTo', 'lineTo', 'arc', 'ellipse', 'rect', 'closePath', 'bezierCurveTo', 'quadraticCurveTo', 'addPath', 'roundRect']) {
  (FakePath2D.prototype as unknown as Record<string, () => void>)[m] = () => {};
}

let art: ArtKit;
let palette: typeof import('../src/art/palette');

beforeAll(async () => {
  // jsdom has no Path2D; the art kit builds its cached paths lazily, so a stub is enough.
  (globalThis as { Path2D?: unknown }).Path2D = FakePath2D;
  ({ art } = await import('../src/art'));
  palette = await import('../src/art/palette');
});

const pose = (over: Partial<UnitPose> = {}): UnitPose => ({
  x: 100, y: 200, facing: 1, angle: 40, recoil: 0, t: 1.3, blink: false, hurt: false, ...over,
});

describe('palette', () => {
  test('has colors for every coat and scarf', () => {
    const hex = /^#[0-9a-f]{6}$/i;
    for (const coat of COATS) {
      const c = palette.COAT_COLORS[coat];
      expect(c, coat).toBeDefined();
      for (const k of ['fur', 'shade', 'light', 'stripe', 'iris', 'muzzle', 'paw'] as const) expect(c[k]).toMatch(hex);
    }
    for (const s of SCARVES) expect(palette.SCARF_COLORS[s]).toMatch(hex);
    expect(palette.OUTLINE).toBe('#2a1a10');
    expect(palette.COAT_COLORS.tuxedo.muzzle).toBe('#ffffff');
    expect(palette.COAT_COLORS.tuxedo.paw).toBe('#ffffff');
  });
});

describe('drawUnit', () => {
  test.each(VEHICLE_IDS.flatMap((v) => COATS.map((c) => [v, c] as const)))('%s / %s draws a full unit', (vehicle, coat) => {
    const { ctx, calls } = mockContext();
    art.drawUnit(ctx, vehicle, { coat, scarf: 'red' }, pose());
    expect(paintCount(calls)).toBeGreaterThan(50);
    expect(balanced(calls)).toBe(true);
  });

  test('isBlinking: about 120 ms of closed eyes every 3-5 s, out of step between cats', async () => {
    const { isBlinking } = await import('../src/art');
    const closed = (seed: number) => {
      const hits: number[] = [];
      for (let ms = 0; ms < 20000; ms += 10) if (isBlinking(ms / 1000, seed)) hits.push(ms);
      return hits;
    };
    for (const seed of [1, 2, 3, 77]) {
      const hits = closed(seed);
      const blinks = hits.filter((ms, i) => i === 0 || ms - hits[i - 1]! > 10).length;
      expect(blinks).toBeGreaterThanOrEqual(4); // 20 s / 5 s
      expect(blinks).toBeLessThanOrEqual(7); // 20 s / 3 s, plus one at the edge
      expect(hits.length / blinks).toBeCloseTo(12, 0); // ~120 ms each
    }
    expect(closed(1)).not.toEqual(closed(2));
  });

  test('mirrors with a negative x scale when facing left', () => {
    const scales: [number, number][] = [];
    const { ctx } = mockContext();
    (ctx as unknown as Record<string, unknown>).scale = (sx: number, sy: number) => scales.push([sx, sy]);
    art.drawUnit(ctx, 'box-tank', { coat: 'grey', scarf: 'blue' }, pose({ facing: -1 }));
    expect(scales.some(([sx, sy]) => sx < 0 && sy > 0)).toBe(true);
  });

  test('survives every pose extreme (blink, hurt, recoil, angle range)', () => {
    for (const vehicle of VEHICLE_IDS) {
      for (const p of [pose({ blink: true }), pose({ hurt: true, recoil: 1 }), pose({ angle: 0, facing: -1 }), pose({ angle: 90, t: 0 })]) {
        const { ctx, calls } = mockContext();
        expect(() => art.drawUnit(ctx, vehicle, { coat: 'tuxedo', scarf: 'pink' }, p)).not.toThrow();
        expect(balanced(calls)).toBe(true);
      }
    }
  });
});

describe('projectiles and effects', () => {
  test.each([...WEAPON_IDS])('drawProjectile %s paints something', (weapon) => {
    const { ctx, calls } = mockContext();
    art.drawProjectile(ctx, weapon, 50, 60, 120, -80, 0.4);
    expect(paintCount(calls)).toBeGreaterThan(2);
    expect(balanced(calls)).toBe(true);
  });

  test('explosion, dust and strike paint through their whole lifetime', () => {
    for (const p of [0, 0.2, 0.5, 0.8, 1]) {
      for (const draw of [
        (ctx: CanvasRenderingContext2D) => art.drawExplosion(ctx, 10, 10, 40, p),
        (ctx: CanvasRenderingContext2D) => art.drawDust(ctx, 10, 10, p),
        (ctx: CanvasRenderingContext2D) => art.drawStrike(ctx, 10, -300, 200, p),
      ]) {
        const { ctx, calls } = mockContext();
        expect(() => draw(ctx)).not.toThrow();
        expect(balanced(calls)).toBe(true);
        if (p < 1) expect(paintCount(calls)).toBeGreaterThan(0);
      }
    }
  });
});

describe('backgrounds and terrain', () => {
  const themes = [...new Set(MAP_IDS.map((id) => MAPS[id].theme))];

  test('covers all three themes', () => {
    expect(themes.sort()).toEqual(['garden', 'kitchen', 'sunny']);
  });

  test.each(themes)('drawBackground %s fills the viewport first', (theme) => {
    const { ctx, calls } = mockContext();
    art.drawBackground(ctx, theme, { x: 300, y: 100, zoom: 1 }, 800, 450, 2.5);
    expect(['fillRect', 'drawImage']).toContain(calls.find((c) => PAINT.has(c)));
    expect(paintCount(calls)).toBeGreaterThan(10);
    expect(balanced(calls)).toBe(true);
  });

  test('gradient bands are cached per size: alternating two viewports allocates nothing new', () => {
    // A counting OffscreenCanvas stub; jsdom has none, so the kit normally takes the plain-gradient path.
    let made = 0;
    class FakeOffscreen {
      constructor(public width: number, public height: number) {
        made++;
      }
      getContext() {
        return mockContext().ctx;
      }
    }
    const g = globalThis as { OffscreenCanvas?: unknown };
    g.OffscreenCanvas = FakeOffscreen;
    try {
      const big = { ctx: mockContext(), w: 1320, h: 1176 };
      const small = { ctx: mockContext(), w: 430, h: 250 };
      const draw = (v: typeof big) => {
        for (const theme of themes) art.drawBackground(v.ctx.ctx, theme, { x: 0, y: 0, zoom: 1 }, v.w, v.h, 1);
      };
      draw(big);
      draw(small);
      const warm = made;
      expect(warm).toBeGreaterThan(0);
      for (let i = 0; i < 4; i++) {
        draw(big);
        draw(small);
      }
      expect(made).toBe(warm);
      expect(big.ctx.calls).toContain('drawImage');
    } finally {
      delete g.OffscreenCanvas;
    }
  });

  test('UNIT_VISUAL_TOP sits at the ear tips, above the collision box', async () => {
    const { UNIT_VISUAL_TOP } = await import('../src/art');
    const { CAT_COLLISION_HEIGHT } = await import('@paw/shared');
    expect(UNIT_VISUAL_TOP).toBeLessThan(-CAT_COLLISION_HEIGHT);
    expect(UNIT_VISUAL_TOP).toBeGreaterThanOrEqual(-125);
    expect(UNIT_VISUAL_TOP).toBeLessThanOrEqual(-115);
  });

  test.each(themes)('terrainStyle %s gives six colors', (theme) => {
    const s = art.terrainStyle(theme);
    expect(Object.keys(s).sort()).toEqual(['dirt', 'dirtShade', 'grass', 'grassLight', 'hard', 'hardShade']);
    for (const v of Object.values(s)) expect(v).toMatch(/^#[0-9a-f]{6}$/i);
  });

  test('catPortrait gives the menus a labelled canvas', async () => {
    const { catPortrait } = await import('../src/cat-portrait');
    // Without Path2D the portrait skips drawing (jsdom has no 2D context to draw into).
    const g = globalThis as { Path2D?: unknown };
    const saved = g.Path2D;
    delete g.Path2D;
    const el = catPortrait({ coat: 'tuxedo', scarf: 'green' });
    g.Path2D = saved;
    expect(el.tagName).toBe('CANVAS');
    expect(el.classList.contains('cat-portrait')).toBe(true);
    expect(el.getAttribute('role')).toBe('img');
    expect(el.getAttribute('aria-label')).toBe('Tuxedo cat');
  });

  test('drawPortrait paints a cat head', () => {
    const { ctx, calls } = mockContext();
    art.drawPortrait(ctx, { coat: 'cream', scarf: 'purple' }, 64);
    expect(paintCount(calls)).toBeGreaterThan(25);
    expect(balanced(calls)).toBe(true);
  });
});
