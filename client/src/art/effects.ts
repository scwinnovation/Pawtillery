/** The beam strike. World units; `progress` runs 0 → 1 over the effect's life. (Blasts live in `fx/blast`.) */
import { circle, clamp01, line, withAlpha } from './draw';

type Ctx = CanvasRenderingContext2D;

export function drawStrike(ctx: Ctx, x: number, fromY: number, toY: number, progress: number): void {
  const p = clamp01(progress);
  if (p >= 1) return;
  const w = 16 * Math.sqrt(1 - p) * (0.9 + 0.1 * Math.sin(p * 90));
  const top = Math.min(fromY, toY);
  const h = Math.abs(toY - fromY);
  ctx.save();
  ctx.translate(x, 0);
  const g = ctx.createLinearGradient(-w * 1.6, 0, w * 1.6, 0);
  g.addColorStop(0, 'rgba(255,40,70,0)');
  g.addColorStop(0.5, 'rgba(255,60,90,.55)');
  g.addColorStop(1, 'rgba(255,40,70,0)');
  ctx.fillStyle = g;
  ctx.fillRect(-w * 1.6, top, w * 3.2, h);
  ctx.fillStyle = '#ff2d48';
  ctx.fillRect(-w / 2, top, w, h);
  ctx.fillStyle = '#fff0f2';
  ctx.fillRect(-w / 6, top, w / 3, h);
  // A crackle running down the beam.
  ctx.beginPath();
  ctx.moveTo(0, top);
  for (let yy = top, i = 0; yy < top + h; yy += 18, i++) ctx.lineTo((i % 2 ? 1 : -1) * w * 0.9, yy + 9);
  ctx.lineJoin = 'round';
  withAlpha(ctx, 0.8, () => line(ctx, null, '#ffffff', 1.5));
  // Impact flash.
  const r = 28 * (1 - p) + 6;
  const fg = ctx.createRadialGradient(0, toY, 0, 0, toY, r);
  fg.addColorStop(0, 'rgba(255,255,255,1)');
  fg.addColorStop(0.4, 'rgba(255,90,110,.8)');
  fg.addColorStop(1, 'rgba(255,40,70,0)');
  circle(ctx, 0, toY, r, fg);
  ctx.restore();
}
