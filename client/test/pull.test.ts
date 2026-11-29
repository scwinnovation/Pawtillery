import { describe, expect, it } from 'vitest';
import { barPower, LiftOffSampler, pullToShot } from '../src/battle/pull';

const pivot = { x: 100, y: 100 };
/** A pointer `dist` px from the pivot at `deg` below the horizontal on the left (a pull that fires up-right). */
const pullDownLeft = (dist: number, deg = 45) => ({
  x: pivot.x - dist * Math.cos((deg * Math.PI) / 180),
  y: pivot.y + dist * Math.sin((deg * Math.PI) / 180),
});

describe('pullToShot', () => {
  it('pull straight down-left fires up-right', () => {
    expect(pullToShot(pivot, { x: -58.4, y: 258.4 }, 1, 0, 90)).toEqual({ angle: 45, facing: 1, power: 100 });
  });
  it('pull to the right flips facing to -1', () => {
    expect(pullToShot(pivot, { x: 300, y: 100 }, 1, 0, 90)).toEqual({ angle: 0, facing: -1, power: 88 });
  });
  it('power scale', () => {
    const p = (d: number) => pullToShot(pivot, { x: pivot.x, y: pivot.y + d }, 1, 0, 90)?.power; // exact distances, no float fuzz
    expect(p(24)).toBe(0);
    expect(p(124)).toBe(50);
    expect(p(224)).toBe(100);
    expect(p(400)).toBe(100);
  });
  it('dead zone returns null', () => {
    expect(pullToShot(pivot, pullDownLeft(23), 1, 0, 90)).toBeNull();
  });
  it('angle clamps to the vehicle range', () => {
    expect(pullToShot(pivot, pullDownLeft(100, 85), 1, 10, 80)?.angle).toBe(80);
  });
});

describe('barPower', () => {
  it('maps x along the bar and clamps', () => {
    expect(barPower(50, 50, 200)).toBe(0);
    expect(barPower(150, 50, 200)).toBe(50);
    expect(barPower(250, 50, 200)).toBe(100);
    expect(barPower(0, 50, 200)).toBe(0);
    expect(barPower(999, 50, 200)).toBe(100);
  });
});

describe('LiftOffSampler', () => {
  const fill = (s: LiftOffSampler<string>, ts: number[]) => ts.forEach((t) => s.push(t, `t${t}`));
  it('picks the sample 60 ms old', () => {
    const s = new LiftOffSampler<string>();
    fill(s, [0, 50, 100, 130]);
    expect(s.atLiftOff(150)).toBe('t50');
  });
  it('falls back to the first sample for a short drag', () => {
    const s = new LiftOffSampler<string>();
    fill(s, [0, 30]);
    expect(s.atLiftOff(40)).toBe('t0');
  });
  it('returns null when empty, and after clear', () => {
    const s = new LiftOffSampler<string>();
    expect(s.atLiftOff(100)).toBeNull();
    fill(s, [0]);
    s.clear();
    expect(s.atLiftOff(100)).toBeNull();
  });
  it('returns null when the chosen sample is null (dead zone)', () => {
    const s = new LiftOffSampler<string | null>();
    s.push(0, null);
    s.push(100, 'x');
    expect(s.atLiftOff(100)).toBeNull();
  });
  it('keeps only the newest 16 samples', () => {
    const s = new LiftOffSampler<number>();
    for (let i = 0; i < 40; i++) s.push(i * 10, i);
    expect(s.atLiftOff(1000)).toBe(39);
    expect(s.atLiftOff(0)).toBe(24); // oldest retained is sample 24 (40 - 16)
  });
});
