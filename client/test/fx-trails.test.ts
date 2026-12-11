import { beforeAll, describe, expect, test } from 'vitest';
import { VEHICLE_IDS } from '@game/shared';
import { OUTLINE } from '../src/art/palette';
import { setSpriteFactory } from '../src/art/fx/sprites';
import { TRAIL_LIFE, TRAIL_MS, TRAIL_STYLES, TrailBuffer, Trails, drawTrail, type TrailStyle } from '../src/art/fx/trails';
import { FAMILY_FX } from '../src/art/fx/families';
import { installFakePath2D, mockContext } from './mock-canvas';

beforeAll(() => {
  installFakePath2D();
  setSpriteFactory((w, h) => ({ width: w, height: h, getContext: () => mockContext().ctx }) as unknown as HTMLCanvasElement);
});

/** The points as [x, y, t] triples. */
const triples = (pts: ArrayLike<number>): [number, number, number][] => {
  const out: [number, number, number][] = [];
  for (let i = 0; i < pts.length; i += 3) out.push([pts[i]!, pts[i + 1]!, pts[i + 2]!]);
  return out;
};

describe('TrailBuffer', () => {
  test('trail keeps 350 ms of points', () => {
    expect(TRAIL_MS).toBe(350);
    const buf = new TrailBuffer();
    for (let now = 0; now <= 1000; now += 10) buf.push(3, now, -now, now);
    const pts = triples(buf.points(3, 1000));
    expect(pts.length).toBeGreaterThan(10);
    // Oldest first, ending at the newest point, none older than 350 ms.
    expect(pts.at(-1)).toEqual([1000, -1000, 1000]);
    for (let i = 1; i < pts.length; i++) expect(pts[i]![2]).toBeGreaterThan(pts[i - 1]![2]);
    expect(pts.every(([, , t]) => t > 1000 - TRAIL_MS)).toBe(true);
    expect(pts[0]![2]).toBeLessThanOrEqual(1000 - TRAIL_MS + 32); // within two 16 ms steps
    // Each point is where the shot was at that time.
    expect(pts.every(([x, y, t]) => x === t && y === -t)).toBe(true);
    // Once it stops, the trail ages out.
    expect(buf.points(3, 1200).length).toBeGreaterThan(0);
    expect(buf.points(3, 1000 + TRAIL_MS).length).toBe(0);
    // Another id has none.
    expect(buf.points(4, 1000).length).toBe(0);
  });

  test('the vine trail keeps 1.5 s', () => {
    expect(TRAIL_LIFE.vine).toBe(1500);
    for (const style of TRAIL_STYLES) if (style !== 'vine') expect(TRAIL_LIFE[style]).toBe(TRAIL_MS);
    const buf = new TrailBuffer(TRAIL_LIFE.vine);
    for (let now = 0; now <= 3000; now += 7) buf.push(0, now, 0, now);
    const pts = triples(buf.points(0, 2996));
    expect(pts.every(([, , t]) => t > 2996 - 1500)).toBe(true);
    expect(pts[0]![2]).toBeLessThanOrEqual(2996 - 1500 + 32);
    expect(pts.at(-1)![2]).toBe(2996);
  });

  test('a frozen clock adds no points', () => {
    const buf = new TrailBuffer();
    for (let now = 0; now <= 200; now += 16) buf.push(1, now, now, now);
    const before = buf.points(1, 192).length;
    // Hit-stop: the presentation clock stands still, so the same point is pushed again and again.
    for (let i = 0; i < 50; i++) buf.push(1, 192, 192, 192);
    expect(buf.points(1, 192).length).toBe(before);
  });

  test('ids lists the trails still showing; prune drops the old ones', () => {
    const buf = new TrailBuffer();
    buf.push(0, 0, 0, 0);
    buf.push(0, 5, 0, 20);
    buf.push(7, 0, 0, 300);
    expect(Array.from(buf.ids()).sort()).toEqual([0, 7]);
    buf.prune(400);
    expect(Array.from(buf.ids())).toEqual([7]);
    buf.clear();
    expect(buf.ids().length).toBe(0);
  });

  test('trail buffer allocation stays flat after warm-up', () => {
    const buf = new TrailBuffer(TRAIL_LIFE.vine);
    const seen = new Set<unknown>();
    const fly = (start: number, n: number) => {
      // A shot of n projectiles flying for 2 s, frames every 7-17 ms, then 2 s of fading.
      for (let now = start, f = 0; now < start + 4000; now += 7 + (f++ % 11)) {
        for (let id = 0; id < n; id++) if (now < start + 2000) buf.push(id, now + id, now, now);
        buf.prune(now);
        const ids = buf.ids();
        seen.add(ids);
        for (let i = 0; i < ids.length; i++) seen.add(buf.points(ids[i]!, now));
      }
    };
    fly(0, 8);
    fly(10_000, 3);
    const warm = new Set(seen);
    seen.clear();
    for (let k = 0; k < 6; k++) fly(20_000 + k * 10_000, k % 2 ? 3 : 8);
    // Everything returned after warm-up is an object already handed out before.
    for (const o of seen) expect(warm.has(o)).toBe(true);
  });
});

describe('drawTrail', () => {
  /** A trail curving up-right, a point every 16 ms up to `now`. */
  function arc(style: TrailStyle, now: number): ArrayLike<number> {
    const buf = new TrailBuffer(TRAIL_LIFE[style]);
    for (let t = now - TRAIL_LIFE[style]; t <= now; t += 16) {
      const s = t / 1000;
      buf.push(0, 300 * s, -200 * s + 200 * s * s, t);
    }
    return buf.points(0, now);
  }

  test.each([...TRAIL_STYLES])('%s is translucent (alpha ≤ 0.6) and unoutlined', (style) => {
    for (const now of [2000, 2123, 2500]) {
      const { ctx, log, calls } = mockContext();
      ctx.globalAlpha = 1;
      drawTrail(ctx, style, arc(style, now), now);
      const paints = log.filter((e) => ['fill', 'stroke', 'drawImage', 'fillRect'].includes(e.name));
      expect(paints.length, style).toBeGreaterThan(0);
      for (const e of paints) {
        expect(e.alpha as number, style).toBeGreaterThan(0);
        expect(e.alpha as number, style).toBeLessThanOrEqual(0.6);
        if (e.name === 'stroke') expect(e.strokeStyle, style).not.toBe(OUTLINE);
      }
      expect(calls.filter((c) => c === 'save').length).toBe(calls.filter((c) => c === 'restore').length);
    }
  });

  test('fewer than two points draws nothing', () => {
    for (const style of TRAIL_STYLES) {
      const { ctx, calls } = mockContext();
      drawTrail(ctx, style, [5, 5, 100], 100);
      drawTrail(ctx, style, [], 100);
      expect(calls.filter((c) => ['fill', 'stroke', 'drawImage'].includes(c))).toEqual([]);
    }
  });

  test('Trails keeps one buffer per style and draws every live trail', () => {
    const trails = new Trails();
    for (let now = 0; now <= 300; now += 16) {
      trails.push('vine', 0, now, 0, now);
      trails.push('glow', 1, 0, now, now);
    }
    const { ctx, calls } = mockContext();
    ctx.globalAlpha = 1;
    trails.draw(ctx, 300);
    expect(calls.filter((c) => c === 'stroke' || c === 'drawImage').length).toBeGreaterThan(0);
    // 1 s later only the vine (1.5 s) is left.
    const late = mockContext();
    late.ctx.globalAlpha = 1;
    trails.draw(late.ctx, 1300);
    expect(late.calls.filter((c) => c === 'stroke' || c === 'drawImage').length).toBeGreaterThan(0);
    trails.clear();
    const none = mockContext();
    trails.draw(none.ctx, 1300);
    expect(none.calls.filter((c) => c === 'stroke' || c === 'drawImage' || c === 'fill')).toEqual([]);
  });
});

describe('families', () => {
  test('each family maps to its trail style', () => {
    const expected: Record<string, TrailStyle> = {
      'crate-tank': 'smoke', 'pod-launcher': 'vine', 'salad-slinger': 'juice',
      'chili-blaster': 'glow', 'popcorn-mortar': 'kernels', 'root-drill': 'spiral',
    };
    expect(Object.keys(expected).sort()).toEqual([...VEHICLE_IDS].sort());
    for (const v of VEHICLE_IDS) expect(FAMILY_FX[v].trail, v).toBe(expected[v]);
  });
});
