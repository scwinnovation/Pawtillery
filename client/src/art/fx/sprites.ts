/** Small pre-rendered particle sprites, cached by kind, colour and size (LRU, 128 entries). */
import { OUTLINE } from '../palette';
import { TAU } from '../draw';
import type { ParticleKind } from './particles';

const MAX_SPRITES = 128;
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

/** A sprite of about `size` world units across; draw it centred, scaled by 1. */
export function particleSprite(kind: ParticleKind, color: string, size: number): CanvasImageSource {
  const s = Math.max(2, Math.round(size));
  const key = `${kind}|${color}|${s}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key); // re-insert: most recently used goes last
    cache.set(key, hit);
    return hit;
  }
  const side = s + 6;
  const canvas = factory(side, side);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.translate(side / 2, side / 2);
    render(ctx, kind, color, s / 2);
  }
  cache.set(key, canvas);
  if (cache.size > MAX_SPRITES) cache.delete(cache.keys().next().value as string);
  return canvas;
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
      g.addColorStop(1, 'rgba(0,0,0,0)');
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
      g.addColorStop(1, 'rgba(0,0,0,0)');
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
