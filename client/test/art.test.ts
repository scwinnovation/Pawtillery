import { beforeAll, describe, expect, test } from 'vitest';
import { CHARACTERS, MAP_IDS, MAPS, VEHICLE_IDS, WEAPON_IDS } from '@game/shared';
import type { ArtKit, UnitPose } from '../src/art';

/**
 * A recording stand-in for CanvasRenderingContext2D: every method call is logged by name,
 * property writes are kept, and gradient/pattern factories return a stub with addColorStop.
 */
function mockContext() {
  const calls: string[] = [];
  /** Every call with its arguments and the fill, composite and alpha state at the time. */
  const log: { name: string; args: unknown[]; fillStyle: unknown; composite: unknown; alpha: unknown }[] = [];
  const props: Record<string | symbol, unknown> = {};
  const gradient = { addColorStop: () => {} };
  const ctx = new Proxy(props, {
    get(target, key) {
      if (key in target) return target[key];
      return (...args: unknown[]) => {
        calls.push(String(key));
        log.push({
          name: String(key), args, fillStyle: target.fillStyle,
          composite: target.globalCompositeOperation, alpha: target.globalAlpha,
        });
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
  return { ctx, calls, log };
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
  x: 100, y: 200, facing: 1, angle: 40, recoil: 0, t: 1.3, blink: false, expression: 'idle',
  squashX: 1, squashY: 1, charge: 0, tint: 0, ...over,
});

describe('palette', () => {
  test('outlines in the shared ink', () => {
    expect(palette.OUTLINE).toBe('#2a1a10');
  });
});

describe('drawUnit', () => {
  test.each(VEHICLE_IDS.flatMap((v) => CHARACTERS.map((c) => [v, c] as const)))('%s / %s draws a full unit', (vehicle, character) => {
    const { ctx, calls } = mockContext();
    art.drawUnit(ctx, vehicle, { character }, pose());
    expect(paintCount(calls)).toBeGreaterThan(50);
    expect(balanced(calls)).toBe(true);
  });

  test('isBlinking: about 120 ms of closed eyes every 3-5 s, out of step between units', async () => {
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
    art.drawUnit(ctx, 'crate-tank', { character: 'avocado' }, pose({ facing: -1 }));
    expect(scales.some(([sx, sy]) => sx < 0 && sy > 0)).toBe(true);
  });

  test('survives every pose extreme (blink, hurt, recoil, angle range, squash, charge)', () => {
    for (const vehicle of VEHICLE_IDS) {
      for (const p of [
        pose({ blink: true }), pose({ expression: 'hurt', recoil: 14 }), pose({ angle: 0, facing: -1 }), pose({ angle: 90, t: 0 }),
        pose({ squashX: 1.15, squashY: 0.82, charge: 1, facing: -1 }),
      ]) {
        const { ctx, calls } = mockContext();
        expect(() => art.drawUnit(ctx, vehicle, { character: 'mushroom' }, p)).not.toThrow();
        expect(balanced(calls)).toBe(true);
      }
    }
  });
});

describe('vehicle geometry', () => {
  /**
   * Recorded from the pre-retheme vehicles (41c30bf) before they were re-skinned: the barrel tip
   * (where shots leave) at each vehicle's min, mid and max angle, facing right with the feet at 0,0,
   * and each vehicle's seat. A re-skin changes only the drawing, never these.
   */
  const RECORDED: Record<string, { seat: { x: number; y: number }; tips: [number, number, number][] }> = {
    'crate-tank': { seat: { x: -10, y: 0 }, tips: [[10, 51.39231012048832, -40.94592710667721], [45, 40.2842712474619, -62.2842712474619], [80, 18.945927106677217, -73.39231012048832]] },
    'pod-launcher': { seat: { x: -10, y: 0 }, tips: [[15, 50.63703305156273, -44.35276180410083], [45, 40.2842712474619, -62.2842712474619], [75, 22.35276180410083, -72.63703305156272]] },
    'salad-slinger': { seat: { x: -22, y: 0 }, tips: [[30, 46.64101615137755, -54], [59.5, 32.30153451842817, -68.46516641766104], [89, 12.698096257491335, -73.99390780625565]] },
    'chili-blaster': { seat: { x: -12, y: -1 }, tips: [[0, 52, -34], [30, 46.64101615137755, -54], [60, 32, -68.64101615137754]] },
    'popcorn-mortar': { seat: { x: -16, y: 2 }, tips: [[25, 48.252311481465995, -50.90473046962798], [55, 34.94305745404184, -66.76608177155967], [85, 15.486229709906326, -73.84778792366981]] },
    'root-drill': { seat: { x: -12, y: 0 }, tips: [[10, 51.39231012048832, -40.94592710667721], [45, 40.2842712474619, -62.2842712474619], [80, 18.945927106677217, -73.39231012048832]] },
  };

  test('vehicle geometry is unchanged: pivot, barrel length, seats and barrel tips', async () => {
    const { VEHICLES, barrelPivot, barrelTip } = await import('@game/shared');
    const { BARREL_LEN, PIVOT, RIG_SCALE } = await import('../src/art/vehicles/rig');
    const { VEHICLE_ART } = await import('../src/art/vehicles');
    expect(RIG_SCALE).toBe(0.8);
    expect(PIVOT.x).toBeCloseTo(15, 9);
    expect(PIVOT.y).toBeCloseTo(-42.5, 9);
    expect(BARREL_LEN).toBeCloseTo(50, 9);
    expect(barrelPivot({ x: 0, y: 0, facing: 1 })).toEqual({ x: 12, y: -34 });
    expect(Object.keys(RECORDED).sort()).toEqual([...VEHICLE_IDS].sort());
    const DEG = Math.PI / 180;
    for (const vehicle of VEHICLE_IDS) {
      const rec = RECORDED[vehicle]!;
      const def = VEHICLES[vehicle];
      expect(VEHICLE_ART[vehicle].seat, vehicle).toEqual(rec.seat);
      expect(rec.tips.map(([a]) => a), vehicle).toEqual([def.angleMin, (def.angleMin + def.angleMax) / 2, def.angleMax]);
      for (const [angle, x, y] of rec.tips) {
        const tip = barrelTip({ x: 0, y: 0, facing: 1 }, angle);
        expect(tip.x, `${vehicle} ${angle}°`).toBeCloseTo(x, 9);
        expect(tip.y, `${vehicle} ${angle}°`).toBeCloseTo(y, 9);
        // The drawn muzzle (pivot + BARREL_LEN along the barrel, rig units) lands on the shot origin.
        expect((PIVOT.x + Math.cos(angle * DEG) * BARREL_LEN) * RIG_SCALE).toBeCloseTo(x, 9);
        expect((PIVOT.y - Math.sin(angle * DEG) * BARREL_LEN) * RIG_SCALE).toBeCloseTo(y, 9);
      }
    }
  });

  test('every vehicle turns its barrel about PIVOT at the aim angle', async () => {
    const { VEHICLES } = await import('@game/shared');
    const { PIVOT } = await import('../src/art/vehicles/rig');
    for (const vehicle of VEHICLE_IDS) {
      for (const angle of [VEHICLES[vehicle].angleMin, VEHICLES[vehicle].angleMax]) {
        const { ctx, log } = mockContext();
        art.drawUnit(ctx, vehicle, { character: 'avocado' }, pose({ angle }));
        const i = log.findIndex((e) => e.name === 'translate' && e.args[0] === PIVOT.x && e.args[1] === PIVOT.y);
        expect(i, vehicle).toBeGreaterThan(0);
        expect(log[i + 1]!.name).toBe('rotate');
        expect(log[i + 1]!.args[0]).toBeCloseTo((-angle * Math.PI) / 180, 12);
      }
    }
  });

  test('every vehicle draws with every character and pose without throwing', () => {
    const POSES: Partial<UnitPose>[] = [
      {}, { blink: true }, { expression: 'focus', charge: 1 }, { expression: 'shout', recoil: 14 },
      { expression: 'hurt', recoil: -2, t: 0 }, { expression: 'dizzy', facing: -1 }, { angle: 0 }, { angle: 90 },
      { squashX: 1.15, squashY: 0.82 }, { tint: 1 }, { t: 7.77, facing: -1, angle: 89 },
    ];
    for (const vehicle of VEHICLE_IDS) {
      for (const character of CHARACTERS) {
        for (const over of POSES) {
          const { ctx, calls } = mockContext();
          expect(() => art.drawUnit(ctx, vehicle, { character }, pose(over)), `${vehicle}/${character}`).not.toThrow();
          expect(paintCount(calls)).toBeGreaterThan(50);
          expect(balanced(calls)).toBe(true);
        }
      }
    }
  });
});

describe('unit pose: expressions, recoil, squash, charge, tint', () => {
  const EXPRESSIONS = ['idle', 'focus', 'shout', 'hurt', 'dizzy'] as const;
  const look = { character: 'corn' } as const;

  test('draws every expression for every vehicle without throwing', () => {
    for (const vehicle of VEHICLE_IDS) {
      for (const expression of EXPRESSIONS) {
        for (const blink of [false, true]) {
          for (const t of [0, 0.37, 2.9]) {
            const { ctx, calls } = mockContext();
            expect(() => art.drawUnit(ctx, vehicle, look, pose({ expression, blink, t }))).not.toThrow();
            expect(paintCount(calls)).toBeGreaterThan(50);
            expect(balanced(calls)).toBe(true);
          }
        }
      }
    }
  });

  test('each expression draws a different face', () => {
    const faces = EXPRESSIONS.map((expression) => {
      const { ctx, log } = mockContext();
      art.drawUnit(ctx, 'crate-tank', look, pose({ expression }));
      return JSON.stringify(log.map((e) => [e.name, e.args.map((a) => (typeof a === 'number' ? a : typeof a))]));
    });
    expect(new Set(faces).size).toBe(EXPRESSIONS.length);
  });

  test('dizzy spiral eyes rotate with t', () => {
    const at = (t: number) => {
      const { ctx, log } = mockContext();
      art.drawUnit(ctx, 'crate-tank', look, pose({ expression: 'dizzy', t }));
      return log.filter((e) => e.name === 'lineTo').map((e) => e.args);
    };
    expect(at(1)).not.toEqual(at(1.2));
    expect(at(1)).toEqual(at(1));
  });

  test('recoil is in world units: recoil 14 pushes the barrel 14 world units back', async () => {
    const { RIG_SCALE } = await import('../src/art/vehicles/rig');
    for (const vehicle of VEHICLE_IDS) {
      const { ctx, log } = mockContext();
      art.drawUnit(ctx, vehicle, look, pose({ recoil: 14 }));
      const pushes = log.filter((e) => e.name === 'translate').map((e) => e.args);
      // Barrel space is in rig units, so 14 world units is 14 / RIG_SCALE along −x.
      expect(pushes, vehicle).toContainEqual([-14 / RIG_SCALE, 0]);
    }
  });

  test('squash scales about the feet', async () => {
    const { RIG_SCALE } = await import('../src/art/vehicles/rig');
    const { ctx, log } = mockContext();
    art.drawUnit(ctx, 'crate-tank', look, pose({ squashX: 1.08, squashY: 0.92 }));
    const xf = log.filter((e) => ['translate', 'scale', 'rotate', 'setTransform', 'transform'].includes(e.name));
    const i = xf.findIndex((e) => e.name === 'scale' && e.args[0] === 1.08 && e.args[1] === 0.92);
    expect(i).toBeGreaterThan(0);
    // Only the move to the feet and the rig scale come before it, so the feet stay put.
    expect(xf.slice(0, i + 1).map((e) => [e.name, ...e.args])).toEqual([
      ['translate', 100, 200], ['scale', RIG_SCALE, RIG_SCALE], ['scale', 1.08, 0.92],
    ]);
    // No squash, no extra scale.
    const plain = mockContext();
    art.drawUnit(plain.ctx, 'crate-tank', look, pose());
    const scales = (l: typeof log) => l.filter((e) => e.name === 'scale').length;
    expect(scales(plain.log)).toBe(scales(log) - 1);
  });

  test('charge vibrates the barrel at 27 Hz, deterministically from t', () => {
    const barrelYs = (charge: number, t: number) => {
      const { ctx, log } = mockContext();
      art.drawUnit(ctx, 'crate-tank', look, pose({ charge, t }));
      return log.filter((e) => e.name === 'translate' && e.args[0] === 0).map((e) => e.args[1]);
    };
    // A quarter period of 27 Hz is the peak: 1.5 rig units × charge. (Not 30 Hz: that is half a
    // cycle per 60 fps frame, so some phases barely move.)
    const peak = barrelYs(1, 1 / 108);
    expect(peak.some((y) => Math.abs(Math.abs(y as number) - 1.5) < 1e-9)).toBe(true);
    const half = barrelYs(0.5, 1 / 108);
    expect(half.some((y) => Math.abs(Math.abs(y as number) - 0.75) < 1e-9)).toBe(true);
    expect(barrelYs(1, 0.4)).toEqual(barrelYs(1, 0.4));
  });

  test('charge 0 draws no glow; charge > 0 draws one at the muzzle', () => {
    const glows = (charge: number) => {
      const { ctx, log } = mockContext();
      art.drawUnit(ctx, 'crate-tank', look, pose({ charge }));
      return log.filter((e) => e.name === 'fill' && e.fillStyle === palette.C.muzzleGlow).length;
    };
    expect(glows(0)).toBe(0);
    expect(glows(0.5)).toBeGreaterThan(0);
  });

  test('tint draws a white overlay only when > 0', () => {
    let made = 0;
    const offscreen = mockContext();
    class FakeOffscreen {
      constructor(public width: number, public height: number) {
        made++;
      }
      getContext() {
        return offscreen.ctx;
      }
    }
    const g = globalThis as { OffscreenCanvas?: unknown };
    g.OffscreenCanvas = FakeOffscreen;
    try {
      const none = mockContext();
      none.ctx.globalAlpha = 1;
      art.drawUnit(none.ctx, 'crate-tank', look, pose());
      expect(none.calls).not.toContain('drawImage');
      expect(offscreen.calls).toHaveLength(0);

      for (let i = 0; i < 3; i++) {
        const main = mockContext();
        main.ctx.globalAlpha = 1;
        art.drawUnit(main.ctx, 'pod-launcher', look, pose({ tint: 0.6 }));
        const blits = main.log.filter((e) => e.name === 'drawImage');
        expect(blits).toHaveLength(1);
        expect(blits[0]!.alpha).toBeCloseTo(0.6);
        expect(main.ctx.globalAlpha).toBe(1);
        expect(balanced(main.calls)).toBe(true);
      }
      // The silhouette is filled white over the unit drawn offscreen, and the canvas is reused.
      expect(offscreen.log.some((e) => e.name === 'fillRect' && e.fillStyle === '#ffffff' && e.composite === 'source-atop')).toBe(true);
      expect(balanced(offscreen.calls)).toBe(true);
      expect(made).toBe(1);
    } finally {
      delete g.OffscreenCanvas;
    }
    // Without OffscreenCanvas (jsdom) the unit still draws.
    const { ctx } = mockContext();
    expect(() => art.drawUnit(ctx, 'crate-tank', look, pose({ tint: 1 }))).not.toThrow();
  });
});

describe('projectiles and effects', () => {
  /**
   * Recorded from the pre-retheme projectiles (d836bd0) before they were redrawn as produce. The radius
   * places the speed streaks and is what combat-feel scales later; a re-skin never changes it.
   */
  const RECORDED_RADIUS: Record<string, number> = {
    'cabbage': 8, 'twin-sprouts': 7, 'mega-melon': 12,
    'bouncy-pea': 7, 'rolling-onion': 8, 'giant-pea': 13,
    'carrot-dart': 10, 'pickle-jar': 10, 'seed-rain': 9,
    'hot-chili': 4, 'double-chili': 4, 'chili-beam': 5,
    'popcorn': 7, 'mega-popcorn': 9, 'popcorn-storm': 10,
    'radish-drill': 8, 'deep-root': 10, 'groundbreaker': 13,
  };

  test('projectile radii are unchanged', async () => {
    const { SHOT_RADIUS } = await import('../src/art/projectiles');
    expect(Object.keys(RECORDED_RADIUS).sort()).toEqual([...WEAPON_IDS].sort());
    expect({ ...SHOT_RADIUS }).toEqual(RECORDED_RADIUS);
  });

  test('every projectile draws without throwing', () => {
    // Up-right, straight down (a Seed Rain seed), at rest, and leftwards; early and late in flight.
    const VELOCITIES: [number, number][] = [[300, -120], [0, 200], [0, 0], [-250, 90]];
    for (const weapon of WEAPON_IDS) {
      for (const [vx, vy] of VELOCITIES) {
        for (const t of [0, 0.4, 3.33]) {
          const { ctx, calls } = mockContext();
          expect(() => art.drawProjectile(ctx, weapon, 50, 60, vx, vy, t), `${weapon} ${vx},${vy} t${t}`).not.toThrow();
          expect(paintCount(calls), weapon).toBeGreaterThan(2);
          expect(balanced(calls), weapon).toBe(true);
        }
      }
    }
  });

  test.each([...WEAPON_IDS])('drawProjectile %s paints something', (weapon) => {
    const { ctx, calls } = mockContext();
    art.drawProjectile(ctx, weapon, 50, 60, 120, -80, 0.4);
    expect(paintCount(calls)).toBeGreaterThan(2);
    expect(balanced(calls)).toBe(true);
  });

  test('blast, lettering and strike paint through their whole lifetime', () => {
    for (const p of [0, 0.2, 0.5, 0.8, 1]) {
      for (const draw of [
        (ctx: CanvasRenderingContext2D) => art.drawBlast(ctx, 10, 10, 40, p * 900),
        (ctx: CanvasRenderingContext2D) => art.drawLettering(ctx, 'THWOMP!', 10, 10, p * 620, 40),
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

  test('UNIT_VISUAL_TOP sits above the collision box', async () => {
    const { UNIT_VISUAL_TOP } = await import('../src/art');
    const { UNIT_COLLISION_HEIGHT } = await import('@game/shared');
    expect(UNIT_VISUAL_TOP).toBeLessThan(-UNIT_COLLISION_HEIGHT);
    expect(UNIT_VISUAL_TOP).toBeGreaterThanOrEqual(-125);
    expect(UNIT_VISUAL_TOP).toBeLessThanOrEqual(-115);
  });

  test.each(themes)('terrainStyle %s gives six colors', (theme) => {
    const s = art.terrainStyle(theme);
    expect(Object.keys(s).sort()).toEqual(['dirt', 'dirtShade', 'grass', 'grassLight', 'hard', 'hardShade']);
    for (const v of Object.values(s)) expect(v).toMatch(/^#[0-9a-f]{6}$/i);
  });

  test('characterPortrait gives the menus a labelled canvas', async () => {
    const { characterPortrait } = await import('../src/portrait');
    // Without Path2D the portrait skips drawing (jsdom has no 2D context to draw into).
    const g = globalThis as { Path2D?: unknown };
    const saved = g.Path2D;
    delete g.Path2D;
    const el = characterPortrait('tomato');
    g.Path2D = saved;
    expect(el.tagName).toBe('CANVAS');
    expect(el.classList.contains('portrait')).toBe(true);
    expect(el.getAttribute('role')).toBe('img');
    expect(el.getAttribute('aria-label')).toBe('Tomato');
  });

  test.each(CHARACTERS)('drawPortrait paints the %s', (character) => {
    const { ctx, calls } = mockContext();
    art.drawPortrait(ctx, { character }, 64);
    expect(paintCount(calls)).toBeGreaterThan(25);
    expect(balanced(calls)).toBe(true);
  });
});
