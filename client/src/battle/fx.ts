/**
 * The battle's effects: blasts, flashes, particles, strikes, damage numbers, comic lettering, muzzle
 * flashes, and the trauma and firing kick behind the screen shake. The scene feeds it impacts and
 * draws it in two passes: `drawWorld` (camera transform applied) and `drawScreen` (CSS px).
 *
 * Two clocks:
 * - The world clock (`now` in `impact`, `dust`, `strike`, `muzzle`, `update`) is the scene's
 *   presentation-paced time: it stands still during a hit-stop, so blasts and particles hold too.
 * - A real clock, kept here from `update`'s `dtMs`, runs the screen flash, a blast's white flash
 *   disc, the lettering, the damage numbers, the trauma decay and the firing camera kick.
 *
 * Recipes build timed and lingering effects from generic primitives on the world clock: `later`
 * (a timer), `pulse` (a flare or ring within a radius), `link` (a vine thread between two points),
 * `decal` (a mark on the ground), `column` (a beam or targeting line down a column) and `skyDim`
 * (the whole view darkened). `clearTransient` drops pending timers, threads, decals, targeting
 * lines and the dim; `shotEnded` cancels the timers and fades the decals out, so no follow-on
 * crosses into the next turn.
 *
 * Everything is pooled: nothing is allocated per frame.
 */
import { WEAPONS, type VehicleId } from '@game/shared';
import { OUTLINE } from '../art';
import { drawAimLine, drawBeam } from '../art/fx/beam';
import { BLAST_MS, CORE_GROW_MS, GLOW_MS, drawBlast, drawImpactGlow, drawScreenFlash, screenFlashAlpha, type BlastStyle } from '../art/fx/blast';
import { easeOutElastic, easeOutQuad } from '../art/fx/ease';
import { FAMILY_FX } from '../art/fx/families';
import { spawnDust, type DustLook } from '../art/fx/families/base';
import { chiliBeam } from '../art/fx/families/chili-blaster';
import { LETTER_MS, LETTER_PEAK, WORDS, drawLettering, letterHalfH, letterHalfW } from '../art/fx/lettering';
import { PULSE_MS, drawDecal, drawLink, drawPulse, type DecalKind, type PulseKind } from '../art/fx/marks';
import { CAM_KICK_PX, MUZZLE_MS, camKickAt, drawMuzzleFlash } from '../art/fx/muzzle';
import { Particles } from '../art/fx/particles';
import type { Camera } from './camera';
import type { Impact } from './impact-plan';
import { HIT_TOP, hitZone, newPlacement, placeLetter, type Box } from './letter-layout';
import type { MotionLook } from './motion';
import { DIRECT_TRAUMA, PHONE_SHAKE, TRAUMA, Trauma } from './shake';

type Ctx = CanvasRenderingContext2D;

const FONT = 'ui-rounded, "Nunito", "Segoe UI Rounded", system-ui, sans-serif';
const NUMBER_MS = 1000;
/** The full-power glint: how long it lives (real ms), its pool size, and its half-size (world units) at the peak. */
export const GLINT_MS = 200;
const GLINT_POOL = 6;
const GLINT_R = 15;
const NUMBER_POP_MS = 180;
/** The numbers' pop at its biggest (`numberPop`). */
const NUMBER_POP_PEAK = 1.25;
const NUMBER_PX = 38;
const PHONE_NUMBER_PX = 30;
const BIG_NUMBER_PX = 48;
const PHONE_BIG_NUMBER_PX = 38;
/** A direct hit at least this big gets the big number and its tag. */
const BIG_DIRECT = 300;
const TAG_PX = 18;
const PHONE_TAG_PX = 14;
const LETTER_PX = 46;
const PHONE_LETTER_PX = 28;
/** Gap between the lettering and what it keeps off (a hit unit, the blast core, a number), and to the view's edge (px). */
const LETTER_GAP = 8;
/** The blast core the lettering keeps off: this × the blast radius about the impact. */
const CORE_R = 0.6;
/**
 * A word whose spot moves this far at once (px, relative to its blast: placed afresh because it was
 * squeezed out) glides there over GLIDE_MS of real time (smoothstep) rather than jump.
 */
const GLIDE_FROM = 24;
const GLIDE_MS = 160;
/** Hit units remembered for the live word's placement. */
const MAX_HITS = 8;
const EMBER_COLOR = '#ff7a2e';
const EMBER_HZ = 6;
const EMBER_MS = 1500;
const WISP_COLOR = '#c9c2d4';
/** Dust where no family's own applies (an item's teleport, a family without dust). */
const GENERIC_DUST: DustLook = { puff: '#f0dcbc', kind: 'chunk', bits: ['#7a5230'] };
const MAX_BLASTS = 16;
const MAX_COLUMNS = 4;
const MAX_NUMBERS = 16;
const MAX_MUZZLES = 4;
const MAX_PULSES = 32;
const MAX_LINKS = 8;
const MAX_DECALS = 16;
/** The targeting line's colour when the shooter's team is unknown. */
export const DEFAULT_SHOT_COLOR = '#ffffff';
/** `solidTop` walks up at most this far. */
const MAX_DIG = 2000;
/** Pending `later` timers; more are dropped. */
export const MAX_LATER = 32;
/**
 * Late: an event that comes due this far behind the presentation clock (frames stopped: a hidden
 * tab, a late join) plays silently, and a `later` timer this far behind the world clock is dropped.
 */
export const LATE_MS = 250;
const NOOP = (): void => {};
/** Once the shot ends, the decals still on the ground fade out over this long (world ms). */
export const DECAL_CUT_MS = 250;
/** Muzzle smoke: 3–5 puffs living 450 ms, drifting out along the barrel. */
const MUZZLE_SMOKE_MS = 450;
const MUZZLE_SMOKE_SPEED = 90;
/** A Special Shot's muzzle flash is this much bigger. */
const SS_FLASH = 2;
/** The sky dim comes in over this long and goes over this long after its end. */
const DIM_IN_MS = 150;
const DIM_OUT_MS = 200;
const DIM_COLOR = '#140f2a';
/** A beam column is culled this far either side of its centre (its glow). */
const COLUMN_CULL = 60;

export type NumberKind = 'damage' | 'direct' | 'heal';

const NUMBER_COLOR: Record<NumberKind, string> = { damage: '#ff5a64', direct: '#ffcf3a', heal: '#6ee36e' };

/**
 * How a damage or heal number looks: 38 px (30 on a phone); a direct hit of 300+ is 48 px (38) with
 * a "DIRECT!" tag of `tagPx` 18 px (14).
 */
export function numberStyle(
  amount: number, kind: NumberKind, phone = false,
): { px: number; tag: string | null; tagPx: number; color: string } {
  const big = kind === 'direct' && amount >= BIG_DIRECT;
  const px = big ? (phone ? PHONE_BIG_NUMBER_PX : BIG_NUMBER_PX) : (phone ? PHONE_NUMBER_PX : NUMBER_PX);
  return { px, tag: big ? 'DIRECT!' : null, tagPx: phone ? PHONE_TAG_PX : TAG_PX, color: NUMBER_COLOR[kind] };
}

/** The numbers' pop: 0.4 → 1.25 → 1.0 over 180 ms (the peak at two thirds). */
function numberPop(ageMs: number): number {
  const peakAt = (NUMBER_POP_MS * 2) / 3;
  if (ageMs < peakAt) return 0.4 + (NUMBER_POP_PEAK - 0.4) * easeOutQuad(Math.max(0, ageMs) / peakAt);
  if (ageMs < NUMBER_POP_MS) {
    const q = (ageMs - peakAt) / (NUMBER_POP_MS - peakAt);
    return NUMBER_POP_PEAK - (NUMBER_POP_PEAK - 1) * q * q;
  }
  return 1;
}

const SQUASH_X = 1.15;
const SQUASH_Y = 0.82;
const SQUASH_HOLD_MS = 70;
const SQUASH_RETURN_MS = 300;
const KNOCK_UNITS = 6;
const KNOCK_OUT_MS = 200;
const KNOCK_BACK_MS = 250;

export interface HitReaction { squashX: number; squashY: number; knock: number }

/**
 * A direct hit's body reaction `ageMs` (world clock) after it, written into `out`: squashed to
 * 1.15 / 0.82 for 70 ms, then an elastic return over 300 ms; knocked back 6 units over 200 ms,
 * then easing home. Visual only. Ages outside the reaction (never hit) give 1, 1, 0.
 */
export function hitReaction(ageMs: number, out: HitReaction): HitReaction {
  out.squashX = 1;
  out.squashY = 1;
  out.knock = 0;
  if (!(ageMs >= 0)) return out;
  if (ageMs < SQUASH_HOLD_MS) {
    out.squashX = SQUASH_X;
    out.squashY = SQUASH_Y;
  } else if (ageMs < SQUASH_HOLD_MS + SQUASH_RETURN_MS) {
    const k = easeOutElastic((ageMs - SQUASH_HOLD_MS) / SQUASH_RETURN_MS);
    out.squashX = SQUASH_X + (1 - SQUASH_X) * k;
    out.squashY = SQUASH_Y + (1 - SQUASH_Y) * k;
  }
  if (ageMs < KNOCK_OUT_MS) out.knock = KNOCK_UNITS * easeOutQuad(ageMs / KNOCK_OUT_MS);
  else if (ageMs < KNOCK_OUT_MS + KNOCK_BACK_MS) {
    const q = (ageMs - KNOCK_OUT_MS) / KNOCK_BACK_MS;
    out.knock = KNOCK_UNITS * (1 - q * q * (3 - 2 * q));
  }
  return out;
}

/** A blast: `start` on the world clock, `realStart` on the real clock. */
interface BlastFx { live: boolean; x: number; y: number; r: number; start: number; realStart: number; style: BlastStyle; ss: boolean }
/** The soft glow under the units: `start` on the real clock. */
interface GlowFx { live: boolean; x: number; y: number; r: number; start: number; color: string }
export type ColumnKind = 'aim' | 'beam';

interface ColumnFx {
  live: boolean; kind: ColumnKind; x: number; fromY: number; toY: number; halfW: number; color: string; start: number; until: number;
}
interface MuzzleFx { live: boolean; x: number; y: number; dir: number; w: number; scale: number; start: number; vehicle: VehicleId }
interface PulseFx { live: boolean; kind: PulseKind; x: number; y: number; r: number; start: number }
interface LinkFx { live: boolean; x1: number; y1: number; x2: number; y2: number; start: number; reach: number; until: number }
/** A mark on the ground; `cut` is when its shot ended and it began to fade out (Infinity: not yet). */
interface DecalFx {
  live: boolean; kind: DecalKind; x: number; y: number; r: number; halfW: number; start: number; until: number; cut: number;
}
interface Timer { live: boolean; at: number; seq: number; followOn: boolean; fn: (now: number) => void }
/** A rising number; `feetY` is its hit unit's feet (world), for keeping it off the unit (NaN: none). */
interface NumberFx {
  live: boolean; x: number; y: number; text: string; color: string; px: number; font: string; tag: string | null;
  tagFont: string; feetY: number; start: number;
}

export interface BattleFxOptions {
  motion: () => MotionLook;
  phone: () => boolean;
  /** The map's terrain colours, for debris. */
  terrainColors: readonly string[];
  /** Whether the terrain is solid at (x, y), as it stands now (default: never). */
  solid?: (x: number, y: number) => boolean;
  rand?: () => number;
}

export class BattleFx {
  readonly particles = new Particles();
  readonly trauma = new Trauma();
  readonly rand: () => number;
  readonly terrainColors: readonly string[];
  /** Asked to scorch the terrain around a crater (x, y, crater radius). */
  onScorch: (x: number, y: number, r: number) => void = () => {};
  /** The shooter's team colour, set by the scene for each shot (the Chili Beam's targeting line). */
  shotColor = DEFAULT_SHOT_COLOR;

  private readonly motion: () => MotionLook;
  private readonly phone: () => boolean;
  private readonly solid: (x: number, y: number) => boolean;
  /** The world clock as of the last `update` (NaN before the first). */
  private world = Number.NaN;
  /** The real clock: the sum of `update`'s `dtMs`. */
  private real = 0;
  private flashAt = -Infinity;
  private flashColor = '#ffffff';
  private readonly glows: GlowFx[] = [];
  private readonly blasts: BlastFx[] = [];
  private readonly columns: ColumnFx[] = [];
  private readonly muzzles: MuzzleFx[] = [];
  private readonly pulses: PulseFx[] = [];
  private readonly links: LinkFx[] = [];
  private readonly decals: DecalFx[] = [];
  private readonly timers: Timer[] = [];
  private timerSeq = 0;
  private pending = 0;
  /** The ground as of the last `update`. */
  private ground: (x: number, y: number) => number | null = () => null;
  /** The firing camera kick: when (real clock), and its direction: a unit vector against the barrel. */
  private kickAt = -Infinity;
  private kickX = 0;
  private kickY = 0;
  /** The full-power glints: a small ring of (x, y, start on the real clock). */
  private readonly glints = Array.from({ length: GLINT_POOL }, () => ({ x: 0, y: 0, start: -Infinity }));
  private glintNext = 0;
  private readonly numbers: NumberFx[] = [];
  /** The live word, and its impact: the point and blast radius (world units) whose core it keeps off. */
  private readonly letter = { live: false, text: '', x: 0, y: 0, r: 0, start: 0 };
  /** The units hit since the live word's headline (feet, world units), for its placement. */
  private readonly hits: { x: number; y: number }[] = [];
  private hitCount = 0;
  /** The lettering's placement: no-go boxes (pooled), the list handed to the layout, its blast core, and its spot (kept frame to frame). */
  private readonly boxes: Box[] = [];
  private readonly avoid: Box[] = [];
  private readonly core: Box = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private readonly placed = newPlacement();
  /**
   * Where the word is drawn, as an offset from its blast core's centre (px): its spot's, except while
   * it glides from `fromX, fromY` (since `at`, real clock) to a new one. `fresh`: a new word, drawn at its spot.
   */
  private readonly drawn = { x: 0, y: 0, toX: 0, toY: 0, fromX: 0, fromY: 0, at: -Infinity, fresh: true };
  /** The HUD's boxes the lettering keeps off without going around them: the list handed to the layout, and its pool. */
  private readonly keepOffs: Box[] = [];
  private readonly keepOffPool: Box[] = [];
  /** The name plates' boxes, avoided like the numbers: the list, and its pool. */
  private readonly plates: Box[] = [];
  private readonly platePool: Box[] = [];
  /** The sky dim (world clock): from `from` until `until`, then fading out. */
  private readonly dim = { amount: 0, from: 0, until: -Infinity };

  constructor(opts: BattleFxOptions) {
    this.motion = opts.motion;
    this.phone = opts.phone;
    this.terrainColors = opts.terrainColors;
    this.solid = opts.solid ?? (() => false);
    this.rand = opts.rand ?? Math.random;
  }

  /** The live lettering's word, or null. */
  get lettering(): string | null {
    return this.letter.live ? this.letter.text : null;
  }

  /** The screen flash's alpha right now (0 when none, or when the motion setting is off). */
  get flashAlpha(): number {
    return screenFlashAlpha(this.real - this.flashAt, this.motion().flash);
  }

  /**
   * An explosion or strike lands. A `silent` impact (fast-forwarded, or come due late) only
   * scorches the terrain: no particles, lettering, flash or trauma.
   */
  impact(imp: Impact, now: number, silent = false): void {
    const crater = WEAPONS[imp.weapon].craterRadius;
    if (imp.kind === 'explosion' && crater > 0) this.onScorch(imp.x, imp.y, crater);
    if (silent) return;
    const family = FAMILY_FX[imp.vehicle];
    if (imp.kind === 'explosion' && imp.radius > 0) {
      this.addBlast(imp.x, imp.y, imp.radius, now, family.blast, imp.ssLayer);
      this.addGlow(imp.x, imp.y, imp.radius, family.blast.fire[0]);
      this.embers(imp.x, imp.y, crater > 0 ? crater : imp.radius * 0.8, imp.radius);
    }
    if (imp.headline) {
      this.flashAt = this.real;
      this.flashColor = family.blast.fire[0];
    }
    if (imp.headline) {
      const words = WORDS[imp.vehicle];
      const l = this.letter;
      l.live = true;
      l.text = words[Math.floor(this.rand() * words.length)] ?? words[0]!;
      l.x = imp.x;
      l.y = imp.y;
      l.r = imp.radius;
      l.start = this.real;
      this.hitCount = 0;
      this.placed.kept = false;
      this.drawn.fresh = true;
    }
    this.trauma.add(TRAUMA[imp.slot] + (imp.direct ? DIRECT_TRAUMA : 0));
    family.onImpact(this, imp, now);
  }

  /** The sky dim's alpha right now (0 when none, or when the motion setting is off). */
  get skyDimAlpha(): number {
    const d = this.dim;
    const now = this.world;
    if (this.motion().flash === 0 || !(d.amount > 0) || !(now < d.until + DIM_OUT_MS)) return 0;
    // A start unknown (laid before the first frame) counts as long past: fully in.
    const fadeIn = Number.isFinite(d.from) ? Math.min(1, Math.max(0, (now - d.from) / DIM_IN_MS)) : 1;
    const fadeOut = now > d.until ? 1 - (now - d.until) / DIM_OUT_MS : 1;
    return d.amount * fadeIn * fadeOut;
  }

  /**
   * Dust kicked up where a shot bounces or the ground is dug: in the colours of the shooter's
   * family (`vehicle`) when it has its own, else the generic dust.
   */
  dust(x: number, y: number, now: number, vehicle: VehicleId | null = null): void {
    const family = vehicle ? FAMILY_FX[vehicle] : null;
    if (family?.dust) family.dust(this, x, y, now);
    else spawnDust(this, x, y, GENERIC_DUST);
  }

  /** The beam down column `x`, hitting the ground at `fromY` and digging to `toY`: the chili recipe's. */
  strike(x: number, fromY: number, toY: number, now: number): void {
    chiliBeam(this, x, fromY, toY, now);
  }

  /**
   * Calls `fn` once the world clock reaches `atNow`, with `atNow` (the clock may be up to a frame
   * past it). At most MAX_LATER are pending: past that a call is dropped. `clearTransient` cancels
   * them all. One come due more than 250 ms late is dropped unfired, unless it is a `followOn`:
   * an effect a live impact scheduled for its own aftermath (an aftershock), which still plays
   * however late it comes due (a stalled frame, the presentation clock catching up).
   */
  later(atNow: number, fn: (now: number) => void, followOn = false): void {
    if (this.pending >= MAX_LATER) return;
    let t = this.timers.find((e) => !e.live);
    if (!t) {
      t = { live: false, at: 0, seq: 0, followOn: false, fn: NOOP };
      this.timers.push(t);
    }
    t.live = true;
    t.at = atNow;
    t.seq = ++this.timerSeq;
    t.followOn = followOn;
    t.fn = fn;
    this.pending++;
  }

  /**
   * The whole view darkened by `amount` (0–1) from world time `fromNow` (default: now) until
   * `untilNow`, fading in and out. Drawn by `drawSkyDim`, under the name plates, aim guide, numbers
   * and lettering; none when the motion setting is off.
   */
  skyDim(amount: number, untilNow: number, fromNow = this.world): void {
    this.dim.amount = amount;
    this.dim.from = fromNow;
    this.dim.until = untilNow;
  }

  /** The sky dim over the whole `w`×`h` view (screen space), if any: drawn before the screen's labels. */
  drawSkyDim(ctx: Ctx, w: number, h: number): void {
    const dim = this.skyDimAlpha;
    if (!(dim > 0)) return;
    ctx.save();
    ctx.globalAlpha = dim;
    ctx.fillStyle = DIM_COLOR;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  /**
   * A column down x from the sky, from world time `startNow` until `untilNow`: a `beam` hitting the
   * ground at `fromY` and digging to `toY`, its core 2 × `halfW` across; or an `aim` targeting line
   * down to the ground at `fromY`, in `color`.
   */
  column(kind: ColumnKind, x: number, fromY: number, toY: number, halfW: number, startNow: number, untilNow: number, color = ''): void {
    const c = acquire(this.columns, MAX_COLUMNS, () => ({
      live: false, kind, x: 0, fromY: 0, toY: 0, halfW: 0, color: '', start: 0, until: 0,
    }));
    c.live = untilNow > this.world;
    c.kind = kind;
    c.x = x;
    c.fromY = fromY;
    c.toY = toY;
    c.halfW = halfW;
    c.color = color;
    c.start = startNow;
    c.until = untilNow;
  }

  /** The surface at x below height y (null over a gap), as the last `update` saw it. */
  groundBelow(x: number, y: number): number | null {
    return this.ground(x, y);
  }

  /**
   * The top of the solid ground (x, y) is buried in, walking up from y (at most MAX_DIG units);
   * null when (x, y) is open. Unlike `groundBelow` from above, a ledge or overhang higher up is
   * never mistaken for it.
   */
  solidTop(x: number, y: number): number | null {
    if (!this.solid(x, y)) return null;
    let top = Math.floor(y);
    for (let i = 0; i < MAX_DIG && this.solid(x, top - 1); i++) top--;
    return top;
  }

  /** Timers waiting to fire. */
  get pendingLater(): number {
    return this.pending;
  }

  /** A flare or ring at (x, y) starting at world time `now`; it never draws beyond `r`. */
  pulse(kind: PulseKind, x: number, y: number, r: number, now: number): void {
    const p = acquire(this.pulses, MAX_PULSES, () => ({ live: false, kind, x: 0, y: 0, r: 0, start: 0 }));
    p.live = true;
    p.kind = kind;
    p.x = x;
    p.y = y;
    p.r = r;
    p.start = now;
  }

  /**
   * A glowing vine thread from (x1, y1), growing to reach (x2, y2) at `reachNow` and glowing
   * brighter until it goes at `untilNow`.
   */
  link(x1: number, y1: number, x2: number, y2: number, reachNow: number, untilNow: number): void {
    const l = acquire(this.links, MAX_LINKS, () => ({ live: false, x1: 0, y1: 0, x2: 0, y2: 0, start: 0, reach: 0, until: 0 }));
    l.live = untilNow > this.world;
    l.x1 = x1;
    l.y1 = y1;
    l.x2 = x2;
    l.y2 = y2;
    l.start = this.world;
    l.reach = reachNow;
    l.until = untilNow;
  }

  /**
   * A mark of radius `r` on the ground at (x, y) from now until world time `untilNow` (`halfW`: a
   * molten shaft's half width, `r` being its half height).
   */
  decal(kind: DecalKind, x: number, y: number, r: number, untilNow: number, halfW = r): void {
    const d = acquire(this.decals, MAX_DECALS, () => ({
      live: false, kind, x: 0, y: 0, r: 0, halfW: 0, start: 0, until: 0, cut: Infinity,
    }));
    d.live = untilNow > this.world;
    d.kind = kind;
    d.x = x;
    d.y = y;
    d.r = r;
    d.halfW = halfW;
    d.start = this.world;
    d.until = untilNow;
    d.cut = Infinity;
  }

  /**
   * The shot is over (the next turn starts): its follow-ons are cut cleanly. Pending timers are
   * cancelled, and the decals still on the ground fade out over DECAL_CUT_MS from where they
   * are, rather than vanish or linger into the turn.
   */
  shotEnded(): void {
    this.cancelTimers();
    for (const d of this.decals) if (d.live && d.cut === Infinity) d.cut = this.world;
  }

  /**
   * A shot leaves the barrel tip (x, y) along `dirRad` (world, y down) at world time `now`: the
   * muzzle burst (the vehicle's own) and shock ring (2× for a Special Shot), 3–5 smoke puffs over 450 ms, and a
   * camera kick back against the barrel. `barrelW` sizes the flash.
   */
  muzzle(x: number, y: number, dirRad: number, barrelW: number, now: number, ss: boolean, vehicle: VehicleId): void {
    const m = acquire(this.muzzles, MAX_MUZZLES, () => ({ live: false, x: 0, y: 0, dir: 0, w: 0, scale: 1, start: 0, vehicle: 'crate-tank' as VehicleId }));
    m.live = true;
    m.vehicle = vehicle;
    m.x = x;
    m.y = y;
    m.dir = dirRad;
    m.w = barrelW;
    m.scale = ss ? SS_FLASH : 1;
    m.start = now;
    const rand = this.rand;
    const cos = Math.cos(dirRad);
    const sin = Math.sin(dirRad);
    const n = 3 + Math.min(2, Math.floor(rand() * 3));
    for (let i = 0; i < n; i++) {
      const v = MUZZLE_SMOKE_SPEED * (0.4 + 0.6 * rand());
      const side = (rand() * 2 - 1) * 30;
      this.particles.spawn({
        kind: 'puff', x: x + cos * barrelW * 0.3, y: y + sin * barrelW * 0.3,
        vx: cos * v - sin * side, vy: sin * v + cos * side - 20, lifeMs: MUZZLE_SMOKE_MS,
        size: 12, color: WISP_COLOR, drag: 3, grow: 0.9, fadeFrom: 0.3,
      });
    }
    this.kickAt = this.real;
    this.kickX = -cos;
    this.kickY = -sin;
  }

  /** How far the firing camera kick moves the view right now (screen px). */
  get kickReach(): number {
    return CAM_KICK_PX * this.motion().shake * camKickAt(this.real - this.kickAt);
  }

  /**
   * Adds the firing camera kick (screen px) to `out`, the camera's offset: the camera jolts back
   * against the barrel, 6 px × the motion setting's shake (Full 6, Reduced 1.5, Off none),
   * decaying over 150 ms.
   */
  addKick(out: { x: number; y: number }): void {
    const k = this.kickReach;
    if (k === 0) return;
    out.x += this.kickX * k;
    out.y += this.kickY * k;
  }

  /**
   * A unit standing at (feetX, feetY) (world units) took damage: the live word keeps off it. Kept
   * until the next headline starts.
   */
  markHit(feetX: number, feetY: number): void {
    if (this.hitCount >= MAX_HITS) return;
    let h = this.hits[this.hitCount];
    if (!h) this.hits.push((h = { x: 0, y: 0 }));
    h.x = feetX;
    h.y = feetY;
    this.hitCount++;
  }

  /**
   * Forgets the HUD and name plate boxes the lettering keeps off (`keepOff`, `plate`). The scene
   * clears and refills them each frame, before `drawScreen`.
   */
  clearScreenBoxes(): void {
    this.keepOffs.length = 0;
    this.plates.length = 0;
  }

  /**
   * A part of the HUD (CSS px) the lettering keeps off. The HUD stays put while the world and the
   * word shake and pan, so a word placed afresh keeps the shake's reach further off it. It never
   * joins the impact's cluster, so the word does not go around it. Pooled.
   */
  keepOff(x0: number, y0: number, x1: number, y1: number): void {
    this.keepOffs.push(pooledBox(this.keepOffPool, this.keepOffs.length, x0, y0, x1, y1));
  }

  /** A name plate as drawn (CSS px): the lettering keeps off it like a number. Pooled. */
  plate(x0: number, y0: number, x1: number, y1: number): void {
    this.plates.push(pooledBox(this.platePool, this.plates.length, x0, y0, x1, y1));
  }

  /**
   * A damage or heal number rising from (x, y), the top of the unit (world units). Given the unit's
   * `feetY`, it starts no lower than just above the unit's box (`hitZone`).
   */
  number(x: number, y: number, amount: number, kind: NumberKind, _now: number, feetY = Number.NaN): void {
    const style = numberStyle(amount, kind, this.phone());
    const n = acquire(this.numbers, MAX_NUMBERS, () => ({
      live: false, x: 0, y: 0, text: '', color: '', px: 0, font: '', tag: null as string | null, tagFont: '', feetY: Number.NaN, start: 0,
    }));
    n.live = true;
    n.x = x;
    n.y = y;
    n.text = kind === 'heal' ? `+${amount}` : `-${amount}`;
    n.color = style.color;
    n.px = style.px;
    n.font = `900 ${style.px}px ${FONT}`;
    n.tag = style.tag;
    n.tagFont = `900 ${style.tagPx}px ${FONT}`;
    n.feetY = feetY;
    n.start = this.real;
  }

  /**
   * Advances to world time `now`, `dtMs` of real time after the last frame. `groundY(x, y)` is
   * the surface at x below height y (null over a gap), for debris bounces.
   */
  update(now: number, dtMs: number, groundY: (x: number, y: number) => number | null): void {
    const worldDt = now - this.world;
    this.world = now;
    this.ground = groundY;
    const realDt = dtMs > 0 ? dtMs : 0;
    this.real += realDt;
    this.particles.update(worldDt, groundY);
    this.fireDue();
    this.trauma.update(realDt / 1000);
    for (const b of this.blasts) if (b.live && !(now - b.start < BLAST_MS)) b.live = false;
    for (const p of this.pulses) if (p.live && !(now - p.start < PULSE_MS[p.kind])) p.live = false;
    for (const l of this.links) if (l.live && !(l.until > now)) l.live = false;
    for (const d of this.decals) if (d.live && (!(d.until > now) || now - d.cut >= DECAL_CUT_MS)) d.live = false;
    for (const c of this.columns) if (c.live && !(c.until > now)) c.live = false;
    for (const m of this.muzzles) if (m.live && !(now - m.start < MUZZLE_MS)) m.live = false;
    for (const n of this.numbers) if (n.live && this.real - n.start >= NUMBER_MS) n.live = false;
    if (this.letter.live && this.real - this.letter.start >= LETTER_MS) this.letter.live = false;
  }

  /**
   * World pass: decals, blasts, pulses, vine threads, targeting lines and beams (from the view's
   * top), particles, muzzle flashes and full-power glints, each culled to `view`.
   */
  drawWorld(ctx: Ctx, view: { left: number; top: number; right: number; bottom: number }, allowAdditive: boolean): void {
    const now = this.world;
    for (const d of this.decals) {
      if (!d.live || outside(view, d.x, d.y, Math.max(d.r, d.halfW))) continue;
      // Its own fade, times the cut's once its shot has ended.
      const cut = now > d.cut ? 1 - (now - d.cut) / DECAL_CUT_MS : 1;
      if (!(cut > 0)) continue;
      const alpha = ctx.globalAlpha;
      ctx.globalAlpha = alpha * cut;
      drawDecal(ctx, d.kind, d.x, d.y, d.r, now - d.start, d.until - now, d.halfW);
      ctx.globalAlpha = alpha;
    }
    for (const b of this.blasts) {
      if (!b.live || outside(view, b.x, b.y, b.r * (b.ss ? 2.4 : 2))) continue;
      // A hit-stop freezes the world on the impact frame: the core still grows to 0.9r on real time,
      // so the freeze holds a full fireball rather than an empty frame; then the world clock takes over.
      const age = Math.max(now - b.start, Math.min(this.real - b.realStart, CORE_GROW_MS));
      drawBlast(ctx, b.x, b.y, b.r, age, b.style, b.ss);
    }
    for (const p of this.pulses) {
      if (!p.live || outside(view, p.x, p.y, p.r)) continue;
      drawPulse(ctx, p.kind, p.x, p.y, p.r, now - p.start);
    }
    for (const l of this.links) {
      if (!l.live) continue;
      const grown = l.reach > l.start ? (now - l.start) / (l.reach - l.start) : 1;
      const glow = l.until > l.start ? (now - l.start) / (l.until - l.start) : 1;
      drawLink(ctx, l.x1, l.y1, l.x2, l.y2, grown, glow);
    }
    for (const c of this.columns) {
      if (!c.live || !(now >= c.start) || c.x + COLUMN_CULL < view.left || c.x - COLUMN_CULL > view.right) continue;
      if (c.kind === 'aim') drawAimLine(ctx, c.x, view.top, c.fromY, c.color, c.until - now);
      else drawBeam(ctx, c.x, view.top, c.fromY, c.toY, c.halfW, now - c.start);
    }
    this.particles.draw(ctx, allowAdditive);
    for (const m of this.muzzles) {
      if (!m.live || outside(view, m.x, m.y, m.w * 4 * m.scale)) continue;
      drawMuzzleFlash(ctx, m.vehicle, m.x, m.y, m.dir, m.w, now - m.start, m.scale);
    }
    for (const g of this.glints) {
      const age = this.real - g.start;
      if (!(age >= 0 && age < GLINT_MS) || outside(view, g.x, g.y, GLINT_R)) continue;
      drawGlint(ctx, g.x, g.y, age / GLINT_MS);
    }
  }

  /** A 4-point inked sparkle at (x, y), for the charge reaching full power; 200 ms of real time. */
  glint(x: number, y: number): void {
    const g = this.glints[this.glintNext]!;
    this.glintNext = (this.glintNext + 1) % GLINT_POOL;
    g.x = x;
    g.y = y;
    g.start = this.real;
  }

  /**
   * Under the units (after the terrain): each live explosion's soft glow, for its first 90 ms of
   * real time. Culled to `view`.
   */
  drawUnderlay(ctx: Ctx, view: { left: number; top: number; right: number; bottom: number }): void {
    const scale = this.motion().flash;
    if (!(scale > 0)) return;
    for (const g of this.glows) {
      if (!g.live) continue;
      const age = this.real - g.start;
      if (age >= GLOW_MS) {
        g.live = false;
        continue;
      }
      if (outside(view, g.x, g.y, g.r)) continue;
      drawImpactGlow(ctx, g.x, g.y, g.r, age, g.color, scale);
    }
  }

  /**
   * Screen pass (CSS px, `cam` as rendered): damage numbers, the lettering off the hit units, the screen
   * flash. These run on the real clock kept by `update`, so `_now` (the world clock) is not read.
   * (The sky dim is drawn earlier, by `drawSkyDim`.)
   */
  drawScreen(ctx: Ctx, w: number, h: number, cam: Camera, _now: number): void {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const n of this.numbers) {
      if (!n.live) continue;
      const age = this.real - n.start;
      const p = Math.min(1, age / NUMBER_MS);
      const sx = (n.x - cam.x) * cam.zoom + w / 2;
      const sy = numberY(n, age, cam, h);
      const pop = numberPop(age);
      ctx.globalAlpha = p > 0.7 ? (1 - p) / 0.3 : 1;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(pop, pop);
      ctx.font = n.font;
      ctx.lineWidth = 5;
      ctx.strokeStyle = OUTLINE;
      ctx.strokeText(n.text, 0, 0);
      ctx.fillStyle = n.color;
      ctx.fillText(n.text, 0, 0);
      if (n.tag) {
        ctx.font = n.tagFont;
        ctx.lineWidth = 4;
        ctx.strokeText(n.tag, 0, -n.px * 0.75);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(n.tag, 0, -n.px * 0.75);
      }
      ctx.restore();
    }
    ctx.restore();
    this.drawLetter(ctx, w, h, cam);
    drawScreenFlash(ctx, w, h, this.real - this.flashAt, this.motion().flash, this.flashColor);
  }

  /**
   * Drops what must not outlive a skipped shot: the screen flash, the lettering, the camera kick,
   * the sky dim, pending timers, vine threads, decals and targeting lines. World effects
   * (particles, blasts, pulses, beams, muzzle flashes) may finish.
   */
  clearTransient(): void {
    this.flashAt = -Infinity;
    this.dim.until = -Infinity;
    for (const c of this.columns) if (c.kind === 'aim') c.live = false;
    this.kickAt = -Infinity;
    this.letter.live = false;
    this.placed.kept = false;
    this.drawn.fresh = true;
    this.hitCount = 0;
    this.cancelTimers();
    for (const l of this.links) l.live = false;
    for (const d of this.decals) d.live = false;
  }

  /** @internal test helpers: the live pulses, threads and decals. */
  livePulses(): { kind: PulseKind; x: number; y: number; r: number; start: number }[] {
    return this.pulses.filter((p) => p.live).map(({ kind, x, y, r, start }) => ({ kind, x, y, r, start }));
  }
  /** @internal */
  liveLinks(): { x1: number; y1: number; x2: number; y2: number; reach: number; until: number }[] {
    return this.links.filter((l) => l.live).map(({ x1, y1, x2, y2, reach, until }) => ({ x1, y1, x2, y2, reach, until }));
  }
  /** @internal */
  liveDecals(): { kind: DecalKind; x: number; y: number; r: number; halfW: number; until: number }[] {
    return this.decals.filter((d) => d.live).map(({ kind, x, y, r, halfW, until }) => ({ kind, x, y, r, halfW, until }));
  }
  /** @internal: the columns showing now (a targeting line waiting for its start is not). */
  liveColumns(): { kind: ColumnKind; x: number; fromY: number; toY: number; halfW: number; until: number }[] {
    return this.columns
      .filter((c) => c.live && this.world >= c.start)
      .map(({ kind, x, fromY, toY, halfW, until }) => ({ kind, x, fromY, toY, halfW, until }));
  }

  /** Drops every pending timer unfired. */
  private cancelTimers(): void {
    for (const t of this.timers) {
      t.live = false;
      t.fn = NOOP;
    }
    this.pending = 0;
  }

  /** Fires the timers come due, earliest first (a timer may schedule another). */
  private fireDue(): void {
    for (;;) {
      let due: Timer | null = null;
      for (const t of this.timers) {
        if (t.live && t.at <= this.world && (!due || t.at < due.at || (t.at === due.at && t.seq < due.seq))) due = t;
      }
      if (!due) return;
      const { at, fn, followOn } = due;
      due.live = false;
      due.fn = NOOP;
      this.pending--;
      if (followOn || this.world - at <= LATE_MS) fn(at);
    }
  }

  private addBlast(x: number, y: number, r: number, now: number, style: BlastStyle, ss: boolean): void {
    const b = acquire(this.blasts, MAX_BLASTS, () => ({ live: false, x: 0, y: 0, r: 0, start: 0, realStart: 0, style, ss }));
    b.live = true;
    b.x = x;
    b.y = y;
    b.r = r;
    b.start = now;
    b.realStart = this.real;
    b.style = style;
    b.ss = ss;
  }

  private addGlow(x: number, y: number, r: number, color: string): void {
    const g = acquire(this.glows, MAX_BLASTS, () => ({ live: false, x: 0, y: 0, r: 0, start: 0, color }));
    g.live = true;
    g.x = x;
    g.y = y;
    g.r = r;
    g.start = this.real;
    g.color = color;
  }

  /** 3–6 embers glowing on the crater rim, and a smoke wisp. */
  private embers(x: number, y: number, rim: number, r: number): void {
    const rand = this.rand;
    const n = 3 + Math.min(3, Math.floor(rand() * 4));
    for (let i = 0; i < n; i++) {
      const a = Math.PI * (0.1 + 0.8 * rand());
      this.particles.spawn({
        kind: 'ember', x: x + Math.cos(a) * rim, y: y + Math.sin(a) * rim, vx: 0, vy: 0, lifeMs: EMBER_MS,
        size: 6, color: EMBER_COLOR, additive: true, pulseHz: EMBER_HZ, fadeFrom: 0.6,
      });
    }
    this.particles.spawn({
      kind: 'puff', x, y: y - r * 0.3, vx: 0, vy: -40, lifeMs: 1400, size: Math.max(16, Math.round(r / 8) * 8),
      color: WISP_COLOR, drag: 0.5, grow: 0.8, fadeFrom: 0.2,
    });
  }

  /**
   * The lettering, off every unit hit since its headline, its blast core, the live damage numbers,
   * the name plates and the HUD (`placeLetter`: above its own unit, else beside, else below), inside
   * the view. Its spot is kept from the core with its near edge in world units (`Placement`), so it
   * rides a zoom rather than hop.
   */
  private drawLetter(ctx: Ctx, w: number, h: number, cam: Camera): void {
    const l = this.letter;
    if (!l.live) return;
    const px = this.phone() ? PHONE_LETTER_PX : LETTER_PX;
    const hw = letterHalfW(l.text, px) * LETTER_PEAK;
    const hh = letterHalfH(px) * LETTER_PEAK;
    const avoid = this.avoid;
    avoid.length = 0;
    for (let i = 0; i < this.hitCount; i++) avoid.push(hitZone(this.hits[i]!.x, this.hits[i]!.y, cam, w, h, this.box(avoid.length)));
    // Each number is reserved over the rest of its rise at its pop's peak size: from its top at the
    // end of its life down to its bottom now. So it never rises into a spot the word has kept.
    for (const n of this.numbers) {
      if (!n.live) continue;
      const nx = (n.x - cam.x) * cam.zoom + w / 2;
      const nhw = (n.text.length * n.px * 0.66) / 2 * NUMBER_POP_PEAK;
      const half = n.px * 0.65 * NUMBER_POP_PEAK;
      const top = numberY(n, NUMBER_MS, cam, h) - half - (n.tag ? n.px * 0.75 : 0);
      const bottom = numberY(n, this.real - n.start, cam, h) + half;
      avoid.push(setBox(this.box(avoid.length), nx - nhw, top, nx + nhw, bottom));
    }
    for (const b of this.plates) avoid.push(b);
    const sx = (l.x - cam.x) * cam.zoom + w / 2;
    const sy = (l.y - cam.y) * cam.zoom + h / 2;
    const core = l.r * CORE_R * cam.zoom;
    setBox(this.core, sx - core, sy - core, sx + core, sy + core);
    // How far the world (and the word) may yet move against the HUD: the shake's reach and the kick.
    const drift = this.trauma.reach(this.motion().shake * (this.phone() ? PHONE_SHAKE : 1)) + this.kickReach;
    const p = placeLetter(hw, hh, this.core, avoid, w, h, LETTER_GAP, this.placed, cam.zoom, this.keepOffs, drift);
    const d = this.drawn;
    const tx = p.x - sx;
    const ty = p.y - sy;
    if (d.fresh) {
      d.fresh = false;
      d.at = -Infinity;
      d.x = tx;
      d.y = ty;
    } else if (Math.hypot(tx - d.toX, ty - d.toY) > GLIDE_FROM) {
      // Placed afresh somewhere else: glide there from where it is drawn now, unless that is already
      // over a hit unit or the core (then it goes at once).
      d.fromX = d.x;
      d.fromY = d.y;
      d.at = this.overHit(sx + d.x, sy + d.y, hw, hh) ? -Infinity : this.real;
    }
    d.toX = tx;
    d.toY = ty;
    const g = (this.real - d.at) / GLIDE_MS;
    const k = g >= 1 ? 1 : g <= 0 ? 0 : g * g * (3 - 2 * g);
    d.x = d.fromX + (tx - d.fromX) * k;
    d.y = d.fromY + (ty - d.fromY) * k;
    // A glide never crosses a hit unit or the core: where it would, the word goes to its spot at once.
    if (k < 1 && this.overHit(sx + d.x, sy + d.y, hw, hh)) {
      d.at = -Infinity;
      d.x = tx;
      d.y = ty;
    }
    drawLettering(ctx, l.text, sx + d.x, sy + d.y, this.real - l.start, px);
  }

  /**
   * Whether the word centred at (x, y), `hw` × `hh` (half sizes, px), overlaps the live word's blast
   * core or a unit it hit (the first `hitCount` boxes of `avoid`, as `drawLetter` laid them out).
   */
  private overHit(x: number, y: number, hw: number, hh: number): boolean {
    if (covers(x, y, hw, hh, this.core)) return true;
    for (let i = 0; i < this.hitCount; i++) if (covers(x, y, hw, hh, this.avoid[i]!)) return true;
    return false;
  }

  /** The `i`th pooled scratch box. */
  private box(i: number): Box {
    let b = this.boxes[i];
    if (!b) this.boxes.push((b = { x0: 0, y0: 0, x1: 0, y1: 0 }));
    return b;
  }
}


/**
 * A number's screen y: it rises 50 px over its life from 40 px above its anchor, or from just above
 * its hit unit's box (`hitZone`) if that start would be inside it.
 */
function numberY(n: NumberFx, age: number, cam: Camera, h: number): number {
  const p = Math.min(1, Math.max(0, age / NUMBER_MS));
  let start = (n.y - cam.y) * cam.zoom + h / 2 - 40;
  if (!Number.isNaN(n.feetY)) start = Math.min(start, (n.feetY - HIT_TOP - cam.y) * cam.zoom + h / 2 - n.px * 0.65 - LETTER_GAP);
  return start - 50 * easeOutQuad(p);
}

/** Whether a box `hw` × `hh` (half sizes) centred at (x, y) overlaps `b` (touching edges do not). */
function covers(x: number, y: number, hw: number, hh: number, b: Box): boolean {
  return x - hw < b.x1 && b.x0 < x + hw && y - hh < b.y1 && b.y0 < y + hh;
}

/** The `i`th box of `pool` (made on first use), set to the given corners. */
function pooledBox(pool: Box[], i: number, x0: number, y0: number, x1: number, y1: number): Box {
  let b = pool[i];
  if (!b) pool.push((b = { x0: 0, y0: 0, x1: 0, y1: 0 }));
  return setBox(b, x0, y0, x1, y1);
}

function setBox(b: Box, x0: number, y0: number, x1: number, y1: number): Box {
  b.x0 = x0;
  b.y0 = y0;
  b.x1 = x1;
  b.y1 = y1;
  return b;
}

function outside(view: { left: number; top: number; right: number; bottom: number }, x: number, y: number, m: number): boolean {
  return x + m < view.left || x - m > view.right || y + m < view.top || y - m > view.bottom;
}

/**
 * A 4-point sparkle: it opens to full size by the middle of its life, then thins away. `u` is 0..1 of
 * its life. Leaves the canvas state as it found it.
 */
function drawGlint(ctx: Ctx, x: number, y: number, u: number): void {
  const r = GLINT_R * Math.sin(u * Math.PI);
  const w = r * 0.22;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + w, y - w);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x + w, y + w);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - w, y + w);
  ctx.lineTo(x - r, y);
  ctx.lineTo(x - w, y - w);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
  ctx.restore();
}

/** A free pooled entry, a new one under `max`, or the oldest (by start) to reuse. */
function acquire<T extends { live: boolean; start: number }>(pool: T[], max: number, make: () => T): T {
  for (const e of pool) if (!e.live) return e;
  if (pool.length < max) {
    const e = make();
    pool.push(e);
    return e;
  }
  let oldest = pool[0]!;
  for (const e of pool) if (e.start < oldest.start) oldest = e;
  return oldest;
}
