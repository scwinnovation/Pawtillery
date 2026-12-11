import { describe, expect, it } from 'vitest';
import { HIT_HALF_W, HIT_TOP, hitZone, newPlacement, placeLetter, type Box } from '../src/battle/letter-layout';
import { insideView, overlaps } from './boxes';

const W = 390;
const H = 844;
const GAP = 8;
const HW = 70;
const HH = 30;

const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 });
const letterBox = (p: { x: number; y: number }, hw = HW, hh = HH): Box => box(p.x - hw, p.y - hh, p.x + hw, p.y + hh);
/** A blast core of half-size `r` about (x, y). */
const core = (x: number, y: number, r = 12): Box => box(x - r, y - r, x + r, y + r);
/** A zone's own direct hit: a core at its lower middle. */
const coreOf = (z: Box): Box => core((z.x0 + z.x1) / 2, z.y1 - 15);
/** A hit unit's zone at phone zoom 0.54 for its feet at screen (x, y). */
const zoneAt = (x: number, y: number): Box => hitZone(x / 0.54, y / 0.54, { x: 0, y: 0, zoom: 0.54 }, 0, 0);

/** Asserts the word is clear of every box and the core, and inside the view. */
function expectClear(p: { x: number; y: number }, boxes: readonly Box[], c: Box, hw = HW, hh = HH, w = W, h = H): void {
  const b = letterBox(p, hw, hh);
  for (const z of [...boxes, c]) expect(overlaps(b, z), `word ${JSON.stringify(b)} over ${JSON.stringify(z)}`).toBe(false);
  expect(insideView(b, w, h, GAP)).toBe(true);
}

describe('placeLetter', () => {
  it('goes above the hit unit when there is room', () => {
    const zone = box(180, 400, 220, 470);
    const c = core(200, 455);
    const p = placeLetter(HW, HH, c, [zone], W, H, GAP);
    expect(p.x).toBe(200);
    expect(p.y).toBe(400 - GAP - HH);
    expectClear(p, [zone], c);
  });

  it('lifts above a number over the unit too', () => {
    const zone = box(180, 400, 220, 470);
    const number = box(170, 340, 230, 380);
    const c = core(200, 455);
    const p = placeLetter(HW, HH, c, [zone, number], W, H, GAP);
    expect(p.y).toBe(340 - GAP - HH);
    expectClear(p, [zone, number], c);
  });

  it('goes beside when the unit is at the top of the view', () => {
    const zone = box(100, 10, 140, 80);
    const c = coreOf(zone);
    const p = placeLetter(HW, HH, c, [zone], W, H, GAP);
    // More room on the right (250 px) than the left (100 px); vertically centred on the zone.
    expect(p.x).toBe(140 + GAP + HW);
    expect(p.y).toBe(45);
    expectClear(p, [zone], c);
  });

  it('goes beside on the other side when the roomier one is blocked', () => {
    const zone = box(160, 10, 200, 80);
    const other = box(205, 0, W, H); // something filling the right
    const c = coreOf(zone);
    const p = placeLetter(HW, HH, c, [zone, other], W, H, GAP);
    expect(p.x).toBe(160 - GAP - HW);
    expectClear(p, [zone, other], c);
  });

  it('goes below as a last resort', () => {
    const zone = box(0, 10, W, 120);
    const c = core(200, 105);
    const p = placeLetter(HW, HH, c, [zone], W, H, GAP);
    expect(p.x).toBe(200);
    expect(p.y).toBe(120 + GAP + HH);
    expectClear(p, [zone], c);
  });

  it('never overlaps either of two hit units', () => {
    const cases: Box[][] = [
      [box(100, 300, 140, 370), box(200, 340, 240, 410)], // room above both
      [box(60, 10, 100, 80), box(160, 40, 200, 110)], // at the top: beside or below
      [box(10, 20, 50, 90), box(330, 20, 370, 90)], // far apart at the top corners
      [box(0, 5, 150, 120), box(240, 5, W, 120)], // a gap between them too narrow for the word
      [box(31, 31.4, 69, 100), box(281, 731.4, 319, 800)], // one high left, one low right
    ];
    for (const zones of cases) {
      for (const headline of zones) {
        const c = coreOf(headline);
        expectClear(placeLetter(HW, HH, c, zones, W, H, GAP), zones, c);
      }
    }
  });

  it('two hits far apart (reviewer repro a): the word clears both and stays in view', () => {
    const zones = [zoneAt(50, 100), zoneAt(300, 800)];
    const c = core(50, 90, 20);
    const p = placeLetter(75, 25, c, zones, W, H, GAP);
    expectClear(p, zones, c, 75, 25);
  });

  it('units at the two top corners (reviewer repro b): the word goes beside, between them, not below', () => {
    const zones = [zoneAt(30, 80), zoneAt(360, 80)];
    for (const [i, z] of zones.entries()) {
      const c = core((z.x0 + z.x1) / 2, 70, 20);
      const p = placeLetter(75, 25, c, zones, W, H, GAP);
      expectClear(p, zones, c, 75, 25);
      // Between the units, level with them rather than below.
      expect(p.x - 75).toBeGreaterThanOrEqual(zones[0]!.x1);
      expect(p.x + 75).toBeLessThanOrEqual(zones[1]!.x0);
      expect(p.y - 25, `headline ${i}`).toBeLessThan(z.y1);
    }
  });

  it('stays inside the view at the left and right edges', () => {
    for (const anchorX of [-50, 0, 5, W - 5, W, W + 50]) {
      const zone = box(anchorX - 20, 500, anchorX + 20, 570);
      const c = coreOf(zone);
      expectClear(placeLetter(HW, HH, c, [zone], W, H, GAP), [zone], c);
    }
    // A unit at a top corner: still inside the view and off the unit.
    for (const zone of [box(0, 0, 40, 70), box(W - 40, 0, W, 70)]) {
      const c = coreOf(zone);
      expectClear(placeLetter(HW, HH, c, [zone], W, H, GAP), [zone], c);
    }
  });

  it('scans the view for a clear spot when above, beside and below all fail', () => {
    // A wide unit, walled in on every side but for a clear patch at the top right.
    const boxes = [box(100, 380, 290, 460), box(0, 0, 230, 375), box(0, 465, W, H), box(0, 375, 95, 465), box(295, 375, W, 465)];
    const c = core(195, 445);
    const p = placeLetter(HW, HH, c, boxes, W, H, GAP);
    expectClear(p, boxes, c);
  });

  it('falls back to above, clamped into the view, when nothing in the view is clear', () => {
    const all = box(0, 0, W, H);
    const p = placeLetter(HW, HH, core(200, 400), [all], W, H, GAP);
    expect(p.x).toBe(200);
    expect(p.y).toBe(GAP + HH);
  });

  it('keeps last frame\'s spot, relative to the blast, while it stays clear', () => {
    const zone = box(180, 400, 220, 470);
    const c = core(200, 455);
    const blocker = box(150, 300, 250, 395); // a number over the unit
    const out = newPlacement();
    const first = placeLetter(HW, HH, c, [zone, blocker], W, H, GAP, out);
    expect(first).toBe(out);
    const firstX = first.x;
    const firstY = first.y;
    // The blocker rises away: "above" would now sit lower, but the old spot is still clear: kept.
    placeLetter(HW, HH, c, [zone, box(150, 150, 250, 190)], W, H, GAP, out);
    expect([out.x, out.y]).toEqual([firstX, firstY]);
    // The camera pans 30 px: the spot moves with the blast.
    const panned = (b: Box): Box => box(b.x0 + 30, b.y0, b.x1 + 30, b.y1);
    placeLetter(HW, HH, panned(c), [panned(zone)], W, H, GAP, out);
    expect([out.x, out.y]).toEqual([firstX + 30, firstY]);
    // Something lands on the spot: placed afresh, clear of it.
    const onIt = box(out.x - 10, out.y - 10, out.x + 10, out.y + 10);
    placeLetter(HW, HH, panned(c), [panned(zone), onIt], W, H, GAP, out);
    expectClear(out, [panned(zone), onIt], panned(c));
    // A new word forgets the spot.
    out.kept = false;
    placeLetter(HW, HH, c, [zone], W, H, GAP, out);
    expect([out.x, out.y]).toEqual([200, 400 - GAP - HH]);
  });

  it('keeps off a keepOff box without going around it (a HUD band right under the unit)', () => {
    const zone = box(180, 400, 220, 470);
    const c = core(200, 455);
    const band = box(0, 472, W, H); // the bottom HUD, 2 px under the feet
    const p = placeLetter(HW, HH, c, [zone], W, H, GAP, newPlacement(), 1, [band]);
    // Still above its unit: the band did not join the cluster (which would span the whole width).
    expect([p.x, p.y]).toEqual([200, 400 - GAP - HH]);
    // A top band over that spot as well: beside the unit (as a cluster box the band would rule that out), clear of everything.
    const top = box(0, 0, W, 380);
    const beside = placeLetter(HW, HH, c, [zone], W, H, GAP, newPlacement(), 1, [band, top]);
    expectClear(beside, [zone, band, top], c);
    expect(Math.abs(beside.x - 200)).toBeGreaterThanOrEqual(20 + GAP + HW);
  });

  it('keeps its spot through a zoom: the edge nearest the core rides the world, the word keeps its size', () => {
    const out = newPlacement();
    const zone = box(180, 400, 220, 470);
    const c = core(200, 455);
    placeLetter(HW, HH, c, [zone], W, H, GAP, out, 0.5);
    const gapBelow = 400 - (out.y + HH); // the word's bottom edge to the unit's top
    // Zoomed ×2 about the core's centre: the world offsets double, the word's half height does not.
    const z2 = (b: Box): Box => box(200 + (b.x0 - 200) * 2, 455 + (b.y0 - 455) * 2, 200 + (b.x1 - 200) * 2, 455 + (b.y1 - 455) * 2);
    placeLetter(HW, HH, z2(c), [z2(zone)], W, H, GAP, out, 1);
    expect(out.x).toBeCloseTo(200, 9);
    expect(455 - (out.y + HH)).toBeCloseTo((455 - 400 + gapBelow) * 2, 9);
  });

  it('a kept spot something drifts onto is nudged just clear, frame by frame, not placed afresh', () => {
    const zone = box(180, 400, 220, 470);
    const c = core(200, 455);
    const out = newPlacement();
    placeLetter(HW, HH, c, [zone], W, H, GAP, out);
    const start = { x: out.x, y: out.y };
    // A HUD box's corner creeping down onto the word's top left, 1 px a frame.
    let last = { ...start };
    for (let i = 1; i <= 12; i++) {
      const hud = box(0, 0, out.x - HW + 20, start.y - HH - 6 + i);
      placeLetter(HW, HH, c, [zone], W, H, GAP, out, 1, [hud]);
      expect(Math.hypot(out.x - last.x, out.y - last.y), `frame ${i}`).toBeLessThanOrEqual(1 + 1e-9);
      expectClear(out, [zone, hud], c);
      last = { x: out.x, y: out.y };
    }
    expect(out.y).toBeGreaterThan(start.y); // it gave way
  });

  it('reuses a given out', () => {
    const out = newPlacement();
    expect(placeLetter(HW, HH, core(200, 455), [box(180, 400, 220, 470)], W, H, GAP, out)).toBe(out);
  });
});

describe('hitZone', () => {
  it('hitZone is ±35 by 127 world units at the camera zoom', () => {
    expect(HIT_HALF_W).toBe(35);
    expect(HIT_TOP).toBe(127);
    const cam = { x: 1000, y: 500, zoom: 0.54 };
    const z = hitZone(1100, 600, cam, W, H);
    expect(z.x1 - z.x0).toBeCloseTo(37.8, 9);
    expect(z.y1 - z.y0).toBeCloseTo(68.58, 9);
    // Centred on the feet's screen x; the bottom at the feet.
    expect((z.x0 + z.x1) / 2).toBeCloseTo((1100 - 1000) * 0.54 + W / 2, 9);
    expect(z.y1).toBeCloseTo((600 - 500) * 0.54 + H / 2, 9);
  });
});
