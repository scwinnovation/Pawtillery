import type { WeaponId } from './weapons';

export const VEHICLE_IDS = [
  'crate-tank', 'pod-launcher', 'salad-slinger',
  'chili-blaster', 'popcorn-mortar', 'root-drill',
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
  'crate-tank': {
    id: 'crate-tank', name: 'Crate Tank', hp: 1000, angleMin: 10, angleMax: 80, maxSpeed: 900,
    walkSpeed: 60, hitbox,
    shots: { s1: 'cabbage', s2: 'twin-sprouts', ss: 'mega-melon' },
    delay: { s1: 700, s2: 850, ss: 1100 },
  },
  'pod-launcher': {
    id: 'pod-launcher', name: 'Pod Launcher', hp: 950, angleMin: 15, angleMax: 75, maxSpeed: 880,
    walkSpeed: 60, hitbox,
    shots: { s1: 'bouncy-pea', s2: 'rolling-onion', ss: 'giant-pea' },
    delay: { s1: 700, s2: 850, ss: 1150 },
  },
  'salad-slinger': {
    id: 'salad-slinger', name: 'Salad Slinger', hp: 1050, angleMin: 30, angleMax: 89, maxSpeed: 920,
    walkSpeed: 60, hitbox,
    shots: { s1: 'carrot-dart', s2: 'pickle-jar', ss: 'seed-rain' },
    delay: { s1: 850, s2: 1050, ss: 1300 },
  },
  'chili-blaster': {
    id: 'chili-blaster', name: 'Chili Blaster', hp: 900, angleMin: 0, angleMax: 60, maxSpeed: 1100,
    walkSpeed: 60, hitbox,
    shots: { s1: 'hot-chili', s2: 'double-chili', ss: 'chili-beam' },
    delay: { s1: 650, s2: 800, ss: 1100 },
  },
  'popcorn-mortar': {
    id: 'popcorn-mortar', name: 'Popcorn Mortar', hp: 1000, angleMin: 25, angleMax: 85, maxSpeed: 900,
    walkSpeed: 60, hitbox,
    shots: { s1: 'popcorn', s2: 'mega-popcorn', ss: 'popcorn-storm' },
    delay: { s1: 700, s2: 900, ss: 1150 },
  },
  'root-drill': {
    id: 'root-drill', name: 'Root Drill', hp: 1000, angleMin: 10, angleMax: 80, maxSpeed: 900,
    walkSpeed: 60, hitbox,
    shots: { s1: 'radish-drill', s2: 'deep-root', ss: 'groundbreaker' },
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
