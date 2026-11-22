/** Hold-to-charge power (spec 5.10): the bar fills at a constant rate and does not loop. */

/** Time from 0 to full power. */
export const CHARGE_MS = 2500;

/** Power 0–100 after holding for `heldMs`; it stays at 100 once full. */
export function powerAt(heldMs: number): number {
  return Math.min(100, (Math.max(0, heldMs) / CHARGE_MS) * 100);
}
