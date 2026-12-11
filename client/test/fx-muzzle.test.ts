import { describe, expect, it } from 'vitest';
import {
  CAM_KICK_MS, KICK_MS, KICK_UNITS, MUZZLE_MS, RETURN_MS, SLIDE_MS, SLIDE_UNITS, camKickAt, drawMuzzleFlash, hullSquashAt, recoilAt,
  slideAt, starRadius,
} from '../src/art/fx/muzzle';
import { mockContext } from './mock-canvas';

const balanced = (calls: string[]) => calls.filter((c) => c === 'save').length === calls.filter((c) => c === 'restore').length;

describe('firing curves', () => {
  it('recoil: 0 → 14 in 40 ms, then an elastic return to 0 by 360 ms', () => {
    expect(recoilAt(0)).toBe(0);
    expect(recoilAt(KICK_MS)).toBeCloseTo(KICK_UNITS, 9);
    expect(recoilAt(40)).toBeCloseTo(14, 9);
    expect(Math.abs(recoilAt(360))).toBeLessThan(1e-6);
    expect(recoilAt(KICK_MS + RETURN_MS + 100)).toBe(0);
    let min = Infinity;
    for (let ms = KICK_MS; ms <= KICK_MS + RETURN_MS; ms += 2) min = Math.min(min, recoilAt(ms));
    expect(min).toBeLessThan(0); // elastic: it overshoots past rest at least once
    expect(recoilAt(-5)).toBe(0);
    expect(recoilAt(Number.NaN)).toBe(0);
    expect(recoilAt(Infinity)).toBe(0);
  });

  it('hull squash: (1.08, 0.92) for 60 ms, back to (1, 1) by 240 ms', () => {
    expect(hullSquashAt(0)).toEqual([1.08, 0.92]);
    expect(hullSquashAt(30)).toEqual([1.08, 0.92]);
    const mid = hullSquashAt(150);
    expect(mid[0]).toBeLessThan(1.08);
    expect(mid[0]).toBeGreaterThan(1);
    expect(mid[1]).toBeGreaterThan(0.92);
    expect(mid[1]).toBeLessThan(1);
    expect(hullSquashAt(240)).toEqual([1, 1]);
    expect(hullSquashAt(Infinity)).toEqual([1, 1]);
    expect(hullSquashAt(-1)).toEqual([1, 1]);
    // Writes into a given pair (the scene reuses one).
    const out: [number, number] = [0, 0];
    expect(hullSquashAt(30, out)).toBe(out);
  });

  it('slide: back 3 units, then easing home over 300 ms', () => {
    expect(slideAt(0)).toBe(0);
    expect(slideAt(KICK_MS)).toBeCloseTo(SLIDE_UNITS, 9);
    expect(slideAt(KICK_MS + SLIDE_MS / 2)).toBeGreaterThan(0);
    expect(slideAt(KICK_MS + SLIDE_MS / 2)).toBeLessThan(SLIDE_UNITS);
    expect(slideAt(KICK_MS + SLIDE_MS)).toBe(0);
    expect(slideAt(Infinity)).toBe(0);
  });

  it('camera kick: full at release, gone after 150 ms', () => {
    expect(camKickAt(0)).toBe(1);
    expect(camKickAt(CAM_KICK_MS / 2)).toBeGreaterThan(0);
    expect(camKickAt(CAM_KICK_MS / 2)).toBeLessThan(1);
    expect(camKickAt(CAM_KICK_MS)).toBe(0);
    expect(camKickAt(Infinity)).toBe(0);
  });
});

describe('muzzle flash', () => {
  it('the star is 1.8 × barrel width (× scale), full for 50 ms, shrinking over 70 ms', () => {
    expect(starRadius(14, 0, 1)).toBeCloseTo(25.2, 9);
    expect(starRadius(14, 50, 1)).toBeCloseTo(25.2, 9);
    expect(starRadius(14, 50, 2)).toBeCloseTo(50.4, 9);
    expect(starRadius(14, 85, 1)).toBeCloseTo(12.6, 9);
    expect(starRadius(14, 120, 1)).toBe(0);
  });

  it('the flash star is drawn at 50 ms and gone at 120 ms', () => {
    const at = (age: number) => {
      const m = mockContext();
      drawMuzzleFlash(m.ctx, 300, 200, -Math.PI / 4, 14, age, 1);
      expect(balanced(m.calls)).toBe(true);
      return m.calls;
    };
    const lit = at(50);
    // Two 5-point stars (10 vertices each), filled.
    expect(lit.filter((c) => c === 'lineTo').length).toBeGreaterThanOrEqual(18);
    expect(lit).toContain('fill');
    const gone = at(MUZZLE_MS);
    expect(gone.filter((c) => c === 'lineTo' || c === 'fill' || c === 'stroke' || c === 'arc')).toEqual([]);
    expect(at(-1).filter((c) => c === 'fill' || c === 'stroke')).toEqual([]);
  });

  it('a shock ring is drawn while the star shrinks', () => {
    const m = mockContext();
    drawMuzzleFlash(m.ctx, 300, 200, 0, 14, 90, 1);
    expect(m.calls).toContain('arc');
    expect(m.calls).toContain('stroke');
  });
});
