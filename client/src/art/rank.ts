/**
 * Rank insignia: eight garden badges that climb in size, richness and metal, from a seed on a
 * kraft-paper tag to a gold cornucopia crest, plus the grey "?" luggage tag for unranked players.
 * Each tier has its own silhouette so they tell apart without colour. Badge units: a 100×100 box
 * centred on the origin; the draw call scales it to `size`. Below `DETAIL_MIN` CSS px the fine
 * detail (glints, stitches, veins, rivets, awns, extra fruit) is dropped and outlines get relatively
 * heavier so the shape still reads.
 */
import { RANK_TIERS, RANKED_MIN_GAMES, type RankBadge, type RankTier } from '@game/shared';
import { OUTLINE } from './palette';
import { path } from './draw';

type Ctx = CanvasRenderingContext2D;

/** Below this size (CSS px) badges skip their fine detail. */
export const DETAIL_MIN = 28;

interface Tone { base: string; shade: string; light: string }
/** `lw` is the outline width in badge units; `fine` is false below `DETAIL_MIN`. */
interface Detail { lw: number; fine: boolean }

// ---- Path-string builders (run once, at module load; the Path2D objects are built lazily) ----

const f = (n: number): string => String(Math.round(n * 100) / 100);
const circ = (cx: number, cy: number, r: number): string => ellipse(cx, cy, r, r);
function ellipse(cx: number, cy: number, rx: number, ry: number): string {
  return `M${f(cx - rx)} ${f(cy)}a${f(rx)} ${f(ry)} 0 1 0 ${f(2 * rx)} 0a${f(rx)} ${f(ry)} 0 1 0 ${f(-2 * rx)} 0Z`;
}
const poly = (pts: [number, number][]): string => `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z`;
const polar = (cx: number, cy: number, r: number, deg: number): [number, number] => [
  cx + r * Math.cos((deg * Math.PI) / 180),
  cy + r * Math.sin((deg * Math.PI) / 180),
];
/** A `points`-pointed star, the first point straight up. */
function star(cx: number, cy: number, outer: number, inner: number, points: number, turn = 0): string {
  const pts: [number, number][] = [];
  for (let i = 0; i < points * 2; i++) pts.push(polar(cx, cy, i % 2 ? inner : outer, -90 + turn + (i * 180) / points));
  return poly(pts);
}
/**
 * A leaf from its base (bx, by) to its tip (tx, ty), bulging about `w` to each side. `round` 0 gives
 * a pointed tip, 1 a blunt, rounded one (a petal).
 */
function leaf(bx: number, by: number, tx: number, ty: number, w: number, round = 0): string {
  const dx = tx - bx;
  const dy = ty - by;
  const len = Math.hypot(dx, dy);
  const nx = (-dy / len) * w;
  const ny = (dx / len) * w;
  const reach = 0.78 + 0.4 * round;
  const spread = 0.8 + 0.35 * round;
  const ctrl = (side: number): [string, string] => [
    `${f(bx + dx * 0.25 + nx * side)} ${f(by + dy * 0.25 + ny * side)}`,
    `${f(bx + dx * reach + nx * side * spread)} ${f(by + dy * reach + ny * side * spread)}`,
  ];
  const [a1, a2] = ctrl(1);
  const [b1, b2] = ctrl(-1);
  return `M${f(bx)} ${f(by)}C${a1} ${a2} ${f(tx)} ${f(ty)}C${b2} ${b1} ${f(bx)} ${f(by)}Z`;
}
/** A seed: a teardrop about `2w` wide and `2h` tall centred on (cx, cy), its point up. */
function seedShape(cx: number, cy: number, w: number, h: number): string {
  return (
    `M${f(cx)} ${f(cy - h)}C${f(cx + w)} ${f(cy - h * 0.35)} ${f(cx + w * 1.05)} ${f(cy + h)} ${f(cx)} ${f(cy + h)}` +
    `C${f(cx - w * 1.05)} ${f(cy + h)} ${f(cx - w)} ${f(cy - h * 0.35)} ${f(cx)} ${f(cy - h)}Z`
  );
}
/** A ring of `n` rounded tufts between radius `inner` and `outer` around (cx, cy). */
function tufts(n: number, inner: number, outer: number, turn = 0, cx = 0, cy = 0): string {
  let d = '';
  for (let i = 0; i < n; i++) {
    const a0 = turn + (i * 360) / n;
    const a1 = turn + ((i + 1) * 360) / n;
    const [x0, y0] = polar(cx, cy, inner, a0);
    const [c1x, c1y] = polar(cx, cy, outer * 1.04, a0 + (a1 - a0) * 0.2);
    const [c2x, c2y] = polar(cx, cy, outer * 1.04, a0 + (a1 - a0) * 0.8);
    const [x1, y1] = polar(cx, cy, inner, a1);
    d += `${i ? 'L' : 'M'}${f(x0)} ${f(y0)}C${f(c1x)} ${f(c1y)} ${f(c2x)} ${f(c2y)} ${f(x1)} ${f(y1)}`;
  }
  return `${d}Z`;
}

// ---- Shared painting helpers ----

const fillWith = (ctx: Ctx, p: Path2D, color: string, rule: CanvasFillRule = 'nonzero'): void => {
  ctx.fillStyle = color;
  ctx.fill(p, rule);
};
const stroke = (ctx: Ctx, p: Path2D, color: string, lw: number): void => {
  ctx.lineWidth = lw;
  ctx.strokeStyle = color;
  ctx.stroke(p);
};
/** Cel fill: the shade tone, then the base tone nudged up-left so a hard crescent of shade shows. */
function cel(ctx: Ctx, p: Path2D, tone: Tone, dx = -3, dy = -4): void {
  fillWith(ctx, p, tone.shade);
  ctx.save();
  ctx.clip(p);
  ctx.translate(dx, dy);
  fillWith(ctx, p, tone.base);
  ctx.restore();
}
/** A stroke inked underneath: an outline-coloured line, then the colour on top. */
function inkedLine(ctx: Ctx, p: Path2D, color: string, width: number, lw: number): void {
  stroke(ctx, p, OUTLINE, width + lw);
  stroke(ctx, p, color, width);
}

const GLINT = 'rgba(255,255,255,.75)';
const HOLE = '#3a2a20';

// ---- 1. Seed: a brown seed on a little kraft-paper garden tag ----

const KRAFT: Tone = { base: '#efcb92', shade: '#cf9f5f', light: '#fff1d6' };
const HUSK: Tone = { base: '#a0642f', shade: '#6e3f19', light: '#dba46a' };
const SEED_STRING = path('M0 -20 C-6 -36 8 -46 18 -38');
const SEED_TAG = path('M-11 -31 L11 -31 L24 -18 L24 31 Q24 37 18 37 L-18 37 Q-24 37 -24 31 L-24 -18Z');
const SEED_STITCH = path('M-8.5 -25 L8.5 -25 L18 -15.5 L18 29 Q18 31 16 31 L-16 31 Q-18 31 -18 29 L-18 -15.5Z');
const SEED_EYELET = path(circ(0, -20, 5.5) + circ(0, -20, 2.6));
const SEED_EYELET_SMALL = path(circ(0, -20, 4.5));
const SEED_KERNEL = path(seedShape(0, 12, 13, 17));
const SEED_KERNEL_SMALL = path(seedShape(0, 11, 16, 20));
const SEED_SEAM = path('M3 -1 Q8 12 3 25');
const SEED_GLINT = path(ellipse(-5, 9, 3, 5.5));

function seed(ctx: Ctx, d: Detail): void {
  ctx.translate(0, 4);
  ctx.rotate(0.1);
  const tag = SEED_TAG();
  cel(ctx, tag, KRAFT);
  if (d.fine) {
    ctx.setLineDash([4, 4]);
    stroke(ctx, SEED_STITCH(), KRAFT.shade, 1.8);
    ctx.setLineDash([]);
    fillWith(ctx, SEED_EYELET(), '#c9a25e', 'evenodd');
    stroke(ctx, SEED_EYELET(), OUTLINE, d.lw * 0.5);
  } else {
    fillWith(ctx, SEED_EYELET_SMALL(), HOLE);
  }
  inkedLine(ctx, SEED_STRING(), '#b98a52', d.fine ? 3 : 5, d.lw * 0.9);
  const kernel = d.fine ? SEED_KERNEL() : SEED_KERNEL_SMALL();
  cel(ctx, kernel, HUSK, -2, -3);
  if (d.fine) {
    stroke(ctx, SEED_SEAM(), HUSK.shade, 2.2);
    fillWith(ctx, SEED_GLINT(), GLINT);
  }
  stroke(ctx, kernel, OUTLINE, d.lw * 0.8);
  stroke(ctx, tag, OUTLINE, d.lw);
}

// ---- 2. Sprout: two fresh leaves on a short stem, out of a mound of soil ----

const LEAF: Tone = { base: '#7fd957', shade: '#4ea83a', light: '#c8f5a2' };
const SOIL: Tone = { base: '#9c6638', shade: '#6a4022', light: '#c58c5a' };
const SPROUT_SOIL = path('M-30 34 C-29 20 -16 13 0 13 C16 13 29 20 30 34Z');
const SPROUT_STEM = path('M0 20 C-3 8 3 -2 0 -10');
const SPROUT_LEAVES = path(leaf(0, -8, -37, -24, 18, 0.45) + leaf(0, -8, 37, -30, 18, 0.45));
const SPROUT_VEINS = path('M-3 -10 Q-16 -18 -28 -21 M3 -10 Q16 -20 28 -26');
const SPROUT_GLINT = path(leaf(-12, -18, -26, -24, 3));
const SPROUT_PEBBLES = path(circ(-14, 26, 2.2) + circ(9, 21, 1.8) + circ(18, 29, 2));

function sprout(ctx: Ctx, d: Detail): void {
  ctx.translate(0, 4);
  inkedLine(ctx, SPROUT_STEM(), LEAF.shade, d.fine ? 6 : 9, d.lw);
  const leaves = SPROUT_LEAVES();
  cel(ctx, leaves, LEAF);
  if (d.fine) {
    stroke(ctx, SPROUT_VEINS(), LEAF.shade, 2.2);
    fillWith(ctx, SPROUT_GLINT(), LEAF.light);
  }
  stroke(ctx, leaves, OUTLINE, d.lw);
  const soil = SPROUT_SOIL();
  cel(ctx, soil, SOIL);
  if (d.fine) fillWith(ctx, SPROUT_PEBBLES(), SOIL.shade);
  stroke(ctx, soil, OUTLINE, d.lw);
}

// ---- 3. Seedling: a leafy seedling in a terracotta pot with a copper rim ----

const TERRACOTTA: Tone = { base: '#e57846', shade: '#b44c26', light: '#ffb08a' };
const COPPER: Tone = { base: '#f2a65a', shade: '#c0742e', light: '#ffd6a6' };
const POT_BODY = path('M-23 14 L23 14 L18 44 Q17.5 47 14.5 47 L-14.5 47 Q-17.5 47 -18 44Z');
const POT_RIM = path('M-29 6 Q-29 2 -25 2 L25 2 Q29 2 29 6 L29 13 Q29 17 25 17 L-25 17 Q-29 17 -29 13Z');
const POT_GLINT = path('M-15 21 L-12 40');
const POT_RIM_GLINT = path('M-23 7 L-8 7');
const SEEDLING_STEM = path('M0 3 C-3 -8 3 -20 0 -30');
const SEEDLING_LEAVES = path(
  leaf(0, -12, -30, -20, 14, 0.4) + leaf(0, -12, 30, -24, 14, 0.4) +
  leaf(0, -28, -15, -42, 9, 0.3) + leaf(0, -28, 14, -45, 9, 0.3),
);
const SEEDLING_LEAVES_SMALL = path(
  leaf(0, -12, -31, -21, 16, 0.4) + leaf(0, -12, 31, -25, 16, 0.4) + leaf(0, -22, 2, -44, 11, 0.3),
);
const SEEDLING_VEINS = path('M-3 -13 L-21 -18 M3 -13 L21 -21');

function seedling(ctx: Ctx, d: Detail): void {
  ctx.translate(0, -1);
  inkedLine(ctx, SEEDLING_STEM(), LEAF.shade, d.fine ? 5 : 8, d.lw);
  const leaves = d.fine ? SEEDLING_LEAVES() : SEEDLING_LEAVES_SMALL();
  cel(ctx, leaves, LEAF);
  if (d.fine) stroke(ctx, SEEDLING_VEINS(), LEAF.shade, 2);
  stroke(ctx, leaves, OUTLINE, d.lw);
  const body = POT_BODY();
  cel(ctx, body, TERRACOTTA);
  if (d.fine) stroke(ctx, POT_GLINT(), TERRACOTTA.light, 3);
  stroke(ctx, body, OUTLINE, d.lw);
  const rim = POT_RIM();
  cel(ctx, rim, COPPER, -2, -2);
  if (d.fine) stroke(ctx, POT_RIM_GLINT(), COPPER.light, 2.5);
  stroke(ctx, rim, OUTLINE, d.lw);
}

// ---- 4. Sapling: a young tree on a riveted silver medallion ----

const SILVER: Tone = { base: '#e2e8f0', shade: '#a7b2c2', light: '#ffffff' };
const CANOPY: Tone = { base: '#5ccf4a', shade: '#2f9a34', light: '#a9ec8e' };
const SKY = '#bfe9ff';
const GRASS = '#86d95e';
const BARK = '#8a5530';
const SAP_DISC = path(circ(0, 0, 44));
const SAP_FIELD = path(circ(0, 0, 35));
const SAP_HILL = path('M-40 44 L-40 24 Q0 10 40 24 L40 44Z');
const SAP_TRUNK = path('M0 26 L0 -4 M0 9 L-9 -1 M0 3 L8 -7');
const SAP_TRUNK_SMALL = path('M0 26 L0 -4');
const SAP_CROWN = path(tufts(7, 15, 21, 0, 0, -12));
const SAP_CROWN_SMALL = path(tufts(6, 17, 24, 0, 0, -11));
const SAP_CROWN_GLINT = path(ellipse(-8, -21, 5, 3.5));
const SAP_RIVETS = path(circ(0, -39.5, 2.4) + circ(39.5, 0, 2.4) + circ(0, 39.5, 2.4) + circ(-39.5, 0, 2.4));
const SAP_GLINT = path('M-37 -15 A40 40 0 0 1 -15 -37');

function sapling(ctx: Ctx, d: Detail): void {
  const disc = SAP_DISC();
  cel(ctx, disc, SILVER);
  if (d.fine) {
    stroke(ctx, SAP_GLINT(), SILVER.light, 3);
    fillWith(ctx, SAP_RIVETS(), SILVER.shade);
    stroke(ctx, SAP_RIVETS(), OUTLINE, 1.2);
  }
  const field = SAP_FIELD();
  fillWith(ctx, field, SKY);
  ctx.save();
  ctx.clip(field);
  fillWith(ctx, SAP_HILL(), GRASS);
  stroke(ctx, SAP_HILL(), OUTLINE, d.lw * 0.6);
  ctx.restore();
  stroke(ctx, field, OUTLINE, d.lw * 0.7);
  inkedLine(ctx, d.fine ? SAP_TRUNK() : SAP_TRUNK_SMALL(), BARK, d.fine ? 5 : 8, d.lw * 0.9);
  const crown = d.fine ? SAP_CROWN() : SAP_CROWN_SMALL();
  cel(ctx, crown, CANOPY);
  if (d.fine) fillWith(ctx, SAP_CROWN_GLINT(), CANOPY.light);
  stroke(ctx, crown, OUTLINE, d.lw * 0.9);
  stroke(ctx, disc, OUTLINE, d.lw);
}

// ---- 5. Bloom: a pink flower crest with a gold heart, on two leaves ----

const PETAL: Tone = { base: '#ff86bd', shade: '#df4b92', light: '#ffd3e7' };
const GOLD: Tone = { base: '#ffcf3a', shade: '#d99a12', light: '#fff2a8' };
const petals = (n: number, w: number): string =>
  Array.from({ length: n }, (_, i) => {
    const a = -90 + (i * 360) / n;
    return leaf(...polar(0, 0, 8, a), ...polar(0, 0, 46, a), w, 1);
  }).join('');
const BLOOM_LEAVES = path(leaf(0, 10, ...polar(0, 0, 50, 67.5), 13) + leaf(0, 10, ...polar(0, 0, 50, 112.5), 13));
const BLOOM_PETALS = path(petals(8, 15));
const BLOOM_PETALS_SMALL = path(petals(6, 20));
const BLOOM_CREASES = path(
  Array.from({ length: 8 }, (_, i) => {
    const [x0, y0] = polar(0, 0, 20, -90 + i * 45);
    const [x1, y1] = polar(0, 0, 32, -90 + i * 45);
    return `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
  }).join(''),
);
const BLOOM_HEART = path(circ(0, 0, 14));
const BLOOM_HEART_SMALL = path(circ(0, 0, 16));
const BLOOM_SEEDS = path(
  Array.from({ length: 6 }, (_, i) => circ(...polar(0, 1, 7, i * 60), 1.6)).join('') + circ(0, 1, 1.6),
);
const BLOOM_GLINT = path(ellipse(-5, -6, 4, 2.6));

function bloom(ctx: Ctx, d: Detail): void {
  const leaves = BLOOM_LEAVES();
  cel(ctx, leaves, LEAF);
  stroke(ctx, leaves, OUTLINE, d.lw);
  const flower = d.fine ? BLOOM_PETALS() : BLOOM_PETALS_SMALL();
  cel(ctx, flower, PETAL);
  if (d.fine) stroke(ctx, BLOOM_CREASES(), PETAL.shade, 2.2);
  stroke(ctx, flower, OUTLINE, d.lw);
  const heart = d.fine ? BLOOM_HEART() : BLOOM_HEART_SMALL();
  cel(ctx, heart, GOLD, -2, -3);
  if (d.fine) {
    fillWith(ctx, BLOOM_SEEDS(), GOLD.shade);
    fillWith(ctx, BLOOM_GLINT(), GLINT);
  }
  stroke(ctx, heart, OUTLINE, d.lw * 0.8);
}

// ---- 6. Harvest: a gold-rimmed sapphire shield with a tied wheat sheaf ----

const SAPPHIRE: Tone = { base: '#3f5fd6', shade: '#26399e', light: '#9fb2ff' };
const WHEAT: Tone = { base: '#ffd862', shade: '#dba22c', light: '#fff2b8' };
const TIE = '#e0483a';
/** The sheaf ties at (0, 8); each ear is [angle, length]. */
const SHEAF_TIE_Y = 8;
const EARS: [number, number][] = [[-90, 50], [-66, 47], [-114, 47], [-42, 41], [-138, 41]];
const EARS_SMALL: [number, number][] = [[-90, 48], [-50, 42], [-130, 42]];
const ears = (list: [number, number][], w: number): string =>
  list.map(([a, r]) => leaf(...polar(0, SHEAF_TIE_Y, 16, a), ...polar(0, SHEAF_TIE_Y, r, a), w)).join('');
const stalks = (list: [number, number][], spread: number[]): string =>
  list.map(([a]) => {
    const [x, y] = polar(0, SHEAF_TIE_Y, 17, a);
    return `M0 ${SHEAF_TIE_Y}L${f(x)} ${f(y)}`;
  }).join('') + spread.map((x) => `M0 ${SHEAF_TIE_Y}L${f(x)} 33`).join('');
const HARV_SHIELD = path('M-38 -30 Q-19 -24 0 -31 Q19 -24 38 -30 L38 -2 C38 21 20 37 0 47 C-20 37 -38 21 -38 -2Z');
const HARV_FIELD = path('M-29 -21 Q-14 -16 0 -22 Q14 -16 29 -21 L29 -2 C29 15 15 28 0 36 C-15 28 -29 15 -29 -2Z');
const HARV_GLINT = path('M-33 -24 L-33 -2 C-33 10 -29 18 -24 24');
const HARV_STALKS = path(stalks(EARS, [-12, -6, 0, 6, 12]));
const HARV_STALKS_SMALL = path(stalks(EARS_SMALL, [-9, 0, 9]));
const HARV_EARS = path(ears(EARS, 8));
const HARV_EARS_SMALL = path(ears(EARS_SMALL, 10));
const HARV_GRAIN = path(
  EARS.map(([a, r]) => {
    const [x0, y0] = polar(0, SHEAF_TIE_Y, 21, a);
    const [x1, y1] = polar(0, SHEAF_TIE_Y, r - 6, a);
    return `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
  }).join(''),
);
const HARV_AWNS = path(
  EARS.map(([a, r]) => [-14, 0, 14].map((t) => {
    const [x0, y0] = polar(0, SHEAF_TIE_Y, r - 3, a);
    const [x1, y1] = polar(x0, y0, 9, a + t);
    return `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
  }).join('')).join(''),
);
const HARV_TIE = path('M-8 3 Q0 5 8 3 L8 12 Q0 14 -8 12Z');

function harvest(ctx: Ctx, d: Detail): void {
  ctx.translate(0, -1);
  const shield = HARV_SHIELD();
  cel(ctx, shield, GOLD);
  if (d.fine) stroke(ctx, HARV_GLINT(), GOLD.light, 2.5);
  const field = HARV_FIELD();
  cel(ctx, field, SAPPHIRE, 3, 4);
  stroke(ctx, field, OUTLINE, d.lw * 0.6);
  if (d.fine) stroke(ctx, HARV_AWNS(), OUTLINE, 1.4);
  inkedLine(ctx, d.fine ? HARV_STALKS() : HARV_STALKS_SMALL(), WHEAT.shade, d.fine ? 3 : 5, d.lw * 0.8);
  const earPath = d.fine ? HARV_EARS() : HARV_EARS_SMALL();
  cel(ctx, earPath, WHEAT, -1.5, -2);
  if (d.fine) stroke(ctx, HARV_GRAIN(), WHEAT.shade, 1.6);
  stroke(ctx, earPath, OUTLINE, d.lw * 0.8);
  // At small sizes the red tie only muddies the sheaf.
  if (d.fine) {
    fillWith(ctx, HARV_TIE(), TIE);
    stroke(ctx, HARV_TIE(), OUTLINE, d.lw * 0.6);
  }
  stroke(ctx, shield, OUTLINE, d.lw);
}

// ---- 7. Prize Pumpkin: a fat pumpkin wearing a blue first-prize rosette ----

const PUMPKIN: Tone = { base: '#ff9329', shade: '#d6600e', light: '#ffc785' };
const RIBBON: Tone = { base: '#3f7dff', shade: '#2350c4', light: '#a8c4ff' };
const STALK: Tone = { base: '#8aa83c', shade: '#5c7a22', light: '#c4dc7a' };
const PUMP_BACK = path(ellipse(-18, 6, 24, 26) + ellipse(18, 6, 24, 26));
const PUMP_FRONT = path(ellipse(0, 7, 20, 28.5));
const PUMP_RIDGES = path('M-29 -14 Q-36 6 -29 27 M29 -14 Q36 6 29 27');
const PUMP_STEM = path('M-4 -19 C-5 -28 -1 -35 8 -38 L11 -32 C5 -29 4 -25 5 -19Z');
const PUMP_LEAF = path(leaf(-2, -21, -26, -31, 11));
const PUMP_TENDRIL = path('M8 -27 C17 -33 25 -26 20 -22 C17 -19 13 -23 16 -25');
const PUMP_GLINT = path(ellipse(-8, -8, 3, 6));
const ROSETTE_TAILS = path(poly([[17, 26], [10, 48], [16, 44], [20, 49], [25, 28]]) + poly([[27, 28], [29, 49], [34, 44], [40, 47], [33, 25]]));
const ROSETTE = path(tufts(12, 10, 14, 0, 24, 20));
const ROSETTE_SMALL = path(circ(24, 20, 14));
const ROSETTE_HEART = path(circ(24, 20, 6.5));
const ROSETTE_GLINT = path(circ(22, 18, 2));

function prizePumpkin(ctx: Ctx, d: Detail): void {
  ctx.translate(0, -5);
  if (d.fine) {
    const leafPath = PUMP_LEAF();
    cel(ctx, leafPath, LEAF);
    stroke(ctx, leafPath, OUTLINE, d.lw * 0.7);
    stroke(ctx, PUMP_TENDRIL(), STALK.shade, 2);
  }
  const stem = PUMP_STEM();
  cel(ctx, stem, STALK, -1, -1);
  stroke(ctx, stem, OUTLINE, d.lw * 0.8);
  const back = PUMP_BACK();
  cel(ctx, back, PUMPKIN);
  if (d.fine) stroke(ctx, PUMP_RIDGES(), PUMPKIN.shade, 2.5);
  stroke(ctx, back, OUTLINE, d.lw);
  const front = PUMP_FRONT();
  cel(ctx, front, PUMPKIN, -2, -3);
  if (d.fine) fillWith(ctx, PUMP_GLINT(), PUMPKIN.light);
  stroke(ctx, front, OUTLINE, d.lw * 0.9);
  const tails = ROSETTE_TAILS();
  cel(ctx, tails, RIBBON, -1, -1);
  stroke(ctx, tails, OUTLINE, d.lw * 0.7);
  const rosette = d.fine ? ROSETTE() : ROSETTE_SMALL();
  cel(ctx, rosette, RIBBON, -1.5, -2);
  stroke(ctx, rosette, OUTLINE, d.lw * 0.8);
  const heart = ROSETTE_HEART();
  cel(ctx, heart, GOLD, -1, -1.5);
  if (d.fine) fillWith(ctx, ROSETTE_GLINT(), GLINT);
  stroke(ctx, heart, OUTLINE, d.lw * 0.6);
}

// ---- 8. Golden Harvest: a gold cornucopia spilling fruit, on a radiant gold crest ----

const RAYS: Tone = { base: '#fff2a8', shade: '#ffd75a', light: '#ffffff' };
const FOREST = '#1f6b45';
const GH_RAYS = path(star(0, 0, 50, 39, 16, 11.25));
const GH_RAYS_SMALL = path(star(0, 0, 50, 40, 10, 18));
const GH_DISC = path(circ(0, 0, 37));
const GH_FIELD = path(circ(0, 0, 29));
/** The horn: its mouth open to the right, its body sweeping down-left and its thin tip curling up. */
const GH_HORN = path('M7 -11 C-5 -9 -11 -3 -16 -9 C-19 -13 -19 -18 -15 -22 L-19 -24 C-26 -17 -25 -3 -16 6 C-9 12 0 14 7 14Z');
const GH_MOUTH = path(ellipse(7, 1.5, 5, 12.5));
const GH_BANDS = path('M-3 -9 Q-7 2 -3 13 M-11 -6 Q-15 1 -12 8');
const GH_GRAPES = path(circ(11, -9, 4) + circ(17, -12, 4) + circ(14, -4, 4) + circ(20, -6, 4) + circ(23, -12, 3.6));
const GH_FRUIT_LEAF = path(leaf(10, -11, 18, -24, 6));
const GH_TOMATO = path(circ(16, 8, 9));
const GH_TOMATO_SMALL = path(circ(15, 7, 10.5));
const GH_TOMATO_GLINT = path(ellipse(13, 4.5, 2.8, 2));
const GH_SPARKLES = path(star(36, -34, 6, 1.7, 4) + star(-38, 30, 5, 1.5, 4));
const GH_DISC_GLINT = path('M-32 -12 A34 34 0 0 1 -12 -32');
const TOMATO: Tone = { base: '#ff4a3a', shade: '#c8261c', light: '#ffa79e' };

function goldenHarvest(ctx: Ctx, d: Detail): void {
  const rays = d.fine ? GH_RAYS() : GH_RAYS_SMALL();
  cel(ctx, rays, RAYS, -2, -3);
  stroke(ctx, rays, OUTLINE, d.lw * 0.8);
  const disc = GH_DISC();
  cel(ctx, disc, GOLD);
  if (d.fine) stroke(ctx, GH_DISC_GLINT(), GOLD.light, 2.5);
  stroke(ctx, disc, OUTLINE, d.lw);
  const field = GH_FIELD();
  fillWith(ctx, field, FOREST);
  stroke(ctx, field, OUTLINE, d.lw * 0.6);
  if (d.fine) {
    const grapes = GH_GRAPES();
    fillWith(ctx, grapes, '#9a4fd8');
    stroke(ctx, grapes, OUTLINE, d.lw * 0.5);
    fillWith(ctx, GH_FRUIT_LEAF(), LEAF.base);
    stroke(ctx, GH_FRUIT_LEAF(), OUTLINE, d.lw * 0.5);
  }
  const horn = GH_HORN();
  cel(ctx, horn, GOLD, -2, -3);
  if (d.fine) stroke(ctx, GH_BANDS(), GOLD.shade, 2.2);
  stroke(ctx, horn, OUTLINE, d.lw * 0.8);
  fillWith(ctx, GH_MOUTH(), '#8a5a12');
  stroke(ctx, GH_MOUTH(), OUTLINE, d.lw * 0.6);
  const tomato = d.fine ? GH_TOMATO() : GH_TOMATO_SMALL();
  cel(ctx, tomato, TOMATO, -1.5, -2);
  if (d.fine) fillWith(ctx, GH_TOMATO_GLINT(), GLINT);
  stroke(ctx, tomato, OUTLINE, d.lw * 0.7);
  if (d.fine) {
    fillWith(ctx, GH_SPARKLES(), '#ffffff');
    stroke(ctx, GH_SPARKLES(), OUTLINE, d.lw * 0.4);
  }
}

// ---- Unranked: a plain grey luggage tag with a "?" ----

const PAPER: Tone = { base: '#d6d1c9', shade: '#aaa398', light: '#f2efea' };
const UN_STRING = path('M-31 0 C-40 -18 -24 -34 -10 -30');
const UN_TAG = path('M-23 -27 L36 -27 Q44 -27 44 -19 L44 19 Q44 27 36 27 L-23 27 L-45 6 L-45 -6Z');
const UN_BORDER = path('M-19 -20 L35 -20 Q37 -20 37 -18 L37 18 Q37 20 35 20 L-19 20 L-37 5 L-37 -5Z');
const UN_EYELET = path(circ(-31, 0, 7) + circ(-31, 0, 4));
const UN_Q = path('M-1 -8 Q-1 -17 8 -17 Q17 -17 17 -9 Q17 -3 8 0 L8 5');
const UN_DOT = path(circ(8, 14, 3.6));
const UN_DOT_SMALL = path(circ(8, 15, 5));

function unranked(ctx: Ctx, d: Detail): void {
  ctx.rotate(-0.14);
  inkedLine(ctx, UN_STRING(), '#a39a8e', d.fine ? 3 : 5, d.lw * 0.9);
  const tag = UN_TAG();
  cel(ctx, tag, PAPER);
  if (d.fine) {
    ctx.setLineDash([5, 4]);
    stroke(ctx, UN_BORDER(), PAPER.shade, 1.8);
    ctx.setLineDash([]);
    fillWith(ctx, UN_EYELET(), '#9a9286', 'evenodd');
    stroke(ctx, UN_EYELET(), OUTLINE, d.lw * 0.5);
    inkedLine(ctx, UN_Q(), '#ffffff', 6, d.lw * 1.4);
    fillWith(ctx, UN_DOT(), '#ffffff');
    stroke(ctx, UN_DOT(), OUTLINE, d.lw * 0.7);
  } else {
    stroke(ctx, UN_Q(), OUTLINE, 9);
    fillWith(ctx, UN_DOT_SMALL(), OUTLINE);
  }
  stroke(ctx, tag, OUTLINE, d.lw);
}

const TIER_ART: Record<RankTier, (ctx: Ctx, d: Detail) => void> = {
  seed,
  sprout,
  seedling,
  sapling,
  bloom,
  harvest,
  'prize-pumpkin': prizePumpkin,
  'golden-harvest': goldenHarvest,
};

/**
 * Outline width in CSS px for a badge `size` px tall, drawn where 1 CSS px is `deviceScale` device
 * px. Relatively heavier at small sizes so silhouettes stay crisp; below `DETAIL_MIN` it snaps to
 * whole device pixels (at least one) so a 20 px badge has clean edges at DPR 1.
 */
export function outlineWidth(size: number, deviceScale: number): number {
  if (size >= DETAIL_MIN) return Math.min(4.5, Math.max(2, size * 0.035));
  const scale = deviceScale > 0 && Number.isFinite(deviceScale) ? deviceScale : 1;
  return Math.max(1, Math.round(Math.max(1.2, size * 0.07) * scale)) / scale;
}

/**
 * Draws `badge` centred on (x, y), `size` px tall (and at most as wide). Unranked badges draw the
 * grey "?" tag whatever the tier. Restores all the canvas state it changes.
 */
export function drawRankBadge(ctx: Ctx, badge: RankBadge, x: number, y: number, size: number): void {
  const k = size / 100;
  const fine = size >= DETAIL_MIN;
  // The current transform's scale (DPR and any caller zoom) lets small outlines snap to device px.
  const t = ctx.getTransform();
  const px = outlineWidth(size, Math.hypot(t.a, t.b));
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  (badge.unranked ? unranked : TIER_ART[badge.tier])(ctx, { lw: px / k, fine });
  ctx.restore();
}

/** The badge's accessible name: the tier name, or "Unranked". */
export function rankBadgeLabel(badge: RankBadge): string {
  if (badge.unranked) return 'Unranked';
  return RANK_TIERS.find((t) => t.id === badge.tier)?.name ?? badge.tier;
}

/** A hover hint for the badge: the tier name, or how to earn one. */
export function rankBadgeTitle(badge: RankBadge): string {
  return badge.unranked ? `Unranked: play ${RANKED_MIN_GAMES} ranked matches to get a rank` : rankBadgeLabel(badge);
}

/** How many rendered bitmaps `rankBadgeCanvas` keeps; the least recently used is dropped first. */
export const BADGE_CACHE_MAX = 64;
/** Rendered bitmaps keyed by look, whole CSS size and DPR, in least-recently-used order. */
const bitmaps = new Map<string, HTMLCanvasElement>();

/**
 * The badge as a canvas `cssSize` px square (rounded to whole px) for the DOM, sharp on HiDPI
 * screens (DPR capped at 2). Each look/size/DPR is drawn once and kept in a small LRU cache; every
 * call returns a fresh canvas that copies that bitmap. A size that rounds to nothing (≤ 0, NaN,
 * infinite) gives an empty, labelled canvas.
 */
export function rankBadgeCanvas(badge: RankBadge, cssSize: number): HTMLCanvasElement {
  const css = Math.round(cssSize);
  const ok = Number.isFinite(css) && css > 0;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const px = ok ? Math.round(css * dpr) : 0;
  const out = document.createElement('canvas');
  out.width = px;
  out.height = px;
  out.style.width = `${ok ? css : 0}px`;
  out.style.height = `${ok ? css : 0}px`;
  out.className = 'rank-badge-art';
  out.setAttribute('role', 'img');
  out.setAttribute('aria-label', rankBadgeLabel(badge));
  // Environments without Canvas 2D (tests under jsdom) get the labelled, blank canvas.
  if (!(px > 0) || typeof Path2D === 'undefined') return out;
  const key = `${badge.unranked ? 'unranked' : badge.tier}|${css}|${dpr}`;
  let src = bitmaps.get(key);
  if (src) {
    // Re-insert: Map order is the LRU order.
    bitmaps.delete(key);
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) return out;
    ctx.scale(px / css, px / css);
    drawRankBadge(ctx, badge, css / 2, css / 2, css);
    src = canvas;
    if (bitmaps.size >= BADGE_CACHE_MAX) bitmaps.delete(bitmaps.keys().next().value!);
  }
  bitmaps.set(key, src);
  out.getContext('2d')?.drawImage(src, 0, 0);
  return out;
}
