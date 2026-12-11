# Pawtillery Drag to Fire Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fire by dragging: pull back from your own cat (sets angle and power), or drag the power bar (power only). Works with mouse and touch. Every existing control stays.

**Architecture:**
- A pure module (`client/src/battle/pull.ts`) holds the pull geometry, the lift-off sampler and a small gesture state machine that both pointer controllers share.
- `BattleControls` gains direct-power methods.
- The scene supplies the screen positions and draws the rubber band and the readout chip from a feedback object the controllers update.

**Tech Stack:** TypeScript, Canvas 2D, Pointer Events, vitest (jsdom, `client/test/pointer.ts`), Playwright.

**Spec:** `docs/superpowers/specs/2026-11-29-pawtillery-drag-to-fire-design.md`

## Global Constraints

**Pull rules**
- The pull starts within `PULL_GRAB_PX = 60` CSS px of my unit's body centre on screen, on my turn only.
- On touch, the existing aim handle (`HANDLE_GRAB_PX = 70`) wins where the two areas overlap.

**Pull geometry and sampling**
- `PULL_DEAD_PX = 24`, `PULL_FULL_PX = 200`, `LIFT_OFF_MS = 60`.
- Power = `round(clamp((dist − 24) / 200, 0, 1) × 100)`.
- Angle = `angleFromDrag(pivot, mirror(pointer))`, where `mirror(p) = 2·pivot − p`.
- Inside the dead zone, the angle and facing don't change and power is 0.
- Releasing inside the dead zone cancels.

**Power bar**
- Power = absolute x along the bar, 0–100, clamped.
- Releasing with power < `BAR_CANCEL_POWER = 2` cancels.
- The touch area is at least 44 px tall on phones.

**Interruptions**
- A second finger during a pull, the turn ending, window blur and `pointercancel` all cancel without firing.
- ↑↓ and Space are ignored during a slingshot pull. ↑↓ work during a power-bar drag.

**Readout chip**
- Text `"{angle}° · {power}"`, offset 48 px up and toward the cat, clamped inside the view.

**Nothing else changes**
- No server, protocol or physics changes.
- The guide line shows only the angle.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- The full unit suite runs with `npx vitest run` from the repo root.

## Review Focus

1. **The turn ends (timeout or a new turn) during a pull or bar drag:** no shot, and the band, chip and power bar reset. Test in Task 2 and Task 3.
2. **A tap on my own cat with no movement:** no fire, and no camera jump. Test in Task 3 (touch) and Task 4 (mouse).
3. **A pull near the screen edge or at zoom extremes:** the chip stays fully inside the view. Test in Task 2.
4. **Mouse buttons:** a middle drag still pans even when it starts on my cat. A right press is ignored. Test in Task 4.
5. **The mouse released outside the window, or the window losing focus mid-pull:** the pull is cancelled and nothing stays held. Test in Task 4.

---

### Task 1: Pull geometry, lift-off sampler, gesture state machine

**Files:**
- Create: `client/src/battle/pull.ts`
- Test: `client/test/pull.test.ts`

**Interfaces:**
- Consumes: `angleFromDrag` from `client/src/battle/aim.ts`.
- Produces:
  ```ts
  export const PULL_GRAB_PX = 60, PULL_DEAD_PX = 24, PULL_FULL_PX = 200, LIFT_OFF_MS = 60, BAR_CANCEL_POWER = 2;
  export interface ShotAim { angle: number; facing: 1 | -1; power: number }
  /** null inside the dead zone. */
  export function pullToShot(pivot: Vec2, pointer: Vec2, facing: 1 | -1, min: number, max: number): ShotAim | null;
  export function barPower(x: number, left: number, width: number): number; // 0–100, whole numbers, clamped
  /** Keeps (time, value) samples; `atLiftOff(now)` = latest sample with t ≤ now − 60, else the first; null if none. */
  export class LiftOffSampler<T> { push(t: number, v: T): void; atLiftOff(now: number): T | null; clear(): void }
  ```

- [ ] **Step 1: Write the failing tests** (`pull.test.ts`):
  - `pull straight down-left fires up-right`: pivot (100,100), a pull of length 224 toward the down-left (pointer ≈ (−58.4, 258.4)), facing 1, range 0–90 → `{ angle: 45, facing: 1, power: 100 }`.
  - `pull to the right flips facing to -1`.
  - `power scale`: dist 24 → 0; dist 124 → 50; dist 224 → 100; dist 400 → 100.
  - `dead zone returns null`: dist 23.
  - `angle clamps to the vehicle range`: range 10–80, a pull asking 85 → 80.
  - `barPower`: x = left → 0; left + width/2 → 50; beyond either end → clamped to 0 or 100.
  - `sampler picks the sample 60 ms old`: samples at t = 0, 50, 100, 130 with `atLiftOff(150)` → the t = 50 value.
  - `sampler falls back to the first sample for a short drag`: samples at 0 and 30 with `atLiftOff(40)` → the t = 0 value.
  - `sampler returns null when empty`.
- [ ] **Step 2:** Run `npx vitest run client/test/pull.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement. The sampler is a small fixed ring of 16 entries, with no growth per move.
- [ ] **Step 4:** Run the same test. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(client): pull-to-fire geometry and lift-off sampler`.

### Task 2: Controls API, scene screen positions, band and readout drawing

**Files:**
- Modify: `client/src/battle/controls.ts` (`InputSink`, `BattleControls`), `client/src/battle/input-touch.ts:16-17` (`AimScreen`), `client/src/battle/scene.ts` (`aimScreen`, `drawAim`, feedback), `client/src/battle/hud.ts` (power bar `data-power-bar` and its touch area), `client/src/styles.css`
- Test: `client/test/controls.test.ts`, `client/test/battle-scene.test.ts`, `client/test/hud.test.ts`

**Interfaces:**
- Consumes: `ShotAim` (Task 1).
- Produces:
  ```ts
  // controls.ts: InputSink and BattleControls gain
  myTurn(): boolean;                 // active() !== null
  powerHold(power: number): void;    // charging = true; power = clamp(round(power), 0, 100); no-op when not my turn or already fired
  fireAt(power: number): void;       // as chargeRelease, but at this power (flushes the angle first; idempotent per turn)
  holdCancel(): void;                // charging = false; power = 0 (a no-op if not charging)
  // input-touch.ts
  export interface AimScreen { pivot: Vec2; handle: Vec2; body: Vec2 }  // body = unit's visual middle (feet + CAT_FOCUS_DY)
  export interface DragReadout { kind: 'pull' | 'bar'; pointer: Vec2; angle: number; power: number }
  export interface DragFeedback { show(r: DragReadout | null): void }
  ```

**Scene changes**
1. `aimScreen` returns positions for every pointer type whenever it's my active turn. The handle is still drawn only when `this.touch`.
2. The scene implements `DragFeedback`. While a readout is set, `drawAim` draws the following in screen space:
   - **For `pull`:** a 3 px rubber band from `pivot` to `pointer`.
   - **The chip:** a rounded label with the text `"{angle}° · {power}"`. Its centre is at `pointer + (toward body × 48 px, −48 px)`, clamped so the whole chip lies inside the view with an 8 px margin. For `bar`, the chip centre sits 48 px above the pointer.
   - **Clearing:** the readout is cleared automatically when my turn ends.

- [ ] **Step 1: Write the failing tests:**
  - `controls.test.ts`:
    - `powerHold sets charging and power`.
    - `fireAt sends match.fire with that power once per turn`.
    - `fireAt sends the pending angle first`.
    - `holdCancel clears without sending`.
    - `powerHold is ignored when it is not my turn`.
  - `battle-scene.test.ts`:
    - `aimScreen is available to mouse players on my turn`, with `body` = screen of feet + (0, CAT_FOCUS_DY).
    - `chip stays inside the view`: a pointer at (2, 2) on a 400×300 view puts the chip rect inside [8, 392]×[8, 292].
    - `readout clears when my turn ends`.
  - `hud.test.ts`: `power bar has data-power-bar`.
- [ ] **Step 2:** Run `npx vitest run client/test/controls.test.ts client/test/battle-scene.test.ts client/test/hud.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - The CSS gives `.hud-power[data-power-bar]` a transparent touch area of at least 44 px tall (padding, or a `::before` hit area) under `(pointer: coarse)`.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(client): direct-power controls; drag readout and rubber band`.

### Task 3: Touch: slingshot pull and power-bar drag (power bar for every pointer type)

**Files:**
- Modify: `client/src/battle/input-touch.ts`, `client/src/battle/scene.ts` (pass the feedback to `installTouch`)
- Test: `client/test/input-touch.test.ts`

**Interfaces:**
- Consumes: Tasks 1–2.
- Changes the signature to `installTouch(sink, canvas, hudRoot, getAim, feedback: DragFeedback)`.

**Behaviour**
- **Battlefield (touch and pen):** on `pointerdown` with no other finger down, test the zones in this order:
  1. Within 70 px of the handle: aim, as today.
  2. Within 60 px of `body` and `sink.myTurn()`: start a pull.
  3. Anywhere else: pan or pinch, as today.
- **During a pull, on every move:**
  - Compute `pullToShot(getAim().pivot, p, …)`.
  - If not null: `sink.face`, `sink.setAngle` and `sink.powerHold(power)`, then push the shot into the sampler.
  - If null (dead zone): `sink.powerHold(0)` and push null.
  - Call `feedback.show({ kind: 'pull', … })`.
- **On release:**
  - The fired value is the sampler's `atLiftOff(now)`.
  - If that is a shot: set the angle and facing to it, then `sink.fireAt(power)`.
  - If not: `sink.holdCancel()`.
  - Either way, `feedback.show(null)`.
- **Cancelling:** a second `pointerdown` during a pull, `pointercancel`, and `sink.myTurn()` turning false (checked on each move and on release) cancel with `holdCancel`, clear the readout, and hand the second finger to the pinch.
- **Power bar (HUD, any pointer type, including mouse):** the existing HUD `pointerdown` delegation also matches `[data-power-bar]`.
  - Capture the pointer.
  - On every move: `power = barPower(x, rect.left, rect.width)`, then `sink.powerHold`, the sampler, and `feedback.show({ kind: 'bar', … })`.
  - On release: if `atLiftOff` ≥ 2, `fireAt`; otherwise `holdCancel`.
  - `pointercancel` and `lostpointercapture` cancel.
- **Time source:** sampling uses `performance.now()` by default. Inject it through an optional last parameter, `now = () => performance.now()`, for tests.

- [ ] **Step 1: Write the failing tests** (`input-touch.test.ts`, using `pointer()` and a fake sink that records calls):
  - `pull from the cat fires once at the lift-off sample`: moves at t = 0, 50 and 100, release at t = 120 → `fireAt` with the t = 50 power, and `setAngle` with that angle.
  - `release in the dead zone cancels`: pull out, then come back within 24 px → `holdCancel` and no `fireAt`.
  - `tap on the cat does not fire or pan`.
  - `press off the cat pans as before`.
  - `handle wins over the body where both are in range`.
  - `second finger cancels the pull and pinches`.
  - `turn ending mid-pull cancels on the next move`.
  - `not my turn: pressing the cat pans`.
  - `power bar drag keeps the angle and fires`: `setAngle` is never called, and `fireAt` gets the bar power.
  - `power bar release below 2 cancels`.
  - `mouse on the power bar works too`.
  - `readout shown during the drag and cleared after`.
  - `holding a walk button does not cancel a pull`: one pointer holds `[data-walk]` on the HUD, and a second pointer pulls from the cat on the canvas → `move(-1)`, then `fireAt` once. The HUD pointer never counts as a "second finger".
  - `the pull follows the cat while it walks`: `getAim()` returns a moved pivot between two moves → the angle is computed from the new pivot.
- [ ] **Step 2:** Run `npx vitest run client/test/input-touch.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(client): touch slingshot pull and power-bar drag`.

### Task 4: Mouse: slingshot pull

**Files:**
- Modify: `client/src/battle/input-keyboard.ts`, `client/src/battle/scene.ts` (pass `getAim` and the feedback to `installKeyboard`)
- Test: `client/test/input-keyboard.test.ts`

**Interfaces:**
- Changes the signature to `installKeyboard(sink, target, getAim: () => AimScreen | null, feedback: DragFeedback, now = () => performance.now())`.

**Behaviour**
- **Starting a pull:** a left-button (`button 0`) mouse press on the canvas, within 60 px of `body`, with `sink.myTurn()` true, starts a pull. It uses the same logic as Task 3 (share it through `pull.ts` helpers, not copies).
- **Panning:** middle-button drags always pan, and so do left drags elsewhere.
- **During a pull:** ↑↓ nudges and Space charging are ignored, and keys pressed are not queued.
- **Cancelling:** `blur`, `visibilitychange` to hidden, and the turn ending cancel the pull, with `holdCancel` and the readout cleared.
- **Releasing outside the window:** the press captures the pointer on the canvas, so `pointerup` still arrives.

- [ ] **Step 1: Write the failing tests** (`input-keyboard.test.ts`):
  - `left drag from my cat fires at the lift-off sample`.
  - `left drag elsewhere pans`.
  - `middle drag from my cat pans`.
  - `right press does nothing`.
  - `up/down and Space are ignored during a pull`.
  - `left/right still walk during a pull`: `move(1)` on ArrowRight during a pull; the pull then fires normally.
  - `window blur mid-pull cancels`.
  - `release in the dead zone cancels`.
- [ ] **Step 2:** Run `npx vitest run client/test/input-keyboard.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(client): mouse slingshot pull`.

### Task 5: E2E and docs

**Files:**
- Modify: `e2e/helpers.ts` (shot strategies), `e2e/match.spec.ts`, `client/src/battle/scene.ts` (e2e-only hook), `README.md` (controls section)

**Interfaces:**
- **Hook:** only when the app runs in its existing `?e2e` mode, the scene sets `canvas.dataset.aimBody = "x,y"` and `canvas.dataset.aimPivot = "x,y"` (CSS px, rounded) every frame on my turn.
- **Helpers:** `shoot(p, how: 'keys' | 'pull' | 'bar')`.
  - **`pull`:** reads the pivot, then mouse-downs at the body. It moves in 6 steps to the point `pivot − dir(angle) × (24 + power × 2)`, where `dir` is the shot direction for the wanted angle and facing. It holds for 80 ms, then mouse-ups.
  - **`bar`:** aims with the keys first, then drags the power bar from its left edge to `left + width × power / 100`, holds for 80 ms, and releases.

- [ ] **Step 1:** In `match.spec.ts`, the first shot of each player uses `'pull'` and the second uses `'bar'`, with the rest on `'keys'`. Assert that each drag shot ends with the HUD going idle (fired), as today.
- [ ] **Step 2:** Run `npm run e2e`. Expected: both specs PASS.
- [ ] **Step 3:** Update the README's controls section with one line each for the pull and the power bar drag.
- [ ] **Step 4:** Run `npx vitest run` and `npm run build`. Expected: PASS.
- [ ] **Step 5:** Commit: `test(e2e): fire by mouse pull and by power-bar drag; docs`.
