# Polish pass: hits that look like their weapon

Status: direction approved by the owner, 2026-12-11.

Source: the art director's re-score after combat feel, in `.superpowers/combat-feel/ledger-combat-feel.md` line 121. The evidence is in `.superpowers/art-review/recheck/`. Both are local and gitignored.

## 1. Why

The owner's original complaint was that the attacks feel boring and not impactful.

Combat feel added hit-stop, shake, debris, lettering, cut-ins and a firing animation. The art director then re-scored it:

| Area | Score | Bar | Result |
|---|---|---|---|
| Attack | 6 | 6 | met, barely |
| Impact | 5 | 7 | not met: desktop about 6, phone about 4 |
| Feel | 5 | 6 | not met |

The remaining causes, confirmed in code:

- **Every family shares one explosion.** All six families use `BASE_BLAST` (`client/src/art/fx/families/base.ts`), the same orange cel-shaded fire cloud (`client/src/art/fx/blast.ts` `drawBlast`). Families only add particles on top.
- **The impact flash dominates.** `drawFlashDisc` draws a solid white disc of 1.1r with an ink ring. It is drawn *over* the units (`BattleFx.drawWorld`, which runs after `art.drawUnit`), so it covers the target on frame 0.
  - The screen flash (`drawScreenFlash`) is `lighter`-blended at 0.35 alpha on every SS or direct impact, so a multi-hit shot strobes.
- **The camera leaves too early.**
  - `Playback.frame` only focuses on projectiles and explosions. A Chili Beam strike has neither, so the camera falls back to the shooter while the beam lands.
  - The landing push-in is ×1.08 for every slot, so an SS lands no harder than an S1.
- **The charge is hard to see.** Charging shows a 27 Hz barrel shake and a small muzzle glow (`art/vehicles/index.ts` `CHARGE_SHAKE`, `GLOW_R`). It is invisible at phone zoom.
- **Every vehicle fires the same muzzle flash.** `drawMuzzleFlash` draws one yellow 5-point star for all six vehicles.
- **On phones the lettering covers the target.**
  - The word is anchored at `imp.y − r` and pushed up only past damage numbers (`BattleFx.drawLetter`). At phone zoom that is still on the hit unit's body.
  - A multi-hit shot re-letters on each qualifying impact.

**Success:**
- With the sound off and the HUD hidden, a viewer can tell which family fired from the explosion alone.
- An SS impact reads as clearly bigger than an S1 on a phone.
- On a phone, no lettering, number or flash covers the hit unit while it reacts. The explosion itself may pass over the unit for its life, as explosions do. *(Builder's call, after the builder check: moving blasts under the units would hide the hit.)*
- A re-score by the art director reaches impact 7 and feel 6.

## 2. Scope

**Goals.** These are steps 1–4 of the owner-approved polish list:

1. **Per-family explosions**, plus an SS outer layer.
2. **Flash rework:** a soft, family-coloured glow under the units, and the screen flash at most once per shot.
3. **Camera hold:** a stronger push-in for SS, and focus that stays on strikes (Chili Beam).
4. **Wind-up and fire:** a visible charge telegraph, and per-vehicle muzzle bursts.
5. **Phone layout:** lettering and numbers never cover the hit unit, phone sizes, and one word per shot.

**Non-goals.** These are the second round of the polish list:
- rider and vehicle separation;
- per-character face personality;
- the mushroom redesign;
- the sunny map's islands;
- the badge ladder.

Also out of scope:
- **New sounds.** The family sounds stay.
- **Showing the live charge to opponents.** The charge is not networked today, and this pass does not add it.

**Anti-goals.** This pass fails, even if it works technically, if any of these happen:
- **Turns get slower.** No server timing changes: `SETTLE_TAIL_MS`, `SS_INTRO_MS` and the event times stay as they are. Every new beat fits inside the existing shot duration.
- **Players see the shot differently.** Everything stays presentation-only and deterministic from events. The `TimeWarp` lockstep rules are unchanged.
- **The visuals lie about damage.**
  - A blast's filled fire and glow stay within the real blast radius r.
  - Only thin lines, smoke and particles may reach beyond r, as today.
  - Projectiles keep the 12-unit body cap. The owner kept it (decision A), and the art director's suggested SS cap of 18 is **not** adopted.
- **Phones get slower.** No new per-frame allocation, no new full-screen passes beyond the existing flash, and particle counts stay within the existing caps.
- **It looks like someone else's game.** Original IP only, as before. Every shape here is drawn in code in the existing sticker style: ink outline and cel shade.

## 3. Constraints and facts the builder needs

- **The family-recipe system.** `FAMILY_FX` in `client/src/art/fx/families/index.ts` is keyed by vehicle id. Each `FamilyFx` has `blast: BlastStyle`, `trail`, `onImpact`, `onShotStart` and `dust`. The new blast looks plug in here.
- **Clocks.** Blasts age on the world clock `fxNow`, which freezes during hit-stop. The flash disc, lettering, numbers and screen flash age on the real clock, so a hit-stop never holds them over the target.
- **The motion setting** (`MOTION` in `client/src/battle/motion.ts`: Full, Reduced, Off) scales only the look: shake, roll, flash alpha, push-in, slow-motion look and cut-in slide. New effects follow the same rules:
  - flash brightness scales with `flash`;
  - camera push-ins obey `pushIn`;
  - nothing new shakes when shake is 0.
- **Render order** today, from `BattleScene.render`:
  1. terrain;
  2. units;
  3. `fx.drawWorld`: decals, blasts, pulses, links, columns, particles, muzzle flashes, flash discs;
  4. sky dim;
  5. name plates;
  6. `fx.drawScreen`: numbers, lettering, screen flash.
- **Phone test:** `isPhoneView(w, h)`, true when the short side is under 500 CSS px.
- **The FX lab** (`client/fx-lab.html`, `client/src/fx-lab.ts`) and the capture scripts (`e2e/fx-capture.ts`, `e2e/fx-perf.ts`) exist for visual checks and perf.
- **Existing tests pin many constants** (`client/test/battle-fx.test.ts`, `art.test.ts` and others). Changing a constant here means updating its test on purpose, not deleting it.

## 4. Approaches considered

1. **Recolour only.** Give each family its own `BlastStyle` colours and keep the one fire-cloud shape.
   - Cheapest.
   - But silhouettes stay identical. The art director's test, "tell the family with the sound off", fails at phone size, where colour alone is weak.
2. **A shape variant per family inside the existing blast timeline** *(chosen)*.
   - `BlastStyle` gains a `shape`.
   - `drawBlast` keeps one timeline: core, ring, shock and smoke at the same ages, so hit-stop, honesty and the tests' timing still hold. It swaps the ring and core silhouettes per shape.
   - Families keep their particle extras.
   - Moderate cost, and the biggest readability win.
3. **A bespoke blast function per family**, each with its own timeline.
   - The most expressive.
   - But it duplicates the honesty and timing guarantees six times, makes hit-stop and test coverage harder, and costs about twice as much for little extra gain at game zoom.

The owner approved approach 2 as part of the direction ("one sensible way").

## 5. Design

### 5.1 Per-family explosions

`BlastStyle` becomes `{ shape, fire: [hot, mid, deep], smoke, shock }`. `drawBlast` dispatches the **ring** and **core** silhouettes on `shape`. Timeline, alpha curves and extents are unchanged:
- the ring peaks at exactly r and settles at 0.87r;
- the core reaches 0.9r;
- smoke rises from 260 to 900 ms.

| Family (vehicle) | Shape | Silhouette | Palette (hot / mid / deep), smoke |
|---|---|---|---|
| Crate (`crate-tank`) | `fire` | Today's puffy cel cloud, unchanged | Today's orange; smoke grey-lilac |
| Pod (`pod-launcher`) | `splat` | Fat round lobes with 5–7 droplet blobs at the rim and a squashed, flatter core | `#e9ff9a / #8fdc3e / #3f8f2a`; smoke pale green `#dcefc0` |
| Salad (`salad-slinger`) | `leafy` | A crown of pointed leaf-shaped petals (teardrop puffs pointing outward) around a juicy core | `#fff3b0 / #ffb347 / #6cc93a` (juice into leaf); smoke cream `#efe8d0` |
| Chili (`chili-blaster`) | `heat` | Spiky flame tongues: alternating long and short pointed lobes, with a white-hot core | `#fff1a8 / #ff5a2a / #b8241a`; smoke dark warm `#8a6a6a` |
| Popcorn (`popcorn-mortar`) | `pop` | Few, big, very round lobes (cauliflower-like), with a cream core | `#fffbe8 / #ffe9a8 / #ffc94a`; smoke butter-white `#fff2cc` |
| Root (`root-drill`) | `soil` | A low, wide, lumpy mound burst (ring flattened to 0.7 vertically, rising from the ground), dark rim, sandy core | `#f0d29a / #a0703a / #5c3a1e`; smoke dusty `#d8b48a` |

Rules for every shape:
- **Ink outline and cel shade.** The same ink, base-shade-highlight construction as `cloud()`.
- **Honesty.** The filled silhouette, ink included, stays within `ringRadius(r, age)`, so it never exceeds r. Tests assert this per shape by sampling the drawn extents, like the existing ring tests.
- **No randomness, no allocation.** Lobe jitter is seeded from the index as today, so a replay looks the same.
- **Chili Beam strikes** keep their beam look with no blast, as today. Hot Chili and Double Chili explosions use `heat`.

**SS outer layer.** On an SS explosion, `drawBlast` adds two things:
- **A thick double shock ring.** Two concentric strokes in the family's `fire[1]` with an ink edge, racing from 0.9r to 2.2r over 260 ms, line width 10 → 0.
  - It is a line, so it may pass r, like today's shockwave.
- **A burst of 8 short radial streaks** ("speed lines") from r to 1.6r over 0–180 ms, in `shock` colour.

The SS layer plays **once per run**, on the run's first SS-slot explosion. Later SS explosions in the same run (Popcorn Storm's sub-shells, Seed Rain's seeds, Giant Pea's bounces) draw the family blast without the outer layer, so a multi-hit SS does not strobe. `addBlast` gains a "with SS layer" flag that `BattleFx.impact` decides. *(Builder's call.)*

### 5.2 Flash rework

- **The white disc is removed.** `drawFlashDisc` is replaced by a **soft glow** drawn **under the units**:
  - a radial gradient disc of 0.6r in the family's `fire[0]`;
  - alpha 0.55 → 0 over 90 ms of real time;
  - no ink ring.
  - Pre-rendered per family colour, as a cached sprite like the existing sprite cache, so no gradient is built per frame.
- **A new world pass** `fx.drawUnderlay(ctx, view)`, called by the scene after the terrain and before the units, draws the glows. The glow brightness times the motion setting's `flash`.
- **Screen flash:**
  - It blends `source-over`, not `lighter`.
  - Colour is the family's `fire[0]`, peak alpha 0.18 (was 0.35), over 120 ms. It still scales with `flash`.
  - It fires **at most once per run** (see 5.5): on the first SS or direct impact of the run. Later impacts in the same run don't re-flash.
- **The unit's blast tint** (`BLAST_TINT` 0.8 for 2 frames) stays. It is what tells you a unit was caught.

### 5.3 Camera hold

- **Strike focus.** `Playback.frame` also considers strikes. Once a strike event's time has passed and no projectile flies, focus goes to the latest strike's impact point `(x, fromY)`, where the beam meets the ground (`toY` is the bottom of the dug shaft). This is the same point `findImpacts` and `chiliBeam` use. Like the latest explosion.
- **Push-in by slot.** The landing push-in is ×1.08 for S1 and S2 and **×1.16 for SS**. It is a state of the shot: once any SS impact has landed, the goal is ×1.16 for the rest of the shot. It does not re-trigger per sub-shell. The slow-motion zoom stays ×1.04.
- **The hold lasts the whole settle tail.** The camera stays on the last impact until the shot ends; it already does once nothing flies. Then it eases to the next unit as today.
  - There is no extra hold after the shot ends, so turns are no slower (anti-goal).
- **`pushIn` off** (motion Off) skips the push-in, as today.

### 5.4 Wind-up and fire

**Charge telegraph.** The local player, while charging, sees the following. `pose.charge` already drives it, and the SS cut-in build already reuses it.

Everything follows `pose.charge` as it is set today, `power / 100` while charging. So:
- **During a drag** (pull or bar drag, the main input on phones), the telegraph tracks the live drag power up and down.
- **During the SS cut-in build**, which every player sees, the build drives it the same way. That is the cut-in's existing shared build, not live charge networking, so it does not break the non-goal. *(Builder's call.)*
- **A bigger, pulsing muzzle glow.** Radius grows to 2.2 × today's `GLOW_R` at full charge. It pulses at 6 Hz, ±15%, above 50% charge.
- **A crouch.** The hull and rider squash down to (1.04, 0.95) at full charge, eased with charge, about the feet. Release blends into the existing firing squash.
- **A strain cue.** Above 75% charge, a sweat drop appears on the rider, reusing the hurt expression's drop. The face stays `focus`. No new face art.
- **A full-power glint.** Each time the charge reaches 100% from below, a single 4-point sparkle at the muzzle, 200 ms. It re-arms once the charge drops below 95%, so a drag wobbling at the top does not flicker.
- The existing 27 Hz barrel vibration stays.

**Per-vehicle muzzle bursts.** `drawMuzzleFlash` takes a vehicle id and draws that vehicle's burst. Each keeps today's timing (full 50 ms, shrinking by 120 ms, shock ring 120 ms) and size reference (`BARREL_W`, ×`SS_FLASH` for SS).

| Vehicle | Burst |
|---|---|
| Crate Tank | Today's yellow 5-point star with a white core |
| Pod Launcher | A round green "pop" ring with 3 small leaf flecks |
| Salad Slinger | A splash: 3 teardrop droplets fanned forward in juice orange |
| Chili Blaster | A forward flame tongue (long pointed lobe) in red into yellow |
| Popcorn Mortar | A round buttery puff with one kernel popping out |
| Root Drill | A spray of 4 brown soil flecks and a dust puff |

All bursts are inked and allocation-free, like the star.

### 5.5 Phone layout: lettering and numbers

- **One word per run.** Lettering shows once per run, on the run's first SS or direct impact. Later qualifying impacts in the same run only add their numbers.
- **A run** is one firing within a shot's events. The Double Shot item and sudden death put two runs, `DOUBLE_GAP_MS` apart, in one event list. Each run counts on its own for the word, the screen flash and the SS layer: a double shot is two shots. *(Builder's call.)*
  - Nothing in the events marks the boundary. The client infers it: a new run starts at a launched projectile (no `parent`) that begins after the previous run's last impact. The builder must verify this rule against how bouncing, rolling and drilling shots emit their projectile events, and pin it with a test on a double-shot event list.
- **No-go zone.** The lettering's box and every damage number's box must not overlap the **hit unit's visual box**, in screen space. That box is ±35 world units about the unit's x, from its feet to 127 above them: the character fit limits of body top 107, half-width 35, and decorations +20, from `client/src/art/characters/index.ts`. "Hit unit" means every unit that took damage from that impact, as reported by its damage events. They also stay out of the blast core (0.6r around the impact).
  - Order of preference: above the hit unit; then beside it, on the side with more room; then below it as a last resort. Everything stays inside the view with the existing `LETTER_GAP`.
  - Numbers keep their rise. A number whose start position would be inside the zone starts just above it.
  - With no hit unit (a miss with an SS), the zone is just the blast core.
- **Phone sizes.**

  | Item | Phone | Desktop |
  |---|---|---|
  | Lettering | 28 px (was 34) | 46 px, unchanged |
  | Damage number | 30 px | 38 px |
  | Big direct number | 38 px | 48 px |
  | Tag | 14 px | 18 px |

## 6. Testing and verification

- **Unit tests** (vitest) for:
  - each blast shape's extents staying within `ringRadius` across its life, and the SS layers starting and ending at the stated ages;
  - the glow sprite replacing the disc, drawn in the underlay pass and scaled by `flash`;
  - one screen flash and one word per shot;
  - strike focus;
  - SS push-in;
  - charge telegraph values at 0, 50, 75 and 100%;
  - per-vehicle muzzle dispatch;
  - the no-go placement: the word and number boxes never intersect the hit unit's zone, for desktop and phone sizes, at the screen edges and with no room above.
- **The FX lab** shows every family × slot blast, the muzzle bursts and the charge telegraph, for owner review.
- **Captures.** Re-run `e2e/fx-capture.ts` for desktop and phone and compare with `.superpowers/art-review/recheck/`.
- **Perf.** Re-run `e2e/fx-perf.ts`. Combat-feel JS time must stay within noise of today's (about 0.2% of the frame).
- **Gates.** The build, all unit tests and both e2e specs pass.
- **Art-director re-score** at the end, against impact 7 and feel 6. If a bar is missed, report it to the owner rather than extending scope.

## 7. Left to the builder

- **Exact lobe counts, jitter tables and secondary tones per shape**, within the table's palette and the honesty rule.
- **Exact phone layout search steps**, within the preference order.
- **The glow sprite's cache keying**, and sizes snapped to steps for cache warmth.
- **Whether a shape shares `cloud()` with a lobe-path callback** or has its own path builder.
- **Tuning any timing constant above by ±20%** if a capture shows it reads better. Note each change in the ledger.
