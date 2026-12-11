import { describe, expect, test } from 'vitest';
import { VEHICLE_IDS } from '@game/shared';
import { VEHICLE_BLURB, canAddItem, removeItem } from '../src/screens/room';

describe('item loadout helpers', () => {
  test('canAddItem respects the 6-slot capacity', () => {
    expect(canAddItem([], 'teleport')).toBe(true);
    // 1 + 1 + 2 = 4 used: a 2-slot item fits exactly, then nothing more.
    expect(canAddItem(['herb-heal', 'power-spice', 'teleport'], 'team-heal')).toBe(true);
    expect(canAddItem(['herb-heal', 'power-spice', 'teleport', 'team-heal'], 'herb-heal')).toBe(false);
    // 5 used: a 1-slot item fits, a 2-slot item doesn't.
    expect(canAddItem(['teleport', 'team-heal', 'power-spice'], 'herb-heal')).toBe(true);
    expect(canAddItem(['teleport', 'team-heal', 'power-spice'], 'double-shot')).toBe(false);
  });

  test('removeItem drops one copy (the last) and leaves the input alone', () => {
    const items = ['herb-heal', 'teleport', 'herb-heal'] as const;
    const input = [...items];
    expect(removeItem(input, 'herb-heal')).toEqual(['herb-heal', 'teleport']);
    expect(input).toEqual(items);
    expect(removeItem(input, 'double-shot')).toBe(input);
  });

  test('every vehicle has a one-line blurb', () => {
    for (const id of VEHICLE_IDS) expect(VEHICLE_BLURB[id]).toBeTruthy();
  });
});
