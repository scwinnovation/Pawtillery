import type { WeaponId } from './weapons';

export const VEHICLE_IDS = [
  'box-tank', 'yarn-launcher', 'fishbone-catapult',
  'laser-pointer', 'hairball-mortar', 'scratch-drill',
] as const;

export type VehicleId = (typeof VEHICLE_IDS)[number];

export type ShotSlot = 's1' | 's2' | 'ss';

export interface VehicleDef {
  id: VehicleId;
  name: string;
  hp: number;
  angleMin: number;
  angleMax: number;
  maxSpeed: number;
  walkSpeed: 60;
  hitbox: { w: 60; h: 50 };
  shots: Record<ShotSlot, WeaponId>;
  delay: Record<ShotSlot, number>;
}

const hitbox = { w: 60, h: 50 } as const;

export const VEHICLES: Record<VehicleId, VehicleDef> = {
  'box-tank': {
    id: 'box-tank', name: 'Box Tank', hp: 1000, angleMin: 10, angleMax: 80, maxSpeed: 900,
    walkSpeed: 60, hitbox,
    shots: { s1: 'cannonball', s2: 'twin-balls', ss: 'mega-box' },
    delay: { s1: 700, s2: 850, ss: 1100 },
  },
  'yarn-launcher': {
    id: 'yarn-launcher', name: 'Yarn Launcher', hp: 950, angleMin: 15, angleMax: 75, maxSpeed: 880,
    walkSpeed: 60, hitbox,
    shots: { s1: 'yarn-ball', s2: 'tangle-roll', ss: 'giant-yarn' },
    delay: { s1: 700, s2: 850, ss: 1150 },
  },
  'fishbone-catapult': {
    id: 'fishbone-catapult', name: 'Fishbone Catapult', hp: 1050, angleMin: 30, angleMax: 89, maxSpeed: 920,
    walkSpeed: 60, hitbox,
    shots: { s1: 'fishbone', s2: 'tuna-can', ss: 'fish-rain' },
    delay: { s1: 850, s2: 1050, ss: 1300 },
  },
  'laser-pointer': {
    id: 'laser-pointer', name: 'Laser Pointer', hp: 900, angleMin: 0, angleMax: 60, maxSpeed: 1100,
    walkSpeed: 60, hitbox,
    shots: { s1: 'red-dot', s2: 'double-dot', ss: 'zap' },
    delay: { s1: 650, s2: 800, ss: 1100 },
  },
  'hairball-mortar': {
    id: 'hairball-mortar', name: 'Hairball Mortar', hp: 1000, angleMin: 25, angleMax: 85, maxSpeed: 900,
    walkSpeed: 60, hitbox,
    shots: { s1: 'hairball', s2: 'mega-hairball', ss: 'hairball-storm' },
    delay: { s1: 700, s2: 900, ss: 1150 },
  },
  'scratch-drill': {
    id: 'scratch-drill', name: 'Scratch Drill', hp: 1000, angleMin: 10, angleMax: 80, maxSpeed: 900,
    walkSpeed: 60, hitbox,
    shots: { s1: 'drill-bit', s2: 'deep-drill', ss: 'quake' },
    delay: { s1: 700, s2: 900, ss: 1200 },
  },
};

const WEAPON_INFO = new Map<WeaponId, { vehicle: VehicleId; slot: ShotSlot }>();
for (const vehicle of VEHICLE_IDS) {
  for (const slot of ['s1', 's2', 'ss'] as const) WEAPON_INFO.set(VEHICLES[vehicle].shots[slot], { vehicle, slot });
}

/** The vehicle and slot that fire this weapon (each weapon belongs to exactly one). */
export function weaponInfo(id: WeaponId): { vehicle: VehicleId; slot: ShotSlot } {
  return WEAPON_INFO.get(id)!;
}
