# Polish Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make hits look like their weapon: per-family explosion shapes with an SS outer layer, a soft coloured glow instead of the white disc, a camera that holds on strikes and pushes in harder for SS, a visible charge, a muzzle burst per vehicle, and lettering that never covers the hit unit on phones.

**Architecture:**
- **Presentation only.** It is driven by shot events already on the client. No shared or server changes.
- **Once-per-run rules** (word, screen flash, SS layer) are computed once in `findImpacts` as flags on `Impact`.
- **Blast shapes** are path builders behind one unchanged blast timeline in `art/fx/blast.ts`.
- **Placement** of lettering and numbers is a pure layout function.

**Tech Stack:** TypeScript, Canvas 2D, vitest (jsdom plus `test/mock-canvas.ts`), Playwright captures.

**Spec:** `docs/superpowers/specs/2026-12-11-polish-pass-design.md`. Read it first; this plan argues from it.

**Branch:** `polish-pass`, off `main`.

## Global Constraints

- **No server timing changes.** No change to `shared/` or `server/`. `SETTLE_TAIL_MS`, `SS_INTRO_MS` and event times stay as they are.
- **Presentation only.** It is deterministic from events, and the `TimeWarp` lockstep is unchanged.
- **The blast's filled fire and glow stay within the real blast radius r.** Only thin lines, smoke and particles may reach beyond r.
- **Projectile body cap stays 12.** The art director's SS cap of 18 is not adopted.
- **No new per-frame allocation.** No new full-screen passes beyond the existing screen flash, and particle counts stay within the existing caps.
- **The motion setting scales only the look.** Glow and screen flash brightness × `MOTION[level].flash`; push-ins obey `pushIn`; nothing new shakes when `shake` is 0.
- **Original IP, existing sticker style.** Ink outline `OUTLINE` and cel shade, drawn in code.
- **Changing a constant a test pins means updating that test on purpose.** Never delete it.
- **Gates for every task:**
  - `npx vitest run` passes from the repo root;
  - `npm run build` passes.

  The final task also runs `npm run e2e`.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Double Shot or sudden death** (two runs in one event list). The second run gets its own word, screen flash and SS layer, and a Double Chili's second shell, 300 ms later, does not count as a new run. *(Task 1 tests.)*
2. **Hit-stop during an impact.** The new glow ages on the real clock, so a 140 ms freeze never holds it over the target. *(Task 4 test.)*
3. **Motion setting Off.** No glow, no screen flash and no push-in, but the blast shapes and SS layer still draw. *(Tasks 3, 4 and 6 tests.)*
4. **A silent impact** (fast-forwarded or late). It adds no glow, no word and no flash, as today. *(Task 4 and 5 tests.)*
5. **A hit unit at the top edge of a phone view, or two units hit by one blast.** The word goes beside or below, never over either unit, and stays inside the view. *(Task 5 tests.)*

---

### Task 1: Runs and once-per-run flags on impacts

**Files:**
- Modify: `client/src/battle/impact-plan.ts` (`Impact`, `findImpacts`)
- Test: `client/test/impact-plan.test.ts`

**Interfaces:**
- Produces three new fields on `Impact`, used by Tasks 3, 4, 5 and 6:
  - **`run: number`**: 0-based run index.
  - **`ssLayer: boolean`**: the run's first `kind === 'explosion'` with `slot === 'ss'`.
  - **`headline: boolean`**: the run's first impact with `slot === 'ss' || direct`. It gets the word and the screen flash.

- [ ] **Step 1: Write the failing tests** in `impact-plan.test.ts`, under `describe('runs')`.
  - `it('a root projectile DOUBLE_GAP_MS past every earlier event starts a run')`:
    - Events: projectile t 0, no parent; explosion t 900, `cabbage`; damage t 900, direct; projectile t 1400, no parent; explosion t 2300, `cabbage`; damage t 2300, direct.
    - Expect runs `[0, 1]` and `headline` `[true, true]`.
  - `it('a second volley shell and split children stay in their run')`:
    - Events: projectile t 0; projectile t 300 (Double Chili's second shell, no parent); explosion t 800; explosion t 1000; projectile t 600 with `parent: 0`.
    - Expect every impact `run === 0`.
  - `it('a long flight is one run')`: projectile t 0, explosion t 2600 → `run 0`.
  - `it('a run whose first shot left the map still splits')`:
    - Events: projectile t 0, no impact; projectile t 3500, no parent; explosion t 4200.
    - Expect that impact `run 1`.
  - `it('ssLayer marks only the first SS explosion of each run')`:
    - Run 0 is three `popcorn-storm` explosions; run 1 is two `popcorn-storm` explosions.
    - Expect `ssLayer` `[true, false, false, true, false]`.
    - A `chili-beam` strike is never `ssLayer`.
  - `it('headline marks the first SS-or-direct impact of each run, a strike included')`:
    - Run 0 has a direct `cabbage` at t 900, then a direct `cabbage` at t 950.
    - Expect `[true, false]`.

  Use `DOUBLE_GAP_MS` from `@game/shared` in the event times.

- [ ] **Step 2: Run** `npx vitest run client/test/impact-plan.test.ts`. Expect FAIL: `run`, `ssLayer` and `headline` are undefined.

- [ ] **Step 3: Implement in `findImpacts`.** Walk `events` once in list order, keeping `maxT`, the largest `t` seen so far.
  - A `projectile` event with `parent === undefined` and `t >= maxT + DOUBLE_GAP_MS`, when it is not the first event, increments `run`.
  - Track per run whether `ssLayer` and `headline` have been given.
  - Update the doc comment with the run rule and why it holds: runs start at `endT + DOUBLE_GAP_MS`, and volley intervals (at most 300) are under the gap.

- [ ] **Step 4: Run** the same command. Expect PASS. Then run the whole suite: `npx vitest run`. Expect PASS. Update any existing `toEqual` on whole `Impact` objects to include the new fields.

- [ ] **Step 5: Commit**: `feat(client): impacts know their run, and which one headlines it`

---

### Task 2: Six blast shapes and family palettes

**Files:**
- Create: `client/src/art/fx/blast-shapes.ts`
- Modify: `client/src/art/fx/blast.ts` (`BlastStyle`, `BASE_BLAST`, `drawBlast`; new `drawBlastBody`)
- Modify: `client/src/art/fx/families/{pod-launcher,salad-slinger,chili-blaster,popcorn-mortar,root-drill}.ts` (each sets `blast`)
- Test: `client/test/fx-blast.test.ts`, `client/test/fx-families.test.ts`

**Interfaces:**
- **Shape type:**
  ```ts
  export type BlastShape = 'fire' | 'splat' | 'leafy' | 'heat' | 'pop' | 'soil';
  ```
- **`BlastStyle`:**
  ```ts
  export interface BlastStyle { shape: BlastShape; fire: readonly [string, string, string]; smoke: string; shock: string }
  ```
  `BASE_BLAST.shape = 'fire'`.
- **`blast-shapes.ts`** exports:
  ```ts
  export function traceShape(ctx: CanvasRenderingContext2D, shape: BlastShape, rr: number, grow: number, n: number): void
  ```
  It adds the ring silhouette, of outer extent `rr` once grown by `grow`, to the current path.
  - It uses only `moveTo`, `lineTo`, `arc`, `quadraticCurveTo` and `bezierCurveTo`, with **no transforms**, centred on the origin.
  - It is seeded by index and allocation-free.
- **`blast.ts`** exports:
  ```ts
  export function drawBlastBody(ctx, r: number, ageMs: number, style: BlastStyle): void
  ```
  It draws the ring and core at the origin, with no shock and no smoke. `drawBlast` calls it inside its existing `translate(x, y)`.

- [ ] **Step 1: Write the failing tests.**
  - **Create `client/test/path-reach.ts`** exporting a helper `reach(log)`. Task 8 reuses it. It returns the max over the logged calls of:
    - `moveTo` and `lineTo` points: their distance from the origin;
    - `quadraticCurveTo` and `bezierCurveTo`: every control and end point;
    - `arc(cx, cy, r)`: `hypot(cx, cy) + r`;
    - `ellipse`: `hypot + max(rx, ry)`.
  - `it('every shape stays within the ring or core at every age')`: for each shape × r ∈ {28, 40, 75} × age 0..900 step 10, `reach(log) <= Math.max(ringRadius(r, age), coreRadius(r, age)) + 1e-6`.
  - `it('shapes are distinct')`: at r 40, age 200, the serialised path logs of the six shapes are pairwise different.
  - `it('drawBlastBody uses no transforms')`: no `translate`, `rotate`, `scale` or `setTransform` calls.
  - **In `fx-families.test.ts`:**
    - `it('each family has its own shape')`:
      - crate `fire`, pod `splat`, salad `leafy`, chili `heat`, popcorn `pop`, root `soil`.
      - Check the palette strings from spec §5.1 for each family's `fire` and `smoke`.

- [ ] **Step 2: Run** `npx vitest run client/test/fx-blast.test.ts client/test/fx-families.test.ts`. Expect FAIL.

- [ ] **Step 3: Implement.**
  - **Move `puffs` from `blast.ts` into `traceShape`**, as the `'fire'` case, so the crate looks the same as today.
  - **Add the other five silhouettes** per spec §5.1:
    - `splat`: fat lobes plus 5–7 rim droplets, flattened core.
    - `leafy`: outward teardrop petals.
    - `heat`: alternating long and short pointed tongues.
    - `pop`: 5–6 big round lobes.
    - `soil`: a lumpy mound, flattened to 0.7 vertically, with no lobe below the centre line deeper than 0.3·rr.
  - **`cloud()` takes the shape** and draws ink, shade, then base through `traceShape`.
  - **The core per shape:** a circle for every shape, except `splat`, a 1 : 0.8 ellipse, and `soil`, a semicircle plus a flat base. The white-hot inner disc stays for `fire`, `heat` and `pop`.
  - **Set each family's `blast`** to the spec palette.

- [ ] **Step 4: Run** the tests from Step 2. Expect PASS. Then run `npx vitest run`. Expect PASS.

- [ ] **Step 5: Commit**: `feat(client): each weapon family explodes in its own shape and colours`

---

### Task 3: SS outer layer

**Files:**
- Modify: `client/src/art/fx/blast.ts` (`drawBlast` gains `ssLayer`)
- Modify: `client/src/battle/fx.ts` (`BlastFx.ss`, `addBlast(..., ssLayer)`, `impact` passes `imp.ssLayer`)
- Test: `client/test/fx-blast.test.ts`, `client/test/battle-fx.test.ts`

**Interfaces:**
- Consumes: `Impact.ssLayer` (Task 1) and `BlastStyle` (Task 2).
- Produces:
  ```ts
  drawBlast(ctx, x, y, r, ageMs, style, ssLayer = false)
  ```
  Exported constants:
  - `SS_RING_MS = 260`, `SS_RING_FROM = 0.9`, `SS_RING_TO = 2.2`, `SS_RING_W = 10`;
  - `SS_STREAKS = 8`, `SS_STREAK_MS = 180`, `SS_STREAK_TO = 1.6`.

- [ ] **Step 1: Write the failing tests.**
  - `it('the SS layer adds two ring strokes and 8 streaks, gone by 260 ms')`:
    - At age 100, `ssLayer` adds at least 10 `stroke` calls: 2 rings plus 8 streaks, with ink edges on top.
    - At age 260, it adds none.
  - `it('the SS rings race from 0.9r to 2.2r')`: the outer ring's `arc` radius is `0.9r` at age 0 and `2.2r` at 259 (eased).
  - **In `battle-fx.test.ts`:** `it('only an impact flagged ssLayer draws the layer')`: two SS impacts in one run; only the first blast's draw includes the extra strokes.

- [ ] **Step 2: Run** the tests. Expect FAIL.

- [ ] **Step 3: Implement.**
  - **Rings:** two concentric strokes in `style.fire[1]`, the inner at 0.85 × the outer radius, each with a `OUTLINE` edge stroke under it. Width `SS_RING_W × (1 − q)`, radius from `SS_RING_FROM·r` to `SS_RING_TO·r` with `easeOutQuad`.
  - **Streaks:** 8 radial lines in `style.shock` from r to `SS_STREAK_TO·r`, angles seeded from the index, over 0–180 ms.
  - **Draw order:** behind the smoke and fire.

- [ ] **Step 4: Run** the Task 3 tests, then `npx vitest run`. Expect PASS.

- [ ] **Step 5: Commit**: `feat(client): a Special Shot's first blast in a run rings out past it`

---

### Task 4: Flash rework (glow under the units, one tinted screen flash per run)

**Files:**
- Modify: `client/src/art/fx/blast.ts`:
  - remove `drawFlashDisc`;
  - add `drawImpactGlow` and `GLOW_MS`;
  - change `drawScreenFlash` and `screenFlashAlpha`.
- Modify: `client/src/art/fx/sprites.ts` (add `glowSprite(color, size)`, cached in the same LRU)
- Modify: `client/src/battle/fx.ts` (glow pool, `drawUnderlay`, flash colour, headline gating)
- Modify: `client/src/battle/scene.ts` (call `fx.drawUnderlay` after `this.terrain.draw`, before the unit loop)
- Modify: `client/src/fx-lab.ts`, if it calls `drawFlashDisc`
- Test: `client/test/fx-blast.test.ts`, `client/test/battle-fx.test.ts`, `client/test/battle-scene.test.ts`

**Interfaces:**
- Consumes: `Impact.headline` (Task 1) and `style.fire[0]` (Task 2).
- Produces:
  - `drawImpactGlow(ctx, x, y, r, ageMs, color, alphaScale)`: a sprite disc of radius `0.6r`, alpha `0.55 × (1 − age / GLOW_MS) × alphaScale`, with `GLOW_MS = 90`.
  - `screenFlashAlpha(ageMs, alphaScale)`: peak `0.18`, over `120` ms.
  - `drawScreenFlash(ctx, w, h, ageMs, alphaScale, color)`: blends `source-over`.
  - `BattleFx.drawUnderlay(ctx, view)`.

- [ ] **Step 1: Write the failing tests.**
  - `it('the glow is a 0.6r sprite under 90 ms, scaled by flash')`:
    - one `drawImage` sized `1.2r` across at age 0;
    - none at age 90;
    - alpha `0.55 × 0.5` at age 0 with `alphaScale` 0.5;
    - nothing with `alphaScale` 0.
  - `it('the screen flash is source-over, tinted, 0.18 peak')`: `compositeOps` never includes `lighter`, and `fillStyle` equals the given colour.
  - **In `battle-fx.test.ts`:**
    - `it('only a headline impact flashes the screen')`:
      - Two SS impacts in one run: `flashAlpha` rises after the first only.
      - A second run's headline flashes again.
      - Update the existing `0.35` expectations to `0.18`.
    - `it('the glow ages on the real clock, not through a hit-stop')`: the world clock frozen, the real clock +100 → no glow drawn.
    - `it('a silent impact adds no glow')`.
    - `it('drawWorld no longer draws a white disc')`: no `fillStyle '#ffffff'` arc fill with `OUTLINE` stroke.
  - **In `battle-scene.test.ts`:** `it('the impact glow is drawn before the units')`. Spy order: `fx.drawUnderlay` is called before the first `art.drawUnit`.

- [ ] **Step 2: Run** the tests. Expect FAIL.

- [ ] **Step 3: Implement.**
  - **`glowSprite`:** a radial gradient from `color` at alpha 1 to transparent, rendered once per colour and size. Snap sizes to steps of 8 world units.
  - **`BattleFx`:**
    - Keep `GlowFx { live, x, y, r, realStart, color }` in a pool of `MAX_BLASTS`, filled in `impact` for live explosions.
    - Set `flashAt` and `flashColor` only when `imp.headline`.
  - **Remove `FLASH_DISC_MS`** and the disc loop in `drawWorld`.

- [ ] **Step 4: Run** the Task 4 tests, then `npx vitest run`. Expect PASS.

- [ ] **Step 5: Commit**: `feat(client): impacts glow softly under the units; one tinted screen flash per run`

---

### Task 5: Lettering and numbers stay off the hit unit (phone sizes, one word per run)

**Files:**
- Create: `client/src/battle/letter-layout.ts`
- Modify: `client/src/battle/fx.ts`:
  - `numberStyle(amount, kind, phone)`;
  - the word only when `imp.headline`;
  - `markHit`;
  - `drawLetter` uses the layout;
  - `numberY` clamps above the zone.
- Modify: `client/src/battle/scene.ts` (`play` → `damage` calls `this.fx.markHit(u.x, u.y)` before `fx.number`)
- Test: `client/test/letter-layout.test.ts` (new), `client/test/battle-fx.test.ts`

**Interfaces:**
- **`letter-layout.ts`:**
  ```ts
  export interface Box { x0: number; y0: number; x1: number; y1: number }   // screen px
  export const HIT_HALF_W = 35;   // world units
  export const HIT_TOP = 127;     // world units above the feet
  export function hitZone(feetX: number, feetY: number, cam: Camera, w: number, h: number): Box
  export function placeLetter(hw: number, hh: number, anchorX: number, avoid: readonly Box[], w: number, h: number, gap: number): { x: number; y: number }
  ```
- **`placeLetter` preference order** (spec §5.5):
  1. centred above the highest avoid box at `anchorX`, clamped into the view;
  2. beside the union of the avoid boxes, on the side with more room, vertically centred on it;
  3. below the lowest box.

  It takes the first candidate that overlaps no box and lies within `[gap, w − gap] × [gap, h − gap]`. If none fits, it falls back to candidate 1 clamped into the view.
- **`BattleFx`:**
  - `markHit(feetX: number, feetY: number): void` records hit feet for the live word (cleared when a new headline starts).
  - The avoid set is the hit zones, the blast core box (0.6r around the impact, in screen px) and the live number boxes.
- **Phone sizes.**

  | Item | Phone | Desktop |
  |---|---|---|
  | `PHONE_LETTER_PX` | 28 | `LETTER_PX` 46 |
  | Number | 30 | 38 |
  | Big direct number | 38 | 48 |
  | Tag | 14 | 18 |

  `numberStyle` returns the tag px too.

- [ ] **Step 1: Write the failing tests.**
  - **In `letter-layout.test.ts`:**
    - `it('goes above the hit unit when there is room')`.
    - `it('goes beside when the unit is at the top of the view')`: the zone's `y0` is at 10 px.
    - `it('goes below as a last resort')`: the zone spans the view's width at the top.
    - `it('never overlaps either of two hit units')`.
    - `it('stays inside the view at the left and right edges')`.
    - `it('hitZone is ±35 by 127 world units at the camera zoom')`: at zoom 0.54, the box is `37.8 × 68.58` px.
  - **In `battle-fx.test.ts`:**
    - `it('one word per run')`: three direct impacts across two runs → the word is set twice.
    - `it('a silent headline sets no word')`.
    - `it('phone sizes')`: `numberStyle(320, 'direct', true).px === 38` and `numberStyle(100, 'damage', true).px === 30`.
    - `it('a number never starts inside the hit zone')`: zoom 0.35, phone view; the number's start box is above `hitZone().y0`.
    - `it('the drawn word never overlaps the hit zone on a phone')`: 390×844 view, zoom 0.54, a direct hit. Read the `drawLettering` position via a spy and assert no overlap with `hitZone`.

- [ ] **Step 2: Run** the tests. Expect FAIL.

- [ ] **Step 3: Implement.**
  - Wire `placeLetter` into `drawLetter`, replacing its current number-dodging search. The number boxes become part of `avoid`.
  - In `numberY`, take `min(currentY, zoneTop − px·0.65 − LETTER_GAP)` for the number's matching hit zone, if any.

- [ ] **Step 4: Run** the Task 5 tests, then `npx vitest run`. Expect PASS.

- [ ] **Step 5: Commit**: `feat(client): the hit word and numbers never cover the hit unit; phone sizes; one word per run`

---

### Task 6: Camera holds on strikes and pushes in harder for SS

**Files:**
- Modify: `client/src/battle/playback.ts` (focus includes strikes)
- Modify: `client/src/battle/scene.ts`:
  - `ShotRun.ssLanded`;
  - `PUSH_IN_SS = 1.16`;
  - `play` sets `ssLanded` on an SS explosion or strike;
  - `updateLook` uses it.
- Test: `client/test/playback.test.ts`, `client/test/battle-scene.test.ts`

**Interfaces:**
- Consumes: `Impact.slot` (existing).
- Produces: `PUSH_IN_SS` (exported for the test) and `Playback` focus on `(strike.x, strike.fromY)`.

- [ ] **Step 1: Write the failing tests.**
  - `it('focuses on a landed strike when nothing flies')`: a `chili-beam` event list. After the strike's `t` with no projectile in flight, the focus is `(x, fromY)`.
  - `it('focuses on whichever of explosion or strike landed last')`.
  - **In `battle-scene.test.ts`:**
    - `it('an SS landing pushes in to 1.16 and stays there for the shot')`: the push goal is 1.16 after the first popcorn-storm explosion and stays 1.16 after later sub-shells.
    - `it('S1 pushes in to 1.08')`.
    - `it('motion Off pushes in to neither')`.

- [ ] **Step 2: Run** the tests. Expect FAIL.

- [ ] **Step 3: Implement.** `Playback` keeps a sorted list of strikes next to `explosions` and picks the later of the latest explosion and the latest strike whose `t <= ms`.

- [ ] **Step 4: Run** the Task 6 tests, then `npx vitest run`. Expect PASS.

- [ ] **Step 5: Commit**: `feat(client): the camera stays on a Chili Beam's strike and pushes in harder for Special Shots`

---

### Task 7: A visible charge (glow, crouch, sweat, full-power glint)

**Files:**
- Modify: `client/src/battle/charge.ts`: `chargeCrouch`, `GlintGate`.
- Modify: `client/src/art/vehicles/rig.ts` (`UnitPose.sweat: boolean`; doc for charge)
- Modify: `client/src/art/vehicles/index.ts`: glow radius and pulse; pass `sweat` to the face.
- Modify: `client/src/art/characters/face.ts`: `Face.sweat?: boolean` draws `SWEAT` for any expression. Hurt keeps drawing it.
- Modify: `client/src/battle/fx.ts` (`glint(x, y)`, drawn on the real clock in `drawWorld`)
- Modify: `client/src/battle/scene.ts` (the pose loop applies crouch and sweat; a per-unit `GlintGate` fires `fx.glint` at the barrel tip)
- Test: `client/test/charge.test.ts`, `client/test/characters.test.ts`, `client/test/art.test.ts`, `client/test/battle-fx.test.ts`

**Interfaces:**
- **`charge.ts`:**
  ```ts
  export function chargeCrouch(charge: number, out: [number, number]): [number, number]
  export class GlintGate { update(charge: number): boolean }
  export const SWEAT_FROM = 0.75;
  ```
  - `chargeCrouch` gives `(1 + 0.04·e, 1 − 0.05·e)` with `e = smoothstep(charge)`.
  - `GlintGate.update` is true on the frame the charge reaches ≥ 1 from below. It re-arms below 0.95.
- **Vehicle glow:** `CHARGE_GLOW_MAX = 2.2` (× `GLOW_R`), `PULSE_HZ = 6`, `PULSE_AMP = 0.15` above charge 0.5.
- **Fx glint:** `GLINT_MS = 200`, a 4-point inked sparkle.

- [ ] **Step 1: Write the failing tests.**
  - `it('chargeCrouch at 0, 0.5, 1')`: `(1, 1)`, `(1.02, 0.975)`, `(1.04, 0.95)`.
  - `it('GlintGate fires once on reaching full, re-arms below 0.95')`: the sequence `0.5, 1, 1, 0.97, 1, 0.9, 1` gives `F, T, F, F, F, F, T`.
  - **In `characters.test.ts`:** `it('sweat draws on a focus face')`.
  - **In `art.test.ts`:**
    - `it('the muzzle glow reaches 2.2 × GLOW_R at full charge')`.
    - `it('pulses above half charge only')`.
  - **In `battle-fx.test.ts`:** `it('a glint draws for 200 ms of real time')`.
  - Update the `UnitPose` doc test, if any, for `charge`.

- [ ] **Step 2: Run** the tests. Expect FAIL.

- [ ] **Step 3: Implement.** In the scene's pose loop:
  - multiply the existing squash by `chargeCrouch(pose.charge)`;
  - set `pose.sweat = pose.charge > SWEAT_FROM`;
  - run `GlintGate` per unit on `pose.charge`, and call `fx.glint` at `barrelTip(u, u.angle)` on true.

  This covers drag, FIRE/Space and the SS intro build alike, since all three set `pose.charge`.

- [ ] **Step 4: Run** the Task 7 tests, then `npx vitest run`. Expect PASS.

- [ ] **Step 5: Commit**: `feat(client): charging shows: a bigger pulsing glow, a crouch, a sweat drop and a full-power glint`

---

### Task 8: A muzzle burst per vehicle

**Files:**
- Modify: `client/src/art/fx/muzzle.ts` (`drawMuzzleFlash` takes the vehicle; six burst builders)
- Modify: `client/src/battle/fx.ts` (`MuzzleFx.vehicle`; `muzzle(..., vehicle)`)
- Modify: `client/src/battle/scene.ts` (`release` passes `u.unit.vehicle`)
- Modify: `client/src/fx-lab.ts` (callers)
- Test: `client/test/fx-muzzle.test.ts`, `client/test/battle-fx.test.ts`

**Interfaces:**
- **Signatures:**
  ```ts
  drawMuzzleFlash(ctx, vehicle: VehicleId, x, y, dirRad, barrelW, ageMs, scale)
  BattleFx.muzzle(x, y, dirRad, barrelW, now, ss, vehicle: VehicleId)
  ```
- **Timing is unchanged:** full 50 ms, gone by `MUZZLE_MS` (120); the shock ring is kept for every vehicle.

- [ ] **Step 1: Write the failing tests.**
  - `it('each vehicle draws a different burst')`: pairwise-different path logs at age 20.
  - `it('every burst is gone by MUZZLE_MS')`.
  - `it('crate keeps the 5-point star')`: 10 `lineTo` and `moveTo` points in its first path.
  - `it('bursts stay within 1.8 × barrelW × scale + the ring')`: use `reach` from `test/path-reach.ts` (Task 2).

- [ ] **Step 2: Run** the tests. Expect FAIL.

- [ ] **Step 3: Implement** the bursts per spec §5.4:
  - Crate: the star.
  - Pod: a green ring plus 3 leaf flecks.
  - Salad: 3 forward teardrops in `#ffb347`.
  - Chili: a long flame tongue, red into yellow.
  - Popcorn: a butter puff plus 1 kernel.
  - Root: 4 soil flecks plus a dust puff.

  Every burst is inked with `OUTLINE` and allocation-free.

- [ ] **Step 4: Run** the Task 8 tests, then `npx vitest run`. Expect PASS.

- [ ] **Step 5: Commit**: `feat(client): every vehicle fires its own muzzle burst`

---

### Task 9: Lab, captures, perf and re-score

**Files:**
- Modify: `client/src/fx-lab.ts` and `client/fx-lab.html`. Add three panels:
  - blasts as family × {S1, SS layer} at r 40 and 75;
  - muzzle bursts × 6;
  - the charge telegraph at 0, 50, 75 and 100%.
- Uses: `e2e/fx-capture.ts`, `e2e/fx-perf.ts`.

- [ ] **Step 1: Add the lab panels.** Run `npm run build`. Expect PASS.
- [ ] **Step 2: Run captures.** Use the same invocation as in `.superpowers/combat-feel/ledger-combat-feel.md`, Task 15, writing to `.superpowers/polish/captures/`. Expect desktop and phone frames for each family's S1 and SS.
- [ ] **Step 3: Run perf.** Run `e2e/fx-perf.ts` the same way as in the ledger. Expect combat-feel JS within noise of the previous run's ~0.2% of frame time. Record the numbers in `.superpowers/polish/ledger.md`.
- [ ] **Step 4: Run the gates.** `npx vitest run`, `npm run build` and `npm run e2e` all PASS.
- [ ] **Step 5: Art-director re-score.**
  - Dispatch the `game-art-director` agent on the captures. The bars are impact 7 and feel 6.
  - Record the scores in the ledger.
  - If a bar is missed, report it to the owner. Do not extend scope.
- [ ] **Step 6: Commit**: `chore(client): FX lab panels for the polish pass`
