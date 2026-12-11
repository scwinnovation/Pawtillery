import { describe, expect, test } from 'vitest';
import { SIM_DT, type ShotEvent } from '@game/shared';
import { PATH_STEP_MS, Playback } from '../src/battle/playback';

/** One path point lasts two sim steps. */
const STEP = 2 * SIM_DT * 1000;

const proj = (t: number, id: number, path: [number, number][]): ShotEvent =>
  ({ t, type: 'projectile', id, weapon: 'cabbage', path });
const boom = (t: number, x: number, y: number): ShotEvent => ({ t, type: 'explosion', x, y, radius: 40, weapon: 'cabbage' });

describe('Playback', () => {
  test('a path point lasts two sim steps', () => {
    expect(PATH_STEP_MS).toBeCloseTo(STEP, 9);
  });

  test('playback interpolates projectile along path', () => {
    const pb = new Playback([proj(100, 0, [[0, 0], [10, 20], [30, 20]])], 1000);
    expect(pb.at(50).projectiles).toHaveLength(0); // not launched yet

    const start = pb.at(100).projectiles;
    expect(start).toHaveLength(1);
    expect(start[0]).toMatchObject({ id: 0, weapon: 'cabbage', x: 0, y: 0 });

    const mid = pb.at(100 + STEP / 2).projectiles[0]!;
    expect(mid.x).toBeCloseTo(5, 6);
    expect(mid.y).toBeCloseTo(10, 6);
    // Velocity in world units per second along the current segment.
    expect(mid.vx).toBeCloseTo(10 / (STEP / 1000), 6);
    expect(mid.vy).toBeCloseTo(20 / (STEP / 1000), 6);

    const second = pb.at(100 + STEP * 1.5).projectiles[0]!;
    expect(second.x).toBeCloseTo(20, 6);
    expect(second.y).toBeCloseTo(20, 6);
    expect(second.vy).toBeCloseTo(0, 6);

    expect(pb.at(100 + STEP * 2 + 1).projectiles).toHaveLength(0); // past the last point
  });

  test('newlyFired returns each event exactly once across frames', () => {
    const events: ShotEvent[] = [
      proj(0, 0, [[0, 0], [5, 5]]),
      boom(50, 1, 1),
      { t: 50, type: 'damage', unitId: 'a', amount: 10, hpAfter: 90, direct: false },
      { t: 200, type: 'bounce', x: 3, y: 4 },
      { t: 700, type: 'heal', unitId: 'a', amount: 5, hpAfter: 95 },
    ];
    const pb = new Playback(events, 1000);
    const fired: ShotEvent[] = [];
    for (const ms of [0, 40, 50, 50, 49, 199, 600]) fired.push(...pb.at(ms).newlyFired);
    expect(fired).toEqual(events.slice(0, 4));
    // Skipping straight to the end fires everything left, once.
    fired.push(...pb.at(1000).newlyFired);
    fired.push(...pb.at(5000).newlyFired);
    expect(fired).toEqual(events);
  });

  test('events at t = 0 fire on the first frame', () => {
    const pb = new Playback([{ t: 0, type: 'death', unitId: 'a', cause: 'void' }], 800);
    expect(pb.at(0).newlyFired).toHaveLength(1);
  });

  test('focus follows lead projectile then last explosion', () => {
    const first = proj(0, 0, [[0, 0], [10, 0], [20, 0]]); // flies 0 → 2 steps
    const second = proj(STEP, 1, [[100, 0], [110, 0], [120, 0], [130, 0]]); // flies 1 → 4 steps
    const events = [first, second, boom(2 * STEP, 20, 0), boom(4 * STEP, 130, 0)];
    const pb = new Playback(events, 4 * STEP + 600);

    expect(pb.at(0).focus).toEqual({ x: 0, y: 0 });
    // Both flying: the lead is the one launched first.
    expect(pb.at(1.5 * STEP).focus).toEqual({ x: 15, y: 0 });
    // The first has landed: the second leads.
    const f = pb.at(2.5 * STEP).focus!;
    expect(f.x).toBeCloseTo(115, 6);
    // Nothing flying: the last explosion so far.
    expect(pb.at(4 * STEP + 1).focus).toEqual({ x: 130, y: 0 });
    expect(pb.at(4 * STEP + 500).focus).toEqual({ x: 130, y: 0 });
  });

  test('focuses on a landed strike when nothing flies', () => {
    const strike: ShotEvent = { t: 300, type: 'strike', x: 90, fromY: 40, toY: 120, weapon: 'chili-beam' };
    const pb = new Playback([strike], 2000);
    expect(pb.at(299).focus).toBeNull();
    expect(pb.at(300).focus).toEqual({ x: 90, y: 40 });
    expect(pb.at(1500).focus).toEqual({ x: 90, y: 40 });
  });

  test('focuses on whichever of explosion or strike landed last', () => {
    const strike: ShotEvent = { t: 300, type: 'strike', x: 90, fromY: 40, toY: 120, weapon: 'chili-beam' };
    const pb = new Playback([boom(200, 10, 5), strike, boom(500, 70, 8)], 2000);
    expect(pb.at(250).focus).toEqual({ x: 10, y: 5 });
    expect(pb.at(400).focus).toEqual({ x: 90, y: 40 });
    expect(pb.at(600).focus).toEqual({ x: 70, y: 8 });
  });

  test('focus is null before anything happens', () => {
    const pb = new Playback([proj(300, 0, [[0, 0], [1, 1]])], 1000);
    expect(pb.at(100).focus).toBeNull();
  });

  test('child flag', () => {
    // A Seed Rain packet: up, a straight-down sample just past its apex (dx 0, dy ≥ 0), then the burst.
    const packet: ShotEvent = { t: 0, type: 'projectile', id: 0, weapon: 'seed-rain', path: [[0, 0], [10, -10], [20, -14], [20, -14], [20, -13]] };
    const seeds: ShotEvent[] = [0, 1, 2, 3, 4].map((i) => ({
      t: 4 * STEP, type: 'projectile', id: i + 1, weapon: 'seed-rain', parent: 0,
      path: [[-30 + 25 * i, -13], [-30 + 25 * i, -5], [-30 + 25 * i, 10]],
    }));
    const pb = new Playback([packet, ...seeds], 10 * STEP);
    let sawDown = false;
    for (let ms = 0; ms <= 4 * STEP; ms += 0.5) {
      const ps = pb.at(ms).projectiles;
      const p = ps.find((q) => q.id === 0)!;
      expect(p.child, `${ms}`).toBe(false);
      if (p.vx === 0 && p.vy >= 0) sawDown = true;
      for (const q of ps) if (q.id !== 0) expect(q.child).toBe(true);
    }
    expect(sawDown).toBe(true);
    const rain = pb.at(5 * STEP).projectiles;
    expect(rain).toHaveLength(5);
    expect(rain.every((q) => q.child)).toBe(true);
    // Back to the packet alone: the reused pool entry takes the packet's flag, not a seed's.
    const back = pb.at(STEP).projectiles;
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ id: 0, child: false });
  });

  test('done once the duration has passed', () => {
    const pb = new Playback([], 900);
    expect(pb.done(899)).toBe(false);
    expect(pb.done(900)).toBe(true);
  });
});
