import { expect, test } from 'vitest';
import { VEHICLES, VEHICLE_IDS, WEAPON_IDS, weaponInfo } from '../src/index';

test('weaponInfo names the vehicle and slot of a weapon', () => {
  expect(weaponInfo('mega-box')).toEqual({ vehicle: 'box-tank', slot: 'ss' });
  expect(weaponInfo('zap')).toEqual({ vehicle: 'laser-pointer', slot: 'ss' });
});

test('every weapon maps to exactly one (vehicle, slot), and back', () => {
  const pairs = new Set<string>();
  for (const id of WEAPON_IDS) {
    const { vehicle, slot } = weaponInfo(id);
    expect(VEHICLES[vehicle].shots[slot]).toBe(id);
    pairs.add(`${vehicle}/${slot}`);
  }
  expect(WEAPON_IDS).toHaveLength(18);
  expect(pairs.size).toBe(18);
  expect(VEHICLE_IDS.length * 3).toBe(18);
});
