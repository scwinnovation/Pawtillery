/** Hold-to-charge power (spec 5.10): the bar fills at a constant rate and does not loop. */

/** Time from 0 to full power. */
export const CHARGE_MS = 2500;

/** Power 0–100 after holding for `heldMs`; it stays at 100 once full. */
export function powerAt(heldMs: number): number {
  return Math.min(100, (Math.max(0, heldMs) / CHARGE_MS) * 100);
}

/** The sweat drop shows above this charge. */
export const SWEAT_FROM = 0.75;

const smooth = (c: number): number => {
  const x = c < 0 ? 0 : c > 1 ? 1 : c;
  return x * x * (3 - 2 * x);
};

/** The hull's crouch while charging: wider by 4% and lower by 5% at full charge, eased in. Fills `out`. */
export function chargeCrouch(charge: number, out: [number, number]): [number, number] {
  const e = smooth(charge);
  out[0] = 1 + 0.04 * e;
  out[1] = 1 - 0.05 * e;
  return out;
}

/** A released charge's telegraph (crouch, glow) eases out to 0 over this long (real ms). */
export const CHARGE_EASE_MS = 150;

/**
 * The charge a unit's telegraph shows: it follows a rising charge at once; when the charge drops
 * (a release, a cancel, a lower held power) it eases out from where it was down to it over
 * CHARGE_EASE_MS ((1 − p)²: fast, then gently), so the crouch blends into the firing squash rather
 * than snap. One per unit; allocation-free.
 */
export class ChargeEase {
  private value = 0;
  private from = 0;
  private at = Number.NaN;

  /** The charge to show at real time `nowMs` (ms) for the charge `target` (0–1). */
  update(target: number, nowMs: number): number {
    if (target >= this.value) {
      this.value = target;
      this.at = Number.NaN;
      return target;
    }
    if (Number.isNaN(this.at)) {
      this.from = this.value;
      this.at = nowMs;
    }
    const p = Math.min(1, Math.max(0, (nowMs - this.at) / CHARGE_EASE_MS));
    this.value = Math.max(target, this.from * (1 - p) * (1 - p));
    if (this.value === target) this.at = Number.NaN;
    return this.value;
  }
}

/** True on the frame the charge reaches full from below; it re-arms once the charge drops under 0.95. */
export class GlintGate {
  private armed = true;

  update(charge: number): boolean {
    if (charge < 0.95) this.armed = true;
    if (charge >= 1 && this.armed) {
      this.armed = false;
      return true;
    }
    return false;
  }
}
