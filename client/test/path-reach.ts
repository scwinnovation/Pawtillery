import type { mockContext } from './mock-canvas';

type Log = ReturnType<typeof mockContext>['log'];

/**
 * How far from the origin a recorded path reaches: the furthest `moveTo`/`lineTo` point, curve
 * control or end point, `arc` (centre distance + radius) or `ellipse` (centre distance + the larger
 * radius). Paint calls and anything else are ignored, so it is the raw path's reach: it holds only
 * for paths drawn with no transform. It throws on any path-building call it cannot measure
 * (`rect`, `roundRect`, `arcTo`, an `ellipse` with a rotation), so a new shape can't slip past.
 */
export function reach(log: Log): number {
  let max = 0;
  const at = (x: unknown, y: unknown, pad = 0) => {
    max = Math.max(max, Math.hypot(x as number, y as number) + pad);
  };
  for (const { name, args } of log) {
    const a = args as number[];
    switch (name) {
      case 'moveTo':
      case 'lineTo':
        at(a[0], a[1]);
        break;
      case 'quadraticCurveTo':
        at(a[0], a[1]);
        at(a[2], a[3]);
        break;
      case 'bezierCurveTo':
        at(a[0], a[1]);
        at(a[2], a[3]);
        at(a[4], a[5]);
        break;
      case 'arc':
        at(a[0], a[1], a[2]);
        break;
      case 'ellipse':
        if (a[4] !== 0) throw new Error('reach: a rotated ellipse is not measured');
        at(a[0], a[1], Math.max(a[2]!, a[3]!));
        break;
      case 'rect':
      case 'roundRect':
      case 'arcTo':
        throw new Error(`reach: ${name} is not measured`);
    }
  }
  return max;
}
