import { describe, expect, test } from 'vitest';
import {
  MAX_ZOOM, MIN_ZOOM, SKY_MARGIN, clampCamera, fitWorldZoom, follow, screenToWorld, worldToScreen, type Camera,
} from '../src/battle/camera';

const W = 2400;
const H = 1200;

describe('camera', () => {
  test('constants follow the brief', () => {
    expect(MIN_ZOOM).toBe(0.35);
    expect(MAX_ZOOM).toBe(1.5);
    expect(SKY_MARGIN).toBe(300);
  });

  test('clampCamera keeps view inside world plus sky margin', () => {
    const view = { w: 800, h: 600 };
    const edges = (c: Camera) => ({
      left: c.x - view.w / 2 / c.zoom,
      right: c.x + view.w / 2 / c.zoom,
      top: c.y - view.h / 2 / c.zoom,
      bottom: c.y + view.h / 2 / c.zoom,
    });
    for (const cam of [
      { x: -500, y: -900, zoom: 1 },
      { x: 9000, y: 5000, zoom: 1 },
      { x: 1200, y: 600, zoom: 1.2 },
      { x: 0, y: 0, zoom: 0.7 },
      { x: 2400, y: 1200, zoom: 0.5 },
    ]) {
      const c = clampCamera(cam, view.w, view.h, W, H);
      const e = edges(c);
      expect(e.left).toBeGreaterThanOrEqual(-1e-9);
      expect(e.right).toBeLessThanOrEqual(W + 1e-9);
      expect(e.top).toBeGreaterThanOrEqual(-SKY_MARGIN - 1e-9);
      expect(e.bottom).toBeLessThanOrEqual(H + 1e-9);
    }
    // Inside: unchanged (and a new object).
    const inside = { x: 1200, y: 600, zoom: 1 };
    const same = clampCamera(inside, view.w, view.h, W, H);
    expect(same).toEqual(inside);
    expect(same).not.toBe(inside);
    // The sky margin is reachable.
    expect(clampCamera({ x: 1200, y: -1000, zoom: 1 }, view.w, view.h, W, H).y).toBe(-SKY_MARGIN + 300);
  });

  test('clampCamera clamps zoom to 0.35–1.5', () => {
    expect(clampCamera({ x: 1200, y: 600, zoom: 0.1 }, 800, 600, W, H).zoom).toBe(MIN_ZOOM);
    expect(clampCamera({ x: 1200, y: 600, zoom: 9 }, 800, 600, W, H).zoom).toBe(MAX_ZOOM);
  });

  test('clampCamera centres an axis the view is larger than', () => {
    // 1920 / 0.35 ≈ 5486 wide, 1080 / 0.35 ≈ 3086 tall: both exceed the world plus sky.
    const c = clampCamera({ x: 100, y: 100, zoom: 0.35 }, 1920, 1080, W, H);
    expect(c.x).toBe(W / 2);
    expect(c.y).toBe((H - SKY_MARGIN) / 2);
  });

  test('worldToScreen and screenToWorld are inverses', () => {
    const cam = { x: 900, y: 350, zoom: 0.8 };
    const center = worldToScreen(cam, 844, 390, { x: 900, y: 350 });
    expect(center).toEqual({ x: 422, y: 195 });
    for (const p of [{ x: 0, y: 0 }, { x: 1234.5, y: -77 }, { x: 2400, y: 1200 }]) {
      const s = worldToScreen(cam, 844, 390, p);
      const back = screenToWorld(cam, 844, 390, s);
      expect(back.x).toBeCloseTo(p.x, 9);
      expect(back.y).toBeCloseTo(p.y, 9);
    }
    // One world unit is `zoom` screen px.
    const a = worldToScreen(cam, 844, 390, { x: 100, y: 100 });
    const b = worldToScreen(cam, 844, 390, { x: 110, y: 100 });
    expect(b.x - a.x).toBeCloseTo(8, 9);
  });

  test('follow eases toward the target without overshooting', () => {
    const cam = { x: 0, y: 0, zoom: 1 };
    const target = { x: 100, y: -50 };
    const a = follow(cam, target, 1 / 60);
    expect(a.x).toBeGreaterThan(0);
    expect(a.x).toBeLessThan(100);
    expect(a.y).toBeLessThan(0);
    expect(a.zoom).toBe(1);
    // Stiffer follows faster; a long step lands without overshoot.
    expect(follow(cam, target, 1 / 60, 12).x).toBeGreaterThan(a.x);
    const far = follow(cam, target, 10);
    expect(far.x).toBeCloseTo(100, 6);
    expect(far.x).toBeLessThanOrEqual(100);
    // Frame-rate independent: two half steps equal one full step.
    const half = follow(follow(cam, target, 0.05), target, 0.05);
    expect(half.x).toBeCloseTo(follow(cam, target, 0.1).x, 9);
  });

  test('fitWorldZoom fits the whole world in the view', () => {
    expect(fitWorldZoom(1200, 600, W, H)).toBeCloseTo(0.5, 9);
    expect(fitWorldZoom(2400, 600, W, H)).toBeCloseTo(0.5, 9); // height-bound
    expect(fitWorldZoom(1200, 900, W, H)).toBeCloseTo(0.5, 9); // width-bound
    expect(fitWorldZoom(844, 390, W, H)).toBeCloseTo(390 / 1200, 9);
  });
});
