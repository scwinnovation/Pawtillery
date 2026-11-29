/** Keys written by the old (cat) build. */
export const LEGACY_PREFIX = 'pawtillery.';

/** Removes every old-build localStorage key. Returns how many were removed; never throws. */
export function clearLegacyStorage(storage?: Storage): number {
  try {
    const s = storage ?? localStorage;
    const old: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k?.startsWith(LEGACY_PREFIX)) old.push(k);
    }
    let n = 0;
    for (const k of old) {
      s.removeItem(k);
      n++;
    }
    return n;
  } catch {
    return 0;
  }
}
