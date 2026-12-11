import { beforeAll, describe, expect, test } from 'vitest';
import { SS_INTRO_MS } from '@game/shared';
import { BANNER_H, CUT_IN_MS, CutIn, DIM_ALPHA, introCharge, type CutInSide } from '../src/battle/cut-in';
import { GlintGate } from '../src/battle/charge';
import { MOTION } from '../src/battle/motion';
import { installFakePath2D, mockContext } from './mock-canvas';

beforeAll(installFakePath2D);

const DESKTOP = { w: 1280, h: 720, phone: false } as const;
const PHONE = { w: 844, h: 390, phone: true } as const;

/** One draw at `ageMs`, recorded. */
function drawAt(ageMs: number, opts: { side?: CutInSide; slide?: boolean; view?: typeof DESKTOP | typeof PHONE } = {}) {
  const view = opts.view ?? DESKTOP;
  const portrait = document.createElement('canvas');
  const cut = new CutIn(portrait, 'Mega Melon', 'A', opts.side ?? 'left');
  const m = mockContext();
  const look = opts.slide === false ? MOTION.off : MOTION.full;
  cut.draw(m.ctx, view.w, view.h, ageMs, look, view.phone);
  const of = (name: string) => m.log.filter((c) => c.name === name).map((c) => c.args as number[]);
  return { ...m, of, portrait };
}

describe('CutIn', () => {
  test('lasts the server intro; the world dims to 60%', () => {
    expect(CUT_IN_MS).toBe(SS_INTRO_MS);
    expect(DIM_ALPHA).toBe(0.4);
  });

  test('the banner is 220 px tall on desktop and 120 px on phones', () => {
    expect(BANNER_H).toEqual({ desktop: 220, phone: 120 });
    for (const [view, want] of [[DESKTOP, 220], [PHONE, 120]] as const) {
      const d = drawAt(250, { view });
      // Every outline point of the banner (band, stripe, starburst) lies in one strip `want` tall.
      const ys = [...d.of('moveTo'), ...d.of('lineTo')].map((a) => a[1]!);
      expect(ys.length).toBeGreaterThan(10);
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(want, 6);
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...ys)).toBeLessThanOrEqual(view.h);
    }
  });

  test('dims the whole view and shows the portrait while it plays', () => {
    const d = drawAt(250);
    expect(d.of('fillRect')).toContainEqual([0, 0, 1280, 720]);
    expect(d.drawImages.some(([img]) => img === d.portrait)).toBe(true);
    expect(d.calls.filter((c) => c === 'save').length).toBe(d.calls.filter((c) => c === 'restore').length);
  });

  test('draws nothing at 500 ms and after, or before the start', () => {
    for (const age of [CUT_IN_MS, 600, 5000, -1, Number.NaN]) {
      expect(drawAt(age).calls, `age ${age}`).toEqual([]);
    }
  });

  test('slides in from the shooter\'s side', () => {
    const x = (age: number, side: CutInSide) => {
      const img = drawAt(age, { side }).drawImages.find(([i]) => i instanceof HTMLCanvasElement)!;
      return img[1] as number;
    };
    // Mid-slide, the portrait is still on its way in from its edge. (From the right it is
    // mirrored, drawn under scale(-1, 1): its x is negative.)
    expect(x(30, 'left')).toBeLessThan(x(250, 'left') - 100);
    expect(Math.abs(x(30, 'right'))).toBeGreaterThan(Math.abs(x(250, 'right')) + 100);
    // Sliding out, it moves on across the screen, away from where it came in.
    expect(x(470, 'left')).toBeGreaterThan(x(250, 'left') + 100);
  });

  test('keeps clear of the shooter when the view has room, and leaves it lit', () => {
    const portrait = document.createElement('canvas');
    for (const spot of [{ x: 640, y: 420, r: 110 }, { x: 300, y: 180, r: 110 }]) {
      const m = mockContext();
      new CutIn(portrait, 'Mega Melon', 'B', 'right').draw(m.ctx, 1280, 720, 250, MOTION.full, false, spot);
      const ys = m.log.filter((c) => c.name === 'moveTo' || c.name === 'lineTo').map((c) => c.args[1] as number);
      const clear = Math.max(...ys) <= spot.y - spot.r || Math.min(...ys) >= spot.y + spot.r;
      expect(clear, `spot at ${spot.y}`).toBe(true);
      // The dim is a vignette with a soft hole on the shooter.
      expect(m.calls).toContain('createRadialGradient');
    }
  });

  test('with cutInSlide false it fades in place: fillRect and drawImage x never move', () => {
    const xs = (age: number, slide: boolean) => {
      const d = drawAt(age, { slide });
      return { rects: d.of('fillRect').map((a) => a[0]), images: d.drawImages.map((a) => a[1]) };
    };
    const still = [60, 250, 450].map((age) => xs(age, false));
    expect(still[0]!.images.length).toBeGreaterThan(0);
    expect(still[1]).toEqual(still[0]);
    expect(still[2]).toEqual(still[0]);
    // The sliding cut-in does move them (so the check above means something).
    const moving = [60, 250, 450].map((age) => xs(age, true));
    expect(moving[0]!.images).not.toEqual(moving[1]!.images);
  });

  test('only the first frame lays out: later frames measure no text and build no gradient', () => {
    const portrait = document.createElement('canvas');
    const cut = new CutIn(portrait, 'Mega Melon', 'A', 'left');
    const spot = { x: 640, y: 420, r: 110 };
    const first = mockContext();
    cut.draw(first.ctx, 1280, 720, 100, MOTION.full, false, spot);
    expect(first.calls).toContain('measureText');
    expect(first.calls).toContain('createRadialGradient');
    const later = mockContext();
    for (const age of [116, 133, 250, 450]) cut.draw(later.ctx, 1280, 720, age, MOTION.full, false, spot);
    expect(later.calls).not.toContain('measureText');
    expect(later.calls).not.toContain('createRadialGradient');
  });

  test('the shooter\'s charge ramps 0 → 1 through the intro, and holds full for its last 100 ms', () => {
    expect(CUT_IN_MS).toBe(500);
    expect(introCharge(0)).toBe(0);
    expect(introCharge(200)).toBeCloseTo(0.5, 6);
    expect(introCharge(399)).toBeLessThan(1);
    expect(introCharge(400)).toBe(1);
    expect(introCharge(499)).toBe(1);
    expect(introCharge(CUT_IN_MS)).toBe(0);
    expect(introCharge(-10)).toBe(0);
    expect(introCharge(Number.NaN)).toBe(0);
  });

  test('the build reaches full charge on some frame at any frame rate down to 10 fps, so the glint fires for every viewer', () => {
    for (const fps of [144, 60, 30, 20, 10]) {
      for (const phase of [0, 0.25, 0.5, 0.75]) {
        const gate = new GlintGate();
        let glints = 0;
        for (let age = (phase * 1000) / fps; age < CUT_IN_MS; age += 1000 / fps) if (gate.update(introCharge(age))) glints++;
        expect(glints, `${fps} fps, phase ${phase}`).toBe(1);
      }
    }
  });
});
