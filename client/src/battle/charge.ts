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
