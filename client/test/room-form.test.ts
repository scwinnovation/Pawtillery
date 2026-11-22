import { describe, expect, test } from 'vitest';
import { mapChoices, roomForm } from '../src/screens/room-form';

const mapChips = (search: string) => {
  const form = roomForm({
    initial: { name: 'Den', teamSize: 1, mapId: 'random', password: '' },
    submitLabel: 'Create',
    passwordHint: '',
    mapChoices: mapChoices(search),
    onSubmit: async () => null,
    onCancel: () => {},
  });
  return [...form.querySelectorAll('[aria-label="Map"] [role="radio"]')].map((b) => b.textContent);
};

describe('room form maps', () => {
  test('offers Random and the real maps', () => {
    expect(mapChips('')).toEqual(['Random', 'Sunny Isles', 'Kitchen Counter', 'Garden Fence']);
    expect(mapChips('?foo=1')).toEqual(['Random', 'Sunny Isles', 'Kitchen Counter', 'Garden Fence']);
  });

  test('adds the e2e map only with the ?e2e flag', () => {
    expect(mapChips('?e2e')).toEqual(['Random', 'Sunny Isles', 'Kitchen Counter', 'Garden Fence', 'E2E Flat']);
  });
});
