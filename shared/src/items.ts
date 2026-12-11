export const ITEM_IDS = ['double-shot', 'teleport', 'herb-heal', 'team-heal', 'power-spice'] as const;

export type ItemId = (typeof ITEM_IDS)[number];

export interface ItemDef {
  id: ItemId;
  name: string;
  slots: 1 | 2;
  delay: number;
}

export const ITEMS: Record<ItemId, ItemDef> = {
  'double-shot': { id: 'double-shot', name: 'Double Shot', slots: 2, delay: 300 },
  'teleport': { id: 'teleport', name: 'Teleport', slots: 2, delay: 200 },
  'herb-heal': { id: 'herb-heal', name: 'Herb Heal', slots: 1, delay: 100 },
  'team-heal': { id: 'team-heal', name: 'Team Heal', slots: 2, delay: 200 },
  'power-spice': { id: 'power-spice', name: 'Power Spice', slots: 1, delay: 100 },
};

export const ITEM_SLOT_CAPACITY = 6;

export function loadoutSlots(items: ItemId[]): number {
  return items.reduce((sum, id) => sum + ITEMS[id].slots, 0);
}

export function isValidLoadout(items: unknown): items is ItemId[] {
  if (!Array.isArray(items)) return false;
  if (!items.every((id) => (ITEM_IDS as readonly unknown[]).includes(id))) return false;
  return loadoutSlots(items as ItemId[]) <= ITEM_SLOT_CAPACITY;
}
