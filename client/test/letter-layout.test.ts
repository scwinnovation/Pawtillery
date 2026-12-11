import { describe, expect, it } from 'vitest';
import { HIT_HALF_W, HIT_TOP, hitZone, placeLetter, type Box } from '../src/battle/letter-layout';

const W = 390;
const H = 844;
const GAP = 8;
const HW = 70;
const HH = 30;

const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 });
const letterBox = (p: { x: number; y: number }, hw = HW, hh = HH): Box => box(p.x - hw, p.y - hh, p.x + hw, p.y + hh);
const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const inView = (b: Box, w = W, h = H): boolean => b.x0 >= GAP - 1e-9 && b.x1 <= w - GAP + 1e-9 && b.y0 >= GAP - 1e-9 && b.y1 <= h - GAP + 1e-9;

describe('placeLetter', () => {
  it('goes above the hit unit when there is room', () => {
    const zone = box(180, 400, 220, 470);
    const p = placeLetter(HW, HH, 200, [zone], W, H, GAP);
    expect(p.x).toBe(200);
    expect(p.y).toBe(400 - GAP - HH);
    expect(overlaps(letterBox(p), zone)).toBe(false);
  });

  it('goes beside when the unit is at the top of the view', () => {
    const zone = box(100, 10, 140, 80);
    const p = placeLetter(HW, HH, 120, [zone], W, H, GAP);
    // More room on the right (250 px) than the left (100 px); vertically centred on the zone.
    expect(p.x).toBe(140 + GAP + HW);
    expect(p.y).toBe(45);
    expect(overlaps(letterBox(p), zone)).toBe(false);
    expect(inView(letterBox(p))).toBe(true);
  });

  it('goes below as a last resort', () => {
    const zone = box(0, 10, W, 120);
    const p = placeLetter(HW, HH, 200, [zone], W, H, GAP);
    expect(p.x).toBe(200);
    expect(p.y).toBe(120 + GAP + HH);
    expect(overlaps(letterBox(p), zone)).toBe(false);
  });

  it('never overlaps either of two hit units', () => {
    const cases: Box[][] = [
      [box(100, 300, 140, 370), box(200, 340, 240, 410)], // room above both
      [box(60, 10, 100, 80), box(160, 40, 200, 110)], // at the top: beside or below
      [box(10, 20, 50, 90), box(330, 20, 370, 90)], // far apart at the top corners
      [box(0, 5, 150, 120), box(240, 5, W, 120)], // a gap between them too narrow for the word
    ];
    for (const zones of cases) {
      for (const anchorX of [0, 120, 200, W]) {
        const p = placeLetter(HW, HH, anchorX, zones, W, H, GAP);
        const b = letterBox(p);
        for (const z of zones) expect(overlaps(b, z)).toBe(false);
        expect(inView(b)).toBe(true);
      }
    }
  });

  it('stays inside the view at the left and right edges', () => {
    for (const anchorX of [-50, 0, 5, W - 5, W, W + 50]) {
      const zone = box(anchorX - 20, 500, anchorX + 20, 570);
      const p = placeLetter(HW, HH, anchorX, [zone], W, H, GAP);
      expect(inView(letterBox(p))).toBe(true);
      expect(overlaps(letterBox(p), zone)).toBe(false);
    }
    // A unit at a top corner: still inside the view and off the unit.
    for (const zone of [box(0, 0, 40, 70), box(W - 40, 0, W, 70)]) {
      const p = placeLetter(HW, HH, (zone.x0 + zone.x1) / 2, [zone], W, H, GAP);
      expect(inView(letterBox(p))).toBe(true);
      expect(overlaps(letterBox(p), zone)).toBe(false);
    }
  });

  it('falls back to above, clamped into the view, when nothing fits', () => {
    const all = box(0, 0, W, H);
    const p = placeLetter(HW, HH, 200, [all], W, H, GAP);
    expect(p).toEqual({ x: 200, y: GAP + HH });
  });

  it('fills a given out without allocating', () => {
    const out = { x: 0, y: 0 };
    expect(placeLetter(HW, HH, 200, [box(180, 400, 220, 470)], W, H, GAP, out)).toBe(out);
  });
});

describe('hitZone', () => {
  it('hitZone is ±35 by 127 world units at the camera zoom', () => {
    expect(HIT_HALF_W).toBe(35);
    expect(HIT_TOP).toBe(127);
    const cam = { x: 1000, y: 500, zoom: 0.54 };
    const z = hitZone(1100, 600, cam, W, H);
    expect(z.x1 - z.x0).toBeCloseTo(37.8, 9);
    expect(z.y1 - z.y0).toBeCloseTo(68.58, 9);
    // Centred on the feet's screen x; the bottom at the feet.
    expect((z.x0 + z.x1) / 2).toBeCloseTo((1100 - 1000) * 0.54 + W / 2, 9);
    expect(z.y1).toBeCloseTo((600 - 500) * 0.54 + H / 2, 9);
  });
});
