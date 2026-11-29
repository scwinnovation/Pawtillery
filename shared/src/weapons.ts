export const WEAPON_IDS = [
  'cannonball', 'twin-balls', 'mega-box',
  'yarn-ball', 'tangle-roll', 'giant-yarn',
  'fishbone', 'tuna-can', 'fish-rain',
  'red-dot', 'double-dot', 'zap',
  'hairball', 'mega-hairball', 'hairball-storm',
  'drill-bit', 'deep-drill', 'quake',
] as const;

export type WeaponId = (typeof WEAPON_IDS)[number];

export type WeaponBehavior =
  | { kind: 'explode' }
  | { kind: 'multi'; count: number; spreadDeg: number; intervalMs: number }
  | { kind: 'bounce'; bounces: number; explodeEachBounce: boolean }
  | { kind: 'roll'; distance: number }
  | { kind: 'split-apex'; count: number; spreadSpeed: number }
  | { kind: 'rain-apex'; count: number; spread: number }
  | { kind: 'drill'; length: number; passDamage: number }
  /** The shaft goes down from the impact at most shaftDepth units (less if it meets Hard). */
  | { kind: 'beam'; strikeDamage: number; halfWidth: number; shaftDepth: number };

export interface WeaponDef {
  id: WeaponId;
  name: string;
  damage: number;
  blastRadius: number;
  craterRadius: number;
  windFactor: number;
  gravityFactor: number;
  speedFactor: number;
  behavior: WeaponBehavior;
}

const explode = { kind: 'explode' } as const;

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  'cannonball': { id: 'cannonball', name: 'Cannonball', damage: 250, blastRadius: 40, craterRadius: 36, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: explode },
  'twin-balls': { id: 'twin-balls', name: 'Twin Balls', damage: 170, blastRadius: 36, craterRadius: 32, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'multi', count: 2, spreadDeg: 4, intervalMs: 0 } },
  'mega-box': { id: 'mega-box', name: 'Mega Box', damage: 550, blastRadius: 75, craterRadius: 75, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: explode },
  'yarn-ball': { id: 'yarn-ball', name: 'Yarn Ball', damage: 210, blastRadius: 40, craterRadius: 34, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'bounce', bounces: 2, explodeEachBounce: false } },
  'tangle-roll': { id: 'tangle-roll', name: 'Tangle Roll', damage: 280, blastRadius: 45, craterRadius: 40, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'roll', distance: 150 } },
  'giant-yarn': { id: 'giant-yarn', name: 'Giant Yarn', damage: 200, blastRadius: 45, craterRadius: 40, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'bounce', bounces: 2, explodeEachBounce: true } },
  'fishbone': { id: 'fishbone', name: 'Fishbone', damage: 300, blastRadius: 42, craterRadius: 38, windFactor: 1.3, gravityFactor: 1, speedFactor: 1, behavior: explode },
  'tuna-can': { id: 'tuna-can', name: 'Tuna Can', damage: 420, blastRadius: 55, craterRadius: 55, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: explode },
  'fish-rain': { id: 'fish-rain', name: 'Fish Rain', damage: 180, blastRadius: 38, craterRadius: 34, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'rain-apex', count: 5, spread: 200 } },
  'red-dot': { id: 'red-dot', name: 'Red Dot', damage: 180, blastRadius: 28, craterRadius: 18, windFactor: 0.2, gravityFactor: 0.35, speedFactor: 1, behavior: explode },
  'double-dot': { id: 'double-dot', name: 'Double Dot', damage: 150, blastRadius: 28, craterRadius: 18, windFactor: 0.2, gravityFactor: 0.35, speedFactor: 1, behavior: { kind: 'multi', count: 2, spreadDeg: 0, intervalMs: 300 } },
  'zap': { id: 'zap', name: 'Zap', damage: 0, blastRadius: 0, craterRadius: 14, windFactor: 0.2, gravityFactor: 0.35, speedFactor: 1, behavior: { kind: 'beam', strikeDamage: 450, halfWidth: 12, shaftDepth: 120 } },
  'hairball': { id: 'hairball', name: 'Hairball', damage: 110, blastRadius: 32, craterRadius: 28, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'split-apex', count: 3, spreadSpeed: 60 } },
  'mega-hairball': { id: 'mega-hairball', name: 'Mega Hairball', damage: 95, blastRadius: 32, craterRadius: 28, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'split-apex', count: 5, spreadSpeed: 90 } },
  'hairball-storm': { id: 'hairball-storm', name: 'Hairball Storm', damage: 90, blastRadius: 34, craterRadius: 30, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'split-apex', count: 8, spreadSpeed: 140 } },
  'drill-bit': { id: 'drill-bit', name: 'Drill Bit', damage: 230, blastRadius: 40, craterRadius: 36, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'drill', length: 60, passDamage: 0 } },
  'deep-drill': { id: 'deep-drill', name: 'Deep Drill', damage: 300, blastRadius: 45, craterRadius: 40, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'drill', length: 140, passDamage: 120 } },
  'quake': { id: 'quake', name: 'Quake', damage: 350, blastRadius: 70, craterRadius: 110, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: explode },
};
