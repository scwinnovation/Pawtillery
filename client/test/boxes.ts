import type { Box } from '../src/battle/letter-layout';

/** Whether two screen boxes overlap (touching edges do not). */
export const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Whether `b` lies inside a `w` × `h` view less `gap` on every side (with float slack). */
export const insideView = (b: Box, w: number, h: number, gap: number): boolean =>
  b.x0 >= gap - 1e-6 && b.x1 <= w - gap + 1e-6 && b.y0 >= gap - 1e-6 && b.y1 <= h - gap + 1e-6;
