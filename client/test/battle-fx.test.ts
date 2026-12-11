import { describe, expect, it, vi } from 'vitest';
import { setSpriteFactory } from '../src/art/fx/sprites';
import { MAX_PARTICLES } from '../src/art/fx/particles';
import { BattleFx, numberStyle } from '../src/battle/fx';
import type { Impact } from '../src/battle/impact-plan';
import { MOTION, type MotionLevel } from '../src/battle/motion';
import { OUTLINE } from '../src/art/palette';
import { mockContext } from './mock-canvas';

function fakeCanvas(w: number, h: number): HTMLCanvasElement {
  return { width: w, height: h, getContext: () => mockContext().ctx } as unknown as HTMLCanvasElement;
}
setSpriteFactory(fakeCanvas);

const imp = (o: Partial<Impact> = {}): Impact => ({
  t: 0, kind: 'explosion', x: 500, y: 400, radius: 40, weapon: 'cabbage', vehicle: 'crate-tank', slot: 's1', direct: false, index: 0,
  run: 0, ssLayer: false, headline: false,
  ...o,
});
const ss = (o: Partial<Impact> = {}): Impact => imp({ weapon: 'mega-melon', slot: 'ss', radius: 75, headline: true, ...o });

function make(level: MotionLevel = 'full', phone = false) {
  const fx = new BattleFx({ motion: () => MOTION[level], phone: () => phone, terrainColors: ['#b88a5a', '#8a5f38', '#6fbf4a'], rand: () => 0 });
  return fx;
}

describe('BattleFx', () => {
  it('ss impact adds 0.8 trauma, screen flash and lettering', () => {
    const fx = make();
    fx.impact(ss(), 0);
    expect(fx.trauma.value).toBeCloseTo(0.8, 5);
    expect(fx.flashAlpha).toBeCloseTo(0.18, 5);
    expect(fx.lettering).toBe('THWOMP!');
    expect(fx.particles.count).toBeGreaterThan(0);
  });

  it('s1 non-direct has no lettering or screen flash', () => {
    const fx = make();
    fx.impact(imp(), 0);
    expect(fx.trauma.value).toBeCloseTo(0.3, 5);
    expect(fx.flashAlpha).toBe(0);
    expect(fx.lettering).toBeNull();
  });

  it('direct s1 adds 0.55 trauma and lettering', () => {
    const fx = make();
    fx.impact(imp({ direct: true, headline: true }), 0);
    expect(fx.trauma.value).toBeCloseTo(0.55, 5);
    expect(fx.lettering).toBe('THWOMP!');
    expect(fx.flashAlpha).toBeGreaterThan(0);
  });

  it('second lettering replaces the first', () => {
    const fx = make();
    fx.impact(imp({ direct: true }), 0);
    fx.update(50, 50, () => null);
    fx.impact(imp({ direct: true, weapon: 'bouncy-pea', vehicle: 'pod-launcher', x: 900 }), 50);
    expect(fx.lettering).toBe('BOING!');
  });

  it('lettering is gone once it has held and faded', () => {
    const fx = make();
    fx.impact(ss(), 0);
    fx.update(400, 400, () => null);
    expect(fx.lettering).toBe('THWOMP!');
    fx.update(700, 300, () => null);
    expect(fx.lettering).toBeNull();
  });

  it('trauma caps at 1 over 8 impacts', () => {
    const fx = make();
    for (let i = 0; i < 8; i++) fx.impact(imp({ index: i, x: 300 + i * 40 }), i * 20);
    expect(fx.trauma.value).toBe(1);
  });

  it('particles never exceed 300 over a popcorn-storm impact list', () => {
    const fx = make();
    const rand = vi.fn(Math.random);
    const storm = new BattleFx({ motion: () => MOTION.full, phone: () => false, terrainColors: ['#b88a5a'], rand });
    for (const f of [fx, storm]) {
      for (let i = 0; i < 8; i++) {
        f.impact(imp({ weapon: 'popcorn-storm', vehicle: 'popcorn-mortar', slot: 'ss', radius: 34, index: i, x: 200 + i * 30, t: i * 40 }), i * 40);
        f.update(i * 40 + 20, 20, () => 420);
        expect(f.particles.count).toBeLessThanOrEqual(MAX_PARTICLES);
      }
      expect(f.particles.poolSize).toBeLessThanOrEqual(MAX_PARTICLES);
    }
  });

  it('motion off zeroes the screen flash', () => {
    const fx = make('off');
    fx.impact(ss(), 0);
    expect(fx.flashAlpha).toBe(0);
    const { ctx, compositeOps } = mockContext();
    fx.drawScreen(ctx, 800, 600, { x: 500, y: 400, zoom: 1 }, 0);
    expect(compositeOps).not.toContain('lighter');
    const reduced = make('reduced');
    reduced.impact(ss(), 0);
    expect(reduced.flashAlpha).toBeCloseTo(0.18 * MOTION.reduced.flash, 5);
  });

  it('impact calls onScorch with the crater radius', () => {
    const fx = make();
    const scorch = vi.fn();
    fx.onScorch = scorch;
    fx.impact(imp({ x: 321, y: 456 }), 0);
    expect(scorch).toHaveBeenCalledWith(321, 456, 36); // cabbage: crater 36, blast 40
    scorch.mockClear();
    fx.impact(imp({ kind: 'strike', weapon: 'chili-beam', vehicle: 'chili-blaster', slot: 'ss', radius: 0 }), 0);
    expect(scorch).not.toHaveBeenCalled(); // a strike digs a column, not a crater
  });

  it('a silent impact only scorches: no particles, lettering, flash or trauma', () => {
    const fx = make();
    const scorch = vi.fn();
    fx.onScorch = scorch;
    fx.impact(ss({ direct: true }), 0, true);
    expect(scorch).toHaveBeenCalledTimes(1);
    expect(fx.particles.count).toBe(0);
    expect(fx.lettering).toBeNull();
    expect(fx.flashAlpha).toBe(0);
    expect(fx.trauma.value).toBe(0);
  });

  it('number sizes', () => {
    expect(numberStyle(120, 'damage')).toEqual({ px: 38, tag: null, color: '#ff5a64' });
    expect(numberStyle(299, 'direct')).toEqual({ px: 38, tag: null, color: '#ffcf3a' });
    expect(numberStyle(300, 'direct')).toEqual({ px: 48, tag: 'DIRECT!', color: '#ffcf3a' });
    expect(numberStyle(300, 'damage').px).toBe(38);
    expect(numberStyle(50, 'heal')).toEqual({ px: 38, tag: null, color: '#6ee36e' });
  });

  it('clearTransient drops the screen flash and the lettering; world particles may finish', () => {
    const fx = make();
    fx.impact(ss(), 0);
    const live = fx.particles.count;
    fx.clearTransient();
    expect(fx.flashAlpha).toBe(0);
    expect(fx.lettering).toBeNull();
    expect(fx.particles.count).toBe(live);
  });

  it('only an impact flagged ssLayer draws the layer', () => {
    const view = { left: 0, top: 0, right: 2000, bottom: 800 };
    const strokes = (flag: boolean) => {
      const fx = make();
      fx.update(1000, 16, () => null);
      fx.impact(ss({ ssLayer: flag }), 1000);
      fx.update(1000, 100, () => null);
      const m = mockContext();
      fx.drawWorld(m.ctx, view, true);
      return m.log.filter((l) => l.name === 'stroke').length;
    };
    expect(strokes(true) - strokes(false)).toBeGreaterThanOrEqual(10);
    // Two SS impacts in one run: only the first (flagged) carries the extra strokes.
    const fx = make();
    fx.update(1000, 16, () => null);
    fx.impact(ss({ ssLayer: true, x: 500 }), 1000);
    fx.impact(ss({ ssLayer: false, x: 1500 }), 1000);
    fx.update(1000, 100, () => null);
    const m = mockContext();
    fx.drawWorld(m.ctx, view, true);
    expect(m.log.filter((l) => l.name === 'stroke').length - strokes(false) * 2).toBeGreaterThanOrEqual(10);
    // The extra rings (arcs at 0.9r of the 75 blast, the world clock held at age 0) sit inside the first impact's translate only.
    let tx = NaN;
    const ringX = new Set<number>();
    for (const l of m.log) {
      if (l.name === 'translate') tx = l.args[0] as number;
      else if (l.name === 'arc' && Math.abs((l.args[2] as number) - 75 * 0.9) < 1e-6) ringX.add(tx);
    }
    expect([...ringX]).toEqual([500]);
  });

  const VIEW = { left: 0, top: 0, right: 1000, bottom: 800 };
  const glowDraws = (fx: BattleFx) => {
    const m = mockContext();
    fx.drawUnderlay(m.ctx, VIEW);
    return m.drawImages.length;
  };

  it('only a headline impact flashes the screen', () => {
    const fx = make();
    fx.impact(ss(), 0);
    expect(fx.flashAlpha).toBeCloseTo(0.18, 5);
    fx.update(60, 60, () => null);
    const decayed = fx.flashAlpha;
    expect(decayed).toBeLessThan(0.18);
    fx.impact(ss({ headline: false, x: 600 }), 60); // the run's second SS impact
    expect(fx.flashAlpha).toBeCloseTo(decayed, 5);
    fx.update(200, 140, () => null);
    fx.impact(ss({ run: 1 }), 200); // the next run's headline
    expect(fx.flashAlpha).toBeCloseTo(0.18, 5);
  });

  it('the glow ages on the real clock, not through a hit-stop', () => {
    const fx = make();
    fx.update(1000, 16, () => null);
    fx.impact(imp(), 1000);
    expect(glowDraws(fx)).toBe(1);
    fx.update(1000, 60, () => null); // the world frozen, real +60
    expect(glowDraws(fx)).toBe(1);
    fx.update(1000, 40, () => null); // real +100
    expect(glowDraws(fx)).toBe(0);
  });

  it('a silent impact adds no glow', () => {
    const fx = make();
    fx.impact(ss(), 0, true);
    expect(glowDraws(fx)).toBe(0);
  });

  it('motion off draws no glow', () => {
    const fx = make('off');
    fx.impact(ss(), 0);
    expect(glowDraws(fx)).toBe(0);
  });

  it('drawWorld no longer draws a white disc', () => {
    for (const hit of [imp(), ss({ direct: true })]) {
      const fx = make();
      fx.update(1000, 16, () => null);
      fx.impact(hit, 1000);
      const m = mockContext();
      fx.drawWorld(m.ctx, VIEW, true);
      expect(m.log.some((l) => l.name === 'fill' && l.fillStyle === '#ffffff' && l.strokeStyle === OUTLINE && l.lineWidth === 3)).toBe(false);
      expect(m.log.some((l) => l.name === 'arc' && l.args[2] === hit.radius * 1.1)).toBe(false);
    }
  });

  it('once the shot ends, live decals fade out over 250 ms (no jump) and pending timers never fire', () => {
    const view = { left: 0, top: 0, right: 1000, bottom: 800 };
    const fx = make();
    fx.update(0, 16, () => 420);
    fx.decal('crack', 500, 420, 40, 2000);
    fx.decal('molten', 600, 380, 40, 2000, 12);
    let fired = 0;
    fx.later(300, () => fired++, true); // a follow-on (an aftershock)
    fx.later(200, () => fired++);
    // The strongest alpha any decal is drawn with.
    const alpha = () => {
      const m = mockContext();
      m.ctx.globalAlpha = 1; // as a real context starts
      fx.drawWorld(m.ctx, view, true);
      return Math.max(0, ...m.log.filter((l) => l.name === 'fill' || l.name === 'stroke').map((l) => Number(l.alpha ?? 1)));
    };
    fx.update(100, 100, () => 420);
    const before = alpha();
    expect(before).toBeGreaterThan(0);
    fx.shotEnded();
    expect(fx.pendingLater).toBe(0);
    expect(alpha()).toBeCloseTo(before, 5); // fades from where it was, not cut
    fx.update(225, 125, () => 420);
    expect(alpha()).toBeGreaterThan(0);
    expect(alpha()).toBeLessThan(before * 0.6);
    fx.update(350, 125, () => 420); // 250 ms after the end
    expect(alpha()).toBe(0);
    expect(fx.liveDecals()).toEqual([]);
    fx.update(1000, 650, () => 420);
    expect(fired).toBe(0);
  });

  it('draws the world and the screen layers with balanced canvas state', () => {
    const fx = make();
    fx.impact(ss({ direct: true }), 0);
    fx.dust(400, 420, 0);
    fx.strike(600, 100, 300, 0);
    fx.number(500, 400, 320, 'direct', 0);
    fx.update(30, 30, () => 420);
    const world = mockContext();
    fx.drawWorld(world.ctx, { left: 0, top: 0, right: 1000, bottom: 800 }, true);
    expect(world.drawImages.length).toBeGreaterThan(0);
    const screen = mockContext();
    fx.drawScreen(screen.ctx, 800, 600, { x: 500, y: 400, zoom: 1 }, 30);
    for (const { calls } of [world, screen]) {
      expect(calls.filter((c) => c === 'save').length).toBe(calls.filter((c) => c === 'restore').length);
    }
    expect(screen.calls).toContain('fillText');
  });
});
