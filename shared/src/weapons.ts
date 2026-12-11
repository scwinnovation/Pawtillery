export const WEAPON_IDS = [
  'cabbage', 'twin-sprouts', 'mega-melon',
  'bouncy-pea', 'rolling-onion', 'giant-pea',
  'carrot-dart', 'pickle-jar', 'seed-rain',
  'hot-chili', 'double-chili', 'chili-beam',
  'popcorn', 'mega-popcorn', 'popcorn-storm',
  'radish-drill', 'deep-root', 'groundbreaker',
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
  'cabbage': { id: 'cabbage', name: 'Cabbage', damage: 250, blastRadius: 40, craterRadius: 36, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: explode },
  'twin-sprouts': { id: 'twin-sprouts', name: 'Twin Sprouts', damage: 170, blastRadius: 36, craterRadius: 32, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'multi', count: 2, spreadDeg: 4, intervalMs: 0 } },
  'mega-melon': { id: 'mega-melon', name: 'Mega Melon', damage: 550, blastRadius: 75, craterRadius: 75, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: explode },
  'bouncy-pea': { id: 'bouncy-pea', name: 'Bouncy Pea', damage: 210, blastRadius: 40, craterRadius: 34, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'bounce', bounces: 2, explodeEachBounce: false } },
  'rolling-onion': { id: 'rolling-onion', name: 'Rolling Onion', damage: 280, blastRadius: 45, craterRadius: 40, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'roll', distance: 150 } },
  'giant-pea': { id: 'giant-pea', name: 'Giant Pea', damage: 200, blastRadius: 45, craterRadius: 40, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'bounce', bounces: 2, explodeEachBounce: true } },
  'carrot-dart': { id: 'carrot-dart', name: 'Carrot Dart', damage: 300, blastRadius: 42, craterRadius: 38, windFactor: 1.3, gravityFactor: 1, speedFactor: 1, behavior: explode },
  'pickle-jar': { id: 'pickle-jar', name: 'Pickle Jar', damage: 420, blastRadius: 55, craterRadius: 55, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: explode },
  'seed-rain': { id: 'seed-rain', name: 'Seed Rain', damage: 180, blastRadius: 38, craterRadius: 34, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'rain-apex', count: 5, spread: 200 } },
  'hot-chili': { id: 'hot-chili', name: 'Hot Chili', damage: 180, blastRadius: 28, craterRadius: 18, windFactor: 0.2, gravityFactor: 0.35, speedFactor: 1, behavior: explode },
  'double-chili': { id: 'double-chili', name: 'Double Chili', damage: 150, blastRadius: 28, craterRadius: 18, windFactor: 0.2, gravityFactor: 0.35, speedFactor: 1, behavior: { kind: 'multi', count: 2, spreadDeg: 0, intervalMs: 300 } },
  'chili-beam': { id: 'chili-beam', name: 'Chili Beam', damage: 0, blastRadius: 0, craterRadius: 14, windFactor: 0.2, gravityFactor: 0.35, speedFactor: 1, behavior: { kind: 'beam', strikeDamage: 450, halfWidth: 12, shaftDepth: 120 } },
  'popcorn': { id: 'popcorn', name: 'Popcorn', damage: 110, blastRadius: 32, craterRadius: 28, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'split-apex', count: 3, spreadSpeed: 60 } },
  'mega-popcorn': { id: 'mega-popcorn', name: 'Mega Popcorn', damage: 95, blastRadius: 32, craterRadius: 28, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'split-apex', count: 5, spreadSpeed: 90 } },
  'popcorn-storm': { id: 'popcorn-storm', name: 'Popcorn Storm', damage: 90, blastRadius: 34, craterRadius: 30, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'split-apex', count: 8, spreadSpeed: 140 } },
  'radish-drill': { id: 'radish-drill', name: 'Radish Drill', damage: 230, blastRadius: 40, craterRadius: 36, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'drill', length: 60, passDamage: 0 } },
  'deep-root': { id: 'deep-root', name: 'Deep Root', damage: 300, blastRadius: 45, craterRadius: 40, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: { kind: 'drill', length: 140, passDamage: 120 } },
  'groundbreaker': { id: 'groundbreaker', name: 'Groundbreaker', damage: 350, blastRadius: 70, craterRadius: 110, windFactor: 1, gravityFactor: 1, speedFactor: 1, behavior: explode },
};
