import { expect, test } from 'vitest';
import { E2E_MAP, MAPS, MAP_IDS, MAT, isValidLook, terrainFromMap } from '../src/index';

test.each(MAP_IDS)('%s: every spawn x has ground below', (id) => {
  const t = terrainFromMap(MAPS[id]);
  for (const x of [...MAPS[id].spawnXs.A, ...MAPS[id].spawnXs.B]) expect(t.surfaceBelow(x, 0)).not.toBeNull();
  expect(MAPS[id].spawnXs.A).toHaveLength(4);
  expect(MAPS[id].spawnXs.B).toHaveLength(4);
});

test.each(MAP_IDS)('%s: spawns are on dirt, on the right side, spaced, away from edges and hard', (id) => {
  const map = MAPS[id];
  const t = terrainFromMap(map);
  const dirtTop = (x: number): boolean => {
    const s = t.surfaceBelow(x, 0);
    return s !== null && t.get(x, s) === MAT.Dirt;
  };
  for (const team of ['A', 'B'] as const) {
    const xs = map.spawnXs[team];
    for (const x of xs) {
      expect(dirtTop(x)).toBe(true);
      if (team === 'A') expect(x).toBeLessThan(1200);
      else expect(x).toBeGreaterThan(1200);
      // 80 units of continuous dirt-topped ground either side: no island edge, gap or hard obstacle
      for (let dx = -80; dx <= 80; dx += 4) expect(dirtTop(x + dx)).toBe(true);
    }
    const sorted = [...xs].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!).toBeGreaterThanOrEqual(120);
  }
});

test('islands and obstacles have organic outlines', () => {
  for (const id of MAP_IDS) {
    for (const p of MAPS[id].polygons) if (p.material === 'dirt') expect(p.points.length).toBeGreaterThanOrEqual(20);
  }
});

test('garden fence and kitchen appliances are hard', () => {
  expect(terrainFromMap(MAPS['garden-fence']).get(1200, 400)).toBe(MAT.Hard);
  expect(terrainFromMap(MAPS['kitchen-counter']).get(560, 600)).toBe(MAT.Hard);
  expect(terrainFromMap(MAPS['kitchen-counter']).get(1750, 650)).toBe(MAT.Hard);
});

test('sunny isles has a void gap between islands', () => {
  expect(terrainFromMap(MAPS['sunny-isles']).surfaceBelow(1200, 0)).toBeNull();
});

test('kitchen sink gap is void', () => {
  expect(terrainFromMap(MAPS['kitchen-counter']).surfaceBelow(1200, 0)).toBeNull();
});

test('the e2e map: level dirt, first spawns 300 apart, never offered or drawn', () => {
  expect(MAPS['e2e-flat']).toBe(E2E_MAP);
  expect(MAP_IDS).not.toContain('e2e-flat');
  const t = terrainFromMap(E2E_MAP);
  for (let x = 0; x < 2400; x += 50) {
    expect(t.surfaceBelow(x, 0)).toBe(800);
    expect(t.get(x, 800)).toBe(MAT.Dirt);
  }
  expect(E2E_MAP.spawnXs.B[0]! - E2E_MAP.spawnXs.A[0]!).toBe(300);
  expect(E2E_MAP.spawnXs.A.every((x) => x < 1200)).toBe(true);
  expect(E2E_MAP.spawnXs.B.every((x) => x > 1200)).toBe(true);
});

test('isValidLook', () => {
  expect(isValidLook({ coat: 'grey', scarf: 'red' })).toBe(true);
  expect(isValidLook({ coat: 'tiger', scarf: 'red' })).toBe(false);
  expect(isValidLook(null)).toBe(false);
});
