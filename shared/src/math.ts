export interface Vec2 { x: number; y: number }

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function degToRad(d: number): number {
  return (d * Math.PI) / 180;
}
