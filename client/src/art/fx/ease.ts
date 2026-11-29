/** Easing curves: each maps progress p in [0,1] to an eased value (0 at 0, 1 at 1). */
export const easeOutQuad = (p: number): number => 1 - (1 - p) * (1 - p);

export const easeOutExpo = (p: number): number => (p >= 1 ? 1 : 1 - Math.pow(2, -10 * p));

export const easeOutElastic = (p: number): number => {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  return Math.pow(2, -10 * p) * Math.sin(((p * 10 - 0.75) * (2 * Math.PI)) / 3) + 1;
};

/** Overshoots past 1 before settling; `s` is the overshoot amount. */
export function easeOutBack(p: number, s = 1.7): number {
  const q = p - 1;
  return 1 + (s + 1) * q * q * q + s * q * q;
}
