import { describe, expect, it, vi } from 'vitest';
import { setSpriteFactory } from '../src/art/fx/sprites';
import { MAX_PARTICLES } from '../src/art/fx/particles';
import { BattleFx, numberStyle } from '../src/battle/fx';
import type { Impact } from '../src/battle/impact-plan';
import { hitZone, type Box } from '../src/battle/letter-layout';
import { drawLettering, LETTER_MS, LETTER_PEAK, letterHalfH, letterHalfW } from '../src/art/fx/lettering';
import { UNIT_VISUAL_TOP } from '../src/art/vehicles';
import { MOTION, type MotionLevel } from '../src/battle/motion';
import { OUTLINE } from '../src/art/palette';
import { coreRadius, drawBlast } from '../src/art/fx/blast';
import { mockContext } from './mock-canvas';
import { insideView, overlaps } from './boxes';

// The word as drawn, watched: where the lettering lands is what the no-go tests check.
vi.mock('../src/art/fx/lettering', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/art/fx/lettering')>();
  return { ...actual, drawLettering: vi.fn(actual.drawLettering) };
});

// The blast as drawn, watched: the age it is drawn at is what the hit-stop tests check.
vi.mock('../src/art/fx/blast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/art/fx/blast')>();
  return { ...actual, drawBlast: vi.fn(actual.drawBlast) };
});

function fakeCanvas(w: number, h: number): HTMLCanvasElement {
  return { width: w, height: h, getContext: () => mockContext().ctx } as unknown as HTMLCanvasElement;
}
setSpriteFactory(fakeCanvas);

const imp = (o: Partial<Impact> = {}): Impact => ({
  t: 0, kind: 'explosion', x: 500, y: 400, radius: 40, weapon: 'cabbage', vehicle: 'crate-tank', slot: 's1', direct: false, index: 0,
  run: 0, ssLayer: false, headline: false,
  ...o,
});
const ss = (o: Partial<Impact> = {}): Impact => imp({ weapon: 'mega-melon', slot: 'ss', radius: 75, headline: true, ...o });

function make(level: MotionLevel = 'full', phone = false) {
  const fx = new BattleFx({ motion: () => MOTION[level], phone: () => phone, terrainColors: ['#b88a5a', '#8a5f38', '#6fbf4a'], rand: () => 0 });
  return fx;
}

describe('BattleFx', () => {
  it('ss impact adds 0.8 trauma, screen flash and lettering', () => {
    const fx = make();
    fx.impact(ss(), 0);
    expect(fx.trauma.value).toBeCloseTo(0.8, 5);
    expect(fx.flashAlpha).toBeCloseTo(0.18, 5);
    expect(fx.lettering).toBe('THWOMP!');
    expect(fx.particles.count).toBeGreaterThan(0);
  });

  it('s1 non-direct has no lettering or screen flash', () => {
    const fx = make();
    fx.impact(imp(), 0);
    expect(fx.trauma.value).toBeCloseTo(0.3, 5);
    expect(fx.flashAlpha).toBe(0);
    expect(fx.lettering).toBeNull();
  });

  it('direct s1 adds 0.55 trauma and lettering', () => {
    const fx = make();
    fx.impact(imp({ direct: true, headline: true }), 0);
    expect(fx.trauma.value).toBeCloseTo(0.55, 5);
    expect(fx.lettering).toBe('THWOMP!');
    expect(fx.flashAlpha).toBeGreaterThan(0);
  });

  it('second lettering replaces the first', () => {
    const fx = make();
    fx.impact(imp({ direct: true, headline: true }), 0);
    fx.update(50, 50, () => null);
    fx.impact(imp({ direct: true, headline: true, run: 1, weapon: 'bouncy-pea', vehicle: 'pod-launcher', x: 900 }), 50);
    expect(fx.lettering).toBe('BOING!');
  });

  it('lettering is gone once it has held and faded', () => {
    const fx = make();
    fx.impact(ss(), 0);
    fx.update(400, 400, () => null);
    expect(fx.lettering).toBe('THWOMP!');
    fx.update(700, 300, () => null);
    expect(fx.lettering).toBeNull();
  });

  it('trauma caps at 1 over 8 impacts', () => {
    const fx = make();
    for (let i = 0; i < 8; i++) fx.impact(imp({ index: i, x: 300 + i * 40 }), i * 20);
    expect(fx.trauma.value).toBe(1);
  });

  it('particles never exceed 300 over a popcorn-storm impact list', () => {
    const fx = make();
    const rand = vi.fn(Math.random);
    const storm = new BattleFx({ motion: () => MOTION.full, phone: () => false, terrainColors: ['#b88a5a'], rand });
    for (const f of [fx, storm]) {
      for (let i = 0; i < 8; i++) {
        f.impact(imp({ weapon: 'popcorn-storm', vehicle: 'popcorn-mortar', slot: 'ss', radius: 34, index: i, x: 200 + i * 30, t: i * 40 }), i * 40);
        f.update(i * 40 + 20, 20, () => 420);
        expect(f.particles.count).toBeLessThanOrEqual(MAX_PARTICLES);
      }
      expect(f.particles.poolSize).toBeLessThanOrEqual(MAX_PARTICLES);
    }
  });

  it('motion off zeroes the screen flash', () => {
    const fx = make('off');
    fx.impact(ss(), 0);
    expect(fx.flashAlpha).toBe(0);
    const { ctx, compositeOps } = mockContext();
    fx.drawScreen(ctx, 800, 600, { x: 500, y: 400, zoom: 1 }, 0);
    expect(compositeOps).not.toContain('lighter');
    const reduced = make('reduced');
    reduced.impact(ss(), 0);
    expect(reduced.flashAlpha).toBeCloseTo(0.18 * MOTION.reduced.flash, 5);
  });

  it('impact calls onScorch with the crater radius', () => {
    const fx = make();
    const scorch = vi.fn();
    fx.onScorch = scorch;
    fx.impact(imp({ x: 321, y: 456 }), 0);
    expect(scorch).toHaveBeenCalledWith(321, 456, 36); // cabbage: crater 36, blast 40
    scorch.mockClear();
    fx.impact(imp({ kind: 'strike', weapon: 'chili-beam', vehicle: 'chili-blaster', slot: 'ss', radius: 0 }), 0);
    expect(scorch).not.toHaveBeenCalled(); // a strike digs a column, not a crater
  });

  it('a silent impact only scorches: no particles, lettering, flash or trauma', () => {
    const fx = make();
    const scorch = vi.fn();
    fx.onScorch = scorch;
    fx.impact(ss({ direct: true }), 0, true);
    expect(scorch).toHaveBeenCalledTimes(1);
    expect(fx.particles.count).toBe(0);
    expect(fx.lettering).toBeNull();
    expect(fx.flashAlpha).toBe(0);
    expect(fx.trauma.value).toBe(0);
  });

  it('number sizes', () => {
    expect(numberStyle(120, 'damage')).toEqual({ px: 38, tag: null, tagPx: 18, color: '#ff5a64' });
    expect(numberStyle(299, 'direct')).toEqual({ px: 38, tag: null, tagPx: 18, color: '#ffcf3a' });
    expect(numberStyle(300, 'direct')).toEqual({ px: 48, tag: 'DIRECT!', tagPx: 18, color: '#ffcf3a' });
    expect(numberStyle(300, 'damage').px).toBe(38);
    expect(numberStyle(50, 'heal')).toEqual({ px: 38, tag: null, tagPx: 18, color: '#6ee36e' });
  });

  it('phone sizes', () => {
    expect(numberStyle(320, 'direct', true).px).toBe(38);
    expect(numberStyle(320, 'direct', true).tag).toBe('DIRECT!');
    expect(numberStyle(320, 'direct', true).tagPx).toBe(14);
    expect(numberStyle(100, 'damage', true).px).toBe(30);
    expect(numberStyle(100, 'heal', true).px).toBe(30);
    expect(numberStyle(320, 'direct', false).px).toBe(48);
    // The word: 28 px on a phone, 46 on a desktop.
    for (const [phone, px] of [[true, 28], [false, 46]] as const) {
      const fx = make('full', phone);
      fx.impact(ss(), 0);
      vi.mocked(drawLettering).mockClear();
      fx.drawScreen(mockContext().ctx, phone ? 390 : 1280, phone ? 844 : 800, { x: 500, y: 400, zoom: 1 }, 0);
      expect(vi.mocked(drawLettering).mock.calls.at(-1)![5]).toBe(px);
    }
  });

  it('one word per run', () => {
    const fx = make();
    // Run 0: two direct hits (the first is the headline), then run 1's direct headline.
    fx.impact(imp({ direct: true, headline: true }), 0);
    expect(fx.lettering).toBe('THWOMP!');
    fx.update(100, 100, () => null);
    fx.impact(imp({ direct: true, weapon: 'bouncy-pea', vehicle: 'pod-launcher', index: 1, x: 900 }), 100);
    expect(fx.lettering).toBe('THWOMP!'); // not set again: still the run's first word
    fx.update(200, 100, () => null);
    fx.impact(imp({ direct: true, headline: true, run: 1, weapon: 'bouncy-pea', vehicle: 'pod-launcher', index: 2 }), 200);
    expect(fx.lettering).toBe('BOING!');
    // The second impact did not restart the first word: it ends LETTER_MS after it began.
    const once = make();
    once.impact(imp({ direct: true, headline: true }), 0);
    once.update(400, 400, () => null);
    once.impact(ss({ headline: false, x: 700 }), 400);
    once.update(700, 300, () => null);
    expect(once.lettering).toBeNull();
  });

  it('a silent headline sets no word', () => {
    const fx = make();
    fx.impact(ss({ direct: true }), 0, true);
    expect(fx.lettering).toBeNull();
    // Nor does the run's next qualifying impact take the word over.
    fx.update(50, 50, () => null);
    fx.impact(ss({ headline: false, x: 700 }), 50);
    expect(fx.lettering).toBeNull();
  });

  /** The screen y each number is drawn at (its translate), in the order drawn. */
  const numberYs = (fx: BattleFx, w: number, h: number, cam: { x: number; y: number; zoom: number }): number[] => {
    const m = mockContext();
    fx.drawScreen(m.ctx, w, h, cam, 0);
    const ys: number[] = [];
    let y = NaN;
    for (const l of m.log) {
      if (l.name === 'translate') y = l.args[1] as number;
      else if (l.name === 'fillText' && /^[-+]\d+$/.test(String(l.args[0]))) ys.push(y);
    }
    return ys;
  };

  it('a number never starts inside the hit zone', () => {
    const W = 390;
    const H = 844;
    for (const zoom of [0.35, 0.54, 1, 1.5]) {
      const cam = { x: 500, y: 400, zoom };
      for (const [amount, kind] of [[100, 'damage'], [320, 'direct']] as const) {
        // Anchored where the scene puts it (the unit's top), and at the feet (a zone that must push it up).
        for (const anchorY of [400 + UNIT_VISUAL_TOP, 400]) {
          const fx = make('full', true);
          fx.number(500, anchorY, amount, kind, 0, 400);
          const [ny] = numberYs(fx, W, H, cam);
          const px = numberStyle(amount, kind, true).px;
          expect(ny! + px * 0.65).toBeLessThanOrEqual(hitZone(500, 400, cam, W, H).y0);
        }
      }
    }
    // A number with no hit of its own (a heal) keeps its anchor: 40 px above it at the start.
    const heal = make('full', true);
    heal.number(500, 400, 50, 'heal', 0);
    expect(numberYs(heal, W, H, { x: 500, y: 400, zoom: 1 })[0]).toBeCloseTo(H / 2 - 40, 9);
  });

  it('the drawn word never overlaps the hit zone on a phone', () => {
    // The hit unit's feet on screen: mid-view, at the top edge, at the left and right edges, at the top corners.
    const views = [
      { phone: true, W: 390, H: 844, zoom: 0.54, px: 28, spots: [[195, 500], [195, 120], [195, 80], [20, 500], [370, 500], [30, 90], [360, 90]] },
      { phone: false, W: 1280, H: 800, zoom: 1, px: 46, spots: [[640, 400], [640, 140], [640, 100], [25, 400], [1255, 400], [40, 120], [1240, 120]] },
    ];
    for (const { phone, W, H, zoom, px: wantPx, spots } of views) {
      for (const [sx, sy] of spots as [number, number][]) {
        for (const twoUnits of [false, true]) {
          const cam = { x: 1000, y: 600, zoom };
          const feetX = cam.x + (sx - W / 2) / zoom;
          const feetY = cam.y + (sy - H / 2) / zoom;
          const fx = make('full', phone);
          fx.impact(imp({ direct: true, headline: true, x: feetX + 10, y: feetY - 20 }), 0);
          const feet: [number, number][] = [[feetX, feetY]];
          if (twoUnits) feet.push([feetX + (sx < W / 2 ? 90 : -90), feetY + 30]);
          for (const [x, y] of feet) {
            fx.markHit(x, y);
            fx.number(x, y + UNIT_VISUAL_TOP, 320, 'direct', 0, y);
          }
          fx.update(100, 100, () => null);
          vi.mocked(drawLettering).mockClear();
          fx.drawScreen(mockContext().ctx, W, H, cam, 0);
          const [, text, lx, ly, , px] = vi.mocked(drawLettering).mock.calls.at(-1)!;
          expect(px).toBe(wantPx);
          const hw = letterHalfW(text, px) * LETTER_PEAK;
          const hh = letterHalfH(px) * LETTER_PEAK;
          const word = { x0: lx - hw, y0: ly - hh, x1: lx + hw, y1: ly + hh };
          const where = `${phone ? 'phone' : 'desktop'}, feet on screen at ${sx},${sy}${twoUnits ? ', two units' : ''}`;
          for (const [x, y] of feet) expect(overlaps(word, hitZone(x, y, cam, W, H)), where).toBe(false);
          expect(insideView(word, W, H, 8), where).toBe(true);
        }
      }
    }
  });

  /** The word's drawn centre on every 16 ms frame of its life (and its box at the last frame drawn). */
  const wordTrack = (
    fx: BattleFx, W: number, H: number, cam: { x: number; y: number; zoom: number }, zoomAt: (ms: number) => number = () => cam.zoom,
  ): { x: number; y: number; box: Box }[] => {
    const seen: { x: number; y: number; box: Box }[] = [];
    for (let ms = 16; ms < LETTER_MS; ms += 16) {
      fx.update(ms, 16, () => null);
      cam.zoom = zoomAt(ms);
      vi.mocked(drawLettering).mockClear();
      fx.drawScreen(mockContext().ctx, W, H, cam, ms);
      const call = vi.mocked(drawLettering).mock.calls.at(-1);
      if (!call) break;
      const [, text, x, y, , px] = call;
      const hw = letterHalfW(text, px) * LETTER_PEAK;
      const hh = letterHalfH(px) * LETTER_PEAK;
      seen.push({ x, y, box: { x0: x - hw, y0: y - hh, x1: x + hw, y1: y + hh } });
    }
    return seen;
  };
  /** The biggest move of the word between two frames (px). */
  const biggestStep = (seen: { x: number; y: number }[]): number => {
    let most = 0;
    for (let i = 1; i < seen.length; i++) most = Math.max(most, Math.hypot(seen[i]!.x - seen[i - 1]!.x, seen[i]!.y - seen[i - 1]!.y));
    return most;
  };
  /** A 320 direct hit on a unit standing at (feetX, feetY), as the scene reports it: the impact, the hit, its number. */
  const directHit = (fx: BattleFx, feetX: number, feetY: number): void => {
    fx.update(0, 16, () => null);
    fx.impact(imp({ direct: true, headline: true, x: feetX, y: feetY - 30 }), 0);
    fx.markHit(feetX, feetY);
    fx.number(feetX, feetY + UNIT_VISUAL_TOP, 320, 'direct', 0, feetY);
  };

  it('the word holds still while the number rises, on desktop and on a phone', () => {
    for (const { phone, W, H } of [{ phone: false, W: 1280, H: 720 }, { phone: true, W: 844, H: 390 }]) {
      const fx = make('full', phone);
      directHit(fx, 1000, 600);
      const seen = wordTrack(fx, W, H, { x: 1000, y: 570, zoom: 0.7 });
      expect(seen.length, `${W}×${H}`).toBeGreaterThan(30);
      expect(biggestStep(seen), `${W}×${H}`).toBeLessThanOrEqual(2);
    }
  });

  it('the word holds still through a Special Shot push-in (zoom 0.7 → ×1.16), on desktop and on a phone', () => {
    for (const { phone, W, H } of [{ phone: false, W: 1280, H: 720 }, { phone: true, W: 844, H: 390 }]) {
      const fx = make('full', phone);
      directHit(fx, 1000, 600);
      // The scene's push-in: eased toward its goal at rate 5/s.
      const zoomAt = (ms: number) => 0.7 * (1 + (1.16 - 1) * (1 - Math.exp((-5 * ms) / 1000)));
      const seen = wordTrack(fx, W, H, { x: 1000, y: 570, zoom: 0.7 }, zoomAt);
      expect(seen.length, `${W}×${H}`).toBeGreaterThan(30);
      expect(biggestStep(seen), `${W}×${H}`).toBeLessThanOrEqual(2);
    }
  });

  it('the word holds still while the camera eases out (the fire zoom, a shot still flying), on desktop and on a phone', () => {
    for (const { phone, W, H, zoom } of [{ phone: false, W: 1280, H: 720, zoom: 0.7 }, { phone: true, W: 844, H: 390, zoom: 0.55 }]) {
      const fx = make('full', phone);
      directHit(fx, 1000, 600);
      // Eased out toward ×0.9 at rate 4/s, as the scene's fire zoom.
      const zoomAt = (ms: number) => zoom * (1 - 0.1 * (1 - Math.exp((-4 * ms) / 1000)));
      const seen = wordTrack(fx, W, H, { x: 1120, y: 560, zoom }, zoomAt);
      expect(seen.length, `${W}×${H}`).toBeGreaterThan(30);
      expect(biggestStep(seen), `${W}×${H}`).toBeLessThanOrEqual(2);
    }
  });

  it('a word that must move elsewhere (squeezed out by the camera) glides there over 160 ms rather than jump', () => {
    const W = 1280;
    const H = 720;
    const fx = make();
    directHit(fx, 1000, 600);
    const cam = { x: 1000, y: 570, zoom: 0.7 };
    const at = (): { x: number; y: number } => {
      vi.mocked(drawLettering).mockClear();
      fx.drawScreen(mockContext().ctx, W, H, cam, 0);
      const [, , x, y] = vi.mocked(drawLettering).mock.calls.at(-1)!;
      return { x, y };
    };
    fx.update(16, 16, () => null);
    const first = at();
    // A box lands on the word's spot and stays: there is no room near it, so it must go elsewhere.
    fx.clearScreenBoxes();
    fx.keepOff(first.x - 300, first.y - 120, first.x + 300, first.y + 120);
    const seen = [first];
    for (let ms = 32; ms <= 32 + 16 * 14; ms += 16) {
      fx.update(ms, 16, () => null);
      seen.push(at());
    }
    const end = seen.at(-1)!;
    const jump = Math.hypot(end.x - first.x, end.y - first.y);
    expect(jump).toBeGreaterThan(100);
    for (let i = 1; i < seen.length; i++) {
      expect(Math.hypot(seen[i]!.x - seen[i - 1]!.x, seen[i]!.y - seen[i - 1]!.y), `frame ${i}`).toBeLessThanOrEqual(jump * 0.16);
    }
    // There by 160 ms, and held.
    const settled = seen[Math.ceil(160 / 16) + 1]!;
    expect(Math.hypot(settled.x - end.x, settled.y - end.y)).toBeLessThan(0.5);
  });

  /** The word's box as drawn now (at its pop's peak size), or null when none is drawn. */
  const wordBox = (fx: BattleFx, W: number, H: number, cam: { x: number; y: number; zoom: number }, ms: number): Box | null => {
    vi.mocked(drawLettering).mockClear();
    fx.drawScreen(mockContext().ctx, W, H, cam, ms);
    const call = vi.mocked(drawLettering).mock.calls.at(-1);
    if (!call) return null;
    const [, text, x, y, , px] = call;
    const hw = letterHalfW(text, px) * LETTER_PEAK;
    const hh = letterHalfH(px) * LETTER_PEAK;
    return { x0: x - hw, y0: y - hh, x1: x + hw, y1: y + hh };
  };

  it('a word squeezed off its spot above the hit unit never crosses the unit on its way beside it (any frame, any view)', () => {
    for (const phone of [false, true]) {
      for (const zoom of [0.55, 0.7, 1]) {
        const W = phone ? 844 : 1280;
        const H = phone ? 390 : 720;
        const fx = make('full', phone);
        fx.update(0, 16, () => null);
        fx.impact(imp({ direct: true, headline: true, x: 1000, y: 570 }), 0);
        fx.markHit(1000, 600);
        const cam = { x: 1000, y: 500, zoom };
        fx.update(16, 16, () => null);
        const first = wordBox(fx, W, H, cam, 16)!;
        const zone = hitZone(1000, 600, cam, W, H);
        const where = `${phone ? 'phone' : 'desktop'} zoom ${zoom}`;
        expect(overlaps(first, zone), where).toBe(false);
        // The top HUD band comes down onto the word: it must go elsewhere.
        let moved = false;
        for (let ms = 32; ms <= 400; ms += 16) {
          fx.update(ms, 16, () => null);
          fx.clearScreenBoxes();
          fx.keepOff(0, 0, W, first.y1 + 1);
          const w = wordBox(fx, W, H, cam, ms)!;
          expect(overlaps(w, zone), `${where} at ${ms} ms`).toBe(false);
          moved ||= w.y1 > first.y1 + 1;
        }
        expect(moved, where).toBe(true);
      }
    }
  });

  it('a later impact of the run hitting a unit under the kept word never leaves the word over it (any frame)', () => {
    for (const phone of [false, true]) {
      const W = phone ? 844 : 1280;
      const H = phone ? 390 : 720;
      const fx = make('full', phone);
      fx.update(0, 16, () => null);
      fx.impact(imp({ direct: true, headline: true, x: 1000, y: 570 }), 0);
      fx.markHit(1000, 600);
      fx.number(1000, 600 + UNIT_VISUAL_TOP, 320, 'direct', 0, 600);
      const cam = { x: 1000, y: 570, zoom: 0.7 };
      fx.update(16, 16, () => null);
      const first = wordBox(fx, W, H, cam, 16)!;
      // A second unit, its feet just under the word's middle, is hit.
      const feetX = cam.x + ((first.x0 + first.x1) / 2 - W / 2) / cam.zoom + 60;
      const feetY = cam.y + (first.y1 + 20 - H / 2) / cam.zoom;
      fx.markHit(feetX, feetY);
      const zones = [hitZone(1000, 600, cam, W, H), hitZone(feetX, feetY, cam, W, H)];
      for (let ms = 32; ms <= 400; ms += 16) {
        fx.update(ms, 16, () => null);
        const w = wordBox(fx, W, H, cam, ms)!;
        for (const z of zones) expect(overlaps(w, z), `${phone ? 'phone' : 'desktop'} at ${ms} ms`).toBe(false);
      }
    }
  });

  it('clearTransient forgets the word\'s spot', () => {
    const fx = make();
    directHit(fx, 1000, 600);
    fx.drawScreen(mockContext().ctx, 1280, 720, { x: 1000, y: 570, zoom: 0.7 }, 0);
    expect((fx as unknown as { placed: { kept: boolean } }).placed.kept).toBe(true);
    fx.clearTransient();
    expect((fx as unknown as { placed: { kept: boolean } }).placed.kept).toBe(false);
  });

  it('the word keeps off the HUD bands and every name plate on a phone', () => {
    const W = 844;
    const H = 390;
    // The phone HUD as laid out (CSS px): the top band, the chat toggle under it, the bottom band.
    const hud: Box[] = [{ x0: 0, y0: 0, x1: W, y1: 50 }, { x0: 12, y0: 48, x1: 56, y1: 92 }, { x0: 0, y0: 282, x1: W, y1: H }];
    const zoom = 0.54;
    // The hit unit's feet on screen: mid-view, high up under the top band, low over the bottom band, at the edges.
    for (const [sx, sy] of [[422, 250], [422, 150], [422, 280], [60, 250], [790, 250], [300, 200]] as [number, number][]) {
      const cam = { x: 1000, y: 600, zoom };
      const feetX = cam.x + (sx - W / 2) / zoom;
      const feetY = cam.y + (sy - H / 2) / zoom;
      // Its plate, and a neighbour's plate beside it (as drawn: 26 px tall, 16 px over the unit's top).
      const plate = (x: number): Box => ({ x0: x - 45, y0: sy + UNIT_VISUAL_TOP * zoom - 28, x1: x + 45, y1: sy + UNIT_VISUAL_TOP * zoom - 2 });
      const plates = [plate(sx), plate(sx + (sx < W / 2 ? 150 : -150))];
      const fx = make('full', true);
      directHit(fx, feetX, feetY);
      const where = `feet on screen at ${sx},${sy}`;
      for (let ms = 64; ms + 16 < LETTER_MS; ms += 64) {
        fx.update(ms, 64, () => null);
        fx.clearScreenBoxes();
        for (const b of hud) fx.keepOff(b.x0, b.y0, b.x1, b.y1);
        for (const b of plates) fx.plate(b.x0, b.y0, b.x1, b.y1);
        vi.mocked(drawLettering).mockClear();
        fx.drawScreen(mockContext().ctx, W, H, cam, ms);
        const [, text, lx, ly, , px] = vi.mocked(drawLettering).mock.calls.at(-1)!;
        const hw = letterHalfW(text, px) * LETTER_PEAK;
        const hh = letterHalfH(px) * LETTER_PEAK;
        const word = { x0: lx - hw, y0: ly - hh, x1: lx + hw, y1: ly + hh };
        for (const b of [...hud, ...plates]) expect(overlaps(word, b), `${where}: word over ${JSON.stringify(b)}`).toBe(false);
        expect(overlaps(word, hitZone(feetX, feetY, cam, W, H)), where).toBe(false);
        expect(insideView(word, W, H, 8), where).toBe(true);
      }
    }
  });

  it('a word placed while the view shakes keeps the shake\'s reach further off the HUD, so the shake cannot push it on', () => {
    const W = 1280;
    const H = 720;
    const band = { x0: 0, y0: 0, x1: W, y1: 62 };
    /** The gap between the word and the top band, placed with the trauma at `trauma`. */
    const gapToBand = (trauma: number): number => {
      const fx = make();
      directHit(fx, 1000, 600);
      fx.trauma.value = trauma;
      fx.clearScreenBoxes();
      fx.keepOff(band.x0, band.y0, band.x1, band.y1);
      vi.mocked(drawLettering).mockClear();
      // The camera puts the number's reserved top about 145 px under the band: room above it for the
      // word only while the view is still.
      fx.drawScreen(mockContext().ctx, W, H, { x: 1000, y: 463, zoom: 1 }, 0);
      const [, text, , ly, , px] = vi.mocked(drawLettering).mock.calls.at(-1)!;
      expect(text).toBeTruthy();
      return ly - letterHalfH(px) * LETTER_PEAK - band.y1;
    };
    expect(gapToBand(0)).toBeGreaterThanOrEqual(8 - 1e-6);
    expect(gapToBand(0)).toBeLessThan(8 + 18);
    // An SS hit: trauma 1, the shake reaching 18 px on a desktop at the Full setting.
    expect(gapToBand(1)).toBeGreaterThanOrEqual(8 + 18 - 1e-6);
  });

  it('clearTransient drops the screen flash and the lettering; world particles may finish', () => {
    const fx = make();
    fx.impact(ss(), 0);
    const live = fx.particles.count;
    fx.clearTransient();
    expect(fx.flashAlpha).toBe(0);
    expect(fx.lettering).toBeNull();
    expect(fx.particles.count).toBe(live);
  });

  it('the muzzle burst drawn is the shooter vehicle\'s own', () => {
    const view = { left: 0, top: 0, right: 2000, bottom: 800 };
    const drawn = (vehicle: 'crate-tank' | 'chili-blaster') => {
      const fx = make();
      fx.update(1000, 16, () => null);
      fx.muzzle(500, 400, 0, 14, 1000, false, vehicle);
      fx.update(1000, 20, () => null);
      const m = mockContext();
      fx.drawWorld(m.ctx, view, true);
      return m.log.filter((l) => l.name === 'quadraticCurveTo').length;
    };
    expect(drawn('crate-tank')).toBe(0);
    expect(drawn('chili-blaster')).toBeGreaterThan(0);
  });

  it('only an impact flagged ssLayer draws the layer', () => {
    const view = { left: 0, top: 0, right: 2000, bottom: 800 };
    const strokes = (flag: boolean) => {
      const fx = make();
      fx.update(1000, 16, () => null);
      fx.impact(ss({ ssLayer: flag }), 1000);
      fx.update(1000, 100, () => null);
      const m = mockContext();
      fx.drawWorld(m.ctx, view, true);
      return m.log.filter((l) => l.name === 'stroke').length;
    };
    expect(strokes(true) - strokes(false)).toBeGreaterThanOrEqual(10);
    // Two SS impacts in one run: only the first (flagged) carries the extra strokes.
    const fx = make();
    fx.update(1000, 16, () => null);
    fx.impact(ss({ ssLayer: true, x: 500 }), 1000);
    fx.impact(ss({ ssLayer: false, x: 1500 }), 1000);
    // Drawn on the impact frame itself (age 0 on both clocks: a hit-stop's real-clock floor would grow the core to 0.9r too).
    fx.update(1000, 0, () => null);
    const m = mockContext();
    fx.drawWorld(m.ctx, view, true);
    expect(m.log.filter((l) => l.name === 'stroke').length - strokes(false) * 2).toBeGreaterThanOrEqual(10);
    // The extra rings (arcs at 0.9r of the 75 blast, at age 0) sit inside the first impact's translate only.
    let tx = NaN;
    const ringX = new Set<number>();
    for (const l of m.log) {
      if (l.name === 'translate') tx = l.args[0] as number;
      else if (l.name === 'arc' && Math.abs((l.args[2] as number) - 75 * 0.9) < 1e-6) ringX.add(tx);
    }
    expect([...ringX]).toEqual([500]);
  });

  const VIEW = { left: 0, top: 0, right: 1000, bottom: 800 };
  const glowDraws = (fx: BattleFx) => {
    const m = mockContext();
    fx.drawUnderlay(m.ctx, VIEW);
    return m.drawImages.length;
  };

  it('only a headline impact flashes the screen', () => {
    const fx = make();
    fx.impact(ss(), 0);
    expect(fx.flashAlpha).toBeCloseTo(0.18, 5);
    fx.update(60, 60, () => null);
    const decayed = fx.flashAlpha;
    expect(decayed).toBeLessThan(0.18);
    fx.impact(ss({ headline: false, x: 600 }), 60); // the run's second SS impact
    expect(fx.flashAlpha).toBeCloseTo(decayed, 5);
    fx.update(200, 140, () => null);
    fx.impact(ss({ run: 1 }), 200); // the next run's headline
    expect(fx.flashAlpha).toBeCloseTo(0.18, 5);
  });

  it('the glow ages on the real clock, not through a hit-stop', () => {
    const fx = make();
    fx.update(1000, 16, () => null);
    fx.impact(imp(), 1000);
    expect(glowDraws(fx)).toBe(1);
    fx.update(1000, 60, () => null); // the world frozen, real +60
    expect(glowDraws(fx)).toBe(1);
    fx.update(1000, 40, () => null); // real +100
    expect(glowDraws(fx)).toBe(0);
  });

  it('a hit-stop never shows an empty frame: the core grows to 0.9r on the real clock while the world is frozen', () => {
    const view = { left: 0, top: 0, right: 1000, bottom: 800 };
    /** The age the blast is drawn at now. */
    const drawnAge = (fx: BattleFx): number => {
      vi.mocked(drawBlast).mockClear();
      fx.drawWorld(mockContext().ctx, view, true);
      return vi.mocked(drawBlast).mock.calls.at(-1)![4];
    };
    const frozen = make();
    frozen.update(1000, 16, () => null);
    frozen.impact(imp(), 1000);
    frozen.update(1000, 60, () => null); // the world frozen at the impact, real +60
    expect(coreRadius(40, drawnAge(frozen))).toBeCloseTo(0.9 * 40, 9);
    frozen.update(1000, 80, () => null); // still frozen, real +140: held at the full core, no further
    expect(drawnAge(frozen)).toBe(60);
    frozen.update(1030, 16, () => null); // the world resumes: held until it passes the floor
    expect(drawnAge(frozen)).toBe(60);
    frozen.update(1100, 16, () => null);
    expect(drawnAge(frozen)).toBe(100);
    // No freeze: the drawn age is the world age.
    const running = make();
    running.update(1000, 16, () => null);
    running.impact(imp(), 1000);
    for (const [now, dt] of [[1016, 16], [1032, 16], [1100, 68], [1400, 300]] as const) {
      running.update(now, dt, () => null);
      expect(drawnAge(running)).toBe(now - 1000);
    }
  });

  it('a silent impact adds no glow', () => {
    const fx = make();
    fx.impact(ss(), 0, true);
    expect(glowDraws(fx)).toBe(0);
  });

  it('motion off draws no glow', () => {
    const fx = make('off');
    fx.impact(ss(), 0);
    expect(glowDraws(fx)).toBe(0);
  });

  it('drawWorld no longer draws a white disc', () => {
    for (const hit of [imp(), ss({ direct: true })]) {
      const fx = make();
      fx.update(1000, 16, () => null);
      fx.impact(hit, 1000);
      const m = mockContext();
      fx.drawWorld(m.ctx, VIEW, true);
      expect(m.log.some((l) => l.name === 'fill' && l.fillStyle === '#ffffff' && l.strokeStyle === OUTLINE && l.lineWidth === 3)).toBe(false);
      expect(m.log.some((l) => l.name === 'arc' && l.args[2] === hit.radius * 1.1)).toBe(false);
    }
  });

  it('once the shot ends, live decals fade out over 250 ms (no jump) and pending timers never fire', () => {
    const view = { left: 0, top: 0, right: 1000, bottom: 800 };
    const fx = make();
    fx.update(0, 16, () => 420);
    fx.decal('crack', 500, 420, 40, 2000);
    fx.decal('molten', 600, 380, 40, 2000, 12);
    let fired = 0;
    fx.later(300, () => fired++, true); // a follow-on (an aftershock)
    fx.later(200, () => fired++);
    // The strongest alpha any decal is drawn with.
    const alpha = () => {
      const m = mockContext();
      m.ctx.globalAlpha = 1; // as a real context starts
      fx.drawWorld(m.ctx, view, true);
      return Math.max(0, ...m.log.filter((l) => l.name === 'fill' || l.name === 'stroke').map((l) => Number(l.alpha ?? 1)));
    };
    fx.update(100, 100, () => 420);
    const before = alpha();
    expect(before).toBeGreaterThan(0);
    fx.shotEnded();
    expect(fx.pendingLater).toBe(0);
    expect(alpha()).toBeCloseTo(before, 5); // fades from where it was, not cut
    fx.update(225, 125, () => 420);
    expect(alpha()).toBeGreaterThan(0);
    expect(alpha()).toBeLessThan(before * 0.6);
    fx.update(350, 125, () => 420); // 250 ms after the end
    expect(alpha()).toBe(0);
    expect(fx.liveDecals()).toEqual([]);
    fx.update(1000, 650, () => 420);
    expect(fired).toBe(0);
  });

  it('draws the world and the screen layers with balanced canvas state', () => {
    const fx = make();
    fx.impact(ss({ direct: true }), 0);
    fx.dust(400, 420, 0);
    fx.strike(600, 100, 300, 0);
    fx.number(500, 400, 320, 'direct', 0);
    fx.update(30, 30, () => 420);
    const world = mockContext();
    fx.drawWorld(world.ctx, { left: 0, top: 0, right: 1000, bottom: 800 }, true);
    expect(world.drawImages.length).toBeGreaterThan(0);
    const screen = mockContext();
    fx.drawScreen(screen.ctx, 800, 600, { x: 500, y: 400, zoom: 1 }, 30);
    for (const { calls } of [world, screen]) {
      expect(calls.filter((c) => c === 'save').length).toBe(calls.filter((c) => c === 'restore').length);
    }
    expect(screen.calls).toContain('fillText');
  });

  it('a glint leaves the canvas state as it found it', () => {
    const fx = make();
    fx.glint(500, 400);
    fx.update(0, 100, () => null);
    const m = mockContext();
    // The recording context keeps no state stack: give it one for the styles in question.
    const keys = ['fillStyle', 'strokeStyle', 'lineWidth', 'lineJoin', 'globalAlpha'] as const;
    const ctx = m.ctx as unknown as Record<string, unknown>;
    const stack: unknown[][] = [];
    ctx.save = () => void stack.push(keys.map((k) => ctx[k]));
    ctx.restore = () => {
      const top = stack.pop();
      if (top) keys.forEach((k, i) => (ctx[k] = top[i]));
    };
    Object.assign(m.ctx, { fillStyle: '#123456', strokeStyle: '#654321', lineWidth: 7, lineJoin: 'miter' });
    fx.drawWorld(m.ctx, { left: 0, top: 0, right: 1000, bottom: 800 }, true);
    expect(m.log.some((e) => e.name === 'stroke' && e.strokeStyle === OUTLINE)).toBe(true);
    expect({ fillStyle: m.ctx.fillStyle, strokeStyle: m.ctx.strokeStyle, lineWidth: m.ctx.lineWidth, lineJoin: m.ctx.lineJoin })
      .toEqual({ fillStyle: '#123456', strokeStyle: '#654321', lineWidth: 7, lineJoin: 'miter' });
  });

  it('a glint draws for 200 ms of real time', () => {
    const fx = make();
    const view = { left: 0, top: 0, right: 1000, bottom: 800 };
    const strokes = (): number => {
      const m = mockContext();
      fx.drawWorld(m.ctx, view, true);
      return m.log.filter((e) => e.name === 'fill' || e.name === 'stroke').length;
    };
    const before = strokes();
    fx.glint(500, 400);
    expect(strokes()).toBeGreaterThan(before);
    fx.update(0, 150, () => null);
    expect(strokes()).toBeGreaterThan(before);
    fx.update(0, 60, () => null);
    expect(strokes()).toBe(before);
  });
});
