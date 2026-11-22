/**
 * A recording stand-in for CanvasRenderingContext2D (jsdom has no canvas): every method call is
 * logged by name, property writes are kept, gradients are stubs. `compositeOps` lists every
 * globalCompositeOperation written; `drawImages` the arguments of each drawImage call.
 */
export function mockContext() {
  const calls: string[] = [];
  const compositeOps: string[] = [];
  const drawImages: unknown[][] = [];
  const props: Record<string | symbol, unknown> = { canvas: { width: 300, height: 150 } };
  const gradient = { addColorStop: () => {} };
  const ctx = new Proxy(props, {
    get(target, key) {
      if (key in target) return target[key];
      return (...args: unknown[]) => {
        calls.push(String(key));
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
  return { ctx, calls, compositeOps, drawImages };
}

class FakePath2D {
  constructor(public readonly d?: unknown) {}
}
for (const m of ['moveTo', 'lineTo', 'arc', 'ellipse', 'rect', 'closePath', 'bezierCurveTo', 'quadraticCurveTo', 'addPath', 'roundRect']) {
  (FakePath2D.prototype as unknown as Record<string, () => void>)[m] = () => {};
}

/** jsdom has no Path2D; the art kit builds its cached paths lazily, so a stub is enough. */
export function installFakePath2D(): void {
  (globalThis as { Path2D?: unknown }).Path2D ??= FakePath2D;
}
