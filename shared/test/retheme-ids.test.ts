// The kitchen-and-garden re-theme (spec §4.2) changes only ids and names. OLD below is the data as it
// was before the rename, hard-coded so the tests prove every gameplay number survived it.
import { expect, test } from 'vitest';
import {
  ITEMS, ITEM_IDS, RANK_TIERS, VEHICLES, VEHICLE_IDS, WEAPONS, WEAPON_IDS, weaponInfo,
} from '../src/index';

const explode = { kind: 'explode' };

const OLD = {
  weapons: {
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
  },
  vehicles: {
    'box-tank': {
      id: 'box-tank', name: 'Box Tank', hp: 1000, angleMin: 10, angleMax: 80, maxSpeed: 900,
      walkSpeed: 60, hitbox: { w: 60, h: 50 },
      shots: { s1: 'cannonball', s2: 'twin-balls', ss: 'mega-box' },
      delay: { s1: 700, s2: 850, ss: 1100 },
    },
    'yarn-launcher': {
      id: 'yarn-launcher', name: 'Yarn Launcher', hp: 950, angleMin: 15, angleMax: 75, maxSpeed: 880,
      walkSpeed: 60, hitbox: { w: 60, h: 50 },
      shots: { s1: 'yarn-ball', s2: 'tangle-roll', ss: 'giant-yarn' },
      delay: { s1: 700, s2: 850, ss: 1150 },
    },
    'fishbone-catapult': {
      id: 'fishbone-catapult', name: 'Fishbone Catapult', hp: 1050, angleMin: 30, angleMax: 89, maxSpeed: 920,
      walkSpeed: 60, hitbox: { w: 60, h: 50 },
      shots: { s1: 'fishbone', s2: 'tuna-can', ss: 'fish-rain' },
      delay: { s1: 850, s2: 1050, ss: 1300 },
    },
    'laser-pointer': {
      id: 'laser-pointer', name: 'Laser Pointer', hp: 900, angleMin: 0, angleMax: 60, maxSpeed: 1100,
      walkSpeed: 60, hitbox: { w: 60, h: 50 },
      shots: { s1: 'red-dot', s2: 'double-dot', ss: 'zap' },
      delay: { s1: 650, s2: 800, ss: 1100 },
    },
    'hairball-mortar': {
      id: 'hairball-mortar', name: 'Hairball Mortar', hp: 1000, angleMin: 25, angleMax: 85, maxSpeed: 900,
      walkSpeed: 60, hitbox: { w: 60, h: 50 },
      shots: { s1: 'hairball', s2: 'mega-hairball', ss: 'hairball-storm' },
      delay: { s1: 700, s2: 900, ss: 1150 },
    },
    'scratch-drill': {
      id: 'scratch-drill', name: 'Scratch Drill', hp: 1000, angleMin: 10, angleMax: 80, maxSpeed: 900,
      walkSpeed: 60, hitbox: { w: 60, h: 50 },
      shots: { s1: 'drill-bit', s2: 'deep-drill', ss: 'quake' },
      delay: { s1: 700, s2: 900, ss: 1200 },
    },
  },
  items: {
    'double-shot': { id: 'double-shot', name: 'Double Shot', slots: 2, delay: 300 },
    'teleport': { id: 'teleport', name: 'Teleport', slots: 2, delay: 200 },
    'catnip-heal': { id: 'catnip-heal', name: 'Catnip Heal', slots: 1, delay: 100 },
    'team-heal': { id: 'team-heal', name: 'Team Heal', slots: 2, delay: 200 },
    'power-claw': { id: 'power-claw', name: 'Power Claw', slots: 1, delay: 100 },
  },
} as const;

/** Spec §4.2: old id → [new id, new name]. */
const WEAPON_MAP: Record<keyof typeof OLD.weapons, [string, string]> = {
  'cannonball': ['cabbage', 'Cabbage'],
  'twin-balls': ['twin-sprouts', 'Twin Sprouts'],
  'mega-box': ['mega-melon', 'Mega Melon'],
  'yarn-ball': ['bouncy-pea', 'Bouncy Pea'],
  'tangle-roll': ['rolling-onion', 'Rolling Onion'],
  'giant-yarn': ['giant-pea', 'Giant Pea'],
  'fishbone': ['carrot-dart', 'Carrot Dart'],
  'tuna-can': ['pickle-jar', 'Pickle Jar'],
  'fish-rain': ['seed-rain', 'Seed Rain'],
  'red-dot': ['hot-chili', 'Hot Chili'],
  'double-dot': ['double-chili', 'Double Chili'],
  'zap': ['chili-beam', 'Chili Beam'],
  'hairball': ['popcorn', 'Popcorn'],
  'mega-hairball': ['mega-popcorn', 'Mega Popcorn'],
  'hairball-storm': ['popcorn-storm', 'Popcorn Storm'],
  'drill-bit': ['radish-drill', 'Radish Drill'],
  'deep-drill': ['deep-root', 'Deep Root'],
  'quake': ['groundbreaker', 'Groundbreaker'],
};

const VEHICLE_MAP: Record<keyof typeof OLD.vehicles, [string, string]> = {
  'box-tank': ['crate-tank', 'Crate Tank'],
  'yarn-launcher': ['pod-launcher', 'Pod Launcher'],
  'fishbone-catapult': ['salad-slinger', 'Salad Slinger'],
  'laser-pointer': ['chili-blaster', 'Chili Blaster'],
  'hairball-mortar': ['popcorn-mortar', 'Popcorn Mortar'],
  'scratch-drill': ['root-drill', 'Root Drill'],
};

const ITEM_MAP: Record<keyof typeof OLD.items, [string, string]> = {
  'double-shot': ['double-shot', 'Double Shot'],
  'teleport': ['teleport', 'Teleport'],
  'catnip-heal': ['herb-heal', 'Herb Heal'],
  'team-heal': ['team-heal', 'Team Heal'],
  'power-claw': ['power-spice', 'Power Spice'],
};

const RANK_NAMES: [string, string][] = [
  ['seed', 'Seed'], ['sprout', 'Sprout'], ['seedling', 'Seedling'], ['sapling', 'Sapling'],
  ['bloom', 'Bloom'], ['harvest', 'Harvest'], ['prize-pumpkin', 'Prize Pumpkin'], ['golden-harvest', 'Golden Harvest'],
];

const newWeaponId = (old: string): string => WEAPON_MAP[old as keyof typeof WEAPON_MAP][0];

test('weapon numbers are unchanged', () => {
  expect([...WEAPON_IDS]).toEqual(Object.values(WEAPON_MAP).map(([id]) => id));
  for (const [oldId, [id, name]] of Object.entries(WEAPON_MAP)) {
    const old = OLD.weapons[oldId as keyof typeof OLD.weapons];
    expect(WEAPONS[id as keyof typeof WEAPONS]).toEqual({ ...old, id, name });
  }
});

test('vehicle numbers are unchanged', () => {
  expect([...VEHICLE_IDS]).toEqual(Object.values(VEHICLE_MAP).map(([id]) => id));
  for (const [oldId, [id, name]] of Object.entries(VEHICLE_MAP)) {
    const old = OLD.vehicles[oldId as keyof typeof OLD.vehicles];
    const shots = { s1: newWeaponId(old.shots.s1), s2: newWeaponId(old.shots.s2), ss: newWeaponId(old.shots.ss) };
    expect(VEHICLES[id as keyof typeof VEHICLES]).toEqual({ ...old, id, name, shots });
  }
});

test('item numbers are unchanged', () => {
  expect([...ITEM_IDS]).toEqual(Object.values(ITEM_MAP).map(([id]) => id));
  for (const [oldId, [id, name]] of Object.entries(ITEM_MAP)) {
    const old = OLD.items[oldId as keyof typeof OLD.items];
    expect(ITEMS[id as keyof typeof ITEMS]).toEqual({ ...old, id, name });
  }
});

test('rank thresholds are unchanged', () => {
  expect(RANK_TIERS.map((t) => t.min)).toEqual([0, 900, 1050, 1200, 1350, 1500, 1700, 1900]);
});

test('names match the spec', () => {
  for (const [id, name] of Object.values(WEAPON_MAP)) expect(WEAPONS[id as keyof typeof WEAPONS]?.name).toBe(name);
  for (const [id, name] of Object.values(VEHICLE_MAP)) expect(VEHICLES[id as keyof typeof VEHICLES]?.name).toBe(name);
  for (const [id, name] of Object.values(ITEM_MAP)) expect(ITEMS[id as keyof typeof ITEMS]?.name).toBe(name);
  expect(RANK_TIERS.map((t) => [t.id, t.name])).toEqual(RANK_NAMES);
});

test('weaponInfo covers all 18 new ids', () => {
  const ids = Object.values(WEAPON_MAP).map(([id]) => id);
  expect(ids).toHaveLength(18);
  for (const [oldId, [id]] of Object.entries(WEAPON_MAP)) {
    const oldVehicle = Object.entries(OLD.vehicles).find(([, v]) => Object.values(v.shots).includes(oldId as never))!;
    const slot = (Object.entries(oldVehicle[1].shots).find(([, w]) => w === oldId)!)[0];
    expect(weaponInfo(id as (typeof WEAPON_IDS)[number])).toEqual({ vehicle: VEHICLE_MAP[oldVehicle[0] as keyof typeof VEHICLE_MAP][0], slot });
  }
});
