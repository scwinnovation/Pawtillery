/**
 * The Special Shot cut-in. The server holds every SS back by `SS_INTRO_MS`; in that gap every
 * client dims the world, sweeps a banner in from the shooter's side (the shooter's portrait on a
 * starburst, the SS name, a team-colour stripe) and builds the shooter's charge glow. The banner
 * sweeps on out across the screen just as the shot launches.
 *
 * Screen space (CSS px), on real time: `ageMs` is real ms since the shot start, so the cut-in
 * lasts exactly CUT_IN_MS on every screen, whatever the presentation clock does. With the motion
 * setting's `cutInSlide` off, the banner fades in and out in place and nothing in it moves.
 * Nothing is allocated per frame: fonts, text widths, the layout and the dim's gradient are worked
 * out on the first draw.
 */
import { SS_INTRO_MS, type TeamId } from '@game/shared';
import { OUTLINE } from '../art';
import { easeOutBack } from '../art/fx/ease';
import { teamColors } from '../team-colors';
import type { MotionLook } from './motion';

type Ctx = CanvasRenderingContext2D;

export const CUT_IN_MS = SS_INTRO_MS;
/** The world is dimmed to 60%. */
export const DIM_ALPHA = 0.4;
/** The banner's full height (CSS px), starburst included. */
export const BANNER_H = { desktop: 220, phone: 120 };

/** The side of the screen the banner enters from (the shooter's side). */
export type CutInSide = 'left' | 'right';
/** The shooter on screen (CSS px): kept lit, and kept clear of the banner when there is room. */
export interface CutInSpot { x: number; y: number; r: number }

const SLIDE_IN_MS = 120;
const SLIDE_OUT_MS = 100;
const DIM_IN_MS = 100;
/** The portrait and the words land a beat after the band. */
const PORTRAIT_LAG_MS = 15;
const TEXT_LAG_MS = 30;
/** While it holds, the banner creeps on this fraction of the view width (slide only). */
const HOLD_DRIFT = 0.025;
/** Gap to the view edges and to the shooter (px). */
const MARGIN = 8;

const FONT = 'ui-rounded, "Nunito", "Segoe UI Rounded", system-ui, sans-serif';
const DIM_RGB = '13, 10, 26';
const DIM_FILL = `rgb(${DIM_RGB})`;
const CREAM = '#fff9ec';
const SUN = '#ffcf3a';
const SUN_DEEP = '#ffb01f';
const TAG = 'SPECIAL SHOT!';
const SPIKES = 16;
/** The band's ends lean forward by this fraction of the banner height, top over bottom. */
const LEAN = 0.3;

/**
 * The intro holds the shooter at full charge for its last this-many ms: a frame at full is drawn even
 * at 10 fps, so the full-power glint fires on every screen.
 */
export const INTRO_HOLD_MS = 100;

/** The shooter's charge during the intro: 0 → 1 until INTRO_HOLD_MS before its end, then 1; 0 outside it. */
export function introCharge(ageMs: number): number {
  if (!(ageMs >= 0 && ageMs < CUT_IN_MS)) return 0;
  return Math.min(1, ageMs / (CUT_IN_MS - INTRO_HOLD_MS));
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeInCubic = (p: number): number => p * p * p;

export class CutIn {
  private readonly color: string;
  private readonly upper: string;
  // Worked out on the first draw, and again only if the view's size changes.
  private layoutW = -1;
  private layoutH = -1;
  private layoutPhone = false;
  private bannerH = 0;
  private top = 0;
  private bandEnd = 0;
  private nameFont = '';
  private namePx = 0;
  private tagFont = '';
  private tagW = 0;
  private dim: CanvasGradient | null = null;

  constructor(
    private readonly portrait: CanvasImageSource,
    readonly title: string,
    team: TeamId,
    private readonly side: CutInSide = 'left',
  ) {
    this.color = teamColors()[team];
    this.upper = title.toUpperCase();
  }

  /**
   * Draws the dim and the banner `ageMs` (real ms since the shot start) into the cut-in, over a
   * `w`×`h` view; nothing at all outside [0, CUT_IN_MS). `spot` is the shooter on screen.
   */
  draw(ctx: Ctx, w: number, h: number, ageMs: number, look: MotionLook, phone: boolean, spot: CutInSpot | null = null): void {
    if (!(ageMs >= 0 && ageMs < CUT_IN_MS)) return;
    const H = phone ? BANNER_H.phone : BANNER_H.desktop;
    this.layout(ctx, w, h, H, phone, spot);
    const slide = look.cutInSlide;

    ctx.save();
    this.drawDim(ctx, w, h, ageMs, spot);

    // Where the banner is: slid along from the shooter's side (in "from the left" terms, + is
    // across the screen), or still and faded.
    const travelIn = this.bandEnd + H * 0.6 + 40;
    const travelOut = w + H * 0.9 + 40;
    const band = slide ? offsetAt(ageMs, travelIn, travelOut, w) : 0;
    const pic = slide ? offsetAt(ageMs - PORTRAIT_LAG_MS, travelIn, travelOut, w, ageMs) : 0;
    const words = slide ? offsetAt(ageMs - TEXT_LAG_MS, travelIn, travelOut, w, ageMs) : 0;
    ctx.globalAlpha = slide ? 1 : fadeAt(ageMs);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const ink = phone ? 3.5 : 5;
    this.drawBand(ctx, w, H, band, ink, slide ? ageMs : 0);
    // The words trail the badge in, coming out from behind it.
    ctx.save();
    const edge = this.sx(w, portraitX(w, H), pic);
    ctx.beginPath();
    if (this.side === 'left') ctx.rect(edge, 0, w - edge, h);
    else ctx.rect(0, 0, edge, h);
    ctx.clip();
    this.drawWords(ctx, w, H, words, ink);
    ctx.restore();
    this.drawPortrait(ctx, w, H, pic, ink, slide ? ageMs : 0);
    ctx.restore();
  }

  /** Fonts, text sizes, the band's length and the banner's height on screen. */
  private layout(ctx: Ctx, w: number, h: number, H: number, phone: boolean, spot: CutInSpot | null): void {
    if (w === this.layoutW && h === this.layoutH && phone === this.layoutPhone) return;
    this.layoutW = w;
    this.layoutH = h;
    this.layoutPhone = phone;
    this.bannerH = H;
    this.top = bannerTop(h, H, spot);
    // The band reaches most of the way across; the name fits between the portrait and its end.
    this.bandEnd = Math.max(H * 2.6, w * (phone ? 0.84 : 0.78));
    const textX = textStart(w, H);
    const room = this.bandEnd - textX - H * 0.32;
    ctx.save();
    ctx.font = `900 100px ${FONT}`;
    const per100 = Math.max(1, ctx.measureText(this.upper).width);
    this.namePx = Math.max(10, Math.floor(Math.min(H * 0.34, (room / per100) * 100)));
    this.nameFont = `900 ${this.namePx}px ${FONT}`;
    this.tagFont = `900 ${Math.round(H * 0.095)}px ${FONT}`;
    ctx.font = this.tagFont;
    this.tagW = ctx.measureText(TAG).width;
    ctx.restore();
  }

  /** x on screen of `x` along the banner (measured from the shooter's edge), slid by `off`. */
  private sx(w: number, x: number, off: number): number {
    return this.side === 'left' ? x + off : w - (x + off);
  }

  /** The world dimmed to 60%, ramping in and (over the last 100 ms) out; the shooter kept lit. */
  private drawDim(ctx: Ctx, w: number, h: number, ageMs: number, spot: CutInSpot | null): void {
    const out = (CUT_IN_MS - ageMs) / SLIDE_OUT_MS;
    const a = DIM_ALPHA * clamp01(Math.min(ageMs / DIM_IN_MS, out));
    if (a <= 0) return;
    ctx.globalAlpha = a;
    if (!spot) {
      ctx.fillStyle = DIM_FILL;
      ctx.fillRect(0, 0, w, h);
    } else {
      // A unit-radius vignette, made once: clear within the shooter, full dim from 1.8× out.
      if (!this.dim) {
        this.dim = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        this.dim.addColorStop(0, `rgba(${DIM_RGB}, 0)`);
        this.dim.addColorStop(1 / 1.8, `rgba(${DIM_RGB}, 0)`);
        this.dim.addColorStop(1, `rgba(${DIM_RGB}, 1)`);
      }
      const r = Math.max(1, spot.r * 1.8);
      ctx.save();
      ctx.translate(spot.x, spot.y);
      ctx.scale(r, r);
      ctx.fillStyle = this.dim;
      ctx.fillRect(-spot.x / r, -spot.y / r, w / r, h / r);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  /**
   * The band: a slanted team-colour slab with a cream sticker band over it, so the team colour
   * shows as a thick stripe along the bottom and the leading edge. Speed lines and chevrons run
   * along it while it slides (`t` 0 holds them still).
   */
  private drawBand(ctx: Ctx, w: number, H: number, off: number, ink: number, t: number): void {
    const y0 = this.top;
    const lean = H * LEAN;
    const tail = -2 * lean - 30;
    const end = this.bandEnd;
    const creamTop = y0 + H * 0.14;
    const creamBot = y0 + H * 0.72;
    const slabBot = y0 + H * 0.9;

    ctx.fillStyle = this.color;
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = ink;
    this.quad(ctx, w, off, tail, end + H * 0.12, creamTop, slabBot);
    ctx.fill();
    ctx.stroke();

    // Chevrons on the stripe, pointing across.
    const cy = (creamBot + slabBot) / 2;
    const ch = (slabBot - creamBot) * 0.32;
    const gap = H * 0.2;
    const shift = (t * H * 0.0012) % gap;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.lineWidth = Math.max(2, H * 0.022);
    ctx.beginPath();
    for (let x = H * 1.1 + shift; x < end - H * 0.2; x += gap) {
      ctx.moveTo(this.sx(w, x - ch, off), cy - ch);
      ctx.lineTo(this.sx(w, x, off), cy);
      ctx.lineTo(this.sx(w, x - ch, off), cy + ch);
    }
    ctx.stroke();

    // The cream band, with faint speed lines inside it.
    ctx.fillStyle = CREAM;
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = ink;
    this.quad(ctx, w, off, tail, end, creamTop, creamBot);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 176, 31, 0.28)';
    ctx.lineWidth = H * 0.045;
    const step = H * 0.34;
    const run = (t * H * 0.004) % step;
    ctx.beginPath();
    for (let x = run; x < end + lean; x += step) {
      ctx.moveTo(this.sx(w, x + this.leanAt(creamTop, H) - lean, off), creamTop);
      ctx.lineTo(this.sx(w, x + this.leanAt(creamBot, H) - lean, off), creamBot);
    }
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = ink;
    this.quad(ctx, w, off, tail, end, creamTop, creamBot);
    ctx.stroke();
  }

  /**
   * How far the band's ends lean forward at screen height `y`: the top of the banner is ahead of
   * its bottom by LEAN × H.
   */
  private leanAt(y: number, H: number): number {
    return (this.top + H - y) * LEAN;
  }

  /** A band from `x0` to `x1` (both ends leaning per `leanAt`), between `top` and `bot`. */
  private quad(ctx: Ctx, w: number, off: number, x0: number, x1: number, top: number, bot: number): void {
    const H = this.bannerH;
    ctx.beginPath();
    ctx.moveTo(this.sx(w, x0 + this.leanAt(top, H), off), top);
    ctx.lineTo(this.sx(w, x1 + this.leanAt(top, H), off), top);
    ctx.lineTo(this.sx(w, x1 + this.leanAt(bot, H), off), bot);
    ctx.lineTo(this.sx(w, x0 + this.leanAt(bot, H), off), bot);
    ctx.closePath();
  }

  /** The shooter's portrait in a team-colour disc, on a throbbing starburst, facing across. */
  private drawPortrait(ctx: Ctx, w: number, H: number, off: number, ink: number, t: number): void {
    const cx = this.sx(w, portraitX(w, H), off);
    const cy = this.top + H / 2;
    const outer = H / 2;
    // The spikes' tips stay put (top and bottom ones on the banner's edges); their roots throb.
    const inner = H * (0.41 - 0.025 * Math.sin(t * 0.04));
    const disc = H * 0.37;

    ctx.beginPath();
    for (let i = 0; i < SPIKES * 2; i++) {
      const a = (i / (SPIKES * 2)) * Math.PI * 2 - Math.PI / 2;
      const r = i % 2 === 0 ? outer : inner;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = SUN;
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = ink;
    ctx.stroke();

    // A deeper sun ring, then the team disc with the unit in it.
    ctx.beginPath();
    ctx.arc(cx, cy, disc + H * 0.035, 0, Math.PI * 2);
    ctx.fillStyle = SUN_DEEP;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, disc, 0, Math.PI * 2);
    ctx.fillStyle = this.color;
    ctx.fill();
    // Paled, so a unit whose colours match its team still stands out.
    ctx.save();
    ctx.globalAlpha *= 0.55;
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.clip();
    const size = disc * 2.1;
    if (this.side === 'left') {
      ctx.drawImage(this.portrait, cx - size / 2, cy - size * 0.47, size, size);
    } else {
      // Mirrored, so the unit faces into the screen.
      ctx.scale(-1, 1);
      ctx.drawImage(this.portrait, -cx - size / 2, cy - size * 0.47, size, size);
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, cy, disc, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = H * 0.03;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, disc + H * 0.015, 0, Math.PI * 2);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = ink;
    ctx.stroke();
  }

  /** "SPECIAL SHOT!" on an ink tag, and the SS name in big inked team-colour letters. */
  private drawWords(ctx: Ctx, w: number, H: number, off: number, ink: number): void {
    const x = this.sx(w, textStart(w, H), off);
    const left = this.side === 'left';
    ctx.textAlign = left ? 'left' : 'right';
    ctx.textBaseline = 'middle';

    // The tag: an ink pill with sunny letters, tucked under the band's top edge.
    const tagY = this.top + H * 0.22;
    const padX = H * 0.05;
    const tagH = H * 0.13;
    const pillX = left ? x - padX : x - this.tagW - padX;
    ctx.beginPath();
    ctx.roundRect(pillX, tagY - tagH / 2, this.tagW + padX * 2, tagH, tagH / 2);
    ctx.fillStyle = OUTLINE;
    ctx.fill();
    ctx.font = this.tagFont;
    ctx.fillStyle = SUN;
    ctx.fillText(TAG, x, tagY + H * 0.006);

    // The name: a hard ink shadow, then team colour inked thick (half the stroke under the fill).
    const nameY = this.top + H * 0.49;
    const dx = H * 0.022 * (left ? 1 : -1);
    const dy = H * 0.028;
    ctx.font = this.nameFont;
    ctx.lineWidth = ink * 2;
    ctx.strokeStyle = OUTLINE;
    ctx.fillStyle = OUTLINE;
    ctx.strokeText(this.upper, x + dx, nameY + dy);
    ctx.fillText(this.upper, x + dx, nameY + dy);
    ctx.strokeText(this.upper, x, nameY);
    ctx.fillStyle = this.color;
    ctx.fillText(this.upper, x, nameY);
    // A bright top lip on the letters.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, nameY - this.namePx, w, this.namePx * 0.62);
    ctx.clip();
    ctx.globalAlpha *= 0.35;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(this.upper, x, nameY);
    ctx.restore();
  }
}

/**
 * The banner's top edge: by the shooter (above if it fits there, else below; the bigger side if
 * neither does), or a third of the way down the view when there's no shooter to avoid.
 */
function bannerTop(h: number, H: number, spot: CutInSpot | null): number {
  const lo = MARGIN;
  const hi = Math.max(lo, h - MARGIN - H);
  if (!spot) return Math.min(hi, Math.max(lo, Math.round(h * 0.3 - H / 2)));
  const above = spot.y - spot.r - MARGIN; // the lowest the banner's bottom may be, above it
  const below = spot.y + spot.r + MARGIN; // the highest its top may be, below it
  const fitsAbove = above - H >= lo;
  const fitsBelow = below + H <= h - MARGIN;
  const useAbove = fitsAbove || (!fitsBelow && above - lo >= h - MARGIN - below);
  const top = useAbove ? above - H : below;
  return Math.min(hi, Math.max(lo, top));
}

/** The portrait's centre, measured from the shooter's edge. */
function portraitX(w: number, H: number): number {
  return Math.max(MARGIN + H / 2, w * 0.05 + H / 2);
}

/** Where the words start, measured from the shooter's edge. */
function textStart(w: number, H: number): number {
  return portraitX(w, H) + H * 0.62;
}

/**
 * The slide offset `ageMs` into the cut-in: in from `-travelIn` with a little overshoot over the
 * first 120 ms, a slow creep while it holds, then out across to `travelOut` over the last 100 ms.
 * `clockMs` (default `ageMs`) times the exit, so lagging parts leave with the band.
 */
function offsetAt(ageMs: number, travelIn: number, travelOut: number, w: number, clockMs = ageMs): number {
  const holdEnd = CUT_IN_MS - SLIDE_OUT_MS;
  const creep = w * HOLD_DRIFT * clamp01((clockMs - SLIDE_IN_MS) / (holdEnd - SLIDE_IN_MS));
  if (clockMs >= holdEnd) return creep + travelOut * easeInCubic(clamp01((clockMs - holdEnd) / SLIDE_OUT_MS));
  if (ageMs >= SLIDE_IN_MS) return creep;
  return creep - travelIn * (1 - easeOutBack(clamp01(ageMs / SLIDE_IN_MS), 1.4));
}

/** The faded cut-in's opacity: in over 120 ms, out over the last 100 ms. */
function fadeAt(ageMs: number): number {
  return clamp01(Math.min(ageMs / SLIDE_IN_MS, (CUT_IN_MS - ageMs) / SLIDE_OUT_MS));
}
