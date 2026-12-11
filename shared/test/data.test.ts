import { expect, test } from 'vitest';
import {
  VEHICLES, VEHICLE_IDS, WEAPONS, WEAPON_IDS, ITEMS, ITEM_IDS, ITEM_SLOT_CAPACITY,
  loadoutSlots, isValidLoadout,
  type WeaponBehavior, type WeaponId, type VehicleDef, type ItemId,
} from '../src/index';

test('every vehicle shot references an existing weapon', () => {
  for (const v of Object.values(VEHICLES)) {
    for (const s of ['s1', 's2', 'ss'] as const) expect(WEAPONS[v.shots[s]]).toBeDefined();
  }
});

test('spec values', () => {
  expect(VEHICLES['salad-slinger']).toMatchObject({ hp: 1050, angleMin: 30, angleMax: 89, delay: { s1: 850, s2: 1050, ss: 1300 } });
  expect(WEAPONS['groundbreaker']).toMatchObject({ damage: 350, craterRadius: 110 });
  expect(ITEMS['double-shot']).toMatchObject({ slots: 2, delay: 300 });
});

test('loadout validation', () => {
  expect(isValidLoadout(['double-shot', 'teleport', 'team-heal'])).toBe(true); // 6 slots
  expect(isValidLoadout(['double-shot', 'teleport', 'team-heal', 'power-spice'])).toBe(false); // 7
  expect(isValidLoadout(['nope'])).toBe(false);
});

// ---- Table-driven checks against the Task 4 brief ----

type WeaponRow = [WeaponId, string, number, number, number, number, number, number, WeaponBehavior];

const WEAPON_ROWS: WeaponRow[] = [
  ['cabbage', 'Cabbage', 250, 40, 36, 1, 1, 1, { kind: 'explode' }],
  ['twin-sprouts', 'Twin Sprouts', 170, 36, 32, 1, 1, 1, { kind: 'multi', count: 2, spreadDeg: 4, intervalMs: 0 }],
  ['mega-melon', 'Mega Melon', 550, 75, 75, 1, 1, 1, { kind: 'explode' }],
  ['bouncy-pea', 'Bouncy Pea', 210, 40, 34, 1, 1, 1, { kind: 'bounce', bounces: 2, explodeEachBounce: false }],
  ['rolling-onion', 'Rolling Onion', 280, 45, 40, 1, 1, 1, { kind: 'roll', distance: 150 }],
  ['giant-pea', 'Giant Pea', 200, 45, 40, 1, 1, 1, { kind: 'bounce', bounces: 2, explodeEachBounce: true }],
  ['carrot-dart', 'Carrot Dart', 300, 42, 38, 1.3, 1, 1, { kind: 'explode' }],
  ['pickle-jar', 'Pickle Jar', 420, 55, 55, 1, 1, 1, { kind: 'explode' }],
  ['seed-rain', 'Seed Rain', 180, 38, 34, 1, 1, 1, { kind: 'rain-apex', count: 5, spread: 200 }],
  ['hot-chili', 'Hot Chili', 180, 28, 18, 0.2, 0.35, 1, { kind: 'explode' }],
  ['double-chili', 'Double Chili', 150, 28, 18, 0.2, 0.35, 1, { kind: 'multi', count: 2, spreadDeg: 0, intervalMs: 300 }],
  ['chili-beam', 'Chili Beam', 0, 0, 14, 0.2, 0.35, 1, { kind: 'beam', strikeDamage: 450, halfWidth: 12, shaftDepth: 120 }],
  ['popcorn', 'Popcorn', 110, 32, 28, 1, 1, 1, { kind: 'split-apex', count: 3, spreadSpeed: 60 }],
  ['mega-popcorn', 'Mega Popcorn', 95, 32, 28, 1, 1, 1, { kind: 'split-apex', count: 5, spreadSpeed: 90 }],
  ['popcorn-storm', 'Popcorn Storm', 90, 34, 30, 1, 1, 1, { kind: 'split-apex', count: 8, spreadSpeed: 140 }],
  ['radish-drill', 'Radish Drill', 230, 40, 36, 1, 1, 1, { kind: 'drill', length: 60, passDamage: 0 }],
  ['deep-root', 'Deep Root', 300, 45, 40, 1, 1, 1, { kind: 'drill', length: 140, passDamage: 120 }],
  ['groundbreaker', 'Groundbreaker', 350, 70, 110, 1, 1, 1, { kind: 'explode' }],
];

type VehicleRow = [VehicleDef['id'], string, number, number, number, number, [number, number, number], [WeaponId, WeaponId, WeaponId]];

const VEHICLE_ROWS: VehicleRow[] = [
  ['crate-tank', 'Crate Tank', 1000, 10, 80, 900, [700, 850, 1100], ['cabbage', 'twin-sprouts', 'mega-melon']],
  ['pod-launcher', 'Pod Launcher', 950, 15, 75, 880, [700, 850, 1150], ['bouncy-pea', 'rolling-onion', 'giant-pea']],
  ['salad-slinger', 'Salad Slinger', 1050, 30, 89, 920, [850, 1050, 1300], ['carrot-dart', 'pickle-jar', 'seed-rain']],
  ['chili-blaster', 'Chili Blaster', 900, 0, 60, 1100, [650, 800, 1100], ['hot-chili', 'double-chili', 'chili-beam']],
  ['popcorn-mortar', 'Popcorn Mortar', 1000, 25, 85, 900, [700, 900, 1150], ['popcorn', 'mega-popcorn', 'popcorn-storm']],
  ['root-drill', 'Root Drill', 1000, 10, 80, 900, [700, 900, 1200], ['radish-drill', 'deep-root', 'groundbreaker']],
];

type ItemRow = [ItemId, string, 1 | 2, number];

const ITEM_ROWS: ItemRow[] = [
  ['double-shot', 'Double Shot', 2, 300],
  ['teleport', 'Teleport', 2, 200],
  ['herb-heal', 'Herb Heal', 1, 100],
  ['team-heal', 'Team Heal', 2, 200],
  ['power-spice', 'Power Spice', 1, 100],
];

test('id arrays list every row', () => {
  expect([...WEAPON_IDS].sort()).toEqual(WEAPON_ROWS.map((r) => r[0]).sort());
  expect([...VEHICLE_IDS].sort()).toEqual(VEHICLE_ROWS.map((r) => r[0]).sort());
  expect([...ITEM_IDS].sort()).toEqual(ITEM_ROWS.map((r) => r[0]).sort());
  expect(WEAPON_IDS).toHaveLength(18);
  expect(VEHICLE_IDS).toHaveLength(6);
  expect(ITEM_IDS).toHaveLength(5);
});

test.each(WEAPON_ROWS)('weapon %s matches the brief', (id, name, damage, blastRadius, craterRadius, windFactor, gravityFactor, speedFactor, behavior) => {
  expect(WEAPONS[id]).toEqual({
    id, name, damage, blastRadius, craterRadius, windFactor, gravityFactor, speedFactor, behavior,
  });
});

test.each(VEHICLE_ROWS)('vehicle %s matches the brief', (id, name, hp, angleMin, angleMax, maxSpeed, [s1, s2, ss], [w1, w2, w3]) => {
  expect(VEHICLES[id]).toEqual({
    id, name, hp, angleMin, angleMax, maxSpeed,
    walkSpeed: 60,
    hitbox: { w: 60, h: 50 },
    shots: { s1: w1, s2: w2, ss: w3 },
    delay: { s1, s2, ss },
  });
});

test.each(ITEM_ROWS)('item %s matches the brief', (id, name, slots, delay) => {
  expect(ITEMS[id]).toEqual({ id, name, slots, delay });
});

test('loadoutSlots sums slots and counts duplicates', () => {
  expect(loadoutSlots([])).toBe(0);
  expect(loadoutSlots(['double-shot', 'double-shot', 'power-spice'])).toBe(5);
});

test('item slot capacity is 6', () => {
  expect(ITEM_SLOT_CAPACITY).toBe(6);
});

test('isValidLoadout rejects non-arrays and non-item entries', () => {
  expect(isValidLoadout(undefined)).toBe(false);
  expect(isValidLoadout('teleport')).toBe(false);
  expect(isValidLoadout({ 0: 'teleport' })).toBe(false);
  expect(isValidLoadout([42])).toBe(false);
  expect(isValidLoadout(['teleport', null])).toBe(false);
});

test('isValidLoadout allows duplicates and the empty loadout', () => {
  expect(isValidLoadout([])).toBe(true);
  expect(isValidLoadout(['power-spice', 'power-spice', 'power-spice', 'power-spice', 'power-spice', 'power-spice'])).toBe(true);
  expect(isValidLoadout(['power-spice', 'power-spice', 'power-spice', 'power-spice', 'power-spice', 'power-spice', 'power-spice'])).toBe(false);
});
