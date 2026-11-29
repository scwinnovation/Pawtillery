import { describe, expect, it } from 'vitest';
import {
  BASE_BLAST, BLAST_MS, coreRadius, drawBlast, drawFlashDisc, drawScreenFlash, ringRadius, sparkCount, spawnDebris, spawnSparks,
} from '../src/art/fx/blast';
import { LETTER_IN_MS, WORDS, drawLettering, letterScale } from '../src/art/fx/lettering';
import { Particles } from '../src/art/fx/particles';
import { setSpriteFactory } from '../src/art/fx/sprites';
import { VEHICLE_IDS } from '@game/shared';
import { mockContext } from './mock-canvas';

function fakeCanvas(w: number, h: number): HTMLCanvasElement {
  return { width: w, height: h, getContext: () => mockContext().ctx } as unknown as HTMLCanvasElement;
}
setSpriteFactory(fakeCanvas);

/** Deterministic [0, 1) sequence. */
function seq(seed = 1): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x1_0000_0000;
  };
}

const balanced = (calls: string[]) => calls.filter((c) => c === 'save').length === calls.filter((c) => c === 'restore').length;

describe('blast layers', () => {
  it('core and ring never exceed r', () => {
    for (const r of [28, 40, 75]) {
      let maxRing = 0;
      for (let age = 0; age <= BLAST_MS; age += 10) {
        expect(coreRadius(r, age)).toBeLessThanOrEqual(r);
        expect(ringRadius(r, age)).toBeLessThanOrEqual(r);
        maxRing = Math.max(maxRing, ringRadius(r, age));
      }
      expect(Math.abs(maxRing - r)).toBeLessThanOrEqual(0.5);
    }
  });

  it('core grows to 0.9r by 60 ms; the ring settles at 0.87r', () => {
    expect(coreRadius(40, 0)).toBe(0);
    expect(coreRadius(40, 60)).toBeCloseTo(36, 5);
    expect(ringRadius(40, 30)).toBe(0);
    expect(ringRadius(40, 260)).toBeCloseTo(0.87 * 40, 5);
    expect(ringRadius(40, 600)).toBeCloseTo(0.87 * 40, 5);
  });

  it('drawBlast paints through its life and restores the canvas', () => {
    for (let age = 0; age <= BLAST_MS + 50; age += 50) {
      const { ctx, calls } = mockContext();
      drawBlast(ctx, 100, 100, 40, age, BASE_BLAST);
      expect(balanced(calls)).toBe(true);
      if (age < BLAST_MS) expect(calls.some((c) => c === 'fill' || c === 'stroke')).toBe(true);
      else expect(calls.filter((c) => c === 'fill' || c === 'stroke')).toEqual([]);
    }
  });

  it('flash disc shows only in the first 50 ms; the screen flash only for 120 ms', () => {
    const early = mockContext();
    drawFlashDisc(early.ctx, 0, 0, 40, 0);
    expect(early.calls).toContain('fill');
    const late = mockContext();
    drawFlashDisc(late.ctx, 0, 0, 40, 50);
    expect(late.calls).not.toContain('fill');
    const on = mockContext();
    drawScreenFlash(on.ctx, 800, 600, 10, 1);
    expect(on.calls).toContain('fillRect');
    expect(on.compositeOps).toContain('lighter');
    const off = mockContext();
    drawScreenFlash(off.ctx, 800, 600, 120, 1);
    drawScreenFlash(off.ctx, 800, 600, 10, 0);
    expect(off.calls).not.toContain('fillRect');
  });
});

describe('particles at an impact', () => {
  it('debris counts per slot', () => {
    for (const [slot, n] of [['s1', 10], ['s2', 14], ['ss', 20]] as const) {
      const p = new Particles();
      spawnDebris(p, 0, 0, slot, ['#b88a5a', '#8a5f38'], seq());
      expect(p.count).toBe(n);
      expect(new Set(p.kinds())).toEqual(new Set(['chunk']));
      for (let i = 0; i < n; i++) expect(p.velocity(i).vy).toBeLessThan(0); // thrown upward
    }
  });

  it('sparks 8–12', () => {
    const rand = seq(7);
    for (const r of [0, 0.5, 0.9999]) {
      const n = sparkCount(() => r);
      expect(n).toBeGreaterThanOrEqual(8);
      expect(n).toBeLessThanOrEqual(12);
      const p = new Particles();
      spawnSparks(p, 0, 0, n, rand);
      expect(p.count).toBe(n);
      expect(new Set(p.kinds())).toEqual(new Set(['spark']));
      for (let i = 0; i < n; i++) {
        const v = p.velocity(i);
        const speed = Math.hypot(v.vx, v.vy);
        expect(speed).toBeGreaterThanOrEqual(500);
        expect(speed).toBeLessThanOrEqual(800);
      }
      p.update(200);
      expect(p.count).toBe(n);
      p.update(51);
      expect(p.count).toBe(0); // 250 ms life
    }
  });
});

describe('lettering', () => {
  it('lettering pop scale', () => {
    expect(letterScale(0)).toBeCloseTo(0.4, 5);
    expect(letterScale(LETTER_IN_MS * (2 / 3))).toBeCloseTo(1.25, 5);
    expect(letterScale(LETTER_IN_MS)).toBeCloseTo(1, 5);
    expect(letterScale(LETTER_IN_MS + 200)).toBeCloseTo(1, 5);
  });

  it('WORDS has 2-4 words for every vehicle, all uppercase, none from the old cat list', () => {
    const OLD = ['KRAK!', 'BOOM!', 'KA-BLAM!', 'FWUMP!', 'SPLOOSH!', 'ZZAP!', 'BZZT!', 'HORK!', 'PFFT!', 'GRRIND!', 'KRUNCH!'];
    for (const v of VEHICLE_IDS) {
      expect(WORDS[v].length, v).toBeGreaterThanOrEqual(2);
      expect(WORDS[v].length, v).toBeLessThanOrEqual(4);
      for (const w of WORDS[v]) {
        expect(w, w).toBe(w.toUpperCase());
        expect(OLD, w).not.toContain(w);
        expect(w, w).not.toMatch(/kabloom/i);
      }
    }
    expect(WORDS['crate-tank']).toContain('KA-CRATE!');
  });

  it('draws a starburst and the word, restoring the canvas', () => {
    const { ctx, calls } = mockContext();
    drawLettering(ctx, 'KRAK!', 200, 100, 60, 48);
    expect(calls).toContain('fill');
    expect(calls).toContain('strokeText');
    expect(calls).toContain('fillText');
    expect(balanced(calls)).toBe(true);
  });
});
