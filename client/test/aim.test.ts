import { describe, expect, test } from 'vitest';
import { barrelTip, launchVelocity } from '@game/shared';
import { GUIDE_LENGTH, angleFromDrag, guideSegment } from '../src/battle/aim';

const pivot = { x: 100, y: 100 };
const len = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(b.x - a.x, b.y - a.y);

describe('angleFromDrag', () => {
  test('angleFromDrag up-right gives 45 facing right', () => {
    expect(angleFromDrag(pivot, { x: 150, y: 50 }, 1, 0, 89)).toEqual({ angle: 45, facing: 1 });
    // Straight out to the side is 0°, and the distance doesn't matter.
    expect(angleFromDrag(pivot, { x: 400, y: 100 }, 1, 0, 89)).toEqual({ angle: 0, facing: 1 });
    const steep = angleFromDrag(pivot, { x: 110, y: 100 - 10 * Math.tan((70 * Math.PI) / 180) }, 1, 0, 89);
    expect(steep.facing).toBe(1);
    expect(steep.angle).toBe(70);
  });

  test('dragging to the left flips facing', () => {
    // Facing right, dragged up-left: 30° to the left.
    const left = angleFromDrag(pivot, { x: 100 - 40 * Math.cos(Math.PI / 6), y: 100 - 40 * Math.sin(Math.PI / 6) }, 1, 0, 89);
    expect(left.facing).toBe(-1);
    expect(left.angle).toBe(30);
    // And back.
    expect(angleFromDrag(pivot, { x: 150, y: 50 }, -1, 0, 89)).toEqual({ angle: 45, facing: 1 });
    // Facing left, dragged up-left: stays left.
    expect(angleFromDrag(pivot, { x: 50, y: 50 }, -1, 0, 89)).toEqual({ angle: 45, facing: -1 });
  });

  test('near the vertical the facing holds (no flip-flopping at the top)', () => {
    const r = angleFromDrag(pivot, { x: 98, y: 40 }, 1, 0, 89);
    expect(r.facing).toBe(1);
    expect(r.angle).toBe(88); // whole degrees
    expect(angleFromDrag(pivot, { x: 102, y: 40 }, -1, 0, 89).facing).toBe(-1);
    // A drag right on the pivot changes nothing but the clamp.
    expect(angleFromDrag(pivot, pivot, -1, 10, 80)).toEqual({ angle: 10, facing: -1 });
  });

  test('angle clamps to vehicle range', () => {
    // Crate Tank: 10–80.
    expect(angleFromDrag(pivot, { x: 150, y: 100 }, 1, 10, 80)).toEqual({ angle: 10, facing: 1 });
    expect(angleFromDrag(pivot, { x: 150, y: 140 }, 1, 10, 80)).toEqual({ angle: 10, facing: 1 }); // below the horizon
    expect(angleFromDrag(pivot, { x: 101, y: 0 }, 1, 10, 80)).toEqual({ angle: 80, facing: 1 });
    // Chili Blaster: 0–60, dragged down-left flips and clamps to 0.
    expect(angleFromDrag(pivot, { x: 40, y: 130 }, 1, 0, 60)).toEqual({ angle: 0, facing: -1 });
  });
});

describe('guideSegment', () => {
  test('guideSegment is 80 units long and ignores wind', () => {
    expect(GUIDE_LENGTH).toBe(80);
    const unit = { x: 500, y: 700, facing: 1 as const };
    for (const angle of [0, 30, 45, 80]) {
      for (const facing of [1, -1] as const) {
        const tip = barrelTip({ ...unit, facing }, angle);
        const [a, b] = guideSegment(tip, angle, facing);
        expect(a).toEqual(tip);
        expect(len(a, b)).toBeCloseTo(80);
        // It points along the launch direction (the shared launchVelocity), whatever the wind.
        const v = launchVelocity(angle, facing, 100, 1);
        expect((b.x - a.x) / 80).toBeCloseTo(v.x);
        expect((b.y - a.y) / 80).toBeCloseTo(v.y);
      }
    }
    // Pure geometry: there is no wind (or power) input at all.
    expect(guideSegment.length).toBe(3);
  });

  test('up is negative y; facing left mirrors x', () => {
    const [, b] = guideSegment({ x: 0, y: 0 }, 90, 1);
    expect(b.x).toBeCloseTo(0);
    expect(b.y).toBeCloseTo(-80);
    const [, l] = guideSegment({ x: 0, y: 0 }, 0, -1);
    expect(l.x).toBeCloseTo(-80);
    expect(l.y).toBeCloseTo(0);
  });
});
