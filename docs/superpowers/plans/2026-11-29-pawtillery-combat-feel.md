# Pawtillery Combat Feel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every shot feel like an event: punchy firing, heavy impacts, a distinct look and sound for each weapon family, and a Special Shot moment. Every player's screen stays in step.

**Architecture:**
- **Shared:** the shared engine tags explosions and strikes with their weapon, adds a 500 ms intro to Special Shots, and lengthens the settle tail to 900 ms.
- **Client timing:** a pure `TimeWarp` turns real shot time into presentation time. It holds the hit-stops and slow-motion, which are planned up front from the event list, so every client bends time the same way.
- **Client effects:** a new effects module (`client/src/art/fx/`) and a `BattleFx` owner in the battle scene replace the current `Effect` union. Per-family recipes plug into a registry keyed by vehicle.

**Tech Stack:**
- TypeScript, Canvas 2D, WebAudio (synthesised).
- vitest 3 (jsdom + `client/test/mock-canvas.ts`).
- Playwright 1.65.1 for e2e and captures.

**Spec:** `docs/superpowers/specs/2026-11-29-pawtillery-combat-feel-design.md`. Section numbers below, "§4.3" and so on, refer to it. The values in the spec are the starting values: copy them exactly unless this plan says otherwise.

## Global Constraints

**Honesty and IP**
- Original IP only. No Gunbound names, art, mobiles, SS effects, UI or sounds. The lettering words are our own.
- Visual honesty (§4.3):
  - The explosion fire core and ring never draw beyond the real `radius`.
  - A projectile's solid outlined body is never drawn with a radius over 12 world units: its measured body extent (the farthest body point from the shot point, measured from the art's path data; Task 11) times its drawn scale is ≤ 12.
  - The SS aura is an unoutlined glow with alpha ≤ 0.35, and trails are translucent.
  - Chili Beam's beam core is exactly `2 × halfWidth` (24 units), with a glow out to 48 units, and no fire blast.
- **Lockstep timing:** time-bending (`TimeWarp` bends) is computed only from the shot's events, the slot and the match state at shot start. It never depends on the motion setting, the viewport or the device.

**Performance**
- No per-frame allocation in the scene's hot path: pools and reused objects, as `Playback` already does.
- Particle cap `MAX_PARTICLES = 300`, oldest dropped first.
- `lighter` blending only while the last frame took < 20 ms.

**Fixed values**
- `SETTLE_TAIL_MS = 900`, `SS_INTRO_MS = 500`.
- Hit-stop: s1 60, s2 80, ss 140 ms; +40 ms on a direct hit; no new freeze within 150 ms of the previous one.
- `CATCH_UP = 1.25`, `MAX_LAG_MS = 350`, snap at `durationMs − 150`.
- Trauma:
  - Added per impact: s1 0.30, s2 0.45, ss 0.80; +0.25 on a direct hit; capped at 1.
  - Shake = trauma²; 18 px max, 25 Hz noise, 1.2° roll.
  - Decays 1.5 per second; ×0.7 on phones.
- Motion setting key `game.motion`, values `full | reduced | off`. The default is `reduced` under `prefers-reduced-motion: reduce`, otherwise `full`.
- Phone means the scene's viewport has `min(viewW, viewH) < 500` CSS px, which is the scene's existing phone notion if one exists. Use one helper, `isPhoneView(w, h)`, everywhere.

**Repo conventions**
- Strict TypeScript.
- `client/` imports shared code via `@game/shared`.
- Commits end with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Run the whole unit suite with `npx vitest run` from the repo root.

## Review Focus

1. **A tab hidden or a phone backgrounded mid-shot, then returning:**
   - A frame `dt` of several seconds must not explode particle counts or produce NaN positions.
   - The warp must not stall, and late events must not bend time.
   - Test in Task 7.
2. **Joining or reconnecting mid-shot** (`onShot` with `elapsed > 0`, or a snapshot during a shot):
   - The warp starts at the right presentation time.
   - The SS cut-in does not replay once the intro is past, and bends already behind real time are not applied.
   - Test in Task 7 (warp) and Task 9 (cut-in).
3. **A new shot or turn arriving mid-freeze, mid-slow-mo or mid-cut-in** (`fastForward`):
   - No leftover dim, banner, push-in or held presentation time.
   - Effects already on screen may finish.
   - Test in Task 7 and Task 9.
4. **Many-impact shots** (Popcorn Storm ×8, Seed Rain ×5, Giant Pea bounces, Double Chili):
   - Freezes dedupe at 150 ms, trauma caps at 1, and particles cap at 300.
   - At most one lettering pop is live at a time.
   - Test in Task 3 and Task 7.
5. **Phone viewports and storage failures:**
   - The banner is 120 px tall on phones, lettering stays inside the view, and outlines are thicker.
   - `localStorage` throwing (private mode) still yields a working motion setting.
   - Test in Task 4 and Task 9.

---

## File map

| File | Responsibility |
|---|---|
| `shared/src/shot.ts`, `shot-behaviors.ts` | `weapon` on `explosion` and `strike`; `SETTLE_TAIL_MS = 900` |
| `shared/src/match.ts` | `SS_INTRO_MS` shift of SS shots |
| `shared/src/vehicles.ts` | `weaponInfo(id)` → `{ vehicle, slot }` |
| `client/src/battle/time-warp.ts` | `Bend`, `TimeWarp` (pure real → presentation map) |
| `client/src/battle/impact-plan.ts` | `Impact`, `findImpacts`, `planBends` (pure, from events) |
| `client/src/battle/motion.ts` | `MotionLevel`, load/save, the `MOTION` table, `isPhoneView` |
| `client/src/battle/shake.ts` | `Trauma` |
| `client/src/battle/motion-button.ts` | HUD cycle button |
| `client/src/art/fx/ease.ts` | easing helpers |
| `client/src/art/fx/particles.ts`, `sprites.ts` | pooled particles, cached sprite bitmaps |
| `client/src/art/fx/blast.ts` | base explosion layers, flash, debris and spark spawns |
| `client/src/art/fx/lettering.ts` | comic words and the pop animation |
| `client/src/art/fx/muzzle.ts` | muzzle flash, shock ring, smoke |
| `client/src/art/fx/trails.ts` | trail ring buffer and drawing |
| `client/src/art/fx/families/*.ts`, `families/index.ts` | `FamilyFx` recipes; `FAMILY_FX` registry |
| `client/src/battle/fx.ts` | `BattleFx`: owns every live effect, the trauma and the flash; draws world and screen layers |
| `client/src/battle/cut-in.ts` | SS banner and dim |
| `client/src/battle/scene.ts` | wiring: warp, fx, poses, camera, sounds, motion button |
| `client/src/battle/terrain-layer.ts` | `scorch(x, y, r)` |
| `client/src/art/characters/`, `art/vehicles/rig.ts`, `art/vehicles/index.ts` | expressions and the new pose fields |
| `client/src/art/projectiles.ts` | scale, caps (by the measured body extent), aura, outline boost |
| `client/src/audio/sfx.ts` | family booms, SS sting, sweep, charge whine, fire transient |
| `client/fx-lab.html`, `client/src/fx-lab.ts` | FX lab (dev page) |
| `e2e/fx-capture.ts`, `e2e/fx-perf.ts` | checkpoint captures and the one-off performance run (run by hand) |

---

### Task 1: Shared: weapon on impacts, longer settle tail, SS intro

**Files:**
- Modify: `shared/src/shot.ts:12-22,57,309-315`, `shared/src/shot-behaviors.ts:265`, `shared/src/match.ts` (`fire`), `shared/src/vehicles.ts`, `shared/src/index.ts`
- Test: `shared/test/shot-core.test.ts`, `shared/test/match.test.ts`, `shared/test/vehicles.test.ts` (create it if absent)

**Interfaces:**
- Produces:
  - `ShotEvent` explosion `{ t, type: 'explosion', x, y, radius, weapon: WeaponId }`
  - `ShotEvent` strike `{ t, type: 'strike', x, fromY, toY, weapon: WeaponId }`
  - `export const SETTLE_TAIL_MS = 900` and `export const SS_INTRO_MS = 500`, both exported from `@paw/shared`.
  - `export function weaponInfo(id: WeaponId): { vehicle: VehicleId; slot: ShotSlot }` in `vehicles.ts`.

- [ ] **Step 1: Write the failing tests**
  - `shot-core.test.ts`:
    - Replace each literal `600` used as the tail with `SETTLE_TAIL_MS`.
    - Add `explosion events carry the weapon`: a cannonball shot's explosion has `weapon: 'cannonball'`.
    - Add `zap strike carries the weapon`: a zap shot's strike has `weapon: 'zap'`.
    - Add `settle tail is 900`: `expect(SETTLE_TAIL_MS).toBe(900)` and `out.durationMs === lastEvent.t + 900`.
  - `match.test.ts`:
    - `ss shots start after the intro`: select `ss`, then `fire`.
      - Every event `t ≥ SS_INTRO_MS`.
      - `durationMs` equals the same shot simulated directly, plus 500.
      - `next.startsAt === now + durationMs`.
    - `s1 shots are not shifted`: the first projectile event has `t === 0`.
  - `vehicles.test.ts`:
    - `weaponInfo('mega-box')` → `{ vehicle: 'box-tank', slot: 'ss' }`.
    - `weaponInfo('zap')` → `{ vehicle: 'laser-pointer', slot: 'ss' }`.
    - Each of the 18 `WEAPON_IDS` maps to exactly one `(vehicle, slot)`, and that pair maps back to it.
- [ ] **Step 2:** Run `npx vitest run shared`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement.
  - `explode()` passes `weapon.id`, and `zap()` passes `proj`'s weapon id.
  - In `Match.fire`, when `slot === 'ss'`, add `SS_INTRO_MS` to every event's `t` and to `durationMs`, before `endTurn`.
  - `weaponInfo` is built once from `VEHICLES`.
  - Fix the compile errors in client and server tests that build explosion or strike events by adding `weapon`.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS, including `server/test/match.test.ts:196`, which checks `startsAt − serverNow === durationMs`.
- [ ] **Step 5:** Commit: `feat(shared): weapon on explosion and strike events; settle tail 900 ms; SS intro 500 ms`.

### Task 2: TimeWarp (presentation clock)

**Files:**
- Create: `client/src/battle/time-warp.ts`
- Test: `client/test/time-warp.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type Bend =
    | { kind: 'freeze'; at: number; ms: number }                  // at = presentation ms
    | { kind: 'slow'; from: number; to: number; factor: number };  // presentation ms range
  export const CATCH_UP = 1.25, MAX_LAG_MS = 350, SNAP_BEFORE_END_MS = 150;
  export class TimeWarp {
    constructor(bends: readonly Bend[], durationMs: number);
    /** Presentation ms for real ms since the shot start. A pure function of realMs; monotonic. */
    at(realMs: number): number;
    /** True while realMs is inside a freeze. */
    frozen(realMs: number): boolean;
  }
  ```

- [ ] **Step 1: Write the failing tests** (`time-warp.test.ts`):
  - `no bends is identity`: `at(r) === r` for r in [0, 500, 3000].
  - `freeze holds then catches up`: with `[{freeze, at:1000, ms:80}]` and duration 5000:
    - `at(1000)=1000`, `at(1040)=1000`, `at(1080)=1000`
    - `at(1180)=1125`, which is 1000 + 1.25 × 100
    - `at(1400)=1400`, `at(2000)=2000`
    - `frozen(1050)` is true and `frozen(1100)` false.
  - `slow plays at factor`: with `[{slow, from:800, to:1000, factor:0.6}]`:
    - `at(800)=800`, `at(900)=860`.
    - Presentation reaches 1000 at real ≈ 1133.3, then catches up at 1.25×.
  - `lag is capped`: a freeze of 600 ms gives `max(r − at(r)) ≤ 350`.
  - `snaps before the end`: with a freeze at 4800 for 140 ms and duration 5000:
    - `at(4850) === 4850`, because 4850 ≥ 5000 − 150.
    - `at(r)` is never > r.
  - `pure and monotonic`: calling `at` with shuffled inputs gives the same results as calling it in order, and the sorted outputs never decrease.
  - `bends behind the start are harmless`: `at(3000)` with a freeze at 100 equals the result whether or not the earlier values were ever queried.
- [ ] **Step 2:** Run `npx vitest run client/test/time-warp.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Precompute a piecewise-linear table of (real, presentation) breakpoints in the constructor. `at` binary-searches the table, then applies the snap rule.
- [ ] **Step 4:** Run the same test. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(client): TimeWarp presentation clock`.

### Task 3: Impact plan (from events)

**Files:**
- Create: `client/src/battle/impact-plan.ts`
- Test: `client/test/impact-plan.test.ts`

**Interfaces:**
- Consumes: `weaponInfo` (Task 1), `Bend` (Task 2).
- Produces:
  ```ts
  export interface Impact { t: number; kind: 'explosion' | 'strike'; x: number; y: number; radius: number;
    weapon: WeaponId; vehicle: VehicleId; slot: ShotSlot; direct: boolean; index: number }
  export const HIT_STOP_MS: Record<ShotSlot, number>; // { s1: 60, s2: 80, ss: 140 }
  export const DIRECT_STOP_MS = 40, FREEZE_GAP_MS = 150, SLOW_RANGE = 140, SLOW_LEAD_MS = 250, SLOW_FACTOR = 0.6;
  export function findImpacts(events: readonly ShotEvent[]): Impact[];
  export function planBends(impacts: readonly Impact[], enemies: readonly { x: number; y: number }[]): Bend[];
  ```

**Rules**
- `slot` and `vehicle` come from `weaponInfo(event.weapon)`.
- `direct` means some `damage` event with `direct: true` has the same `t`.
- For a strike, `radius` = 0.
- **Plan call:** the slow-motion trigger uses the *impact point* within `SLOW_RANGE` of an enemy cat's position at shot start, instead of the in-flight lead projectile. It is deterministic, and the same in effect: slow over `[t − 250, t]`, at most once per shot (the first qualifying impact).

- [ ] **Step 1: Write the failing tests:**
  - `finds explosions and strikes with weapon, slot and direct`: built from a real `simulateShot` on a flat map. Use the helpers in `client/test/battle-scene.test.ts`, or build the events by hand.
  - `freeze per slot`: s1 → 60, ss → 140, ss direct → 180.
  - `dedupes freezes within 150 ms`: impacts at t = 1000, 1100 and 1300 give freezes at 1000 and 1300 only.
  - `one slow window before the first impact near an enemy`: an impact 100 units from an enemy gives `{slow, from: t − 250, to: t, factor: 0.6}`. An impact 200 units away gives none. Two qualifying impacts give one window.
  - `hairball storm with 8 impacts`: at most ⌈span/150⌉+1 freezes and exactly ≤ 1 slow window.
- [ ] **Step 2:** Run `npx vitest run client/test/impact-plan.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement as specified.
- [ ] **Step 4:** Run the same test. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(client): plan hit-stops and slow-motion from shot events`.

### Task 4: Motion setting, trauma shake, HUD button

**Files:**
- Create: `client/src/battle/motion.ts`, `client/src/battle/shake.ts`, `client/src/battle/motion-button.ts`
- Test: `client/test/motion.test.ts`, `client/test/shake.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // motion.ts
  export type MotionLevel = 'full' | 'reduced' | 'off';
  export const MOTION_KEY = 'pawtillery.motion';
  export interface MotionLook { shake: number; roll: boolean; flash: number; slowLook: boolean; pushIn: boolean; cutInSlide: boolean }
  export const MOTION: Record<MotionLevel, MotionLook>;
  // full:    {1,    true,  1,   true,  true,  true}
  // reduced: {0.25, false, 0.5, false, true,  true}
  // off:     {0,    false, 0,   false, false, false}
  export function loadMotion(read?: (k: string) => string | null, prefersReduced?: () => boolean): MotionLevel;
  export function saveMotion(level: MotionLevel, write?: (k: string, v: string) => void): void;
  export function nextMotion(l: MotionLevel): MotionLevel; // full → reduced → off → full
  export function isPhoneView(w: number, h: number): boolean;
  // shake.ts
  export const TRAUMA: Record<ShotSlot, number>; // .30 / .45 / .80
  export const DIRECT_TRAUMA = 0.25, MAX_SHAKE_PX = 18, MAX_ROLL_DEG = 1.2, NOISE_HZ = 25, DECAY_PER_S = 1.5, PHONE_SHAKE = 0.7;
  export class Trauma { value: number; add(a: number): void; update(dtSec: number): void;
    offset(timeSec: number, scale: number, roll: boolean, out: { x: number; y: number; rot: number }): void }
  // motion-button.ts
  export function motionButton(get: () => MotionLevel, set: (l: MotionLevel) => void, className: string): HTMLButtonElement;
  ```
- Defaults for `read` and `write` are the safe `localStorage` helpers in `client/src/net.ts`, which never throw.

- [ ] **Step 1: Write the failing tests:**
  - `motion.test.ts`:
    - A stored `'off'` wins.
    - Nothing stored and `prefersReduced` → `'reduced'`.
    - Nothing stored and no preference → `'full'`.
    - A garbage stored value → the default.
    - `read` throwing → the default, with no throw.
    - `nextMotion` cycles.
    - `isPhoneView(844, 390)` → true and `isPhoneView(1280, 720)` → false.
    - The button cycles on click, calls `set`, shows its label (`Shake: Full` / `Shake: Reduced` / `Shake: Off`) and fires a toast through `toast()` from `client/src/dom.ts`.
  - `shake.test.ts`:
    - `add` caps at 1.
    - `update(1)` from 1 → 0, decaying linearly at 1.5 per second and clamped at 0.
    - With trauma 0.5 and scale 1: `|offset.x|`, `|offset.y|` ≤ 18 × 0.25.
    - `roll=false` → `rot === 0`.
    - `scale 0` → all zero.
    - `offset` is deterministic for the same `timeSec`, and it writes into `out` without allocating.
- [ ] **Step 2:** Run `npx vitest run client/test/motion.test.ts client/test/shake.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. The noise is a smooth 1-D value noise, using a different seed per axis.
- [ ] **Step 4:** Run the same tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(client): motion setting, trauma shake, shake button`.

### Task 5: Particles, sprites, easing

**Files:**
- Create: `client/src/art/fx/ease.ts`, `client/src/art/fx/particles.ts`, `client/src/art/fx/sprites.ts`
- Test: `client/test/fx-particles.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // ease.ts
  export const easeOutQuad, easeOutExpo, easeOutElastic: (p: number) => number;
  export function easeOutBack(p: number, s?: number): number; // default s = 1.7
  // particles.ts
  export type ParticleKind = 'puff' | 'spark' | 'chunk' | 'fibre' | 'droplet' | 'tuft' | 'ember' | 'bubble' | 'shard';
  export interface ParticleSpec { kind: ParticleKind; x: number; y: number; vx: number; vy: number; lifeMs: number;
    size: number; color: string; gravity?: number; spin?: number; drag?: number; bounce?: number; additive?: boolean; grow?: number; fadeFrom?: number }
  export const MAX_PARTICLES = 300;
  export class Particles {
    spawn(s: ParticleSpec): void;                                  // copies into a pooled slot; drops the oldest at the cap
    update(dtMs: number, groundY?: (x: number) => number | null): void; // dtMs is clamped to 50 per step, at most 4 steps
    draw(ctx: CanvasRenderingContext2D, allowAdditive: boolean): void;
    readonly count: number; clear(): void;
  }
  // sprites.ts
  export function particleSprite(kind: ParticleKind, color: string, size: number): CanvasImageSource; // cached, LRU 128
  export function setSpriteFactory(f: (w: number, h: number) => HTMLCanvasElement): void; // for tests
  ```
- `bounce` is the restitution of the single allowed bounce on `groundY`.

- [ ] **Step 1: Write the failing tests:**
  - `caps at 300 and drops the oldest`: spawn 310, and `count === 300`. The first 10 are gone: check by tagging `color`.
  - `pool reuses slots`: after spawn → expire → spawn, no new slot objects are created. Expose an internal `poolSize` getter for the test.
  - `gravity and one bounce`: a particle falls onto `groundY = 100`, bounces once with `vy *= −bounce`, and the second contact stops it.
  - `expires after lifeMs`.
  - `huge dt is safe`: `update(5000)` gives no NaN and no count growth.
  - `additive is used only when allowed`: on the mock context, `globalCompositeOperation` is set to `'lighter'` only when `allowAdditive` is true.
  - `sprite cache returns the same object for the same key`.
- [ ] **Step 2:** Run `npx vitest run client/test/fx-particles.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Store particles in parallel typed arrays or a fixed object pool; the builder chooses.
- [ ] **Step 4:** Run the same test. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(client): pooled particle system with cached sprites`.

### Task 6: Unit pose upgrades (expressions, squash, charge, tint)

**Files:**
- Modify: `client/src/art/vehicles/rig.ts:22-35`, `client/src/art/vehicles/index.ts`, every vehicle file that reads `pose.recoil` or `pose.hurt`, `client/src/art/cat.ts:10-15,120-146`, `client/src/art-gallery.ts` (poses panel)
- Test: `client/test/art.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type Expression = 'idle' | 'focus' | 'shout' | 'hurt' | 'dizzy';
  export interface UnitPose { x; y; facing; angle;
    recoil: number;      // world units the barrel is pushed back (0–14), replacing the 0..1 fraction
    t: number; blink: boolean;
    expression: Expression;  // replaces `hurt`
    squashX: number; squashY: number; // hull scale about the feet, 1 = none
    charge: number;      // 0..1: barrel vibration (1.5 rig units × charge at 30 Hz) and muzzle glow (radius 10 × charge)
    tint: number;        // 0..1 white overlay on the unit (blast flash)
  }
  export interface Face { blink: boolean; expression: Expression; t: number }
  ```

**The new faces**
- **focus:** narrowed eyes and two brow strokes angled inward; the ears tilt back 8°.
- **shout:** an open "O" mouth and raised brows.
- **dizzy:** spiral eyes (2 turns) that rotate with `t`.
- **hurt:** keeps today's look and its shiver.

- [ ] **Step 1: Write the failing tests** (`art.test.ts`):
  - `draws every expression for every vehicle without throwing`.
  - `recoil is in world units`: with recoil 14, the barrel tip is drawn 14 units back. Spy on the translate or barrel path on the mock context, or expose `barrelOffset(pose)` and test that.
  - `squash scales about the feet`: the `scale` call receives `(squashX, squashY)` after translating to the feet.
  - `tint draws a white overlay only when > 0`.
  - `charge 0 draws no glow`.
- [ ] **Step 2:** Run `npx vitest run client/test/art.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Update `scene.ts`'s pose fill so it still compiles and looks the same as today:
  - `expression: hurt ? 'hurt' : 'idle'`
  - `recoil: 8 × (old fraction)`
  - squash 1, charge 0, tint 0

  The gallery poses panel shows all five expressions.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(art): cat expressions and unit squash, charge and tint`.

### Task 7: Impact package: blast, flash, debris, scorch, lettering, BattleFx, warp and camera in the scene

**Files:**
- Create: `client/src/art/fx/blast.ts`, `client/src/art/fx/lettering.ts`, `client/src/art/fx/families/index.ts`, `client/src/battle/fx.ts`
- Modify: `client/src/battle/scene.ts` (replace the `Effect` union, `play()`, `updateUnits` effect expiry, shake, `draw`, `advance`, `fastForward`, `updateCamera`, `onShot`), `client/src/battle/terrain-layer.ts` (add `scorch`), `client/src/art/index.ts` (export the fx entry points through `art` where the gallery needs them)
- Test: `client/test/fx-blast.test.ts`, `client/test/battle-fx.test.ts`, `client/test/battle-scene.test.ts`, `client/test/terrain-layer.test.ts`

**Interfaces:**
- Consumes: Tasks 2–6.
- Produces:
  ```ts
  // blast.ts
  export const BLAST_MS = 900;
  export function coreRadius(r: number, ageMs: number): number;  // 0–60 ms: easeOutExpo to 0.9r; then held, fading by 300 ms
  export function ringRadius(r: number, ageMs: number): number;  // 40–260 ms: easeOutBack, peaking at exactly r and settling at 0.87r
  export function drawBlast(ctx, x, y, r, ageMs, style: BlastStyle): void; // core, ring (9–12 puffs), shockwave 0.6r→2r (lw 6→0, 0–200 ms), smoke 260–900 ms rising 0.6r
  export interface BlastStyle { fire: readonly [string, string, string]; smoke: string; shock: string }
  export const BASE_BLAST: BlastStyle; // fire ['#ffe066', '#ff9d2e', '#e0661a']
  export function spawnSparks(p: Particles, x, y, n: number, rand: () => number): void;  // 8–12, 10–18 long, 500–800 u/s, 250 ms, additive
  export function spawnDebris(p: Particles, x, y, slot: ShotSlot, colors: readonly string[], rand: () => number): void; // 10/14/20 chunks, 3–7 units, 250–550 u/s, angles −20°…−160°, gravity 1400, spin ±8, bounce 0.35, 900–1200 ms
  export function drawFlashDisc(ctx, x, y, r, ageMs): void; // frame 0 white disc 1.1r with a 3-unit ink ring, gone after 50 ms
  export function drawScreenFlash(ctx, w, h, ageMs, alphaScale: number): void; // #fff8e0, alpha 0.35→0 over 120 ms, lighter
  // lettering.ts
  export const LETTER_IN_MS = 120, LETTER_HOLD_MS = 300, LETTER_OUT_MS = 200;
  export const WORDS: Record<VehicleId, readonly string[]>; // original words, e.g. box-tank ['KRAK!', 'BOOM!', 'KA-BLAM!'], yarn ['FWUMP!', 'BOING!'], fish ['SPLOOSH!', 'SPLAT!'], laser ['ZZAP!', 'BZZT!'], hairball ['HORK!', 'PFFT!'], drill ['GRRIND!', 'KRUNCH!']
  export function drawLettering(ctx, text: string, x: number, y: number, ageMs: number, px: number): void; // starburst, 4-unit ink, scale 0.4→1.25→1.0 over 120 ms
  // families/index.ts
  export interface FamilyFx {
    blast: BlastStyle;
    /** Extra particles or effects at an impact (the default: sparks and debris). */
    onImpact(fx: BattleFx, imp: Impact, now: number): void;
    /** Called once at shot start with every impact, for look-ahead effects (warnings, shadows). */
    onShotStart?(fx: BattleFx, impacts: readonly Impact[], shotStartNow: number): void;
  }
  export const FAMILY_FX: Record<VehicleId, FamilyFx>; // every vehicle uses DEFAULT_FAMILY until Tasks 12–13
  // fx.ts
  export class BattleFx {
    constructor(opts: { motion: () => MotionLook; phone: () => boolean; terrainColors: readonly string[]; rand?: () => number });
    readonly particles: Particles; readonly trauma: Trauma;
    impact(imp: Impact, now: number): void;     // blast, flash disc, screen flash (ss or direct), sparks, debris, scorch request + 3–6 embers ('ember', #ff7a2e, 6 Hz pulse, 1.5 s) + a smoke wisp, trauma, lettering (ss or direct; replaces any live one; drawn above the damage number, never over it), family onImpact
    dust(x: number, y: number, now: number): void;
    strike(x: number, fromY: number, toY: number, now: number): void;
    number(x: number, y: number, amount: number, kind: 'damage' | 'direct' | 'heal', now: number): void; // 38 px, pop 0.4→1.25→1.0 over 180 ms; 'direct' with amount ≥ 300 → 48 px with a "DIRECT!" tag
    onScorch: (x: number, y: number, r: number) => void;
    update(now: number, dtMs: number, groundY: (x: number) => number | null): void;
    drawWorld(ctx, view: { left: number; top: number; right: number; bottom: number }, allowAdditive: boolean): void;
    drawScreen(ctx, w: number, h: number, cam: Camera, now: number): void; // numbers, lettering, screen flash
    clearTransient(): void;  // used by fastForward: drops screen flash and lettering; world particles may finish
  }
  // terrain-layer.ts
  scorch(x: number, y: number, r: number): void; // band R−2…R+12, rgba(43,26,16,.55)→0, painted into the terrain bitmap where terrain remains
  ```

**Scene wiring**
1. **Shot start.** `onShot` does the following:
   - Builds `impacts = findImpacts(msg.events)`.
   - Builds `bends = planBends(impacts, enemyPositions)`. The enemies are cats not on the shooter's team, alive, taken from the mirror *before* `mirror.onShot`.
   - Sets `this.shot.warp = new TimeWarp(bends, msg.durationMs)`.
   - Calls `FAMILY_FX[vehicle].onShotStart` for each family present.
2. **Playback.** `advance` uses `ms = warp.at(now − shot.start)` for the shot playback. Extras use real time, with no warp.
3. **Effects clock.** The fx module and unit tweens get a *presentation-paced* `now`. Keep `this.fxNow`, advanced by `dtReal × (warp frozen ? 0 : presentation rate)`, so the world holds still during a freeze. The screen flash, trauma and numbers use real time.
4. **Event mapping in `play()`:**
   - `explosion` and `strike` → `fx.impact(impactFor(e))`. Look the impact up by `t`, `x` and `y` in the planned list.
   - `bounce` and `terrain` columns → `fx.dust`.
   - `damage` → `fx.number`, plus the direct-hit reaction on the target `UnitView`:
     - Squash 1.15 / 0.82 for 70 ms, then an elastic return over 300 ms.
     - Knockback of 6 units away from the impact over 200 ms, easing back. It is a visual offset only.
     - `expression = 'dizzy'` for 900 ms.
     - `tint` 0.8 for 2 frames on every unit inside the blast radius.
   - `hurt` is unchanged for non-direct hits.
5. **Shake.** It comes from `fx.trauma` with `MOTION[level].shake × (phone ? 0.7 : 1)` and roll per `MOTION`. The old `this.shake` is removed.
6. **Camera.**
   - After the last impact, hold the focus on it for 600 ms. This is already the behaviour when no projectiles remain.
   - Push zoom to ×1.08 over the hold, when `MOTION.pushIn` is on.
   - During a slow window with `MOTION.slowLook` on, ease zoom ×1.04 and tint the world 6% warm.
   - The push-in and tint end in `endShot` and `fastForward`.
7. **Silent paths.** `fastForward` calls `fx.clearTransient()`. Events fired by `fastForward`, or late by more than `LATE_SOUND_MS`, spawn no particles, lettering, flash or trauma. Scorch and craters still apply.
8. **Blending.** `allowAdditive` is false when the last frame `dt` was > 20 ms.

- [ ] **Step 1: Write the failing tests:**
  - `fx-blast.test.ts`:
    - `core and ring never exceed r`: for ages 0..900 step 10, `coreRadius ≤ r`, `ringRadius ≤ r`, and `max(ringRadius) ≈ r ± 0.5`.
    - `debris counts per slot`: 10/14/20.
    - `sparks 8–12`.
    - `lettering pop scale`: 0.4 at 0, 1.25 at 120 ms × (2/3), 1.0 at 120 ms.
  - `battle-fx.test.ts`:
    - `ss impact adds 0.8 trauma, screen flash and lettering`.
    - `s1 non-direct has no lettering or screen flash`.
    - `direct s1 adds 0.55 trauma and lettering`.
    - `second lettering replaces the first`.
    - `trauma caps at 1 over 8 impacts`.
    - `particles never exceed 300 over a hairball-storm impact list`.
    - `motion off zeroes the screen flash`.
    - `impact calls onScorch with the crater radius`.
    - `number sizes`: 38, and 48 with "DIRECT!" at ≥ 300 direct.
  - `battle-scene.test.ts`, extending the existing harness that feeds real `Match` shots:
    - `playback holds during a hit-stop`: after the explosion's real time, the projectile set and fired events stay put for the freeze ms, then catch up by `durationMs − 150`.
    - `extras are not warped`.
    - `fastForward clears flash, lettering and push-in`.
    - `late events (elapsed > LATE_SOUND_MS) spawn no particles`.
    - `huge dt (5 s) after an impact: no NaN unit positions, particles ≤ 300`.
    - `joining mid-shot (elapsed 1500 ms) starts the warp at the right presentation time`.
    - `direct hit sets the target dizzy and squashed, and returns to idle after 900 ms`.
  - `terrain-layer.test.ts`: `scorch paints only where terrain is solid`, checked through the layer's pixel accessor or a mock context.
- [ ] **Step 2:** Run `npx vitest run client`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement as specified. Delete `art.drawExplosion` and `art.drawDust` once nothing uses them, or keep `drawDust` if dust stays a sprite. Keep `drawStrike` until Task 13.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(client): impact package (hit-stop, blast, flash, debris, scorch, lettering, trauma shake)`.

### Task 8: Firing animation

**Files:**
- Create: `client/src/art/fx/muzzle.ts`
- Modify: `client/src/battle/scene.ts` (charge feed, `onShot` release, pose fill, camera kick and zoom-out), `client/src/battle/fx.ts` (`muzzle` method)
- Test: `client/test/fx-muzzle.test.ts`, `client/test/battle-scene.test.ts`

**Interfaces:**
- Consumes: Tasks 6–7, and `BattleControls.charging` / `power`.
- Produces:
  ```ts
  // muzzle.ts
  export const KICK_MS = 40, RETURN_MS = 320, KICK_UNITS = 14, SQUASH_MS = 60, SQUASH_RECOVER_MS = 180, SLIDE_UNITS = 3, SHOUT_MS = 250, CAM_KICK_PX = 6, CAM_KICK_MS = 150;
  export function recoilAt(ms: number): number;          // 0→14 in 40 ms (easeOutQuad), then easeOutElastic back to 0 by 360 ms
  export function hullSquashAt(ms: number): [number, number]; // (1.08, 0.92) at 0–60 ms, back to (1, 1) by 240 ms
  export function drawMuzzleFlash(ctx, x, y, dirRad: number, barrelW: number, ageMs: number, scale: number): void; // 5-point star 1.8 × barrelW × scale: full for 50 ms, shrinking over 70 ms; shock ring 22 units over 120 ms
  // BattleFx
  muzzle(x: number, y: number, dirRad: number, barrelW: number, now: number, ss: boolean): void; // flash (2× for ss), 3–5 smoke puffs over 450 ms
  ```

**Scene wiring**
- **While charging** (my unit only): `pose.charge = power / 100`, `expression = 'focus'`.
- **On release**, on every client in `onShot`, at the moment of launch (presentation time of the first projectile event, which is t = 500 for SS):
  - `fx.muzzle` at `barrelTip`.
  - `recoilAt` and `hullSquashAt` drive the pose.
  - The unit slides back 3 units, easing back over 300 ms.
  - Shout face for 250 ms.
  - Camera kick of 6 px along the barrel's reverse direction, decaying over 150 ms. It is skipped when `MOTION.shake === 0`.
  - The camera zoom goal goes to 0.9× of the current zoom over 400 ms until the shot ends.

- [ ] **Step 1: Write the failing tests:**
  - `fx-muzzle.test.ts`:
    - `recoilAt(0) = 0`, `recoilAt(40) = 14`, `recoilAt(360) ≈ 0`, and the curve overshoots below 0 at least once (elastic).
    - `hullSquashAt(30) = [1.08, 0.92]`, `hullSquashAt(240) = [1, 1]`.
    - The flash star is drawn at 50 ms and gone at 120 ms.
  - `battle-scene.test.ts`:
    - `charging sets my unit's charge and focus face`.
    - `release applies recoil and shout on every client, at the launch time (SS: 500 ms after shot start)`.
    - `motion off: no camera kick`.
- [ ] **Step 2:** Run `npx vitest run client/test/fx-muzzle.test.ts client/test/battle-scene.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(client): firing animation (charge, muzzle flash, elastic recoil, squash, kick)`.

### Task 9: SS cut-in

**Files:**
- Create: `client/src/battle/cut-in.ts`
- Modify: `client/src/battle/scene.ts`
- Test: `client/test/cut-in.test.ts`, `client/test/battle-scene.test.ts`

**Interfaces:**
- Consumes: `SS_INTRO_MS`, `MotionLook`, `isPhoneView`, `art.drawPortrait`.
- Produces:
  ```ts
  export const CUT_IN_MS = SS_INTRO_MS; export const DIM_ALPHA = 0.4; // world dimmed to 60%
  export const BANNER_H = { desktop: 220, phone: 120 };
  export class CutIn {
    constructor(portrait: CanvasImageSource, title: string, team: TeamId);
    /** Screen-space overlay; ageMs is real ms since the shot start; draws nothing at ageMs ≥ CUT_IN_MS. */
    draw(ctx: CanvasRenderingContext2D, w: number, h: number, ageMs: number, look: MotionLook, phone: boolean): void;
  }
  ```

**Behaviour**
- **Banner:** slides in from the shooter's side over 120 ms, holds, then slides out over the last 100 ms. When `cutInSlide` is false it fades instead.
- **Contents:** the portrait (cached canvas, drawn once per shot), the SS weapon name, and a team-colour stripe.
- **Charge glow:** while `ageMs < 500`, the shooter's pose charge ramps 0 → 1.
- **Joining late:** a cut-in starts only if `elapsed < CUT_IN_MS`, and then at `ageMs = elapsed`.

- [ ] **Step 1: Write the failing tests:**
  - `cut-in.test.ts`:
    - Banner height 220 on desktop and 120 on phone.
    - Nothing is drawn at 500 ms.
    - With `cutInSlide` false, `fillRect` / `drawImage` x is constant across ages (it fades, not slides).
  - `battle-scene.test.ts`:
    - `ss shot shows the cut-in, and the projectile launches at 500 ms`.
    - `joining at elapsed 600 skips the cut-in`.
    - `a new turn mid-cut-in removes it`.
- [ ] **Step 2:** Run `npx vitest run client/test/cut-in.test.ts client/test/battle-scene.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(client): Special Shot cut-in`.

### Task 10: FX lab, motion button wiring, checkpoint captures (CHECKPOINT)

**Files:**
- Create: `client/fx-lab.html`, `client/src/fx-lab.ts`, `e2e/fx-capture.ts`
- Modify: `client/vite.config.ts` (add `fx-lab.html` as a dev and build input, as `art.html` is), `client/src/battle/scene.ts` (mount `motionButton` next to `muteButton` in `hud.menuSlot`), `client/art.html` (link to the lab)

**Interfaces:**
- Consumes: `BattleScene`, the shared `Match` with a flat test map. The same approach as `client/test/battle-scene.test.ts`'s match harness: a local `Match` feeds `onShot`, `onTurn` and so on.
- Produces:
  - A dev page at `/fx-lab.html` with these controls:
    - Vehicle select (6), and S1 / S2 / SS buttons.
    - "Charge 1 s" and "Release".
    - Playback speed 0.25× / 0.5× / 1× (scales the scene's injected `perfNow` and `now`).
    - A "Stress" button that fires Hairball Storm, Fish Rain and Giant Yarn back to back.
    - A motion select.
  - The lab places the target cat 600 units away on flat ground. It finds the power that lands nearest the target by sweeping power 0–100 in steps of 1 with `simulateShot` at a fixed angle of 45° (or the vehicle's nearest allowed angle).
  - A query string `?vehicle=box-tank&slot=ss&speed=0.25&auto=1` fires on load, for captures.
  - `e2e/fx-capture.ts`, run with `npx tsx e2e/fx-capture.ts <outDir>`, does the following:
    - Starts Vite on a free port.
    - Opens the lab at 1280×720 and 844×390 (phone).
    - Captures 12-frame strips (one frame every 60 ms of shot time) for Cannonball (s1) and Mega Box (ss), plus a release strip.
    - Records a `.webm` of each.
    - Writes them to `<outDir>`.

- [ ] **Step 1:** Build the lab and the capture script. Smoke-test: `npx vitest run` still passes, and `npm run build` succeeds with the new input.
- [ ] **Step 2:** Run `npx tsx e2e/fx-capture.ts .superpowers/combat-feel/checkpoint`. Expected: strips and videos exist for both sizes.
- [ ] **Step 3:** Commit: `feat(client): FX lab and shake button in the HUD`.
- [ ] **Step 4: CHECKPOINT. Stop.** The controller shows the owner the strips and videos, and waits for their reaction. Any changed values are written back into the spec's §4 numbers, then applied as a fix task before Task 11.

### Task 11: Projectile presence and per-family trails

**Files:**
- Create: `client/src/art/fx/trails.ts`
- Modify: `client/src/art/projectiles.ts` (`drawProjectile`, per-weapon body parts), `client/src/art/draw.ts` (`pathReach`), `client/src/art/index.ts`, `client/src/battle/scene.ts` (trail buffers per projectile id, drawn before projectiles), `client/src/art/fx/families/index.ts` (`trail` per family), `client/src/battle/playback.ts` (`child`), `client/src/art-gallery.ts` (the Seed Rain seed column passes `child`), `shared/src/shot.ts` and `shared/src/shot-behaviors.ts` (`parent` on split children), `client/test/mock-canvas.ts` (`FakePath2D` keeps `d`)
- Test: `client/test/fx-trails.test.ts`, `client/test/art.test.ts`, `client/test/playback.test.ts`, `shared/test/shot-behaviors.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface ProjectileLook { scale: number; ss: boolean; outlineBoost: number } // scale 1.6, or 2 for ss; outlineBoost 2 on phones
  export const MAX_BODY_R = 12, AURA_R = 2.2, AURA_ALPHA = 0.35, AURA_HZ = 8;
  drawProjectile(ctx, weapon, x, y, vx, vy, t, look: ProjectileLook, child: boolean): void;   // replaces the old signature; the white speed lines are removed (trails replace them)
  export const TRAIL_MS = 350;
  export class TrailBuffer { push(id: number, x: number, y: number, now: number): void; points(id: number, now: number): ArrayLike<number>; prune(now: number): void } // fixed ring per id, no per-frame allocation
  export type TrailStyle = 'smoke' | 'vine' | 'juice' | 'glow' | 'kernels' | 'spiral'; // crate, pod, salad, chili, popcorn, root
  export function drawTrail(ctx, style: TrailStyle, pts: ArrayLike<number>, now: number): void; // alpha ≤ 0.6, unoutlined
  // FamilyFx gains: trail: TrailStyle
  ```
- The pod "vine" style lives 1.5 s instead of 350 ms: the buffer takes a per-style lifetime.
- The measured body (projectiles.ts and draw.ts):
  ```ts
  // draw.ts, beside pathBounds and sharing its path walker (M L H V C Q Z, absolute and relative):
  export function pathReach(d: string): number; // the farthest point of the drawn curve from the origin; each C/Q segment sampled at 16 steps, control points not counted
  // projectiles.ts:
  export type BodyPart =
    | { kind: 'path'; ref: PathRef; k?: number; at?: Vec2 }  // a filled, outlined Path2D, scaled by k (default 1) about the origin, then moved by `at`
    | { kind: 'circle'; r: number; at?: Vec2 }
    | { kind: 'ellipse'; rx: number; ry: number; at?: Vec2 }
    | { kind: 'roundRect'; x: number; y: number; w: number; h: number; r: number; k?: number };
  export function bodyExtent(weapon: WeaponId, child?: boolean): number; // the farthest body point from the shot point at scale 1, ink not counted; computed once at load
  export function projectileScale(weapon: WeaponId, look: ProjectileLook, child?: boolean): number; // min(look.scale, MAX_BODY_R / bodyExtent(weapon, child))
  ```
  - Each `SHOTS` entry gains `body: BodyPart[]`, and Seed Rain also gains `childBody` (its seed). The art keeps its current paths; the parts point at the same `PathRef`s and numbers the draw code uses.
  - A part's reach is `|at| + pathReach(d) × k` for a path, `|at| + r` for a circle, the farthest point of the ellipse, and the farthest rounded corner (`|corner centre| + r`, × `k`) for a rounded rect. Shots spin and turn with their heading, so the extent is a distance from the shot point, not a box.
  - **Plan call (body vs decoration), recorded:** the body is every filled shape with an outline: the produce itself, attached solid pieces (the Twin Sprouts stalk, the chili calyx, the pickle-jar lid, the Popcorn Storm's orbiting kernels). Decorations are not body: the leafy tufts (`TUFT`), and stroke-only lines (the pea tendril, stems, the onion shoot and roots, the root tails, the Groundbreaker's root ends). Translucent pieces are neither: the heat glow, the Chili Beam sparks, the Groundbreaker rings, highlights. Decorations scale with the body but are not capped. Filled shapes' outline ink is not counted, as for the characters (`client/src/art/characters/rig.ts` `Part`).
  - **Measured extents at scale 1** (from today's art, for the test table): cabbage 7.68, twin-sprouts 8.02, mega-melon 13, bouncy-pea 7, rolling-onion 11.5, giant-pea 13, carrot-dart 13, pickle-jar 12.09, seed-rain 11.66 (packet) and 8 (seed), hot-chili 8.3, double-chili 8.3, chili-beam 4.8, popcorn 7.26, mega-popcorn 9.36, popcorn-storm 14.1, radish-drill 11, deep-root 15.3, groundbreaker 13.43.
  - **Plan call:** the clamp may draw a weapon below 1×: six already measure over 12 (mega-melon, giant-pea, carrot-dart, popcorn-storm, deep-root, groundbreaker), and pickle-jar 12.09. That is the honest cap. A minimum size, or reshaping those shots, is the owner's open decision (projectile distinctness and minimum size); Task 11 adds no floor and does not reshape art.
  - `SHOT_RADIUS` stays as recorded (`art.test.ts` pins it): it no longer sets the cap.
- **The Seed Rain child flag** (replaces the guess `vx === 0 && vy >= 0` in `drawProjectile`, which turns the packet into a seed whenever its velocity sample is straight down, e.g. near the apex):
  ```ts
  // shared/src/shot.ts
  SpawnOptions.parent?: number;  // the id of the projectile this one split from
  // ShotEvent 'projectile' gains: parent?: number  (absent for launched shots, so existing events are unchanged)
  // client/src/battle/playback.ts
  PlaybackProjectile.child: boolean; // e.parent !== undefined
  ```
  - `splitAtApex` and `rainAtApex` pass `{ parent: proj.event.id }` to `sim.spawn`. The simulation is otherwise untouched: same paths, same timing, same damage.
  - The scene passes `p.child` to `drawProjectile`; the art draws the seed for a Seed Rain child and the packet otherwise. Popcorn children carry the flag too and draw as before.
- While editing `drawProjectile`'s weapons: in `groundbreaker`, drop the duplicate `ctx.lineCap = 'round'` and rename the local `const ball = ROOT_BALL()` (it shadows the `ball()` helper) to `body`.

- [ ] **Step 1: Write the failing tests:**
  - `client/test/mock-canvas.ts`: `FakePath2D` keeps its constructor argument as `readonly d: string` (empty for `new Path2D()`), so tests can measure what was drawn.
  - `pathReach measures the curve, not its control points`: `pathReach('M0 0 Q10 10 20 0')` is 20; `pathReach('M-3 0 Q0 -9 3 0')` is 4.5 ± 0.01 (control point at 9); relative and absolute forms of the same path agree.
  - `every weapon's body extent is measured`: `bodyExtent(w)` matches the table above within 0.05 for all 18 weapons, and `bodyExtent('seed-rain', true)` is 8.
  - `solid body never reaches past 12`: for every weapon and child flag, scale 1.6 and scale 2 with ss, `projectileScale(w, look, child) × bodyExtent(w, child) ≤ 12`, and the first `scale` call `drawProjectile` logs equals `projectileScale(w, look, child)`.
  - `every filled path is a measured part, a tuft or an inner detail`: drawing each weapon (and the Seed Rain child) at t = 0, 0.4, 3.33, every `FakePath2D` passed to `fill` has its `d` among that weapon's `path` body parts, or is `TUFT`, or is an inner detail drawn inside a measured part (`PACKET_SPROUT`, the picture on the seed packet). A new filled shape can't be drawn unmeasured. (Stroke-only decorations are never filled, so they don't appear.)
  - `aura alpha ≤ 0.35 and unoutlined`.
  - `outlineBoost thickens lines by 2`.
  - `seed rain: the packet stays a packet`: `drawProjectile(…, 'seed-rain', x, y, 0, 120, t, look, false)` fills the packet and never the `SEED` path; with `child = true` it fills `SEED`.
  - `trail keeps 350 ms of points` (and 1.5 s for vine).
  - `trail buffer allocation stays flat after warm-up`.
  - `each family maps to its trail style`.
  - `shared/test/shot-behaviors.test.ts`, `split and rain children name their parent`: a Seed Rain shot has one projectile event without `parent` and five with `parent` equal to its `id`; a Popcorn shot has three children with `parent`; a double shot's two launched projectiles have none.
  - `client/test/playback.test.ts`, `child flag`: in a Seed Rain playback, the packet is `child: false` at every ms up to its last sample, including one where its sampled velocity is (0, ≥ 0), and every seed is `child: true`; reused pool entries never keep a stale flag.
- [ ] **Step 2:** Run `npx vitest run client/test/fx-trails.test.ts client/test/art.test.ts client/test/playback.test.ts shared/test/shot-behaviors.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Clamp the body scale by the measured extent: `scale = min(look.scale, MAX_BODY_R / bodyExtent(weapon, child))`, per weapon, never by `SHOT_RADIUS`.
- [ ] **Step 4:** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(client): bigger projectiles with honest caps; per-family trails`.

### Task 12: Family recipes A: crate, pod, salad (with SS payoffs)

**Files:**
- Create: `client/src/art/fx/families/crate-tank.ts`, `pod-launcher.ts`, `salad-slinger.ts`
- Modify: `client/src/art/fx/families/index.ts`
- Test: `client/test/fx-families.test.ts`

**Interfaces:**
- Consumes: `FamilyFx` (Task 7), `Particles`, `Impact` (`vehicle`, `slot`, `index`). `BattleFx` gains generic primitives the recipes use; each is defined here, not invented per recipe:
  ```ts
  later(atNow: number, fn: (now: number) => void): void; // presentation-time timer, cleared by clearTransient and capped at 32 pending
  decal(kind: 'splat' | 'crack' | 'molten' | 'shadow', x: number, y: number, r: number, untilNow: number): void;
  ```

**Recipes** (spec §4.4)
- **crate-tank:**
  - Base fire blast.
  - Mega Melon: melon rind chunks (6 `shard` particles in rind greens) burst out. At +180 ms there is a second pulse *inside R*: a core re-flare to 0.7r, plus a shock ring. It leaves a seed-splat `splat` decal of radius r × 0.8 for 1.5 s.
- **pod-launcher:**
  - Impact: 3 staggered rings (0, 80, 160 ms) drawn springy (easeOutElastic) out to r, plus 12 `fibre` vine curls in leaf greens.
  - Giant Pea: at shot start, take the bounce and explosion points from the events. Draw glowing vine threads linking consecutive points as each is reached, and snap all of them (a `fibre` burst) at the last impact.
- **salad-slinger:**
  - Impact: a juice-splash crown (8 `droplet` particles thrown up within r), 6 `bubble`, 4 leaf `shard`s.
  - Pickle Jar: plus a lid `shard` that spins up 120 units.
  - Seed Rain: at shot start, a cloud puff group appears at the apex. Use the highest point of the path, since the packet bursts there. Each impact gets a `shadow` decal from `t − 250` to `t` (`onShotStart` + `later`).

- [ ] **Step 1: Write the failing tests:**
  - `mega melon: second pulse at +180 ms stays within r`.
  - `mega melon leaves a splat decal`.
  - `giant pea links each bounce point and snaps at the last impact`.
  - `seed rain schedules one shadow per impact, 250 ms early`.
  - `each family's impact stays under the particle cap with the popcorn-storm-sized list`.
  - `pending later() calls cap at 32 and clear on clearTransient`.
- [ ] **Step 2:** Run `npx vitest run client/test/fx-families.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(client): crate, pod and salad effects and SS payoffs`.

### Task 13: Family recipes B: chili, popcorn, root (with SS payoffs)

**Files:**
- Create: `client/src/art/fx/families/chili-blaster.ts`, `popcorn-mortar.ts`, `root-drill.ts`
- Modify: `client/src/art/fx/families/index.ts`, `client/src/art/effects.ts` (delete `drawStrike` once it is replaced), `client/src/battle/fx.ts` (`strike` delegates to the chili recipe; sky dim)
- Test: `client/test/fx-families.test.ts`

**Interfaces:**
- Consumes: Task 12's `later` and `decal`, and `Trauma.add`.
- `BattleFx` gains `skyDim(amount: number, untilNow: number)`, drawn in `drawScreen` below the HUD. It is skipped when `MOTION.flash === 0`.

**Recipes**
- **chili-blaster:**
  - Impact: a heat ring out to r, 10 crackle `spark`s (additive), and a small scorch dot.
  - Chili Beam:
    - A targeting line (dashed, team colour) on the strike column from `t − 400` to `t`.
    - Then the beam, with a solid core exactly 24 units wide (`2 × WEAPONS['chili-beam'].behavior.halfWidth`) and a glow out to 48 units at alpha ≤ 0.35, for 500 ms.
    - A white flash disc and sparks where it meets the ground, and no fire blast.
    - A `molten` decal along the shaft for 2 s.
- **popcorn-mortar:**
  - Impact: a soft buttery puff plus 10 popped kernels (`tuft` particles in cream and butter yellow) falling over 2.5 s with drag.
  - Popcorn Storm: `skyDim(0.25)` from shot start to the last impact + 400 ms.
- **root-drill:**
  - Impact: a dirt geyser of 16 `chunk`s rising to 2r, 6 rocks, and a `crack` decal.
  - Groundbreaker: aftershocks at +250 and +550 ms, each with `trauma.add(0.35)` and a dust ring. Edge dust: 8 `puff`s dropping from the nearest terrain edges within 2r.

- [ ] **Step 1: Write the failing tests:**
  - `chili beam core is exactly 24 wide and glow 48 with alpha ≤ 0.35`.
  - `chili beam draws no fire blast`.
  - `chili beam targeting line appears 400 ms before the strike`.
  - `molten decal lasts 2 s`.
  - `popcorn storm dims the sky by 0.25 until the last impact + 400 ms`.
  - `motion off skips the sky dim`.
  - `groundbreaker adds two aftershocks of 0.35 trauma at +250 and +550 ms`.
  - `the root geyser rises 2r`.
- [ ] **Step 2:** Run `npx vitest run client/test/fx-families.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(client): chili, popcorn and root effects and SS payoffs`.

### Task 14: Audio

**Files:**
- Modify: `client/src/audio/sfx.ts`, `client/src/battle/scene.ts` (`sound()` mapping; charge whine start and stop; SS sting and sweep)
- Test: `client/test/sfx.test.ts`, `client/test/battle-scene.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type Sfx = 'fire' | 'explosion' | 'bounce' | 'hit' | 'turn' | 'click' | 'squish' | 'heal' | 'teleport'
    | 'boom-pod' | 'boom-salad' | 'boom-chili' | 'boom-popcorn' | 'boom-root' | 'ss-sting' | 'sweep';
  export const BOOM_FOR: Record<VehicleId, Sfx>; // crate-tank → 'explosion'
  SoundBoard.startLoop(s: 'charge'): () => void;   // quiet rising whine; returns stop; respects mute and MAX_VOICES
  ```

**Sound recipes**
- **fire:** a 30 ms high-passed noise transient (> 2 kHz), then the existing body.
- **ss-sting:** a 40 Hz sine tail of 1.2 s, plus a 4 dB master duck for 300 ms.
- **sweep:** a saw from 300 to 1200 Hz over 450 ms.
- **Explosion variants:**
  - boom-pod: a boing-thud.
  - boom-salad: a filtered-noise splash.
  - boom-chili: a sizzling crack (short square).
  - boom-popcorn: a soft low-passed popping whump.
  - boom-root: a grind-rumble (a low saw with tremolo).
- **Mapping in the scene:**
  - Explosion → `BOOM_FOR[imp.vehicle]` at intensity `radius / 75`.
  - Strike → `'boom-chili'`.
  - SS impact → also `'ss-sting'`.
  - Popcorn Storm sub-impacts → pitch variance ±15% through an intensity or detune parameter. The builder picks how, within `play()`'s existing signature, or adds an optional `detune`.

- [ ] **Step 1: Write the failing tests:**
  - `sfx.test.ts`, using the existing fake AudioContext:
    - Every new `Sfx` creates nodes and stops them.
    - `startLoop` stops cleanly.
    - Muted → no nodes.
    - The voice cap still holds.
  - `battle-scene.test.ts`:
    - `explosion plays the family boom`.
    - `ss impact also plays the sting`.
    - `charging starts the whine and release stops it`.
- [ ] **Step 2:** Run `npx vitest run client/test/sfx.test.ts client/test/battle-scene.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(audio): family explosions, SS sting and sweep, charge whine, punchier fire`.

### Task 15: Verification: e2e, performance run, docs

**Files:**
- Create: `e2e/fx-perf.ts`
- Modify: `client/src/fx-lab.ts` (the `?stress=1` parameter), `README.md` (a short "Combat feel" note: the shake setting, the FX lab at `/fx-lab.html`, how to run captures and perf)

**Interfaces:**
- The FX lab reads `?stress=1` (today it reads only `vehicle`, `slot`, `speed`, `auto` and `charge`):
  - On load, after the lab's `SETTLE_MS` (1500 ms), it runs the Stress sequence once (Popcorn Storm, Seed Rain, Giant Pea, as the Stress button does), at the `speed` given, through the same `run()` as the button.
  - `window.fxLab` gains `stressDone: boolean`: false until that sequence has played out, then true. `fx-perf.ts` waits on it.
  - With `stress=1`, `auto` is ignored: one sequence per load.
- `npx tsx e2e/fx-perf.ts` does the following:
  - Builds nothing itself; it expects the dev server or starts Vite.
  - Opens `/fx-lab.html?stress=1` at 844×390 with `deviceScaleFactor: 2` and CDP `Emulation.setCPUThrottlingRate({ rate: 4 })`.
  - Records `requestAnimationFrame` deltas through the whole stress sequence.
  - Prints the average and the p95 in ms.
- **Plan call:** the build before this phase has no lab, so the check reports only this build's numbers against the target (average < 16.7 ms, p95 < 25 ms).

- [ ] **Step 1:** Add `?stress=1` to the FX lab. Check by hand: `/fx-lab.html?stress=1` fires the three Special Shots without a click, the status ends on "Stress: done", and `fxLab.stressDone` turns from false to true; `/fx-lab.html` alone fires nothing and leaves `stressDone` false.
- [ ] **Step 2:** Run `npm run e2e`. Expected: both specs pass (`match.spec.ts`, `ranked.spec.ts`). If a timing wait fails because turns are now 0.3 s longer and SS turns 0.5 s longer, raise that wait. Never lower an assertion.
- [ ] **Step 3:** Run `npx tsx e2e/fx-perf.ts`.
  - Record the numbers in the commit message.
  - On a miss: lower the spark and debris counts by 30% and force non-additive under throttling, then re-run.
  - If it still misses, report the numbers to the owner.
- [ ] **Step 4:** Run `npx vitest run` and `npm run build`. Expected: all pass.
- [ ] **Step 5:** Commit: `docs: combat feel notes; fx perf script (avg X ms, p95 Y ms)`.
- [ ] **Step 6:** (Controller.) Run the `game-art-director` agent on the finished build. The bar:
  - Attack animation at least 6.
  - Impact & explosions at least 7.
  - Game feel at least 6.

  Bring the scores and reasons to the owner.
