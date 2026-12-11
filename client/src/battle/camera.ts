/**
 * The battle camera. `x, y` is the world point at the centre of the screen and `zoom` the
 * screen px (CSS px) per world unit. All functions are pure and return a new camera.
 */
import type { Vec2 } from '@game/shared';

export interface Camera { x: number; y: number; zoom: number }

export const MIN_ZOOM = 0.35;
export const MAX_ZOOM = 1.5;
/** How far above the world top (y = 0) the view may go: high shots fly up there. */
export const SKY_MARGIN = 300;

const clampAxis = (v: number, half: number, lo: number, hi: number): number =>
  half * 2 >= hi - lo ? (lo + hi) / 2 : Math.min(hi - half, Math.max(lo + half, v));

/** Zoom into [MIN_ZOOM, MAX_ZOOM]; the view kept inside the world plus the sky margin (centred on an axis it overflows). */
export function clampCamera(cam: Camera, viewW: number, viewH: number, worldW: number, worldH: number): Camera {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, cam.zoom));
  return {
    x: clampAxis(cam.x, viewW / 2 / zoom, 0, worldW),
    y: clampAxis(cam.y, viewH / 2 / zoom, -SKY_MARGIN, worldH),
    zoom,
  };
}

/**
 * Eases the centre toward `target` (exponential smoothing, frame-rate independent): after
 * 1/stiffness seconds about 63% of the gap is closed. Zoom is unchanged.
 */
export function follow(cam: Camera, target: Vec2, dtSec: number, stiffness = 6): Camera {
  const k = 1 - Math.exp(-stiffness * Math.max(0, dtSec));
  return { x: cam.x + (target.x - cam.x) * k, y: cam.y + (target.y - cam.y) * k, zoom: cam.zoom };
}

export function worldToScreen(cam: Camera, viewW: number, viewH: number, p: Vec2): Vec2 {
  return { x: (p.x - cam.x) * cam.zoom + viewW / 2, y: (p.y - cam.y) * cam.zoom + viewH / 2 };
}

export function screenToWorld(cam: Camera, viewW: number, viewH: number, p: Vec2): Vec2 {
  return { x: (p.x - viewW / 2) / cam.zoom + cam.x, y: (p.y - viewH / 2) / cam.zoom + cam.y };
}

/** The zoom at which the whole world fits in the view (not clamped). */
export function fitWorldZoom(viewW: number, viewH: number, worldW: number, worldH: number): number {
  return Math.min(viewW / worldW, viewH / worldH);
}
