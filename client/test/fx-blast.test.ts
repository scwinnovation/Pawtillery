import { describe, expect, it } from 'vitest';
import {
  BASE_BLAST, BLAST_MS, SS_RING_FROM, SS_RING_MS, SS_RING_TO, coreRadius, drawBlast, drawBlastBody, drawImpactGlow, drawScreenFlash, ringRadius, sparkCount, spawnDebris,
  spawnSparks,
} from '../src/art/fx/blast';
import { SOIL_DEPTH, traceShape, type BlastShape } from '../src/art/fx/blast-shapes';
import { LETTER_IN_MS, WORDS, drawLettering, letterScale } from '../src/art/fx/lettering';
import { Particles } from '../src/art/fx/particles';
import { setSpriteFactory } from '../src/art/fx/sprites';
import { VEHICLE_IDS } from '@game/shared';
import { mockContext } from './mock-canvas';
import { reach } from './path-reach';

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

  it('the glow is a 0.6r sprite under 90 ms, scaled by flash', () => {
    const at = (age: number, scale: number) => {
      const m = mockContext();
      m.ctx.globalAlpha = 1;
      drawImpactGlow(m.ctx, 100, 50, 40, age, '#ffd24a', scale);
      return m;
    };
    const early = at(0, 1);
    expect(early.drawImages).toHaveLength(1);
    expect(early.drawImages[0]!.slice(1)).toEqual([100 - 24, 50 - 24, 48, 48]); // 1.2r across
    expect(at(90, 1).drawImages).toHaveLength(0);
    const half = at(0, 0.5);
    expect(half.log.find((l) => l.name === 'drawImage')!.alpha).toBeCloseTo(0.55 * 0.5, 5);
    expect(at(0, 0).drawImages).toHaveLength(0);
  });

  it('the screen flash is source-over, tinted, 0.18 peak, only for 120 ms', () => {
    const on = mockContext();
    drawScreenFlash(on.ctx, 800, 600, 0, 1, '#ffd24a');
    expect(on.calls).toContain('fillRect');
    expect(on.compositeOps).not.toContain('lighter');
    expect(on.compositeOps).toContain('source-over');
    const fill = on.log.find((l) => l.name === 'fillRect')!;
    expect(fill.fillStyle).toBe('#ffd24a');
    expect(fill.alpha).toBeCloseTo(0.18, 5);
    const off = mockContext();
    drawScreenFlash(off.ctx, 800, 600, 120, 1, '#ffd24a');
    drawScreenFlash(off.ctx, 800, 600, 10, 0, '#ffd24a');
    expect(off.calls).not.toContain('fillRect');
  });
});

describe('SS outer layer', () => {
  const strokes = (age: number, ss: boolean) => {
    const m = mockContext();
    drawBlast(m.ctx, 0, 0, 75, age, BASE_BLAST, ss);
    return m.log.filter((l) => l.name === 'stroke').length;
  };

  it('the SS layer adds two ring strokes and 8 streaks, gone by 260 ms', () => {
    expect(strokes(100, true) - strokes(100, false)).toBeGreaterThanOrEqual(10);
    expect(strokes(SS_RING_MS, true)).toBe(strokes(SS_RING_MS, false));
    expect(strokes(SS_RING_MS - 1, true)).toBeGreaterThan(strokes(SS_RING_MS - 1, false));
  });

  it('the SS rings race from 0.9r to 2.2r', () => {
    const outer = (age: number) => {
      const m = mockContext();
      drawBlast(m.ctx, 0, 0, 75, age, BASE_BLAST, true);
      const base = mockContext();
      drawBlast(base.ctx, 0, 0, 75, age, BASE_BLAST, false);
      const had = new Set(base.log.filter((l) => l.name === 'arc').map((l) => l.args[2] as number));
      return Math.max(...m.log.filter((l) => l.name === 'arc' && !had.has(l.args[2] as number)).map((l) => l.args[2] as number));
    };
    expect(outer(0)).toBeCloseTo(75 * SS_RING_FROM, 5);
    expect(outer(SS_RING_MS - 1)).toBeCloseTo(75 * SS_RING_TO, 0);
  });
});

describe('blast shapes', () => {
  const SHAPES: readonly BlastShape[] = ['fire', 'splat', 'leafy', 'heat', 'pop', 'soil'];
  const body = (shape: BlastShape, r: number, age: number) => {
    const m = mockContext();
    m.ctx.globalAlpha = 1;
    drawBlastBody(m.ctx, r, age, { ...BASE_BLAST, shape });
    return m;
  };

  it('every shape stays within the ring or core at every age', () => {
    for (const shape of SHAPES) {
      for (const r of [28, 40, 75]) {
        let drawn = 0;
        for (let age = 0; age <= 900; age += 10) {
          const { log } = body(shape, r, age);
          if (log.some((e) => e.name === 'fill')) drawn++;
          expect(reach(log), `${shape} r ${r} age ${age}`).toBeLessThanOrEqual(Math.max(ringRadius(r, age), coreRadius(r, age)) + 1e-6);
        }
        expect(drawn, `${shape} r ${r}`).toBeGreaterThan(30);
      }
    }
  });

  it('shapes are distinct', () => {
    const paths = SHAPES.map((shape) => JSON.stringify(body(shape, 40, 200).log.map((e) => [e.name, e.args])));
    expect(new Set(paths).size).toBe(SHAPES.length);
  });

  it('the soil mound reaches no deeper than 0.3rr below the centre line', () => {
    for (const rr of [10, 24.36, 40, 75]) {
      for (const n of [9, 10, 11, 12]) {
        const ink = Math.min(Math.max(1.5, rr * 0.05), rr * 0.1);
        // The ink, shade and base-tone passes, as the blast draws them.
        const passes = [
          (ctx: CanvasRenderingContext2D) => traceShape(ctx, 'soil', rr, ink, n),
          (ctx: CanvasRenderingContext2D) => traceShape(ctx, 'soil', rr, 0, n, ink),
          (ctx: CanvasRenderingContext2D) => traceShape(ctx, 'soil', rr, 0, n, ink, -0.16, -0.18, 0.8),
        ];
        for (const pass of passes) {
          const { ctx, log } = mockContext();
          pass(ctx);
          let down = -Infinity;
          for (const { name, args } of log) {
            const a = args as number[];
            if (name === 'arc') down = Math.max(down, a[1]! + a[2]!);
            else if (name === 'moveTo' || name === 'lineTo') down = Math.max(down, a[1]!);
          }
          expect(down, `rr ${rr} n ${n}`).toBeLessThanOrEqual(SOIL_DEPTH * rr + 1e-9);
          expect(down).toBeGreaterThan(0);
        }
      }
    }
  });

  it('drawBlastBody uses no transforms', () => {
    for (const shape of SHAPES) {
      for (let age = 0; age <= 900; age += 50) {
        const { calls } = body(shape, 40, age);
        for (const t of ['translate', 'rotate', 'scale', 'setTransform', 'transform']) expect(calls, `${shape} ${age}`).not.toContain(t);
      }
    }
  });

  it('the crate keeps the fire shape: drawBlast draws its body at the blast centre', () => {
    expect(BASE_BLAST.shape).toBe('fire');
    const whole = mockContext();
    whole.ctx.globalAlpha = 1;
    drawBlast(whole.ctx, 100, 50, 40, 150, BASE_BLAST);
    expect(whole.log.filter((e) => e.name === 'translate').map((e) => e.args)).toEqual([[100, 50]]);
    const fills = (log: typeof whole.log) => log.filter((e) => e.name === 'fill').map((e) => [e.fillStyle, e.alpha]);
    // No smoke at 150 ms: the shockwave is a stroke, so every fill is the body's.
    expect(fills(whole.log)).toEqual(fills(body('fire', 40, 150).log));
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

  it('WORDS has 2-4 words for every vehicle, all uppercase, none from the old list', () => {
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
    drawLettering(ctx, 'THWOMP!', 200, 100, 60, 48);
    expect(calls).toContain('fill');
    expect(calls).toContain('strokeText');
    expect(calls).toContain('fillText');
    expect(balanced(calls)).toBe(true);
  });
});
