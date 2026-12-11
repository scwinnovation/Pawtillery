import { describe, expect, it, vi } from 'vitest';
import { WEAPONS, weaponInfo, type ShotEvent, type VehicleId, type WeaponId } from '@game/shared';
import { BASE_BLAST, DEBRIS_COUNT } from '../src/art/fx/blast';
import { drawBeam } from '../src/art/fx/beam';
import { FAMILY_FX } from '../src/art/fx/families';
import { POD_DUST } from '../src/art/fx/families/pod-launcher';
import { ROOT_DUST, SOIL } from '../src/art/fx/families/root-drill';
import { PULSE_MS, drawPulse } from '../src/art/fx/marks';
import { MAX_PARTICLES, Particles, type ParticleSpec } from '../src/art/fx/particles';
import { setSpriteFactory } from '../src/art/fx/sprites';
import { BattleFx, MAX_LATER } from '../src/battle/fx';
import type { Impact } from '../src/battle/impact-plan';
import { MOTION } from '../src/battle/motion';
import { mockContext } from './mock-canvas';

function fakeCanvas(w: number, h: number): HTMLCanvasElement {
  return { width: w, height: h, getContext: () => mockContext().ctx } as unknown as HTMLCanvasElement;
}
setSpriteFactory(fakeCanvas);

const ground = (): number => 420;

function make(rand: () => number = () => 0): BattleFx {
  return new BattleFx({ motion: () => MOTION.full, phone: () => false, terrainColors: ['#b88a5a', '#8a5f38'], rand });
}

/** An impact of `weapon` (its vehicle, slot and blast radius). */
function hit(weapon: WeaponId, o: Partial<Impact> = {}): Impact {
  const { vehicle, slot } = weaponInfo(weapon);
  return {
    t: 0, kind: 'explosion', x: 500, y: 400, radius: WEAPONS[weapon].blastRadius, weapon, vehicle, slot, direct: false, index: 0,
    run: 0, ssLayer: false, headline: false,
    ...o,
  };
}

/** Steps the world clock from `from` to `to` in 10 ms frames. */
function run(fx: BattleFx, from: number, to: number): void {
  for (let t = from; t <= to; t += 10) fx.update(t, 10, ground);
}

/** Every arc's outer extent (radius plus half the stroke width when stroked) from (x, y). */
function arcExtents(log: ReturnType<typeof mockContext>['log'], x: number, y: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < log.length; i++) {
    const e = log[i]!;
    if (e.name !== 'arc' && e.name !== 'ellipse') continue;
    const [cx, cy, rx, ry] = e.args as number[];
    const rad = e.name === 'arc' ? rx! : Math.max(rx!, ry!);
    const paint = log.slice(i + 1).find((c) => c.name === 'stroke' || c.name === 'fill');
    const half = paint?.name === 'stroke' ? (paint.lineWidth as number) / 2 : 0;
    out.push(Math.hypot(cx! - x, cy! - y) + rad + half);
  }
  return out;
}

/** A Seed Rain: the packet climbs to (300, 250), bursts at t 1200 into 5 seeds, which land at 1600–2000. */
function seedRain(): { events: ShotEvent[]; impacts: Impact[] } {
  const events: ShotEvent[] = [
    { t: 500, type: 'projectile', id: 1, weapon: 'seed-rain', path: [[100, 500], [200, 300], [300, 250], [310, 251]] },
  ];
  const impacts: Impact[] = [];
  for (let i = 0; i < 5; i++) {
    const x = 210 + i * 45;
    events.push({ t: 1200, type: 'projectile', id: 2 + i, weapon: 'seed-rain', path: [[x, 251], [x, 400]], parent: 1 });
  }
  for (let i = 0; i < 5; i++) {
    const x = 210 + i * 45;
    const t = 1600 + i * 100;
    events.push({ t, type: 'explosion', x, y: 400, radius: 38, weapon: 'seed-rain' });
    impacts.push(hit('seed-rain', { t, x, y: 400, index: i }));
  }
  return { events, impacts };
}

describe('family blasts', () => {
  it('each family has its own shape', () => {
    const want: Record<VehicleId, { shape: string; fire: readonly string[]; smoke: string }> = {
      'crate-tank': { shape: 'fire', fire: ['#ffe066', '#ff9d2e', '#e0661a'], smoke: '#c9c2d4' },
      'pod-launcher': { shape: 'splat', fire: ['#e9ff9a', '#8fdc3e', '#3f8f2a'], smoke: '#dcefc0' },
      'salad-slinger': { shape: 'leafy', fire: ['#fff3b0', '#ffb347', '#6cc93a'], smoke: '#efe8d0' },
      'chili-blaster': { shape: 'heat', fire: ['#fff1a8', '#ff5a2a', '#b8241a'], smoke: '#8a6a6a' },
      'popcorn-mortar': { shape: 'pop', fire: ['#fffbe8', '#ffe9a8', '#ffc94a'], smoke: '#fff2cc' },
      'root-drill': { shape: 'soil', fire: ['#f0d29a', '#a0703a', '#5c3a1e'], smoke: '#d8b48a' },
    };
    for (const [vehicle, w] of Object.entries(want) as [VehicleId, (typeof want)[VehicleId]][]) {
      const { shape, fire, smoke } = FAMILY_FX[vehicle].blast;
      expect({ shape, fire: [...fire], smoke }, vehicle).toEqual(w);
    }
    expect(FAMILY_FX['crate-tank'].blast).toBe(BASE_BLAST);
  });
});

describe('family recipes: crate', () => {
  it('mega melon: second pulse at +180 ms stays within r', () => {
    const fx = make();
    run(fx, 900, 1000);
    const melon = hit('mega-melon');
    fx.impact(melon, 1000);
    expect(fx.livePulses()).toHaveLength(0);
    run(fx, 1010, 1170);
    expect(fx.livePulses()).toHaveLength(0);
    run(fx, 1180, 1180);
    const pulses = fx.livePulses();
    expect(pulses.map((p) => p.kind).sort()).toEqual(['flare', 'shock']);
    for (const p of pulses) expect(p.start).toBe(1180);
    expect(pulses.find((p) => p.kind === 'flare')!.r).toBeCloseTo(melon.radius * 0.7, 5);
    for (const p of pulses) {
      expect(p.r).toBeLessThanOrEqual(melon.radius);
      let drawn = 0;
      for (let age = 0; age <= PULSE_MS[p.kind]; age += 5) {
        const { ctx, log } = mockContext();
        drawPulse(ctx, p.kind, p.x, p.y, p.r, age);
        const ext = arcExtents(log, p.x, p.y);
        drawn += ext.length;
        for (const e of ext) expect(e).toBeLessThanOrEqual(melon.radius + 1e-9);
      }
      expect(drawn).toBeGreaterThan(0);
    }
  });

  it('mega melon leaves a splat decal', () => {
    const fx = make();
    run(fx, 900, 1000);
    const melon = hit('mega-melon');
    fx.impact(melon, 1000);
    run(fx, 1010, 1180);
    // On the ground under the impact (ground at 420), not where the melon burst.
    expect(fx.liveDecals()).toEqual([
      { kind: 'splat', x: 500, y: 420, r: melon.radius * 0.8, halfW: melon.radius * 0.8, until: 1180 + 1500 },
    ]);
    run(fx, 1190, 2680);
    expect(fx.liveDecals()).toHaveLength(0);
    // The crate's S1 is the base recipe: no pulse or decal.
    const cabbage = make();
    run(cabbage, 0, 0);
    cabbage.impact(hit('cabbage'), 0);
    run(cabbage, 10, 400);
    expect(cabbage.liveDecals()).toHaveLength(0);
    expect(cabbage.livePulses()).toHaveLength(0);
  });

  it('mega melon over a gap leaves no splat', () => {
    const fx = make();
    for (let t = 0; t <= 180; t += 10) {
      fx.update(t, 10, () => null);
      if (t === 0) fx.impact(hit('mega-melon'), 0);
    }
    expect(fx.livePulses().map((p) => p.kind).sort()).toEqual(['flare', 'shock']);
    expect(fx.liveDecals()).toHaveLength(0);
  });

  it('mega melon bursts six rind chunks', () => {
    const fx = make();
    const spawn = vi.spyOn(fx.particles, 'spawn');
    fx.impact(hit('mega-melon'), 0);
    const shards = spawn.mock.calls.map(([s]) => s).filter((s) => s.kind === 'shard');
    expect(shards).toHaveLength(6);
  });
});

describe('family recipes: pod', () => {
  it('pod impact: three springy rings at 0, 80 and 160 ms that never pass r, and 12 vine curls', () => {
    const fx = make();
    run(fx, 0, 0);
    const spawn = vi.spyOn(fx.particles, 'spawn');
    const pea = hit('bouncy-pea');
    fx.impact(pea, 0);
    expect(spawn.mock.calls.filter(([s]) => s.kind === 'fibre')).toHaveLength(12);
    run(fx, 10, 160);
    const rings = fx.livePulses().filter((p) => p.kind === 'spring');
    expect(rings.map((p) => p.start)).toEqual([0, 80, 160]);
    for (let age = 0; age <= PULSE_MS.spring; age += 5) {
      const { ctx, log } = mockContext();
      drawPulse(ctx, 'spring', pea.x, pea.y, pea.radius, age);
      for (const e of arcExtents(log, pea.x, pea.y)) expect(e).toBeLessThanOrEqual(pea.radius + 1e-9);
    }
  });

  it('giant pea links each bounce point and snaps at the last impact', () => {
    const fx = make();
    const pts = [
      hit('giant-pea', { t: 1000, x: 300, y: 400, index: 0 }),
      hit('giant-pea', { t: 1400, x: 500, y: 410, index: 1 }),
      hit('giant-pea', { t: 1800, x: 700, y: 405, index: 2 }),
    ];
    run(fx, 0, 0);
    FAMILY_FX['pod-launcher'].onShotStart!(fx, pts, 0, []);
    run(fx, 10, 990);
    expect(fx.liveLinks()).toHaveLength(0);
    run(fx, 1000, 1000);
    expect(fx.liveLinks()).toEqual([{ x1: 300, y1: 400, x2: 500, y2: 410, reach: 1400, until: 1800 }]);
    run(fx, 1010, 1790);
    expect(fx.liveLinks()).toEqual([
      { x1: 300, y1: 400, x2: 500, y2: 410, reach: 1400, until: 1800 },
      { x1: 500, y1: 410, x2: 700, y2: 405, reach: 1800, until: 1800 },
    ]);
    const spawn = vi.spyOn(fx.particles, 'spawn');
    run(fx, 1800, 1800);
    expect(fx.liveLinks()).toHaveLength(0);
    const snapped = spawn.mock.calls.map(([s]) => s).filter((s) => s.kind === 'fibre');
    expect(snapped.length).toBeGreaterThanOrEqual(12);
    // The snap scatters fibres along both threads.
    expect(snapped.some((s) => s.x > 300 && s.x < 500)).toBe(true);
    expect(snapped.some((s) => s.x > 500 && s.x < 700)).toBe(true);
  });

  it('other pod shots draw no threads', () => {
    const fx = make();
    run(fx, 0, 0);
    FAMILY_FX['pod-launcher'].onShotStart!(fx, [hit('bouncy-pea', { t: 100 }), hit('bouncy-pea', { t: 300, x: 700 })], 0, []);
    run(fx, 10, 400);
    expect(fx.liveLinks()).toHaveLength(0);
  });
});

describe('family recipes: salad', () => {
  it('the juice crown stays within r; bubbles and leaf shreds come with it', () => {
    const fx = make(Math.random);
    const spawn = vi.spyOn(fx.particles, 'spawn');
    const dart = hit('carrot-dart');
    fx.impact(dart, 0);
    const specs = spawn.mock.calls.map(([s]) => s);
    const drops = specs.filter((s) => s.kind === 'droplet');
    expect(drops).toHaveLength(8);
    expect(specs.filter((s) => s.kind === 'bubble')).toHaveLength(6);
    expect(specs.filter((s) => s.kind === 'shard')).toHaveLength(4);
    const p = new Particles();
    for (const d of drops) p.spawn(d);
    for (let t = 0; t < 2000; t += 10) {
      p.update(10);
      for (let i = 0; i < p.poolSize; i++) {
        const { x, y } = p.position(i);
        expect(Math.hypot(x - dart.x, y - dart.y)).toBeLessThanOrEqual(dart.radius);
      }
    }
  });

  it('the pickle jar lid spins up 120 units', () => {
    const fx = make();
    const spawn = vi.spyOn(fx.particles, 'spawn');
    fx.impact(hit('pickle-jar'), 0);
    const carrot = make();
    const carrotSpawn = vi.spyOn(carrot.particles, 'spawn');
    carrot.impact(hit('carrot-dart'), 0);
    const shards = (calls: typeof spawn.mock.calls): ParticleSpec[] => calls.map(([s]) => s).filter((s) => s.kind === 'shard');
    expect(shards(spawn.mock.calls)).toHaveLength(shards(carrotSpawn.mock.calls).length + 1);
    const lid = shards(spawn.mock.calls).find((s) => s.vy * s.vy / (2 * (s.gravity ?? 1)) > 100)!;
    expect(lid.vy * lid.vy / (2 * lid.gravity!)).toBeCloseTo(120, 0);
    expect(lid.vx).toBe(0);
    expect(Math.abs(lid.spin ?? 0)).toBeGreaterThan(0);
  });

  it('seed rain schedules one shadow per impact, 250 ms early', () => {
    const fx = make();
    const { events, impacts } = seedRain();
    const start = 3000;
    run(fx, 2990, 3000);
    FAMILY_FX['salad-slinger'].onShotStart!(fx, impacts, start, events);
    for (const imp of impacts) {
      run(fx, start + imp.t - 260, start + imp.t - 260);
      expect(fx.liveDecals().some((d) => d.until === start + imp.t)).toBe(false);
      run(fx, start + imp.t - 250, start + imp.t - 250);
      const shadow = fx.liveDecals().find((d) => d.until === start + imp.t);
      expect(shadow).toMatchObject({ kind: 'shadow', x: imp.x, y: imp.y });
      expect(shadow!.r).toBeLessThanOrEqual(imp.radius);
    }
    run(fx, start + 2000, start + 2000);
    expect(fx.liveDecals()).toHaveLength(0);
  });

  it('seed rain forms a cloud at the apex as the packet bursts', () => {
    const fx = make();
    const { events, impacts } = seedRain();
    run(fx, 0, 0);
    FAMILY_FX['salad-slinger'].onShotStart!(fx, impacts, 0, events);
    const spawn = vi.spyOn(fx.particles, 'spawn');
    run(fx, 10, 1190);
    expect(spawn.mock.calls.filter(([s]) => s.kind === 'puff')).toHaveLength(0);
    run(fx, 1200, 1200);
    const puffs = spawn.mock.calls.map(([s]) => s).filter((s) => s.kind === 'puff');
    expect(puffs.length).toBeGreaterThanOrEqual(4);
    for (const s of puffs) {
      expect(Math.abs(s.y - 250)).toBeLessThan(30);
      expect(s.x).toBeGreaterThanOrEqual(200);
      expect(s.x).toBeLessThanOrEqual(400);
    }
  });
});

describe('family recipes: budget and timers', () => {
  const SHOTS: [VehicleId, WeaponId][] = [
    ['crate-tank', 'mega-melon'], ['pod-launcher', 'giant-pea'], ['salad-slinger', 'seed-rain'], ['salad-slinger', 'pickle-jar'],
    ['chili-blaster', 'hot-chili'], ['popcorn-mortar', 'popcorn-storm'], ['root-drill', 'deep-root'], ['root-drill', 'groundbreaker'],
  ];

  /** One impact's share of the pool: six impacts in flight together fit without evicting any. */
  const IMPACT_BUDGET = MAX_PARTICLES / 6;
  /** The worst case of every random count (the most sparks, embers). */
  const most = (): number => 0.999;

  /** Plays `impacts` from shot start (world 0) to 3 s, counting every particle spawned. */
  function play(vehicle: VehicleId, impacts: Impact[], events: ShotEvent[]): { fx: BattleFx; spawned: number } {
    const fx = make(most);
    const spawn = vi.spyOn(fx.particles, 'spawn');
    run(fx, 0, 0);
    FAMILY_FX[vehicle].onShotStart?.(fx, impacts, 0, events);
    let next = 0;
    for (let t = 10; t <= 3000; t += 10) {
      fx.update(t, 10, ground);
      while (next < impacts.length && impacts[next]!.t <= t) {
        const imp = impacts[next++]!;
        // As the scene plays a strike: the beam, then the impact.
        if (imp.kind === 'strike') fx.strike(imp.x, imp.y, imp.y + 80, t);
        fx.impact(imp, t);
      }
      expect(fx.particles.count).toBeLessThanOrEqual(MAX_PARTICLES);
    }
    return { fx, spawned: spawn.mock.calls.length };
  }

  it("each family's impact stays under the particle cap with the popcorn-storm-sized list", () => {
    for (const [vehicle, weapon] of SHOTS) {
      const impacts = Array.from({ length: 8 }, (_, i) => hit(weapon, { index: i, x: 200 + i * 40, t: 400 + i * 40 }));
      const { fx, spawned } = play(vehicle, impacts, []);
      // Each impact, with everything it schedules, spawns at most its share of the pool.
      expect(spawned / impacts.length, weapon).toBeLessThanOrEqual(IMPACT_BUDGET);
      expect(fx.particles.poolSize).toBeLessThanOrEqual(MAX_PARTICLES);
      for (let i = 0; i < fx.particles.poolSize; i++) {
        const { x, y } = fx.particles.position(i);
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
      }
    }
  });

  it('a whole Special Shot never evicts its own particles', () => {
    const pea = [300, 500, 700].map((x, i) => hit('giant-pea', { t: 400 + i * 400, x, index: i }));
    const rain = seedRain();
    const shots: [VehicleId, Impact[], ShotEvent[]][] = [
      ['crate-tank', [hit('mega-melon', { t: 400 })], []],
      ['pod-launcher', pea, []],
      ['salad-slinger', rain.impacts, rain.events],
      ['chili-blaster', beamShot(400).impacts, beamShot(400).events],
      ['popcorn-mortar', Array.from({ length: 8 }, (_, i) => hit('popcorn-storm', { t: 400 + i * 40, x: 200 + i * 40, index: i })), []],
      ['root-drill', [hit('groundbreaker', { t: 400 })], []],
    ];
    for (const [vehicle, impacts, events] of shots) {
      const { spawned } = play(vehicle, impacts, events);
      expect(spawned, vehicle).toBeGreaterThan(0);
      expect(spawned, vehicle).toBeLessThanOrEqual(MAX_PARTICLES);
    }
  });

  it('pending later() calls cap at 32 and clear on clearTransient', () => {
    expect(MAX_LATER).toBe(32);
    const fx = make();
    run(fx, 0, 0);
    const fired: number[] = [];
    for (let i = 0; i < 40; i++) fx.later(100 + i, (now) => fired.push(now));
    expect(fx.pendingLater).toBe(32);
    run(fx, 10, 100);
    expect(fired).toEqual([100]);
    expect(fx.pendingLater).toBe(31);
    fx.clearTransient();
    expect(fx.pendingLater).toBe(0);
    run(fx, 110, 400);
    expect(fired).toEqual([100]);
    // Once cleared, there is room again.
    fx.later(500, (now) => fired.push(now));
    run(fx, 410, 500);
    expect(fired).toEqual([100, 500]);
  });

  it('clearTransient drops decals and threads; a timer far behind the clock is dropped, not fired', () => {
    const fx = make();
    run(fx, 0, 0);
    fx.decal('splat', 100, 100, 20, 2000);
    fx.link(0, 0, 100, 0, 500, 1000);
    fx.clearTransient();
    expect(fx.liveDecals()).toHaveLength(0);
    expect(fx.liveLinks()).toHaveLength(0);
    const late = vi.fn();
    fx.later(10, late);
    fx.update(400, 400, ground);
    expect(late).not.toHaveBeenCalled();
    expect(fx.pendingLater).toBe(0);
  });

  it('decals, pulses and threads draw with balanced canvas state and translucent paint', () => {
    const fx = make();
    run(fx, 0, 0);
    fx.decal('splat', 100, 300, 40, 2000);
    fx.decal('shadow', 200, 300, 20, 300);
    fx.pulse('spring', 300, 300, 40, 0);
    fx.pulse('flare', 300, 300, 30, 0);
    fx.pulse('shock', 300, 300, 40, 0);
    fx.link(300, 300, 500, 300, 200, 1000);
    run(fx, 10, 100);
    const { ctx, calls, log } = mockContext();
    ctx.globalAlpha = 1;
    fx.drawWorld(ctx, { left: 0, top: 0, right: 1000, bottom: 800 }, true);
    expect(calls.filter((c) => c === 'save').length).toBe(calls.filter((c) => c === 'restore').length);
    expect(calls).toContain('quadraticCurveTo');
    expect(calls).toContain('ellipse');
    // The decorations (decals, rings, threads) are translucent: nothing painted at alpha above 0.6
    // but the hot flare core.
    const flareFills = new Set(['#ffe066', '#fffbe8']);
    for (const e of log) {
      if (e.name !== 'fill' && e.name !== 'stroke') continue;
      if (e.name === 'fill' && flareFills.has(e.fillStyle as string)) continue;
      expect(e.alpha as number).toBeLessThanOrEqual(0.6 + 1e-9);
    }
  });
});

/** The beam's half width: the real damage column is twice it (24 units). */
const HALF = (() => {
  const b = WEAPONS['chili-beam'].behavior;
  return b.kind === 'beam' ? b.halfWidth : Number.NaN;
})();

/** A Chili Beam striking column x = 600 at contact y 300, its shaft dug to 380, at shot time t. */
function beamShot(t: number): { events: ShotEvent[]; impacts: Impact[] } {
  const events: ShotEvent[] = [
    { t: 0, type: 'projectile', id: 1, weapon: 'chili-beam', path: [[100, 500], [600, 300]] },
    { t, type: 'strike', x: 600, fromY: 300, toY: 380, weapon: 'chili-beam' },
  ];
  return { events, impacts: [hit('chili-beam', { t, kind: 'strike', x: 600, y: 300, radius: 0 })] };
}

describe('family recipes: chili', () => {
  it('chili beam core is exactly 24 wide and glow 48 with alpha ≤ 0.35', () => {
    expect(HALF).toBe(12);
    const fx = make();
    run(fx, 0, 0);
    fx.strike(600, 300, 380, 0);
    expect(fx.liveColumns()).toEqual([{ kind: 'beam', x: 600, fromY: 300, toY: 380, halfW: HALF, until: 500 }]);
    let cores = 0;
    let reached = 0;
    for (let age = 0; age < 500; age += 10) {
      const { ctx, log } = mockContext();
      ctx.globalAlpha = 1;
      drawBeam(ctx, 600, 0, 300, 380, HALF, age);
      const rects = log.filter((e) => e.name === 'fillRect').map((e) => {
        const [x0, , w] = e.args as number[];
        return { x0: x0!, x1: x0! + w!, a: e.alpha as number };
      });
      for (const r of rects) {
        // Everything stays within the glow's 48; solid paint only within the damage column, and
        // the widest solid band is exactly it.
        expect(r.x0).toBeGreaterThanOrEqual(600 - 2 * HALF - 1e-9);
        expect(r.x1).toBeLessThanOrEqual(600 + 2 * HALF + 1e-9);
        if (r.a > 0.35 + 1e-9) {
          expect(r.x0).toBeGreaterThanOrEqual(600 - HALF - 1e-9);
          expect(r.x1).toBeLessThanOrEqual(600 + HALF + 1e-9);
          if (Math.abs(r.x0 - (600 - HALF)) < 1e-9 && Math.abs(r.x1 - (600 + HALF)) < 1e-9) cores++;
        }
      }
      // Outside the core, every x-band's glow composited (overlaps included) stays ≤ 0.35.
      let outer = 0;
      for (let k = 0.125; k < HALF; k += 0.25) {
        for (const xs of [600 - HALF - k, 600 + HALF + k]) {
          let clear = 1;
          for (const r of rects) if (r.x0 <= xs && xs < r.x1) clear *= 1 - r.a;
          expect(1 - clear, `age ${age}, x ${xs}`).toBeLessThanOrEqual(0.35 + 1e-9);
          if (k > HALF - 0.5) outer = Math.max(outer, 1 - clear);
        }
      }
      if (outer > 0) reached++;
      // The ground flash is never wider than the core.
      for (const ext of arcExtents(log, 600, 300)) expect(ext).toBeLessThanOrEqual(HALF + 1e-9);
    }
    expect(cores).toBeGreaterThan(30);
    expect(reached).toBeGreaterThan(30); // the glow reaches the full 48
  });

  it('chili beam draws no fire blast', () => {
    const fx = make();
    const { impacts } = beamShot(0);
    run(fx, 0, 0);
    fx.strike(600, 300, 380, 0);
    fx.impact(impacts[0]!, 0);
    expect(fx.livePulses()).toHaveLength(0);
    const fire = new Set<string>(BASE_BLAST.fire);
    for (let t = 0; t <= 600; t += 20) {
      if (t > 0) run(fx, t, t);
      const { ctx, log } = mockContext();
      ctx.globalAlpha = 1;
      fx.drawWorld(ctx, { left: 0, top: 0, right: 1000, bottom: 800 }, true);
      for (const e of log) {
        if (e.name === 'fill') expect(fire.has(e.fillStyle as string)).toBe(false);
      }
      // Nothing round is drawn wider than the beam's glow where it meets the ground.
      for (const ext of arcExtents(log, 600, 300)) expect(ext).toBeLessThanOrEqual(2 * HALF + 1e-9);
    }
  });

  it('chili beam targeting line appears 400 ms before the strike', () => {
    const fx = make();
    fx.shotColor = '#3ea8ff';
    const { events, impacts } = beamShot(1000);
    run(fx, 0, 0);
    FAMILY_FX['chili-blaster'].onShotStart!(fx, impacts, 0, events);
    run(fx, 10, 590);
    expect(fx.liveColumns()).toHaveLength(0);
    run(fx, 600, 600);
    expect(fx.liveColumns()).toEqual([{ kind: 'aim', x: 600, fromY: 300, toY: 300, halfW: 0, until: 1000 }]);
    const { ctx, log } = mockContext();
    fx.drawWorld(ctx, { left: 0, top: 0, right: 1000, bottom: 800 }, true);
    expect(log.some((e) => e.name === 'setLineDash')).toBe(true);
    expect(log.some((e) => e.name === 'stroke' && e.strokeStyle === '#3ea8ff')).toBe(true);
    run(fx, 610, 1000);
    expect(fx.liveColumns()).toHaveLength(0);
  });

  it('molten decal lasts 2 s', () => {
    const fx = make();
    run(fx, 0, 0);
    fx.strike(600, 300, 380, 0);
    // Along the shaft (300–380), exactly the damage column's 24 across.
    expect(fx.liveDecals()).toEqual([{ kind: 'molten', x: 600, y: 340, r: 40, halfW: HALF, until: 2000 }]);
    expect(2 * fx.liveDecals()[0]!.halfW).toBe(24);
    run(fx, 10, 1990);
    expect(fx.liveDecals().map((d) => d.kind)).toEqual(['molten']);
    run(fx, 2000, 2000);
    expect(fx.liveDecals()).toHaveLength(0);
  });

  it('a chili impact: a heat ring within r, 10 additive crackle sparks and a scorch dot', () => {
    const fx = make();
    run(fx, 0, 0);
    const spawn = vi.spyOn(fx.particles, 'spawn');
    const chili = hit('hot-chili');
    fx.impact(chili, 0);
    const sparks = spawn.mock.calls.map(([s]) => s).filter((s) => s.kind === 'spark');
    expect(sparks).toHaveLength(10);
    for (const s of sparks) expect(s.additive).toBe(true);
    expect(fx.livePulses()).toEqual([expect.objectContaining({ kind: 'heat', r: chili.radius })]);
    for (let age = 0; age <= PULSE_MS.heat; age += 5) {
      const { ctx, log } = mockContext();
      drawPulse(ctx, 'heat', chili.x, chili.y, chili.radius, age);
      for (const e of arcExtents(log, chili.x, chili.y)) expect(e).toBeLessThanOrEqual(chili.radius + 1e-9);
    }
    run(fx, 10, 10);
    const dot = fx.liveDecals().find((d) => d.kind === 'scorch')!;
    expect(dot).toMatchObject({ x: 500, y: 420 });
    expect(dot.r).toBeLessThan(chili.radius / 2);
  });
});

describe('family recipes: popcorn', () => {
  /** Popcorn Storm's eight sub-shells landing 1000–1280 ms into the shot. */
  const storm = (): Impact[] => Array.from({ length: 8 }, (_, i) => hit('popcorn-storm', { t: 1000 + i * 40, x: 300 + i * 40, index: i }));

  it('popcorn storm dims the sky by 0.25 until the last impact + 400 ms', () => {
    const fx = make();
    run(fx, 0, 0);
    FAMILY_FX['popcorn-mortar'].onShotStart!(fx, storm(), 0, []);
    run(fx, 10, 200);
    expect(fx.skyDimAlpha).toBeCloseTo(0.25, 5);
    run(fx, 210, 1680);
    expect(fx.skyDimAlpha).toBeCloseTo(0.25, 5);
    const { ctx, log } = mockContext();
    fx.drawSkyDim(ctx, 800, 600);
    const dim = log.find((e) => e.name === 'fillRect')!;
    expect(dim.args).toEqual([0, 0, 800, 600]);
    expect(dim.alpha).toBeCloseTo(0.25, 5);
    run(fx, 1690, 2000);
    expect(fx.skyDimAlpha).toBe(0);
    // Other popcorn shots leave the sky alone.
    const plain = make();
    run(plain, 0, 0);
    FAMILY_FX['popcorn-mortar'].onShotStart!(plain, [hit('popcorn', { t: 800 })], 0, []);
    run(plain, 10, 300);
    expect(plain.skyDimAlpha).toBe(0);
  });

  it('motion off skips the sky dim', () => {
    const fx = new BattleFx({ motion: () => MOTION.off, phone: () => false, terrainColors: ['#b88a5a'], rand: () => 0 });
    run(fx, 0, 0);
    fx.skyDim(0.25, 1000);
    run(fx, 10, 500);
    expect(fx.skyDimAlpha).toBe(0);
    const { ctx, calls } = mockContext();
    fx.drawSkyDim(ctx, 800, 600);
    fx.drawScreen(ctx, 800, 600, { x: 500, y: 400, zoom: 1 }, 500);
    expect(calls).not.toContain('fillRect');
  });

  it('the sky dim starts at the shot start even before the first frame (reconnect)', () => {
    const fx = make();
    // No update yet: the world clock is unknown.
    FAMILY_FX['popcorn-mortar'].onShotStart!(fx, [hit('popcorn-storm', { t: 1000 })], 0, []);
    fx.update(200, 16, ground);
    expect(fx.skyDimAlpha).toBeCloseTo(0.25, 5);
  });

  it('a new shot clears the sky dim', () => {
    const fx = make();
    run(fx, 0, 0);
    fx.skyDim(0.25, 1000);
    run(fx, 10, 300);
    expect(fx.skyDimAlpha).toBeGreaterThan(0);
    fx.clearTransient();
    expect(fx.skyDimAlpha).toBe(0);
  });

  it('a popcorn impact: a buttery puff and 10 kernels falling over 2.5 s', () => {
    const fx = make();
    const spawn = vi.spyOn(fx.particles, 'spawn');
    fx.impact(hit('popcorn'), 0);
    const kernels = spawn.mock.calls.map(([s]) => s).filter((s) => s.kind === 'tuft');
    expect(kernels).toHaveLength(10);
    // Popcorn and Mega Popcorn keep their slot's debris; only the storm's sub-shells throw less.
    const debris = (weapon: WeaponId): number => {
      const f = make();
      const sp = vi.spyOn(f.particles, 'spawn');
      f.impact(hit(weapon), 0);
      return sp.mock.calls.filter(([c]) => c.kind === 'chunk').length;
    };
    expect(debris('popcorn')).toBe(DEBRIS_COUNT.s1);
    expect(debris('mega-popcorn')).toBe(DEBRIS_COUNT.s2);
    expect(debris('popcorn-storm')).toBe(DEBRIS_COUNT.s1);
    for (const k of kernels) {
      expect(k.lifeMs).toBe(2500);
      expect(k.drag).toBeGreaterThan(0);
      expect(['#fffbe8', '#ffcf4a']).toContain(k.color);
    }
  });
});

describe('family recipes: root', () => {
  it('groundbreaker adds two aftershocks of 0.35 trauma at +250 and +550 ms', () => {
    const fx = make();
    run(fx, 900, 1000);
    const add = vi.spyOn(fx.trauma, 'add');
    fx.impact(hit('groundbreaker'), 1000);
    expect(add.mock.calls).toEqual([[0.8]]);
    run(fx, 1010, 1240);
    expect(add).toHaveBeenCalledTimes(1);
    run(fx, 1250, 1250);
    expect(add.mock.calls).toEqual([[0.8], [0.35]]);
    run(fx, 1260, 1540);
    expect(add).toHaveBeenCalledTimes(2);
    run(fx, 1550, 1550);
    expect(add.mock.calls).toEqual([[0.8], [0.35], [0.35]]);
    run(fx, 1560, 3000);
    expect(add).toHaveBeenCalledTimes(3);
    // The other root shots have no aftershocks.
    const radish = make();
    run(radish, 0, 0);
    const radishAdd = vi.spyOn(radish.trauma, 'add');
    radish.impact(hit('radish-drill'), 0);
    run(radish, 10, 1000);
    expect(radishAdd).toHaveBeenCalledTimes(1);
  });

  it('the aftershocks fire even when they come due late (a stalled frame)', () => {
    const fx = make();
    run(fx, 0, 0);
    const add = vi.spyOn(fx.trauma, 'add');
    fx.impact(hit('groundbreaker'), 0);
    fx.update(600, 600, ground); // 350 ms past the first aftershock
    expect(add.mock.calls).toEqual([[0.8], [0.35], [0.35]]);
  });

  it('the root geyser rises 2r', () => {
    const fx = make(Math.random);
    const spawn = vi.spyOn(fx.particles, 'spawn');
    const radish = hit('radish-drill');
    fx.impact(radish, 0);
    const specs = spawn.mock.calls.map(([s]) => s);
    const soil = new Set<string>(SOIL);
    const geyser = specs.filter((s) => s.kind === 'chunk' && soil.has(s.color));
    expect(geyser).toHaveLength(16);
    const peaks = geyser.map((s) => (s.vy * s.vy) / (2 * s.gravity!));
    for (const s of geyser) {
      expect(s.vy).toBeLessThan(0);
      expect(s.drag ?? 0).toBe(0);
    }
    expect(Math.max(...peaks)).toBeLessThanOrEqual(2 * radish.radius + 1e-9);
    expect(Math.max(...peaks)).toBeGreaterThan(1.8 * radish.radius);
    const rocks = specs.filter((s) => s.kind === 'chunk' && !soil.has(s.color));
    expect(rocks).toHaveLength(6);
    run(fx, 0, 10);
    expect(fx.liveDecals()).toEqual([expect.objectContaining({ kind: 'crack', x: 500, y: 420 })]);
    expect(fx.liveDecals()[0]!.r).toBeLessThanOrEqual(radish.radius);
  });

  it('a drill bursting underground erupts its geyser from the surface above', () => {
    // Solid ground from 420 down.
    const fx = new BattleFx({
      motion: () => MOTION.full, phone: () => false, terrainColors: ['#b88a5a'], rand: () => 0, solid: (_x, y) => y >= 420,
    });
    run(fx, 0, 0);
    const spawn = vi.spyOn(fx.particles, 'spawn');
    fx.impact(hit('radish-drill', { y: 460 }), 0); // 40 below the surface (420)
    const soil = new Set<string>(SOIL);
    const geyser = spawn.mock.calls.map(([s]) => s).filter((s) => s.kind === 'chunk' && soil.has(s.color));
    expect(geyser).toHaveLength(16);
    for (const s of geyser) expect(s.y).toBe(420);
  });

  it('an overhang above a buried impact: the geyser and aftershock dust still come from its own ground', () => {
    // Ground from 420 down, and a ledge (390–400) hanging within 2r above the impact at 460.
    const solid = (_x: number, y: number): boolean => y >= 420 || (y >= 390 && y < 400);
    const below = (_x: number, y: number): number | null => (y <= 390 ? 390 : y <= 420 ? 420 : null);
    const fx = new BattleFx({ motion: () => MOTION.full, phone: () => false, terrainColors: ['#b88a5a'], rand: () => 0, solid });
    fx.update(0, 10, below);
    const spawn = vi.spyOn(fx.particles, 'spawn');
    fx.impact(hit('radish-drill', { y: 460 }), 0);
    const soil = new Set<string>(SOIL);
    const geyser = spawn.mock.calls.map(([s]) => s).filter((s) => s.kind === 'chunk' && soil.has(s.color));
    expect(geyser).toHaveLength(16);
    for (const s of geyser) expect(s.y).toBe(420);
    // Groundbreaker's dust ring rolls along the ground over the impact, not on the ledge.
    const gb = new BattleFx({ motion: () => MOTION.full, phone: () => false, terrainColors: ['#b88a5a'], rand: () => 0, solid });
    gb.update(0, 10, below);
    gb.impact(hit('groundbreaker', { y: 460 }), 0);
    const ring = vi.spyOn(gb.particles, 'spawn');
    gb.update(250, 250, below);
    const puffs = ring.mock.calls.map(([s]) => s).filter((s) => s.kind === 'puff' && s.vy < 0);
    expect(puffs).toHaveLength(6);
    for (const s of puffs) expect(s.y).toBe(420 - 4);
  });

  it("a drill's geyser comes from the ground as it stood just before its tunnel, since dug", () => {
    // Ground from 420 down; by the burst the drill's tunnel has opened the ground round its tip.
    let tunnel = false;
    const solid = (_x: number, y: number): boolean => y >= 420 && !(tunnel && y > 440);
    const fx = new BattleFx({ motion: () => MOTION.full, phone: () => false, terrainColors: ['#b88a5a'], rand: () => 0, solid });
    run(fx, 0, 0);
    const burst = hit('radish-drill', { t: 500, y: 460 });
    // The drill bites in at 300 and bursts at its tip (500, 460).
    const events: ShotEvent[] = [
      { t: 300, type: 'terrain', change: { kind: 'circle', x: 500, y: 430, r: 14 } },
      { t: 400, type: 'terrain', change: { kind: 'circle', x: 500, y: 438, r: 14 } },
      { t: 500, type: 'terrain', change: { kind: 'circle', x: 500, y: 446, r: 14 } },
      { t: 500, type: 'explosion', x: 500, y: 460, radius: burst.radius, weapon: 'radish-drill' },
    ];
    FAMILY_FX['root-drill'].onShotStart!(fx, [burst], 0, events);
    run(fx, 10, 290);
    // Its first carve plays at 300 (after the frame's update): the tunnel opens.
    fx.update(300, 10, ground);
    tunnel = true;
    expect(fx.solidTop(500, 460)).toBeNull();
    run(fx, 310, 500);
    const spawn = vi.spyOn(fx.particles, 'spawn');
    fx.impact(burst, 500);
    const soil = new Set<string>(SOIL);
    const geyser = spawn.mock.calls.map(([sp]) => sp).filter((sp) => sp.kind === 'chunk' && soil.has(sp.color));
    expect(geyser).toHaveLength(16);
    for (const sp of geyser) expect(sp.y).toBe(420);
  });

  it('groundbreaker shakes dust off the nearest terrain edges within 2r', () => {
    // Flat ground at 420 with a cliff dropping to 520 at x = 600 (100 right of the impact).
    const cliff = (x: number): number => (x < 600 ? 420 : 520);
    const fx = make();
    fx.update(0, 10, cliff);
    fx.impact(hit('groundbreaker'), 0);
    const spawn = vi.spyOn(fx.particles, 'spawn');
    for (let t = 10; t <= 600; t += 10) fx.update(t, 10, cliff);
    const edge = spawn.mock.calls.map(([s]) => s).filter((s) => s.kind === 'puff' && Math.abs(s.x - 600) <= 8 && s.vy >= 0);
    expect(edge).toHaveLength(8);
    for (const s of edge) expect(s.y).toBeLessThanOrEqual(420 + 1e-9);
  });
});

describe('family dust', () => {
  it('a pod bounce kicks up pod-coloured dust; a root drill soil; anything else the generic dust', () => {
    const colours = (vehicle: VehicleId | null): string[] => {
      const fx = make();
      const spawn = vi.spyOn(fx.particles, 'spawn');
      fx.dust(400, 420, 0, vehicle);
      return spawn.mock.calls.map(([s]) => s.color);
    };
    const pod = colours('pod-launcher');
    expect(pod.length).toBeGreaterThan(0);
    for (const c of pod) expect([POD_DUST.puff, ...POD_DUST.bits]).toContain(c);
    const root = colours('root-drill');
    expect(root.length).toBeGreaterThan(0);
    for (const c of root) expect([ROOT_DUST.puff, ...SOIL]).toContain(c);
    expect(ROOT_DUST.bits).toEqual(SOIL);
    const generic = colours(null);
    expect(generic).not.toEqual(pod);
    expect(generic).not.toEqual(root);
    for (const v of ['crate-tank', 'pod-launcher', 'salad-slinger', 'chili-blaster', 'popcorn-mortar', 'root-drill'] as const) {
      expect(FAMILY_FX[v].dust, v).toBeDefined();
    }
  });
});
