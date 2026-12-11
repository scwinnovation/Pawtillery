/** Pooled particle system: capped, allocation-free per frame, drawn from cached sprites. */
import { SPRITE_SCALE, particleSprite } from './sprites';

export type ParticleKind = 'puff' | 'spark' | 'chunk' | 'fibre' | 'droplet' | 'tuft' | 'ember' | 'bubble' | 'shard';

/** Velocities are world units per second, `gravity` units per second squared, `spin` radians per second. */
export interface ParticleSpec {
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  lifeMs: number;
  size: number;
  color: string;
  gravity?: number;
  spin?: number;
  drag?: number; // fraction of velocity lost per second
  bounce?: number; // restitution of the single bounce on groundY
  additive?: boolean;
  grow?: number; // extra scale reached at end of life (0.5 = 1.5x)
  fadeFrom?: number; // life fraction at which alpha starts falling (default 0.5)
  pulseHz?: number; // alpha flickers between 0.45 and 1 at this rate (embers)
}

export const MAX_PARTICLES = 300;
const MAX_STEP_MS = 50;
const MAX_STEPS = 4;

interface Slot {
  live: boolean;
  seq: number;
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  gravity: number;
  rot: number;
  spin: number;
  drag: number;
  bounce: number;
  bounced: boolean;
  rested: boolean;
  additive: boolean;
  grow: number;
  fadeFrom: number;
  pulseHz: number;
  color: string;
  scale: number;
  sprite: CanvasImageSource | null;
}

function newSlot(): Slot {
  return {
    live: false, seq: 0, kind: 'puff', x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 1, gravity: 0, rot: 0, spin: 0,
    drag: 0, bounce: 0, bounced: false, rested: false, additive: false, grow: 0, fadeFrom: 0.5, pulseHz: 0, color: '',
    scale: 1, sprite: null,
  };
}

export class Particles {
  private slots: Slot[] = [];
  private seq = 0;
  private live = 0;

  get count(): number {
    return this.live;
  }

  /** Slot objects ever created (never above MAX_PARTICLES). */
  get poolSize(): number {
    return this.slots.length;
  }

  spawn(s: ParticleSpec): void {
    const slot = this.acquire();
    slot.live = true;
    this.live++;
    slot.seq = ++this.seq;
    slot.kind = s.kind;
    slot.x = s.x;
    slot.y = s.y;
    slot.vx = s.vx;
    slot.vy = s.vy;
    slot.age = 0;
    slot.life = Math.max(1, s.lifeMs);
    slot.gravity = s.gravity ?? 0;
    slot.rot = 0;
    slot.spin = s.spin ?? 0;
    slot.drag = s.drag ?? 0;
    slot.bounce = s.bounce ?? 0;
    slot.bounced = false;
    slot.rested = false;
    slot.additive = s.additive ?? false;
    slot.grow = s.grow ?? 0;
    slot.fadeFrom = s.fadeFrom ?? 0.5;
    slot.pulseHz = s.pulseHz ?? 0;
    slot.color = s.color;
    slot.sprite = particleSprite(s.kind, s.color, s.size);
  }

  /** A free slot, a new one under the cap, or the oldest live one (dropped). */
  private acquire(): Slot {
    for (const c of this.slots) if (!c.live) return c;
    if (this.slots.length < MAX_PARTICLES) {
      const c = newSlot();
      this.slots.push(c);
      return c;
    }
    let oldest = this.slots[0]!;
    for (const c of this.slots) if (c.seq < oldest.seq) oldest = c;
    this.live--; // it was live; spawn re-counts it
    return oldest;
  }

  /**
   * Advances every live particle by `dtMs` (at most 200 ms per call). `groundY(x, y)` is the
   * surface at x below height y (null for none), for particles that bounce.
   */
  update(dtMs: number, groundY?: (x: number, y: number) => number | null): void {
    if (!(dtMs > 0)) return;
    let left = Math.min(dtMs, MAX_STEP_MS * MAX_STEPS);
    while (left > 0) {
      const step = Math.min(left, MAX_STEP_MS);
      left -= step;
      this.step(step, groundY);
    }
  }

  private step(ms: number, groundY?: (x: number, y: number) => number | null): void {
    const dt = ms / 1000;
    for (const p of this.slots) {
      if (!p.live) continue;
      p.age += ms;
      if (p.age >= p.life) {
        p.live = false;
        this.live--;
        continue;
      }
      if (p.rested) continue;
      p.vy += p.gravity * dt;
      if (p.drag > 0) {
        const k = Math.max(0, 1 - p.drag * dt);
        p.vx *= k;
        p.vy *= k;
      }
      const fromY = p.y;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
      if (groundY && p.bounce > 0 && p.vy > 0) {
        const g = groundY(p.x, fromY);
        if (g !== null && p.y >= g) {
          p.y = g;
          if (p.bounced) {
            p.vx = 0;
            p.vy = 0;
            p.spin = 0;
            p.rested = true;
          } else {
            p.bounced = true;
            p.vy *= -p.bounce;
          }
        }
      }
    }
  }

  draw(ctx: CanvasRenderingContext2D, allowAdditive: boolean): void {
    const prevOp = ctx.globalCompositeOperation;
    const prevAlpha = ctx.globalAlpha;
    let lighter = false;
    for (const p of this.slots) {
      if (!p.live || !p.sprite) continue;
      const t = p.age / p.life;
      const fade = t <= p.fadeFrom ? 1 : 1 - (t - p.fadeFrom) / (1 - p.fadeFrom || 1);
      const add = allowAdditive && p.additive;
      if (add !== lighter) {
        ctx.globalCompositeOperation = add ? 'lighter' : prevOp;
        lighter = add;
      }
      const pulse = p.pulseHz > 0 ? 0.725 + 0.275 * Math.sin((p.age / 1000) * p.pulseHz * Math.PI * 2) : 1;
      ctx.globalAlpha = prevAlpha * pulse * Math.max(0, Math.min(1, fade));
      const scale = 1 + p.grow * t;
      const rot = p.kind === 'spark' && p.spin === 0 && !p.rested ? Math.atan2(p.vy, p.vx) : p.rot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(rot);
      ctx.scale(scale, scale);
      const img = p.sprite as HTMLCanvasElement;
      const w = img.width / SPRITE_SCALE;
      const h = img.height / SPRITE_SCALE;
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
      ctx.restore();
    }
    ctx.globalCompositeOperation = prevOp;
    ctx.globalAlpha = prevAlpha;
  }

  clear(): void {
    for (const p of this.slots) p.live = false;
    this.live = 0;
  }

  /** @internal test helpers */
  colors(): string[] {
    return this.slots.filter((p) => p.live).map((p) => p.color);
  }
  /** @internal */
  kinds(): ParticleKind[] {
    return this.slots.filter((p) => p.live).map((p) => p.kind);
  }
  /** @internal */
  velocity(i: number): { vx: number; vy: number } {
    return this.slots[i]!;
  }
  /** @internal */
  position(i: number): { x: number; y: number } {
    return this.slots[i]!;
  }
}
