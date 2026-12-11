/**
 * Small pre-rendered particle sprites, cached by kind, colour and size (LRU, 128 entries).
 * Callers should spawn from a small fixed palette and a few sizes so the cache stays warm.
 */
import { OUTLINE } from '../palette';
import { TAU } from '../draw';
import type { ParticleKind } from './particles';

const MAX_SPRITES = 128;
/**
 * Sprites are rendered at this many canvas px per world unit and drawn scaled down by it, so
 * they stay crisp up to zoom × DPR = 3.
 */
export const SPRITE_SCALE = 3;
const cache = new Map<string, HTMLCanvasElement>();

let factory: (w: number, h: number) => HTMLCanvasElement = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

/** Replace the canvas factory (tests inject a canvas whose context is a mock). Clears the cache. */
export function setSpriteFactory(f: (w: number, h: number) => HTMLCanvasElement): void {
  factory = f;
  cache.clear();
}

/**
 * A sprite of about `size` world units across. Its bitmap is SPRITE_SCALE times that: draw it
 * centred at `width / SPRITE_SCALE` by `height / SPRITE_SCALE` world units.
 */
export function particleSprite(kind: ParticleKind, color: string, size: number): HTMLCanvasElement {
  const s = Math.max(2, Math.round(size));
  const key = `${kind}|${color}|${s}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key); // re-insert: most recently used goes last
    cache.set(key, hit);
    return hit;
  }
  const side = (s + 6) * SPRITE_SCALE;
  const canvas = factory(side, side);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.translate(side / 2, side / 2);
    ctx.scale(SPRITE_SCALE, SPRITE_SCALE);
    render(ctx, kind, color, s / 2);
  }
  cache.set(key, canvas);
  if (cache.size > MAX_SPRITES) cache.delete(cache.keys().next().value as string);
  return canvas;
}

/**
 * A soft round glow of about `size` world units across: `color` at the centre fading to clear.
 * Sizes snap to steps of 8 so the cache stays warm. Draw it scaled to the size you want.
 */
export function glowSprite(color: string, size: number): HTMLCanvasElement {
  const s = Math.max(8, Math.round(size / 8) * 8);
  const key = `glow|${color}|${s}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const side = s * SPRITE_SCALE;
  const canvas = factory(side, side);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const h = side / 2;
    const g = ctx.createRadialGradient(h, h, 0, h, h, h);
    g.addColorStop(0, color);
    g.addColorStop(1, clearOf(color));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, side, side);
  }
  cache.set(key, canvas);
  if (cache.size > MAX_SPRITES) cache.delete(cache.keys().next().value as string);
  return canvas;
}

/**
 * `color` at alpha 0, for the end of a fade: fading to transparent black would leave a dark
 * fringe, as canvas gradients interpolate unpremultiplied colour.
 */
export function clearOf(color: string): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color);
  if (!m) return 'rgba(255,255,255,0)';
  const hex = m[1]!.length === 3 ? m[1]!.replace(/./g, '$&$&') : m[1]!;
  const n = parseInt(hex, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},0)`;
}

function ink(ctx: CanvasRenderingContext2D, lw: number): void {
  ctx.lineWidth = lw;
  ctx.strokeStyle = OUTLINE;
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function render(ctx: CanvasRenderingContext2D, kind: ParticleKind, color: string, r: number): void {
  ctx.fillStyle = color;
  switch (kind) {
    case 'puff': {
      // soft, unoutlined: opaque centre fading to clear
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, color);
      g.addColorStop(0.55, color);
      g.addColorStop(1, clearOf(color));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
      break;
    }
    case 'spark': {
      // short bright streak along +x with a white-hot core
      ctx.lineCap = 'round';
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.5, r * 0.45);
      ctx.beginPath();
      ctx.moveTo(-r, 0);
      ctx.lineTo(r, 0);
      ctx.stroke();
      ctx.strokeStyle = '#fffbe8';
      ctx.lineWidth = Math.max(1, r * 0.18);
      ctx.beginPath();
      ctx.moveTo(-r * 0.6, 0);
      ctx.lineTo(r * 0.8, 0);
      ctx.stroke();
      break;
    }
    case 'chunk': {
      ctx.beginPath();
      ctx.moveTo(-r * 0.8, -r * 0.3);
      ctx.lineTo(-r * 0.1, -r * 0.85);
      ctx.lineTo(r * 0.85, -r * 0.2);
      ctx.lineTo(r * 0.5, r * 0.8);
      ctx.lineTo(-r * 0.6, r * 0.7);
      ctx.closePath();
      ctx.fill();
      ink(ctx, Math.max(1.5, r * 0.25));
      break;
    }
    case 'shard': {
      ctx.beginPath();
      ctx.moveTo(-r, r * 0.2);
      ctx.lineTo(r * 0.2, -r * 0.7);
      ctx.lineTo(r, r * 0.5);
      ctx.closePath();
      ctx.fill();
      ink(ctx, Math.max(1.5, r * 0.22));
      break;
    }
    case 'fibre': {
      ctx.lineCap = 'round';
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.5, r * 0.3);
      ctx.beginPath();
      ctx.moveTo(-r, 0);
      ctx.quadraticCurveTo(-r * 0.3, -r * 0.7, 0, 0);
      ctx.quadraticCurveTo(r * 0.3, r * 0.7, r, 0);
      ctx.stroke();
      break;
    }
    case 'droplet': {
      ctx.beginPath();
      ctx.moveTo(r, 0);
      ctx.quadraticCurveTo(0, -r * 0.8, -r, 0);
      ctx.quadraticCurveTo(0, r * 0.8, r, 0);
      ctx.fill();
      ink(ctx, Math.max(1, r * 0.2));
      break;
    }
    case 'tuft': {
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.ellipse(0, 0, r, r * 0.3, (i - 1) * 0.7, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'ember': {
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, '#fffbe8');
      g.addColorStop(0.4, color);
      g.addColorStop(1, clearOf(color));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
      break;
    }
    case 'bubble': {
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.85, 0, TAU);
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
      ink(ctx, Math.max(1, r * 0.18));
      break;
    }
  }
}
