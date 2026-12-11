/**
 * What a family recipe is, and the default every family starts from: the base blast, sparks and
 * terrain debris. Also the family dust: what a bounce or a drill's bite kicks up, in the family's
 * colours.
 */
import type { ShotEvent } from '@game/shared';
import type { BattleFx } from '../../../battle/fx';
import type { Impact } from '../../../battle/impact-plan';
import { BASE_BLAST, sparkCount, spawnDebris, spawnSparks, type BlastStyle } from '../blast';
import type { ParticleKind } from '../particles';
import type { TrailStyle } from '../trails';

export interface FamilyFx {
  blast: BlastStyle;
  /** How the family's projectiles trail through the air. */
  trail: TrailStyle;
  /** Extra particles or effects at an impact (the default: sparks and debris). */
  onImpact(fx: BattleFx, imp: Impact, now: number): void;
  /**
   * Called once at shot start with every impact and the shot's events, for look-ahead effects
   * (warnings, shadows, threads). `shotStartNow` is the world time of the shot's t = 0, so an
   * event at `t` plays at world time `shotStartNow + t`.
   */
  onShotStart?(fx: BattleFx, impacts: readonly Impact[], shotStartNow: number, events: readonly ShotEvent[]): void;
  /**
   * Dust and sparks where the family's shot bounces or bites into the ground (in place of the
   * generic dust).
   */
  dust?(fx: BattleFx, x: number, y: number, now: number): void;
}

/** A family's dust: soft puffs of `puff`, and bits of `kind` in the `bits` colours (sparks fly additive). */
export interface DustLook {
  puff: string;
  kind: ParticleKind;
  bits: readonly string[];
}

const DUST_PUFFS = 5;
const DUST_BITS = 4;

/** Five puffs and four bits (sparks: fast and short-lived; anything else: tossed up, falling back). */
export function spawnDust(fx: BattleFx, x: number, y: number, look: DustLook): void {
  const rand = fx.rand;
  for (let i = 0; i < DUST_PUFFS; i++) {
    fx.particles.spawn({
      kind: 'puff', x: x + (rand() * 2 - 1) * 10, y, vx: (rand() * 2 - 1) * 60, vy: -30 - rand() * 40,
      lifeMs: 600, size: 14, color: look.puff, drag: 2, grow: 0.6, fadeFrom: 0.4,
    });
  }
  for (let i = 0; i < DUST_BITS; i++) {
    const color = look.bits[i % look.bits.length]!;
    if (look.kind === 'spark') {
      const a = -Math.PI * (0.15 + 0.7 * rand());
      const v = 260 + rand() * 160;
      fx.particles.spawn({
        kind: 'spark', x, y: y - 2, vx: Math.cos(a) * v, vy: Math.sin(a) * v, lifeMs: 260, size: 10, color,
        additive: true, drag: 2, fadeFrom: 0.3,
      });
      continue;
    }
    fx.particles.spawn({
      kind: look.kind, x, y: y - 2, vx: (rand() * 2 - 1) * 80, vy: -150 - rand() * 100, lifeMs: 700, size: look.kind === 'chunk' ? 4 : 8,
      color, gravity: 1400, spin: (rand() * 2 - 1) * 8, bounce: 0.35, fadeFrom: 0.7,
    });
  }
}

export const DEFAULT_FAMILY: FamilyFx = {
  blast: BASE_BLAST,
  trail: 'smoke',
  onImpact(fx, imp) {
    spawnSparks(fx.particles, imp.x, imp.y, sparkCount(fx.rand), fx.rand);
    spawnDebris(fx.particles, imp.x, imp.y, imp.slot, fx.terrainColors, fx.rand);
  },
};
