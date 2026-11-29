import { read, write } from '../net';

export type MotionLevel = 'full' | 'reduced' | 'off';

export const MOTION_KEY = 'pawtillery.motion';

/** How the look of an impact is scaled by the motion setting. Never touches timing. */
export interface MotionLook {
  shake: number;
  roll: boolean;
  flash: number;
  slowLook: boolean;
  pushIn: boolean;
  cutInSlide: boolean;
}

export const MOTION: Record<MotionLevel, MotionLook> = {
  full: { shake: 1, roll: true, flash: 1, slowLook: true, pushIn: true, cutInSlide: true },
  reduced: { shake: 0.25, roll: false, flash: 0.5, slowLook: false, pushIn: true, cutInSlide: true },
  off: { shake: 0, roll: false, flash: 0, slowLook: false, pushIn: false, cutInSlide: false },
};

const LEVELS: readonly MotionLevel[] = ['full', 'reduced', 'off'];

function systemPrefersReduced(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function loadMotion(
  readKey: (k: string) => string | null = read,
  prefersReduced: () => boolean = systemPrefersReduced,
): MotionLevel {
  let stored: string | null = null;
  try {
    stored = readKey(MOTION_KEY);
  } catch {
    // Unreadable storage: use the default.
  }
  if (stored !== null && (LEVELS as readonly string[]).includes(stored)) return stored as MotionLevel;
  let reduced = false;
  try {
    reduced = prefersReduced();
  } catch {
    // No preference available.
  }
  return reduced ? 'reduced' : 'full';
}

export function saveMotion(level: MotionLevel, writeKey: (k: string, v: string) => void = write): void {
  writeKey(MOTION_KEY, level);
}

export function nextMotion(l: MotionLevel): MotionLevel {
  return LEVELS[(LEVELS.indexOf(l) + 1) % LEVELS.length]!;
}

/** The one phone test: the scene's viewport is under 500 CSS px on its short side. */
export function isPhoneView(w: number, h: number): boolean {
  return Math.min(w, h) < 500;
}
