import { MAT, Terrain } from './terrain';

export type MapId = 'sunny-isles' | 'kitchen-counter' | 'garden-fence' | 'e2e-flat';
export type MapTheme = 'sunny' | 'kitchen' | 'garden';

export interface MapPolygon {
  material: 'dirt' | 'hard';
  points: [number, number][];
}

export interface MapDef {
  id: MapId;
  name: string;
  width: 2400;
  height: 1200;
  theme: MapTheme;
  polygons: MapPolygon[];
  spawnXs: { A: number[]; B: number[] };
}

type Pt = [number, number];

const r = (n: number): number => Math.round(n);

/**
 * Builds a landmass outline: top edge sampled every `step` units (clockwise, left to right),
 * then the underside right to left. `bottom(x, i)` gives the underside y; `i` is the sample index.
 */
function landmass(
  x0: number,
  x1: number,
  step: number,
  top: (x: number) => number,
  bottom: (x: number, i: number) => number,
): Pt[] {
  const n = Math.max(2, Math.round((x1 - x0) / step));
  const xs: number[] = [];
  for (let i = 0; i <= n; i++) xs.push(r(x0 + ((x1 - x0) * i) / n));
  const pts: Pt[] = xs.map((x) => [x, r(top(x))]);
  for (let i = n; i >= 0; i--) pts.push([xs[i]!, r(bottom(xs[i]!, i))]);
  return pts;
}

/** Floating island: wavy grass top, stalactite-like jagged underside tapering at the ends. */
function island(x0: number, x1: number, top: (x: number) => number, depth: number): Pt[] {
  const mid = (x0 + x1) / 2;
  const half = (x1 - x0) / 2;
  return landmass(x0, x1, 62, top, (x, i) => {
    const u = (x - mid) / half;
    const thick = 50 + depth * Math.sqrt(Math.max(0, 1 - u * u));
    const spike = i % 2 === 0 ? 1 : 0.35; // alternate long and short stalactites
    const wobble = 0.75 + 0.25 * Math.sin(i * 2.3);
    return top(x) + thick * (0.72 + 0.28 * spike * wobble) + (i % 2 === 0 ? 28 : -10) * (1 - u * u);
  });
}

/** Chamfered box used for appliances. */
function box(x0: number, x1: number, y0: number, y1: number, c: number): Pt[] {
  return [
    [x0 + c, y0], [x1 - c, y0], [x1, y0 + c], [x1, y1],
    [x0, y1], [x0, y0 + c],
  ];
}

function sunnyIsles(): MapDef {
  const top = (x: number): number => 680 + 50 * Math.sin(x / 110) + 25 * Math.sin(x / 47);
  return {
    id: 'sunny-isles',
    name: 'Sunny Isles',
    width: 2400,
    height: 1200,
    theme: 'sunny',
    polygons: [
      { material: 'dirt', points: island(100, 1050, top, 230) },
      { material: 'dirt', points: island(1350, 2300, top, 230) },
    ],
    spawnXs: { A: [200, 400, 600, 800], B: [1600, 1800, 2000, 2200] },
  };
}

function kitchenCounter(): MapDef {
  const top = (x: number): number => 700 + 8 * Math.sin(x / 90);
  const counter = (x0: number, x1: number): Pt[] =>
    landmass(x0, x1, 60, top, (x, i) => 960 + (i % 2 === 0 ? 30 : 0) + 12 * Math.sin(x / 70));
  const toaster = box(500, 620, 560, 730, 14);
  const kettle: Pt[] = [
    [1712, 600], [1730, 600], [1736, 580], [1764, 580], [1770, 600], [1788, 600],
    [1800, 625], [1800, 730], [1700, 730], [1700, 625],
    // spout stub on the left shoulder
    [1688, 612], [1680, 606], [1692, 600],
  ];
  return {
    id: 'kitchen-counter',
    name: 'Kitchen Counter',
    width: 2400,
    height: 1200,
    theme: 'kitchen',
    polygons: [
      { material: 'dirt', points: counter(80, 1100) },
      { material: 'dirt', points: counter(1300, 2320) },
      { material: 'hard', points: toaster },
      { material: 'hard', points: kettle },
    ],
    spawnXs: { A: [190, 330, 780, 940], B: [1400, 1530, 1980, 2150] },
  };
}

function gardenFence(): MapDef {
  const top = (x: number): number => 800 + 90 * Math.sin(x / 260) + 30 * Math.sin(x / 90);
  const ground = landmass(60, 2340, 60, top, () => 1200);
  const fence: Pt[] = [
    [1170, 330], [1200, 300], [1230, 330], [1230, 1050], [1170, 1050],
  ];
  return {
    id: 'garden-fence',
    name: 'Garden Fence',
    width: 2400,
    height: 1200,
    theme: 'garden',
    polygons: [
      { material: 'dirt', points: ground },
      { material: 'hard', points: fence },
    ],
    spawnXs: { A: [240, 440, 640, 840], B: [1560, 1760, 1960, 2160] },
  };
}

/**
 * The end-to-end test's map: level dirt, the two teams' first spawns 300 units apart. Not in
 * MAP_IDS (never offered or drawn at random); the server accepts it only in e2e mode (GAME_E2E=1).
 */
export const E2E_MAP: MapDef = {
  id: 'e2e-flat',
  name: 'E2E Flat',
  width: 2400,
  height: 1200,
  theme: 'sunny',
  polygons: [{ material: 'dirt', points: [[0, 800], [2400, 800], [2400, 1200], [0, 1200]] }],
  spawnXs: { A: [1050, 900, 750, 600], B: [1350, 1500, 1650, 1800] },
};

export const MAPS: Record<MapId, MapDef> = {
  'sunny-isles': sunnyIsles(),
  'kitchen-counter': kitchenCounter(),
  'garden-fence': gardenFence(),
  'e2e-flat': E2E_MAP,
};

/** The real maps: the ones players pick from and 'random' draws from. */
export const MAP_IDS: MapId[] = ['sunny-isles', 'kitchen-counter', 'garden-fence'];

/** Rasterizes a map. Dirt first, then hard, so hard always wins where they overlap. */
export function terrainFromMap(map: MapDef): Terrain {
  const t = new Terrain(map.width, map.height);
  for (const p of map.polygons) if (p.material === 'dirt') t.fillPolygon(p.points, MAT.Dirt);
  for (const p of map.polygons) if (p.material === 'hard') t.fillPolygon(p.points, MAT.Hard);
  return t;
}
