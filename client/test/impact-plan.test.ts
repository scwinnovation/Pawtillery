import { describe, expect, it, test } from 'vitest';
import { weaponInfo, type ShotEvent, type WeaponId } from '@game/shared';
import {
  DIRECT_STOP_MS, DOUBLE_GAP_MS, HIT_STOP_MS, SLOW_FACTOR, SLOW_LEAD_MS, bendsAfter, drillEntries, drillTunnels, findImpacts, planBends, type Impact,
} from '../src/battle/impact-plan';
import type { Bend } from '../src/battle/time-warp';

const boom = (t: number, weapon: WeaponId, x = 100, y = 50): ShotEvent =>
  ({ t, type: 'explosion', x, y, radius: 30, weapon });
const dmg = (t: number, direct: boolean): ShotEvent =>
  ({ t, type: 'damage', unitId: 'c', amount: 10, hpAfter: 90, direct });

const imp = (t: number, weapon: WeaponId, x = 0, y = 0, direct = false): Impact =>
  ({ t, kind: 'explosion', x, y, radius: 30, weapon, ...weaponInfo(weapon), direct, index: 0, run: 0, ssLayer: false, headline: false });

describe('findImpacts', () => {
  test('finds explosions and strikes with weapon, slot and direct', () => {
    const events: ShotEvent[] = [
      { t: 10, type: 'fire', unitId: 'c' } as unknown as ShotEvent,
      boom(500, 'cabbage', 120, 40),
      dmg(500, true),
      { t: 900, type: 'strike', x: 300, fromY: 10, toY: 200, weapon: 'chili-beam' },
      boom(1200, 'popcorn-storm'),
      dmg(1200, false),
    ];
    const out = findImpacts(events);
    expect(out.map((i) => [i.kind, i.t, i.index, i.weapon, i.slot, i.direct])).toEqual([
      ['explosion', 500, 0, 'cabbage', weaponInfo('cabbage').slot, true],
      ['strike', 900, 1, 'chili-beam', weaponInfo('chili-beam').slot, false],
      ['explosion', 1200, 2, 'popcorn-storm', weaponInfo('popcorn-storm').slot, false],
    ]);
    expect(out[0]).toMatchObject({ x: 120, y: 40, radius: 30, vehicle: weaponInfo('cabbage').vehicle });
    expect(out[1]).toMatchObject({ x: 300, y: 10, radius: 0 });
  });

  test('a direct flag at a shared t goes to the first impact only', () => {
    const out = findImpacts([boom(700, 'popcorn'), boom(700, 'popcorn'), dmg(700, true)]);
    expect(out.map((i) => i.direct)).toEqual([true, false]);
  });
});

describe('runs', () => {
  const proj = (t: number, parent?: number): ShotEvent =>
    ({ t, type: 'projectile', id: 0, weapon: 'cabbage', path: [], ...(parent === undefined ? {} : { parent }) });
  const strike = (t: number): ShotEvent => ({ t, type: 'strike', x: 300, fromY: 10, toY: 200, weapon: 'chili-beam' });
  const G = DOUBLE_GAP_MS;

  it('a root projectile DOUBLE_GAP_MS past every earlier event starts a run', () => {
    const out = findImpacts([
      proj(0), boom(900, 'cabbage'), dmg(900, true),
      proj(900 + G), boom(1800 + G, 'cabbage'), dmg(1800 + G, true),
    ]);
    expect(out.map((i) => i.run)).toEqual([0, 1]);
    expect(out.map((i) => i.headline)).toEqual([true, true]);
  });

  it('a second volley shell and split children stay in their run', () => {
    const out = findImpacts([proj(0), proj(300), boom(800, 'cabbage'), boom(1000, 'cabbage'), proj(600, 0)]);
    expect(out.map((i) => i.run)).toEqual([0, 0]);
  });

  it('a long flight is one run', () => {
    expect(findImpacts([proj(0), boom(2600, 'cabbage')])[0]!.run).toBe(0);
  });

  it('a run whose first shot left the map still splits', () => {
    expect(findImpacts([proj(0), proj(3500), boom(4200, 'cabbage')])[0]!.run).toBe(1);
  });

  it('ssLayer marks only the first SS explosion of each run', () => {
    const ss = 'popcorn-storm';
    const out = findImpacts([
      proj(0), boom(900, ss), boom(1000, ss), boom(1100, ss),
      proj(1100 + G), boom(2000 + G, ss), boom(2100 + G, ss),
    ]);
    expect(out.map((i) => i.ssLayer)).toEqual([true, false, false, true, false]);
    expect(findImpacts([proj(0), strike(900)])[0]!.ssLayer).toBe(false);
  });

  it('headline marks the first SS-or-direct impact of each run, a strike included', () => {
    const out = findImpacts([proj(0), boom(900, 'cabbage'), dmg(900, true), boom(950, 'cabbage'), dmg(950, true)]);
    expect(out.map((i) => i.headline)).toEqual([true, false]);
    expect(findImpacts([proj(0), strike(900)])[0]!.headline).toBe(weaponInfo('chili-beam').slot === 'ss');
  });
});

describe('planBends', () => {
  const s1 = 'cabbage';
  const ss = 'popcorn-storm';
  const freezes = (b: ReturnType<typeof planBends>) => b.filter((x) => x.kind === 'freeze');
  const slows = (b: ReturnType<typeof planBends>) => b.filter((x) => x.kind === 'slow');

  test('freeze per slot', () => {
    expect(weaponInfo(s1).slot).toBe('s1');
    expect(weaponInfo(ss).slot).toBe('ss');
    expect(planBends([imp(1000, s1)], [])).toEqual([{ kind: 'freeze', at: 1000, ms: HIT_STOP_MS.s1 }]);
    expect(HIT_STOP_MS).toEqual({ s1: 60, s2: 80, ss: 140 });
    expect(planBends([imp(1000, ss)], [])).toEqual([{ kind: 'freeze', at: 1000, ms: 140 }]);
    expect(planBends([imp(1000, ss, 0, 0, true)], [])).toEqual([
      { kind: 'freeze', at: 1000, ms: 140 + DIRECT_STOP_MS },
    ]);
    expect(planBends([imp(1000, ss, 0, 0, true)], [])[0]).toMatchObject({ ms: 180 });
  });

  test('dedupes freezes within 150 ms', () => {
    const b = planBends([imp(1000, s1), imp(1100, s1), imp(1300, s1)], []);
    expect(freezes(b).map((f) => (f as { at: number }).at)).toEqual([1000, 1300]);
  });

  test('one slow window before the first impact near an enemy', () => {
    const near = planBends([imp(2000, s1, 100, 0)], [{ x: 0, y: 0 }]);
    expect(slows(near)).toEqual([
      { kind: 'slow', from: 2000 - SLOW_LEAD_MS, to: 2000, factor: SLOW_FACTOR },
    ]);
    expect(slows(planBends([imp(2000, s1, 200, 0)], [{ x: 0, y: 0 }]))).toEqual([]);
    const two = planBends([imp(2000, s1, 100, 0), imp(3000, s1, 90, 0)], [{ x: 0, y: 0 }]);
    expect(slows(two)).toHaveLength(1);
    expect(slows(two)[0]).toMatchObject({ to: 2000 });
  });

  test('popcorn storm with 8 impacts', () => {
    const impacts = Array.from({ length: 8 }, (_, i) => imp(1000 + i * 120, ss, 10 * i, 0));
    const b = planBends(impacts, [{ x: 0, y: 0 }]);
    const span = 7 * 120;
    expect(freezes(b).length).toBeLessThanOrEqual(Math.ceil(span / 150) + 1);
    expect(slows(b).length).toBeLessThanOrEqual(1);
  });
});

describe('bendsAfter', () => {
  test('drops freezes behind the join point and cuts a slow window to start there', () => {
    const bends: Bend[] = [
      { kind: 'freeze', at: 400, ms: 60 },
      { kind: 'slow', from: 1250, to: 1500, factor: 0.6 },
      { kind: 'freeze', at: 1500, ms: 140 },
    ];
    expect(bendsAfter(bends, 0)).toEqual(bends);
    expect(bendsAfter(bends, 1300)).toEqual([
      { kind: 'slow', from: 1300, to: 1500, factor: 0.6 },
      { kind: 'freeze', at: 1500, ms: 140 },
    ]);
    expect(bendsAfter(bends, 1500)).toEqual([{ kind: 'freeze', at: 1500, ms: 140 }]);
    expect(bendsAfter(bends, 1600)).toEqual([]);
  });
});

describe('drillEntries', () => {
  const carve = (t: number, x: number, y: number, r = 14): ShotEvent => ({ t, type: 'terrain', change: { kind: 'circle', x, y, r } });

  it("marks where each drill bites in: a tunnel's first carve, not the carves along it or a crater", () => {
    const a = [carve(300, 100, 400), carve(310, 105, 406), carve(320, 110, 412)];
    // A second drill (the double mod), its carves interleaved with the first's.
    const b = [carve(305, 300, 380), carve(315, 305, 386)];
    const boom: ShotEvent = { t: 330, type: 'explosion', x: 115, y: 418, radius: 40, weapon: 'radish-drill' };
    const crater = carve(330, 115, 418, 36);
    const events: ShotEvent[] = [a[0]!, b[0]!, a[1]!, b[1]!, a[2]!, boom, crater];
    expect([...drillEntries(events)]).toEqual([a[0], b[0]]);
    expect(drillEntries([boom, crater]).size).toBe(0);
  });
});

describe('drillTunnels', () => {
  const carve = (t: number, x: number, y: number, r = 14): ShotEvent => ({ t, type: 'terrain', change: { kind: 'circle', x, y, r } });
  const drillBoom = (t: number, x: number, y: number): ShotEvent => ({ t, type: 'explosion', x, y, radius: 40, weapon: 'radish-drill' });

  it('maps each tunnel entry to the drill burst at its tip, run after run', () => {
    // Run 1 tunnels 100 → 110 and bursts there (its crater carved after); run 2 tunnels through
    // the same spot later and bursts further on.
    const a = [carve(300, 100, 400), carve(310, 105, 406), carve(320, 110, 412)];
    const boomA = drillBoom(320, 112, 414);
    const craterA = carve(320, 112, 414, 36);
    const b = [carve(900, 104, 404), carve(910, 120, 420), carve(920, 128, 428)];
    const boomB = drillBoom(920, 130, 430);
    const events = [...a, boomA, craterA, ...b, boomB];
    expect(drillTunnels(events)).toEqual([{ entry: a[0], burst: boomA }, { entry: b[0], burst: boomB }]);
    expect([...drillEntries(events)]).toEqual([a[0], b[0]]);
  });

  it('a non-drill explosion ends no tunnel', () => {
    const a = [carve(300, 100, 400), carve(310, 105, 406)];
    const boom: ShotEvent = { t: 320, type: 'explosion', x: 106, y: 407, radius: 70, weapon: 'groundbreaker' };
    expect(drillTunnels([...a, boom])).toEqual([{ entry: a[0], burst: null }]);
  });
});
