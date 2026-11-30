/**
 * A recording stand-in for CanvasRenderingContext2D (jsdom has no canvas): every method call is
 * logged by name, property writes are kept, gradients are stubs. `compositeOps` lists every
 * globalCompositeOperation written; `drawImages` the arguments of each drawImage call; `log` every
 * call with its arguments and the alpha, stroke and fill styles and line width at the time.
 */
export function mockContext() {
  const calls: string[] = [];
  const compositeOps: string[] = [];
  const drawImages: unknown[][] = [];
  const log: { name: string; args: unknown[]; alpha: unknown; strokeStyle: unknown; fillStyle: unknown; lineWidth: unknown }[] = [];
  const props: Record<string | symbol, unknown> = { canvas: { width: 300, height: 150 } };
  const gradient = { addColorStop: () => {} };
  const ctx = new Proxy(props, {
    get(target, key) {
      if (key in target) return target[key];
      return (...args: unknown[]) => {
        calls.push(String(key));
        log.push({ name: String(key), args, alpha: target.globalAlpha, strokeStyle: target.strokeStyle, fillStyle: target.fillStyle, lineWidth: target.lineWidth });
        if (key === 'drawImage') drawImages.push(args);
        if (key === 'measureText') return { width: String(args[0] ?? '').length * 6 };
        if (key === 'getTransform') return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
        return gradient;
      };
    },
    set(target, key, value) {
      if (key === 'globalCompositeOperation') compositeOps.push(String(value));
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, compositeOps, drawImages, log };
}

/** A Path2D stand-in that keeps its SVG path data (`''` for `new Path2D()`), so tests can see what was drawn. */
export class FakePath2D {
  readonly d: string;
  constructor(d: unknown = '') {
    this.d = typeof d === 'string' ? d : '';
  }
}
for (const m of ['moveTo', 'lineTo', 'arc', 'ellipse', 'rect', 'closePath', 'bezierCurveTo', 'quadraticCurveTo', 'addPath', 'roundRect']) {
  (FakePath2D.prototype as unknown as Record<string, () => void>)[m] = () => {};
}

/** jsdom has no Path2D; the art kit builds its cached paths lazily, so a stub is enough. */
export function installFakePath2D(): void {
  (globalThis as { Path2D?: unknown }).Path2D ??= FakePath2D;
}
