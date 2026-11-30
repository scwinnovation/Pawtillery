# Pawtillery: combat feel ("Phase 2.5")

Status: approved direction, 2026-11-29.
Source review: `.superpowers/art-review/report.md`. It is local and gitignored. Its evidence frames are in `.superpowers/art-review/frames/`.

## 1. Why

The owner's verdict on the current game: "the attack animation, cat design just doesn't seem attractive and impactful enough. The attacks also feel very boring."

An art-direction review agreed. The still art is competent, but motion and impact are close to absent. Its scores:

| Area | Score |
|---|---|
| Attack animation | 2/10 |
| Impact | 3/10 |
| Game feel | 3/10 |

The causes, confirmed in code:
- **Firing:** an 8-unit, 260 ms linear barrel slide (`client/src/battle/scene.ts:52`). There is no flash, smoke, anticipation, reaction or camera kick.
- **Explosions:** all 18 weapons draw the same orange puff, scaled by blast radius (`scene.ts` `play()` → `art.drawExplosion`). The `explosion` event does not even say which weapon made it (`shared/src/shot.ts:14`).
- **Scale and timing:** blasts are smaller than the cat they hit and go grey by about 320 ms. There is no hit-stop, flash, debris or scorch, and the shake is a gentle sine.
- **Special Shots (SS):** an SS looks like a bigger Shot 1.
- **Projectiles:** 2–7 px on phones, all with the same white trail.

The weapons already *behave* differently: bounce, roll, split, rain, drill and zap. The presentation flattens all of that into "dot → puff", and that is what makes attacks boring.

**Success:** a shot feels like an event. Each weapon family is recognisable with the sound off. An SS is a moment players build toward. Hits feel heavy on both desktop and phones, every player still sees the same shot at the same time, and phones keep a smooth frame rate.

## 2. Scope

**Goals.** The review's upgrades P1–P4, in art direction A, "Sticker Brawl": Saturday-morning cartoon cats firing junk-drawer artillery, where every hit is a comic panel. Bright, loud and bouncy.
1. **Impact package:** hit-stop, flash, bigger layered explosions, debris, trauma shake, persistent scorch, direct-hit reactions, comic lettering, and punchier audio.
2. **Per-family identity:** a distinct trail, impact and sound for each of the 6 weapon families, plus a signature payoff for each SS.
3. **Firing animation:** charge build-up, muzzle flash, smoke, elastic recoil, hull squash, camera kick, and focus and shout faces. An SS opens with a portrait cut-in.
4. **Projectile presence and camera:** projectiles drawn larger, slow-motion just before impact, and the camera holding on the explosion.
5. **A Screen shake setting:** Full, Reduced or Off.

**Non-goals** (later phases):
- The cat rebuild: a body-and-arms rig, 8 expressions and distinct coat silhouettes. That is the start of Phase 3, because the outfits need it.
- Terrain material textures, phone HUD trimming, and the SS-button glow (P6).
- Sprite or illustrated art. New weapons. Any balance change.

**Anti-goals.** Each of these makes the phase a failure even if the code "works":
- Players' screens drifting apart, or a client still animating when the next turn starts so that it visibly skips.
- Visuals that lie about gameplay. A bigger drawn projectile or blast must not suggest a bigger hitbox or damage area than the real one; section 4.3 has the exact rule.
- Phones dropping frames during busy shots (Popcorn Storm, Seed Rain, Giant Pea).
- Motion that makes people uncomfortable with no way to turn it down.
- Copying any Gunbound asset, mobile, SS effect, UI or sound. Gunbound is only a benchmark for qualities such as readability, spectacle and timing.

## 3. Constraints that shape the build

**Server timing**
- The server sends a shot as a timed event list with `durationMs` (the last event plus `SETTLE_TAIL_MS`, which is 600 today). The next turn starts at `now + durationMs`.
- Clients follow the server clock (`scene.onShot` starts the playback at `now − elapsed`). When the next turn begins they fast-forward whatever is still playing (`onTurn` → `fastForward`).
- So any on-screen time-bending (hit-stop, slow-motion) must stay small and must catch up before the shot's `durationMs`.

**Renderer and libraries**
- The renderer is Canvas 2D, drawn by hand in `client/src/art/*` and `client/src/battle/*`, with no image assets.
- Effects stay in Canvas 2D. A WebGL engine would mean a renderer rewrite, and a particle library isn't worth a dependency for about 300 lines.

**Performance on phones**
- `DPR_CAP` is 2.
- The scene already reuses objects every frame (`Playback` pools; name plates are cached).
- New effects must follow the same rule: no allocation per frame in the hot path.

**Tests**
- 788 unit tests (vitest) and 2 full-match Playwright specs (`e2e/match.spec.ts`, `e2e/ranked.spec.ts`), which wait on real shot timing.

## 4. Design

### 4.1 Shared and server changes (small)

1. **Weapon on explosions and strikes.** Both `{ type: 'explosion', x, y, radius }` and `{ type: 'strike', x, fromY, toY }` gain `weapon: WeaponId`. `shot.ts` and `zap()` in `shot-behaviors.ts` already have the weapon in hand.
   - Zap emits only `strike` events and never an `explosion`.
   - The client treats a `strike` as an impact for every purpose: hit-stop, trauma, flash, lettering and camera hold.
   - The client works out a direct hit from the `damage` events at the same `t` (`direct: true`). No extra field is needed.
   - The weapon's family and slot come from `VEHICLES[*].shots`. Each family maps to one vehicle, with its s1 / s2 / ss.
2. **Settle tail:** `SETTLE_TAIL_MS` goes from 600 to **900**, so every shot leaves room for the hit to land: hit-stop, catch-up and the camera hold. Every turn gets 0.3 s longer. The owner accepted this.
3. **SS intro:** when the slot is `ss`, the server moves every event in the shot later by `SS_INTRO_MS = 500` and adds it to `durationMs`.
   - Every client plays the cut-in in that gap, so all screens stay in step.
   - This lives where the shot is resolved in `shared/src/match.ts`, so the pure engine stays deterministic and testable.
   - The move doesn't depend on a client's settings. Players who choose reduced motion still get the delay; they just see a calmer cut-in.

4. **Split children name their parent.** A projectile event spawned by a split or a rain (Seed Rain's seeds, the popcorn sub-shells) carries `parent: number`, the id of the projectile it came from. Launched shots have none. It changes nothing in the simulation; the client uses it to draw a Seed Rain seed rather than guessing from the velocity.

Everything else is client-only.

### 4.2 The presentation clock (`client/src/battle/`, new)

The shot playback currently reads `ms = now − shot.start`. It will instead read a **presentation clock** that can briefly fall behind real time and always catches up.

**State**
- `lag = real − presentation`, which is never negative.

**Operations**
- `freeze(ms)`: presentation time stops for `ms`, so lag grows by `ms`.
- `slow(factor, untilT)`: presentation advances at `factor`, below 1, until the shot reaches time `untilT`.
- **Catch-up:** whenever lag > 0 and neither a freeze nor a slow is active, presentation advances at **1.25×** until lag reaches 0.

**Hard limits**
- Lag is never more than **350 ms**. A request that would exceed it is shortened.
- Once real time reaches `durationMs − 150`, presentation snaps to real time and stops bending.
- `fastForward` and late events (beyond `LATE_SOUND_MS`) never bend time.
- **The same on every client** (builder's call, recorded): the freezes and slow-motion are decided only from the shot's events, never from local settings. Every player therefore sees each impact at the same moment. The motion setting (4.9) changes only how things *look* (shake, flash, zoom and tint), never the timing.

**What it drives**
- Events fire on presentation time.
- Projectiles, unit tweens and effect animation all follow the presentation clock, so the world truly holds still during a hit-stop.
- Only the flash overlay, the shake and the cut-in run on real time.

The clock is a small pure class with injected time and its own unit tests.

### 4.3 Effects module (`client/src/art/fx/`, new)

**Particles**
- A pooled particle system with a cap of **300** live particles. When full, it drops the oldest.
- Each particle kind is drawn from a sprite pre-rendered once to a small offscreen canvas: puff, spark, chunk, fibre, droplet, tuft, ember and so on, with no per-particle path building.
- Additive (`lighter`) blending is used only while the frame time is under 20 ms. Otherwise it falls back to normal blending.

**Explosion layers**
- An explosion is a set of layers with a timeline. The base recipe starts from the review's P1.4 numbers:

| Time | Layer |
|---|---|
| 0–60 ms | Core grows to 0.9R (easeOutExpo) |
| 40–260 ms | Fire ring of 9–12 puffs, `#ffe066 → #ff9d2e → #e0661a`, overshooting to 1.15R (easeOutBack) |
| 0–200 ms | Shockwave from 0.6R to 2.0R, line width 6 → 0 |
| 260–900 ms | Smoke rising 0.6R |
| throughout | 8–12 sparks |

- The visual extends to 1.6R. A *damaging* footprint would be misleading, so the **fire core and ring stay within the real blast radius R**. Only the shockwave line, sparks, smoke and debris go beyond it.
- **Flash:**
  - On frame 0, a white disc of 1.1R with an ink ring.
  - On an SS or a direct hit, a full-screen warm flash (`#fff8e0`, alpha 0.35 → 0 over 120 ms).
  - Units inside the blast get a white tint for 2 frames.
- **Debris:** 10 chunks for S1, 14 for S2 and 20 for SS, in the map's terrain colours.
  - Ballistic, with gravity 1400 u/s², spin, one bounce, and a life of 0.9–1.2 s.
- **Scorch:** painted into the terrain layer's bitmap when the crater is applied, so it stays for the rest of the match.
  - A dark band from R−2 to R+12, plus 3–6 embers that glow for 1.5 s.
  - Scorch from shots before a reconnect is not rebuilt. It is cosmetic and that is accepted.
- **Comic lettering:**
  - Shown on SS impacts and direct hits.
  - A starburst word with 4-unit ink: it pops in over 120 ms (0.4 → 1.25 → 1.0), holds 300 ms, then fades.
  - Each family has its own original word list, for example "THWOMP!", "BOING!", "SPLAT!", "SIZZLE!", "POP!", "KER-SPROUT!" (the current list is `WORDS` in `client/src/art/fx/lettering.ts`).
  - A line of it sits above the damage number, never over it.

**Trails**
- Each projectile keeps a ring buffer of its last 0.35 s of positions. The trail is drawn from that history per family. It is not a shared streak.

**Projectile size**
- Projectiles are drawn **1.6×**, and SS projectiles **2×**.
- Outlines are 2 units thicker on phones.
- **The rule that keeps visuals honest** (builder's call, recorded):
  - Projectiles hit as a single point (`findContact` in `shot.ts`). So the solid, outlined body of any projectile is capped at a **12-unit radius**, after scaling.
  - That radius is the body's measured extent: the farthest point of its filled, outlined shapes from the shot point, measured from the art's path data (as the characters' sizes are). The produce shots are drawn from paths, not circles, so the cap can't be read off a circle radius. Leafy tufts and stroke-only stems, tendrils and tails are decoration and don't count; attached solid pieces (a calyx, a jar lid, orbiting kernels) do. Where a shot measures over 12 at 1×, it is drawn smaller than 1×; a minimum size is the owner's call.
  - The SS aura (up to 2.2× the body radius, pulsing at 8 Hz) is a translucent glow only: no outline, peak alpha ≤ 0.35. That way it never reads as part of the projectile.
  - Trails are always translucent.

### 4.4 Per-family recipes

The families follow the kitchen-and-garden re-theme (`docs/superpowers/specs/2026-11-30-veggie-retheme-design.md` §4.2). Only the names and the look changed; every effect below is tied to a weapon *behaviour* (explode, bounce, roll, rain, beam, split, drill), so the mechanics are the ones the cat-era table had.

| Family (vehicle) | Trail | Impact | SS payoff |
|---|---|---|---|
| Crate (`crate-tank`): Cabbage, Twin Sprouts, **Mega Melon** | Smoke puffs and sparks | Classic fire (base recipe) | Melon rind chunks burst out, then a second pulse 180 ms later, **inside the same radius R** (a re-flare of the core with a shock ring, not a new fire blast), leaves a seed-splat shock decal |
| Pod (`pod-launcher`): Bouncy Pea, Rolling Onion, **Giant Pea** | An unspooling vine thread that lasts 1.5 s | 3 staggered springy rings and vine curls | Vine threads link the bounce points, glow, then snap |
| Salad (`salad-slinger`): Carrot Dart, Pickle Jar, **Seed Rain** | Juice droplets | A juice-splash crown, bubbles and leaf shreds; the jar lid pops off | A cloud forms at the apex (where the packet bursts), with a 250 ms shadow on the ground before each seed lands |
| Chili (`chili-blaster`): Hot Chili, Double Chili, **Chili Beam** | An additive heat-glow line | A heat ring, crackle sparks and a scorch dot | A 400 ms targeting line on the column, then the chili beam. Its solid core is exactly the real damage column (2 × `halfWidth` = 24 units), with a translucent glow out to 48 units around it. A white flash and sparks follow where it meets the ground (no fire blast, since Chili Beam deals no splash damage), and the shaft glows molten for 2 s |
| Popcorn (`popcorn-mortar`): Popcorn, Mega Popcorn, **Popcorn Storm** | Drifting popped kernels | A buttery puff that releases kernels falling over 2.5 s | The sky dims 25%, and each sub-shell gets a "pop" sound with pitch variance |
| Root (`root-drill`): Radish Drill, Deep Root, **Groundbreaker** | Spiral sparks | A dirt geyser 2R high, rocks and ground cracks | Aftershocks at +250 ms and +550 ms (extra shake), and dust falls off terrain edges |

**Notes on the table**
- The bounce, roll and drill events already present (`bounce`, `terrain` column, `strike`) get family-coloured dust and sparks instead of the generic dust.
- Timings that come after the last server event (aftershocks, molten glow, falling kernels) run on real time after impact. Like any effect, they are cut cleanly if the next turn starts.
- Every look stays original (the re-theme's avoid list): no pea-shooting plant heads, no catapult for the Salad Slinger, and no borrowed lettering.

### 4.5 Firing animation

The shot can only be read after the release, so **charging is local** (my own unit) and **release is for everyone**.

**Charge** (own unit, from the existing charge state):
- The barrel vibrates at 1.5 rig units × power, at 27 Hz (not 30: 30 Hz is half a cycle per 60 fps frame, so at some phases the barrel barely moves).
- A muzzle glow grows to 10 units.
- The cat shows a focus face, with ears tilted back.
- A rising whine plays, quiet.

**Release** (all clients, on `match.shot`):
- A 5-point muzzle flash star: full size for 50 ms, then shrinking over 70 ms.
- A 22-unit shock ring and 3–5 smoke puffs.
- The barrel kicks 14 units in 40 ms, then returns with easeOutElastic over 320 ms.
- The hull squashes to 1.08 / 0.92 and recovers over 180 ms, and the unit slides back 3 units.
- The camera kicks 6 px.
- The cat shows a shout face for 250 ms.

**SS cut-in** (during the server's `SS_INTRO_MS`):
- The world dims to 60%.
- A banner with the shooter's portrait (the head shot `client/src/portrait.ts` shows in the menus, drawn by `drawCharacterPortrait` in `client/src/art/characters/index.ts`) and the SS name slides in: 220 px tall on desktop, 120 px on phones.
- The shooter's charge glow builds through it, and a rising sweep sound plays.
- It ends in a 2× muzzle flash at launch.

**Character faces.** `client/src/art/characters/face.ts` gains these expressions without any rig change:
- **focus:** narrowed eyes and brow strokes.
- **shout:** an open mouth and brows.
- **dizzy:** spiral eyes.

The pose input grows from `hurt: boolean` to an expression field.

### 4.6 Direct hits and damage feedback

**On a direct hit**
- The target squashes to 1.15 / 0.82 for 70 ms, then springs back elastically over 300 ms.
- It is knocked back 6 units over 200 ms. This is visual only; the server position is untouched, and the unit eases back.
- A dizzy face for 900 ms.

**Damage numbers**
- 38 px, popping 0.4 → 1.25 → 1.0 over 180 ms.
- A direct hit of 300 or more shows 48 px with a "DIRECT!" tag.

### 4.7 Shake, hit-stop and the camera

**Trauma shake**
- Replaces the current sine shake.
- Each impact adds trauma: 0.30 for S1, 0.45 for S2, 0.80 for SS, plus 0.25 on a direct hit. Trauma is capped at 1.
- Shake = trauma². The offset is 18 px × shake × smooth noise at 25 Hz, plus up to 1.2° of roll.
- Trauma decays by 1.5 per second.
- Scaled ×0.7 on phones.

**Hit-stop**
- `freeze` of 60 ms for S1, 80 ms for S2 and 140 ms for SS, plus 40 ms on a direct hit.
- Within one shot, a second impact closer than 150 ms after the previous one gets no new freeze (Popcorn Storm, Seed Rain).

**Slow-motion**
- When the lead projectile is within 140 units of an enemy unit, and the predicted impact is less than 250 ms of shot time away, the shot plays at 0.6×.
- Shot time does not include the freeze or slow-motion, so it is not affected by itself.
- At most once per shot.

**Camera**
- When firing: zoom out to 0.9× of the current zoom over 400 ms.
- On impact: hold on the explosion for 600 ms with a 1.08× push-in.
- The pan to the next cat starts only after that hold, or when the next turn starts if that comes first.

### 4.8 Audio (`client/src/audio/sfx.ts`)

Everything stays synthesised with WebAudio, with no audio files.
- The fire thump gets a 30 ms high-passed transient in front.
- The explosion becomes **six family variants**: boom, boing-thud, splash, sizzle-crack, popping whump and grind-rumble (crate, pod, salad, chili, popcorn and root).
- SS gets a 1.2 s low tail around 40 Hz and a brief 4 dB duck.
- A rising sweep for the cut-in.
- A quiet charge whine.

The existing voice cap (`MAX_VOICES`) and the mute toggle still apply.

### 4.9 Screen shake setting

**Options:** Full, Reduced and Off, stored in `localStorage` as `game.motion`. The default is Reduced when `prefers-reduced-motion: reduce` matches, and Full otherwise.

**Effect of each option:**
The setting changes only visuals, never timing. Hit-stop and slow-motion run the same for everyone (4.2), so screens stay in step.
- **Reduced:** shake ×0.25, no roll, screen flash alpha halved, no slow-motion zoom or tint, camera push-in kept.
- **Off:** no shake, no screen flash, no push-in, and no slow-motion zoom or tint. The cut-in banner fades in place instead of sliding.

**Where it lives:** a small control in the battle HUD next to the mute button, which cycles through the three options with a toast. A copy goes on whatever settings surface exists in the lobby, if one is cheap. That is the builder's call.

### 4.10 Previewing effects in the gallery (owner checkpoint)

`/art.html` gains an **FX lab**:
- Buttons to fire every weapon (S1, S2 and SS) at a target unit on flat terrain, and to trigger charge and release.
- Playback at 0.25×, 0.5× and 1×.
- The same code paths as the battle scene, with no copies.

**Checkpoint:** once the impact package (4.3, 4.6, 4.7) and the firing animation (4.5) work, and before the per-family recipes, the builder pauses. The owner is then shown:
- frame strips (the same format as `.superpowers/art-review/frames/strip-*.png`)
- a short screen recording of a Cannonball and a Mega Box on desktop and phone sizes.

The owner's reaction may change the numbers in this document. Those numbers are starting values, and they are not sacred.

## 5. What's left to the builder

- Module layout inside `client/src/art/fx/` and `client/src/battle/`. The current `Effect` union in `scene.ts` should become the fx module's API, not grow in place.
- Exact easing helpers, noise function, particle sprite set and word lists, within the specs above.
- Where the HUD control sits on phones.
- How the gallery FX lab shares code with the scene.

## 6. Testing and acceptance

**Unit tests**
- The presentation clock: freeze, slow, catch-up, the lag cap, the snap before `durationMs`, and no bending on fast-forward.
- Trauma shake maths and the motion setting.
- Particle pool cap and reuse.
- Family and slot lookup from a weapon.
- Direct-hit detection from the events.
- Shared:
  - The `explosion` event carries `weapon`.
  - SS shots are moved later by `SS_INTRO_MS`, and their `durationMs` grows to match.
  - `SETTLE_TAIL_MS` is 900.
  - Existing engine tests are updated to the new timings.

**E2E**
- Both specs (guest 1v1, ranked 1v1 with a restart) pass with the new timings.

**Performance** (a one-off measured check, not a permanent gate; builder's call, recorded)
- The FX lab gets a stress button that fires Popcorn Storm, Seed Rain and Giant Pea back to back.
- A script runs it under Playwright phone emulation with 4× CPU throttling and reports the frame times for the build before and after this phase.
- The target is an average under 16.7 ms and a 95th percentile under 25 ms.
- A miss is fixed with the fallbacks in 4.3 (blending off, fewer particles), or reported to the owner with the numbers.
- The repo has no CI, so no automated performance gate is added.

**Re-review**
- At the end, run the `game-art-director` agent again on the finished build. The bar:
  - Attack animation at least **6**.
  - Impact & explosions at least **7**.
  - Game feel at least **6**.
- Scores below the bar come back to the owner with the agent's reasons.

**Owner checkpoint:** as in section 4.10.
