import { describe, expect, it } from 'vitest';
import { MAX_PARTICLES, Particles, type ParticleSpec } from '../src/art/fx/particles';
import { SPRITE_SCALE, clearOf, particleSprite, setSpriteFactory } from '../src/art/fx/sprites';
import { easeOutBack, easeOutElastic, easeOutExpo, easeOutQuad } from '../src/art/fx/ease';
import { mockContext } from './mock-canvas';

function fakeCanvas(w: number, h: number): HTMLCanvasElement {
  return { width: w, height: h, getContext: () => mockContext().ctx } as unknown as HTMLCanvasElement;
}
setSpriteFactory(fakeCanvas);

const spec = (o: Partial<ParticleSpec> = {}): ParticleSpec => ({
  kind: 'puff', x: 0, y: 0, vx: 0, vy: 0, lifeMs: 1000, size: 10, color: '#fff', ...o,
});

describe('easing', () => {
  it('hits 0 and 1 at the ends', () => {
    for (const f of [easeOutQuad, easeOutExpo, easeOutElastic, easeOutBack]) {
      expect(f(0)).toBeCloseTo(0, 5);
      expect(f(1)).toBeCloseTo(1, 5);
    }
    expect(easeOutBack(0.8)).toBeGreaterThan(1);
  });
});

describe('Particles', () => {
  it('caps at 300 and drops the oldest', () => {
    const p = new Particles();
    for (let i = 0; i < 310; i++) p.spawn(spec({ color: `c${i}` }));
    expect(p.count).toBe(MAX_PARTICLES);
    expect(p.colors()).not.toContain('c9');
    expect(p.colors()).toContain('c10');
    expect(p.colors()).toContain('c309');
  });

  it('pool reuses slots', () => {
    const p = new Particles();
    p.spawn(spec({ lifeMs: 100 }));
    p.update(50);
    p.update(60);
    expect(p.count).toBe(0);
    const size = p.poolSize;
    p.spawn(spec());
    expect(p.poolSize).toBe(size);
  });

  it('gravity and one bounce', () => {
    const p = new Particles();
    p.spawn(spec({ y: 80, vy: 0, vx: 50, gravity: 1400, bounce: 0.5, lifeMs: 5000 }));
    const ground = () => 100;
    let bounced = false;
    for (let i = 0; i < 200; i++) {
      p.update(16, ground);
      const v = p.velocity(0);
      if (v.vy < 0) bounced = true;
    }
    expect(bounced).toBe(true);
    const v = p.velocity(0);
    expect(v.vx).toBe(0);
    expect(v.vy).toBe(0);
    expect(p.position(0).y).toBeCloseTo(100, 3);
  });

  it('expires after lifeMs', () => {
    const p = new Particles();
    p.spawn(spec({ lifeMs: 200 }));
    p.update(100);
    expect(p.count).toBe(1);
    p.update(101);
    expect(p.count).toBe(0);
  });

  it('huge dt is safe', () => {
    const p = new Particles();
    p.spawn(spec({ vx: 10, vy: 10, gravity: 1400, lifeMs: 100000 }));
    p.update(5000);
    expect(p.count).toBe(1);
    const pos = p.position(0);
    expect(Number.isFinite(pos.x) && Number.isFinite(pos.y)).toBe(true);
    p.update(Number.NaN);
    expect(Number.isFinite(p.position(0).x)).toBe(true);
  });

  it('additive is used only when allowed', () => {
    const p = new Particles();
    p.spawn(spec({ additive: true }));
    p.spawn(spec({}));
    const off = mockContext();
    p.draw(off.ctx, false);
    expect(off.compositeOps).not.toContain('lighter');
    expect(off.drawImages.length).toBe(2);
    const on = mockContext();
    on.ctx.globalCompositeOperation = 'source-over';
    on.ctx.globalAlpha = 0.7;
    p.draw(on.ctx, true);
    expect(on.compositeOps).toContain('lighter');
    expect(on.ctx.globalCompositeOperation).toBe('source-over');
    expect(on.ctx.globalAlpha).toBe(0.7);
  });
});

describe('sprites', () => {
  it('returns the same object for the same key', () => {
    expect(particleSprite('spark', '#ff0', 12)).toBe(particleSprite('spark', '#ff0', 12));
    expect(particleSprite('spark', '#ff0', 12)).not.toBe(particleSprite('spark', '#f00', 12));
  });

  it('are oversampled 3x and drawn back at their world size', () => {
    expect(SPRITE_SCALE).toBe(3);
    const img = particleSprite('chunk', '#abcdef', 10) as HTMLCanvasElement;
    expect(img.width).toBe((10 + 6) * 3);
    const p = new Particles();
    p.spawn(spec({ kind: 'chunk', color: '#abcdef', size: 10 }));
    const { ctx, drawImages } = mockContext();
    p.draw(ctx, false);
    expect(drawImages[0]!.slice(1)).toEqual([-8, -8, 16, 16]);
  });

  it('fades end in the same colour at alpha 0 (no dark fringe)', () => {
    expect(clearOf('#ff7a2e')).toBe('rgba(255,122,46,0)');
    expect(clearOf('#fff')).toBe('rgba(255,255,255,0)');
  });
});
