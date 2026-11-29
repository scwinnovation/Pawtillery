/**
 * Rank insignia: eight cat-themed badges that climb from a cardboard kitten tag to a gold-and-ruby
 * lion crest, plus the grey "?" luggage tag for unranked players. Each tier has its own silhouette
 * so they tell apart without colour. Badge units: a 100×100 box centred on the origin; the draw
 * call scales it to `size`. Below `DETAIL_MIN` CSS px the fine detail (glints, stitches, rivets,
 * secondary whiskers) is dropped and outlines get relatively heavier so the shape still reads.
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
/** A cat pawprint (pad + four toes) centred near (cx, cy), about 30·s units across. */
function paw(cx: number, cy: number, s: number): string {
  const X = (v: number): string => f(cx + v * s);
  const Y = (v: number): string => f(cy + v * s);
  const pad =
    `M${X(0)} ${Y(0)}C${X(6)} ${Y(0)} ${X(12)} ${Y(6)} ${X(11.5)} ${Y(11)}` +
    `C${X(11)} ${Y(15.5)} ${X(5)} ${Y(14.5)} ${X(0)} ${Y(13)}` +
    `C${X(-5)} ${Y(14.5)} ${X(-11)} ${Y(15.5)} ${X(-11.5)} ${Y(11)}` +
    `C${X(-12)} ${Y(6)} ${X(-6)} ${Y(0)} ${X(0)} ${Y(0)}Z`;
  const toes = [[-13, -1, 4.2, 5.2], [-5, -8, 4.4, 5.6], [5, -8, 4.4, 5.6], [13, -1, 4.2, 5.2]]
    .map(([x, y, rx, ry]) => ellipse(cx + x! * s, cy + y! * s, rx! * s, ry! * s))
    .join('');
  return pad + toes;
}
/** The part of circle A outside circle B, where B sits above A: a crescent with its horns up. */
function crescentUp(ay: number, ar: number, by: number, br: number): string {
  // Intersection height of x² + (y-ay)² = ar² and x² + (y-by)² = br².
  const y = (ar * ar - br * br - ay * ay + by * by) / (2 * (by - ay));
  const x = Math.sqrt(ar * ar - (y - ay) ** 2);
  return `M${f(-x)} ${f(y)}A${f(ar)} ${f(ar)} 0 1 0 ${f(x)} ${f(y)}A${f(br)} ${f(br)} 0 0 1 ${f(-x)} ${f(y)}Z`;
}
/** A ring of `n` rounded tufts between radius `inner` and `outer`. */
function tufts(n: number, inner: number, outer: number, turn = 0): string {
  let d = '';
  for (let i = 0; i < n; i++) {
    const a0 = turn + (i * 360) / n;
    const a1 = turn + ((i + 1) * 360) / n;
    const [x0, y0] = polar(0, 0, inner, a0);
    const [c1x, c1y] = polar(0, 0, outer * 1.04, a0 + (a1 - a0) * 0.2);
    const [c2x, c2y] = polar(0, 0, outer * 1.04, a0 + (a1 - a0) * 0.8);
    const [x1, y1] = polar(0, 0, inner, a1);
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

// ---- 1. Kitten: a little round cardboard tag with a pink pawprint ----

const KITTEN_TONE: Tone = { base: '#f6c48c', shade: '#dc9c5c', light: '#ffe4c2' };
const KITTEN_RING = path(circ(0, -30, 9.5) + circ(0, -30, 4.5));
const KITTEN_TAG = path(circ(0, 6, 33));
const KITTEN_STITCH = path(circ(0, 6, 27));
const KITTEN_PAW = path(paw(0, 3, 1.3));
const KITTEN_GAME_SMALL = path(paw(0, 1, 1.5));
const KITTEN_BEANS = path(ellipse(-3, 9, 4, 2.2) + circ(-7.5, -8, 1.6) + circ(4.5, -8, 1.6));
const KITTEN_GLINT = path(ellipse(-16, -12, 6, 3.5));

function kitten(ctx: Ctx, d: Detail): void {
  ctx.translate(0, 2);
  fillWith(ctx, KITTEN_RING(), '#c9a25e', 'evenodd');
  stroke(ctx, KITTEN_RING(), OUTLINE, d.lw * 0.8);
  const tag = KITTEN_TAG();
  cel(ctx, tag, KITTEN_TONE);
  if (d.fine) {
    ctx.setLineDash([4, 4]);
    stroke(ctx, KITTEN_STITCH(), KITTEN_TONE.shade, 1.8);
    ctx.setLineDash([]);
    fillWith(ctx, KITTEN_PAW(), '#ff7ab0');
    stroke(ctx, KITTEN_PAW(), OUTLINE, d.lw * 0.55);
    fillWith(ctx, KITTEN_BEANS(), '#ffc2da');
    fillWith(ctx, KITTEN_GLINT(), GLINT);
  } else {
    fillWith(ctx, KITTEN_GAME_SMALL(), '#e2477f');
  }
  stroke(ctx, tag, OUTLINE, d.lw);
}

// ---- 2. Alley Cat: a dented, rusty tin tag on a bit of twine, with a stamped pawprint ----

const TIN: Tone = { base: '#b7c6d6', shade: '#8494a8', light: '#eef4fa' };
const ALLEY_TWINE = path('M-19 -21 C-26 -36 -12 -46 -4 -38');
const ALLEY_TIN = path(
  'M-23 -31 L7 -32 L13 -24 L19 -27 Q30 -29 30 -19 L31 24 Q31 33 22 33 L-22 34 Q-31 34 -31 25 L-30 -22 Q-30 -31 -23 -31Z',
);
const ALLEY_RIM = path(
  'M-19 -24 L4 -25 L11 -17 L22 -20 Q24 -20 24 -16 L24.5 21 Q24.5 26 20 26 L-19 26.5 Q-24 26.5 -24 22 L-23.5 -19 Q-23.5 -24 -19 -24Z',
);
const ALLEY_HOLE = path(circ(-19, -21, 4.5));
const ALLEY_PAW = path(paw(2, -1, 1.1));
const ALLEY_GAME_SMALL = path(paw(2, -3, 1.35));
const ALLEY_RUST = path(ellipse(18, 23, 5, 3) + ellipse(-23, 9, 2.5, 4) + ellipse(24, -10, 2, 3));
const ALLEY_CREASE = path('M12 -20 L7 -13 M18 -21 L20 -15');

function alleyCat(ctx: Ctx, d: Detail): void {
  ctx.translate(0, 4);
  ctx.rotate(-0.12);
  inkedLine(ctx, ALLEY_TWINE(), '#c48543', d.fine ? 3.5 : 5, d.lw * 0.9);
  const tin = ALLEY_TIN();
  cel(ctx, tin, TIN);
  if (d.fine) {
    stroke(ctx, ALLEY_RIM(), TIN.shade, 2);
    fillWith(ctx, ALLEY_RUST(), '#d9772e');
    stroke(ctx, ALLEY_CREASE(), TIN.shade, 2);
    // Stamped: a light lip below-right, the dent itself in shade.
    ctx.save();
    ctx.translate(1.2, 1.5);
    fillWith(ctx, ALLEY_PAW(), TIN.light);
    ctx.restore();
    fillWith(ctx, ALLEY_PAW(), '#6f7f94');
  } else {
    fillWith(ctx, ALLEY_GAME_SMALL(), '#5d6b80');
  }
  fillWith(ctx, ALLEY_HOLE(), HOLE);
  stroke(ctx, ALLEY_HOLE(), OUTLINE, d.lw * 0.5);
  stroke(ctx, tin, OUTLINE, d.lw);
}

// ---- 3. House Cat: a bronze jingle bell on a red collar ----

const BRONZE: Tone = { base: '#e39a52', shade: '#b0662a', light: '#ffd39c' };
const COLLAR: Tone = { base: '#ff4d5e', shade: '#c8283a', light: '#ff9aa5' };
const HOUSE_COLLAR = path('M-47 -34 Q0 -13 47 -34 L47 -19 Q0 2 -47 -19Z');
const HOUSE_STITCH = path('M-44 -27 Q0 -6 44 -27');
const HOUSE_LOOP = path(circ(0, -11, 7) + circ(0, -11, 3));
const HOUSE_BELL = path(circ(0, 15, 25));
const HOUSE_RIDGE = path('M-24.5 9 Q0 19 24.5 9 L24.9 14 Q0 24 -24.9 14Z');
const HOUSE_SLOT_HOLE = path(circ(0, 26, 4.5));
const HOUSE_SLOT = path('M0 28 L0 38');
const HOUSE_GLINT = path(ellipse(-11, 0, 6.5, 4));

function houseCat(ctx: Ctx, d: Detail): void {
  const collar = HOUSE_COLLAR();
  cel(ctx, collar, COLLAR, -2, -3);
  if (d.fine) {
    ctx.setLineDash([4, 4]);
    stroke(ctx, HOUSE_STITCH(), COLLAR.light, 1.8);
    ctx.setLineDash([]);
  }
  stroke(ctx, collar, OUTLINE, d.lw);
  fillWith(ctx, HOUSE_LOOP(), '#c9a25e', 'evenodd');
  stroke(ctx, HOUSE_LOOP(), OUTLINE, d.lw * 0.7);
  const bell = HOUSE_BELL();
  cel(ctx, bell, BRONZE, -4, -5);
  if (d.fine) {
    fillWith(ctx, HOUSE_RIDGE(), BRONZE.shade);
    stroke(ctx, HOUSE_RIDGE(), OUTLINE, d.lw * 0.5);
    fillWith(ctx, HOUSE_GLINT(), GLINT);
  }
  stroke(ctx, HOUSE_SLOT(), HOLE, d.fine ? 4 : 7);
  fillWith(ctx, HOUSE_SLOT_HOLE(), HOLE);
  stroke(ctx, bell, OUTLINE, d.lw);
}

// ---- 4. Tomcat: a silver shield with crossed whiskers over a pink nose ----

const SILVER: Tone = { base: '#e2e8f0', shade: '#a7b2c2', light: '#ffffff' };
const MEADOW: Tone = { base: '#4fbf3c', shade: '#2f8f2a', light: '#9be08a' };
const TOM_SHIELD = path('M-36 -40 Q-18 -33 0 -42 Q18 -33 36 -40 L36 -6 C36 18 18 34 0 45 C-18 34 -36 18 -36 -6Z');
const TOM_FIELD = path('M-27 -30 Q-13 -25 0 -32 Q13 -25 27 -30 L27 -6 C27 13 13 26 0 35 C-13 26 -27 13 -27 -6Z');
const TOM_WHISKERS = path('M-20 -16 Q2 -6 19 21 M20 -16 Q-2 -6 -19 21');
const TOM_NOSE = path('M-7 -1 L7 -1 L0 7Z');
const TOM_NOSE_SMALL = path('M-10 -3 L10 -3 L0 9Z');
const TOM_RIVETS = path(circ(-30, -32, 2.5) + circ(30, -32, 2.5) + circ(0, 39, 2.5));
const TOM_GLINT = path('M-31 -30 L-31 -8 C-31 4 -28 12 -24 18');

function tomcat(ctx: Ctx, d: Detail): void {
  const shield = TOM_SHIELD();
  cel(ctx, shield, SILVER);
  if (d.fine) stroke(ctx, TOM_GLINT(), SILVER.light, 2.5);
  const field = TOM_FIELD();
  cel(ctx, field, MEADOW, 3, 4);
  stroke(ctx, field, OUTLINE, d.lw * 0.6);
  if (d.fine) {
    inkedLine(ctx, TOM_WHISKERS(), '#ffffff', 5, d.lw * 0.9);
    fillWith(ctx, TOM_NOSE(), '#ff6f8e');
    stroke(ctx, TOM_NOSE(), OUTLINE, d.lw * 0.6);
    fillWith(ctx, TOM_RIVETS(), SILVER.shade);
    stroke(ctx, TOM_RIVETS(), OUTLINE, 1.2);
  } else {
    inkedLine(ctx, TOM_WHISKERS(), '#ffffff', 6, d.lw * 0.7);
    fillWith(ctx, TOM_NOSE_SMALL(), '#ff6f8e');
    stroke(ctx, TOM_NOSE_SMALL(), OUTLINE, d.lw * 0.5);
  }
  stroke(ctx, shield, OUTLINE, d.lw);
}

// ---- 5. Prowler: a pale crescent moon crowning an amethyst cat-eye crest, eyes glowing inside ----

const AMETHYST: Tone = { base: '#a66bff', shade: '#7438d0', light: '#dcc0ff' };
const MOON: Tone = { base: '#fff0a0', shade: '#e8c24e', light: '#ffffff' };
const PROWL_ALMOND = path('M-47 18 C-28 -12 28 -12 47 18 C28 48 -28 48 -47 18Z');
const PROWL_FIELD = path('M-36 18 C-21 -2 21 -2 36 18 C21 38 -21 38 -36 18Z');
const PROWL_EYES = path('M-23 18 Q-13 6 -4 18 Q-13 30 -23 18Z M23 18 Q13 6 4 18 Q13 30 23 18Z');
const PROWL_PUPILS = path('M-13.5 10 Q-10.5 18 -13.5 26 Q-16.5 18 -13.5 10Z M13.5 10 Q16.5 18 13.5 26 Q10.5 18 13.5 10Z');
const PROWL_EYE_GLINT = path(circ(-16.5, 15, 1.8) + circ(10.5, 15, 1.8));
const PROWL_MOON = path(crescentUp(-21, 25, -31, 23));
const PROWL_MOON_SMALL = path(crescentUp(-19, 25, -31, 21));
const PROWL_TWINKLE = path(star(37, -24, 6, 1.8, 4) + star(-38, -16, 4.5, 1.4, 4));

function prowler(ctx: Ctx, d: Detail): void {
  ctx.translate(0, 2);
  const almond = PROWL_ALMOND();
  cel(ctx, almond, AMETHYST);
  fillWith(ctx, PROWL_FIELD(), '#2e1f5c');
  stroke(ctx, PROWL_FIELD(), OUTLINE, d.lw * 0.5);
  fillWith(ctx, PROWL_EYES(), '#d8ff5a');
  fillWith(ctx, PROWL_PUPILS(), OUTLINE);
  if (d.fine) fillWith(ctx, PROWL_EYE_GLINT(), '#ffffff');
  stroke(ctx, almond, OUTLINE, d.lw);
  const moon = d.fine ? PROWL_MOON() : PROWL_MOON_SMALL();
  cel(ctx, moon, MOON, 2, -3);
  stroke(ctx, moon, OUTLINE, d.lw);
  if (d.fine) {
    fillWith(ctx, PROWL_TWINKLE(), MOON.base);
    stroke(ctx, PROWL_TWINKLE(), OUTLINE, d.lw * 0.5);
  }
}

// ---- 6. Night Hunter: a sapphire star with cat ears and a gold star in its night-sky heart ----

const SAPPHIRE: Tone = { base: '#4f6bff', shade: '#2c3fc4', light: '#a9b8ff' };
function earStar(): string {
  const at = (r: number, deg: number): [number, number] => polar(0, 3, r, deg);
  return poly([
    at(47, -122), [0, -17], at(47, -58), at(25, -32),
    at(47, -8), at(23, 26), at(47, 58), at(23, 90),
    at(47, 122), at(23, 154), at(47, 188), at(25, 212),
  ]);
}
const NIGHT_STAR = path(earStar());
const NIGHT_EARS_IN = path('M-20 -14 L-23 -33 L-8 -17Z M20 -14 L23 -33 L8 -17Z');
const NIGHT_DISC = path(circ(0, 6, 16));
const NIGHT_GOLD = path(star(0, 6.5, 11, 4.6, 5));
const NIGHT_GOLD_SMALL = path(star(0, 7, 14, 6, 5));
const NIGHT_GLINT = path('M-38 -3 L-24 0');

function nightHunter(ctx: Ctx, d: Detail): void {
  const body = NIGHT_STAR();
  cel(ctx, body, SAPPHIRE);
  fillWith(ctx, NIGHT_EARS_IN(), '#ffb3c6');
  if (d.fine) {
    stroke(ctx, NIGHT_GLINT(), SAPPHIRE.light, 2.5);
    fillWith(ctx, NIGHT_DISC(), '#1d2452');
    stroke(ctx, NIGHT_DISC(), OUTLINE, d.lw * 0.6);
    cel(ctx, NIGHT_GOLD(), { base: '#ffcf3a', shade: '#d99a12', light: '#fff2a8' }, -1, -1.5);
    stroke(ctx, NIGHT_GOLD(), OUTLINE, d.lw * 0.45);
  } else {
    fillWith(ctx, NIGHT_GOLD_SMALL(), '#ffcf3a');
    stroke(ctx, NIGHT_GOLD_SMALL(), OUTLINE, d.lw * 0.45);
  }
  stroke(ctx, body, OUTLINE, d.lw);
}

// ---- 7. Big Cat: a crowned gold crest, tiger-striped, with two fangs bared below ----

const GOLD: Tone = { base: '#ffcf3a', shade: '#d99a12', light: '#fff2a8' };
const TIGER: Tone = { base: '#ff8a1f', shade: '#d9600f', light: '#ffc27a' };
const BIG_CROWN = path('M-26 -22 L-31 -41 L-14 -31 L0 -45 L14 -31 L31 -41 L26 -22Z');
const BIG_CROWN_BALLS = path(circ(-31, -41, 3.8) + circ(0, -45, 3.8) + circ(31, -41, 3.8));
const BIG_CROWN_GEM = path(ellipse(0, -28, 4, 4.6));
const BIG_FANGS = path('M-21 22 L-11 49 L-1 28Z M21 22 L11 49 L1 28Z');
const BIG_CREST = path('M-41 -27 Q0 -35 41 -27 C43 6 31 29 0 40 C-31 29 -43 6 -41 -27Z');
const BIG_FIELD = path('M-31 -18 Q0 -25 31 -18 C32 3 23 20 0 29 C-23 20 -32 3 -31 -18Z');
const BIG_STRIPES = path('M-34 -10 L-15 -5 M-32 5 L-16 6 M-27 17 L-14 14 M34 -10 L15 -5 M32 5 L16 6 M27 17 L14 14 M-5 -22 L-3 -11 M5 -22 L3 -11');
const BIG_STRIPES_SMALL = path('M-34 -8 L-13 -3 M-30 9 L-14 8 M34 -8 L13 -3 M30 9 L14 8');
const BIG_GLINT = path('M-36 -22 C-36 -6 -32 8 -24 18');

function bigCat(ctx: Ctx, d: Detail): void {
  ctx.translate(0, 1);
  const fangs = BIG_FANGS();
  fillWith(ctx, fangs, '#ffffff');
  stroke(ctx, fangs, OUTLINE, d.lw * 0.8);
  const crown = BIG_CROWN();
  cel(ctx, crown, GOLD, -2, -3);
  stroke(ctx, crown, OUTLINE, d.lw * 0.9);
  if (d.fine) {
    fillWith(ctx, BIG_CROWN_BALLS(), GOLD.base);
    stroke(ctx, BIG_CROWN_BALLS(), OUTLINE, d.lw * 0.6);
  }
  const crest = BIG_CREST();
  cel(ctx, crest, GOLD);
  if (d.fine) stroke(ctx, BIG_GLINT(), GOLD.light, 2.5);
  const field = BIG_FIELD();
  cel(ctx, field, TIGER, 3, 4);
  ctx.save();
  ctx.clip(field);
  if (d.fine) stroke(ctx, BIG_STRIPES(), OUTLINE, 5);
  else stroke(ctx, BIG_STRIPES_SMALL(), OUTLINE, 7);
  ctx.restore();
  stroke(ctx, field, OUTLINE, d.lw * 0.6);
  stroke(ctx, crest, OUTLINE, d.lw);
  if (d.fine) {
    fillWith(ctx, BIG_CROWN_GEM(), '#38d39a');
    stroke(ctx, BIG_CROWN_GEM(), OUTLINE, d.lw * 0.5);
  }
}

// ---- 8. Lion Heart: a radiant mane of gold around a ruby heart ----

const RAYS: Tone = { base: '#fff2a8', shade: '#ffd75a', light: '#ffffff' };
const MANE: Tone = { base: '#ff9a2a', shade: '#d9640f', light: '#ffc777' };
const RUBY: Tone = { base: '#ff2d55', shade: '#b0102e', light: '#ff9bb0' };
const LION_RAYS = path(star(0, 0, 48, 36, 12, 15));
const LION_RAYS_SMALL = path(star(0, 0, 48, 38, 8, 22.5));
const LION_MANE = path(tufts(14, 33, 42));
const LION_MANE_SMALL = path(tufts(10, 34, 43));
const LION_MANE_LINES = path(
  Array.from({ length: 14 }, (_, i) => {
    const [x0, y0] = polar(0, 0, 28, (i * 360) / 14 + 12.9);
    const [x1, y1] = polar(0, 0, 35, (i * 360) / 14 + 12.9);
    return `M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`;
  }).join(''),
);
const LION_DISC = path(circ(0, 0, 26));
const LION_HEART = path(
  'M0 17 C-7 12 -19 4 -19 -5 C-19 -13 -13 -17 -7.5 -17 C-3.5 -17 -1 -14 0 -11 C1 -14 3.5 -17 7.5 -17 C13 -17 19 -13 19 -5 C19 4 7 12 0 17Z',
);
const LION_HEART_FACET = path('M-12 -9 C-12 -12 -9 -13 -7 -13');
const LION_SPARKLE = path(star(9, -8, 6, 1.6, 4));

function lionHeart(ctx: Ctx, d: Detail): void {
  const rays = d.fine ? LION_RAYS() : LION_RAYS_SMALL();
  cel(ctx, rays, RAYS, -2, -3);
  stroke(ctx, rays, OUTLINE, d.lw * 0.8);
  const mane = d.fine ? LION_MANE() : LION_MANE_SMALL();
  cel(ctx, mane, MANE);
  stroke(ctx, mane, OUTLINE, d.lw);
  const disc = LION_DISC();
  cel(ctx, disc, GOLD);
  if (d.fine) stroke(ctx, LION_MANE_LINES(), MANE.shade, 2.2);
  stroke(ctx, disc, OUTLINE, d.lw * 0.8);
  const heart = LION_HEART();
  cel(ctx, heart, RUBY, -2.5, -3);
  if (d.fine) {
    stroke(ctx, LION_HEART_FACET(), RUBY.light, 2.6);
    fillWith(ctx, LION_SPARKLE(), '#ffffff');
  }
  stroke(ctx, heart, OUTLINE, d.lw * 0.9);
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
  seed: kitten,
  sprout: alleyCat,
  seedling: houseCat,
  sapling: tomcat,
  bloom: prowler,
  harvest: nightHunter,
  'prize-pumpkin': bigCat,
  'golden-harvest': lionHeart,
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
