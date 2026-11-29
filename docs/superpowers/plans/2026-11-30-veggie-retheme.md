# Vegetable Re-theme Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace every trace of cats with a vegetable world (characters, vehicles, weapons, ranks, words, sounds and internal names) without changing how anything plays.

**Architecture:** First come two purely mechanical renames, the plumbing and then the engine's word "cat" → "unit", each proven by the unchanged test suites. Then the ids and names change, using fixed mapping tables, with weapon numbers locked by a test. Then the new character art module and the switch of the look to `{ character }` with a fresh database schema. Finally the art re-skins (vehicles, projectiles, rank badges), the words and sounds, and the docs and verification.

**Tech Stack:** TypeScript monorepo (npm workspaces `shared`, `server`, `client`, plus `e2e`), Canvas 2D art in code, better-sqlite3, Socket.IO, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-30-veggie-retheme-design.md`. Section references such as "§4.2" point into it. The rename tables in §4.2 are binding: use them verbatim.

## Global Constraints

**Gameplay must not change**
- Every `WEAPONS` number, every `VEHICLES` number, every item number and every rank `min` stays identical. Only `id` and `name` change.
- The hitbox doesn't change: `UNIT_COLLISION_HEIGHT` = 105, and the ±30 width.
- Each character's main body tops out at about 107 world units above the feet and stays within about ±35 units horizontally. Thin decorations may go up to about +20 units higher.

**Original IP only.** Avoid these names and looks:
- Plants vs. Zombies: Peashooter, Repeater, Snow Pea, Split Pea, Threepeater, Gatling Pea, Cabbage-pult, Kernel-pult, Melon-pult, Winter Melon, Cob Cannon, Wall-nut, Tall-nut, Potato Mine, Jalapeno, Chomper, Squash, Torchwood, Kabloom.
- No red-cap, white-spot mushroom.
- No plug-in-face-parts potato.
- The Salad Slinger is not a catapult.

**Characters**
- The four characters: `avocado`, `tomato`, `corn` and `mushroom`. Their designs start from the sketches:
  - avocado, tomato and corn come from `client/src/veg-sketch-2.ts`;
  - the mushroom is the **golden** one in `client/src/veg-sketch-3.ts` (`MUSH_A`: cap `#e8a536`, shade `#bf7418`, caramel lip, pale-gold rim light).
- The sketch files are uncommitted and untracked. Read them, but never commit them. Task 10 deletes them.

**Style**
- `OUTLINE` ink (`#2a1a10`), 3-unit lines, cel shading, and big eyes with double highlights.
- Every character, vehicle and projectile must read at phone zoom, where a unit is about 65 CSS px tall.

**Names**
- **Neutral internal names:**
  - packages `@game/shared`, `@game/server`, `@game/client`; root package `game`;
  - environment variables `GAME_DEV_AUTH`, `GAME_E2E`, `GAME_SERVER_URL` (and any other `PAW_*` → `GAME_*`);
  - database file `game.db`;
  - localStorage prefix `game.`.
- **The visible name** comes from one constant, `GAME_NAME = 'Pawtillery'`, a placeholder until the owner chooses.

**No cat left.** At the end, a grep of `client/`, `shared/`, `server/` and `e2e/` for old ids, old display names, the `cat`/`Cat` entity name, `@paw/`, `PAW_`, `pawtillery`, `meow`, `coat`, `scarf`, `kitten`, `yarn`, `hairball`, `fishbone`, `catnip` or `claw` finds only:
- the old-database log line;
- the old-localStorage cleanup;
- `GAME_NAME`'s value.

**Process**
- Run the whole unit suite with `npx vitest run` and check its exit code. Run e2e with `npm run e2e`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A browser that still holds old-build storage** (`pawtillery.*` keys, or an old `{ coat, scarf }` profile): the app starts cleanly on the first-time screen, the old keys are removed, and nothing throws. Tested in Task 1 (cleanup) and Task 5 (old look shape).
2. **A data directory that still holds `pawtillery.db`:** the server starts on a fresh `game.db`, logs one line about the old file, and never opens, modifies or deletes it. Tested in Task 1.
3. **A stale old client tab** that reconnects after deploy and sends an old-shape look: the server answers with the existing look error and keeps running. Tested in Task 5.
4. **The character picker:**
   - Enter in the nickname field before a character is picked does not submit.
   - A stored character that is no longer valid means "no pre-selection", not a crash.
   - Tested in Task 5.
5. **The tallest decoration** (the corn's silk) never overlaps the name plate, and the unit isn't culled while visible. Tested in Task 4 (`UNIT_VISUAL_TOP` covers the tallest decoration).

---

### Task 1: Plumbing rename, the `GAME_NAME` constant, and old storage handling

**Files:**
- Modify:
  - `package.json`;
  - `shared/package.json`, `server/package.json`, `client/package.json`, and `e2e` package and tsconfig paths if present;
  - every `@paw/` import (`grep -rl "@paw/"`), tsconfig `paths`, `vitest.config.ts` aliases;
  - `client/vite.config.ts`;
  - `server/src/index.ts`, `server/src/app.ts`, `server/src/e2e.ts`;
  - `client/src/net.ts` (storage keys), `client/src/audio/sfx.ts` (`MUTED_KEY`), `client/src/battle/motion.ts` (`MOTION_KEY`);
  - every visible "Pawtillery" string: `client/index.html`, `client/art.html`, `client/fx-lab.html`, `client/src/screens/*.ts`, `client/src/app.ts`;
  - `e2e/*.ts`, `Dockerfile`, `README.md`.
- Create: `shared/src/brand.ts`, `client/src/legacy-storage.ts`.
- Test: `client/test/legacy-storage.test.ts`, `server/test/index.test.ts` (create it if absent).

**Interfaces:**
- Produces:
  ```ts
  // shared/src/brand.ts (exported from @game/shared)
  export const GAME_NAME = 'Pawtillery'; // placeholder until the owner picks a name
  // client/src/legacy-storage.ts
  export const LEGACY_PREFIX = 'pawtillery.';
  export function clearLegacyStorage(storage?: Storage): number; // removes every key starting with LEGACY_PREFIX; returns how many; never throws
  // server/src/index.ts
  export function legacyDbNotice(dataDir: string, exists?: (p: string) => boolean): string | null; // a one-line notice if `${dataDir}/pawtillery.db` exists, else null
  ```
- **Wiring:**
  - Call `clearLegacyStorage()` once at client startup, before anything reads storage (`client/src/main.ts`).
  - The server logs `legacyDbNotice(...)` at startup when it returns a string.
  - The database file is `${dataDir}/game.db`.
  - In HTML, the `<title>` is set to `GAME_NAME` (or ``${GAME_NAME} art kit`` and so on) from the page script. The visible logo text reads `GAME_NAME`.

- [ ] **Step 1: Write the failing tests:**
  - `clearLegacyStorage removes only pawtillery.* keys`: storage holds `pawtillery.token`, `pawtillery.profile` and `game.token`. Returns 2, and `game.token` remains.
  - `clearLegacyStorage never throws`: a storage whose `removeItem` throws → returns 0 and doesn't throw.
  - `legacyDbNotice reports an old database`: `exists` returns true for `/d/pawtillery.db` → the result contains `pawtillery.db` and "can be deleted". `exists` returns false → null.
  - `the server opens game.db`: with `optionsFromEnv({ DATA_DIR: '/d' })`, `dataFile` is `/d/game.db`.
- [ ] **Step 2:** Run `npx vitest run client/test/legacy-storage.test.ts server/test/index.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement and rename everything listed. `npm install` regenerates the lockfile for the new package names; commit the lockfile change.
- [ ] **Step 4:** Run `npx vitest run` (exit 0), `npx tsc --noEmit -p client`, the same for server and shared, `npm run build`, and `npm run e2e` (2 passed). Check that `grep -rn "@paw/\|PAW_" --include=*.ts --include=*.json --include=*.html . | grep -v node_modules` returns nothing outside `docs/`.
- [ ] **Step 5:** Commit: `chore: neutral internal names (@game/*, GAME_*, game.db); GAME_NAME constant; old storage cleanup`.

### Task 2: Rename the engine's "cat" to "unit", and zap → beam

**Files:**
- Modify: every file matching `grep -rlE "\bcats?\b|Cat[A-Z]|CAT_|catId|'cat'" shared/src server/src client/src shared/test server/test client/test e2e`.
- Rename: `shared/src/cat.ts` → `shared/src/unit.ts`, and its test likewise.
- Test: the existing suites, unchanged apart from identifiers.

**Interfaces:**
- Produces, as exact renames:
  - `CatState` → `UnitState`, `CatStats` → `UnitStats`;
  - `catHitbox` → `unitHitbox`, `catCollisionBox` → `unitCollisionBox`;
  - `CAT_WIDTH` → `UNIT_WIDTH`, `CAT_HEIGHT` → `UNIT_HEIGHT`, `CAT_COLLISION_HEIGHT` → `UNIT_COLLISION_HEIGHT`;
  - `catId` → `unitId` (every `ShotEvent` and every protocol message);
  - `cats` → `units` (`MatchState`, `ShotContext`, snapshots);
  - contact kind `'cat'` → `'unit'`;
  - `WeaponBehavior` kind `'zap'` → `'beam'`, and the `zap()` behaviour function → `beam()`.
- **Not renamed in this task:** the cat *art* (`client/src/art/cat.ts`, `drawCat*`, `CatLook`, `CatColors`). Tasks 4 and 5 replace those.

- [ ] **Step 1:** Do the rename mechanically, file by file. No logic changes.
- [ ] **Step 2:** Run `npx vitest run` (exit 0, same test count as before) and `tsc` for all three workspaces. Expected: PASS.
- [ ] **Step 3:** Run `npm run e2e`. Expected: 2 passed.
- [ ] **Step 4:** Check that `grep -rnE "\bcats?\b|Cat[A-Z][a-z]*State|CAT_|catId|'cat'|'zap'" shared server/src client/src e2e | grep -v node_modules` matches only the cat art's names (`CatLook`, `CatColors`, `drawCat*`, `art/cat.ts`).
- [ ] **Step 5:** Commit: `refactor: the engine's cat is a unit; zap behaviour is beam`.

### Task 3: New ids and names for vehicles, weapons, items and ranks

**Files:**
- Modify:
  - `shared/src/vehicles.ts`, `weapons.ts`, `items.ts`, `progression.ts`;
  - `client/src/art/vehicles/*.ts`: rename the files to the new ids; the art itself stays unchanged in this task;
  - `client/src/art/projectiles.ts` (keys);
  - `client/src/art/rank.ts` (tier keys);
  - `client/src/art/fx/lettering.ts` (`WORDS` keys; keep the current words for now);
  - `client/src/art/fx/families/*` (keys and file names);
  - `client/src/audio/sfx.ts` (`BOOM_FOR` keys, if present);
  - `client/src/items-ui.ts`, `client/src/art-gallery.ts`, `client/src/fx-lab.ts`;
  - `e2e/helpers.ts`;
  - every test referencing the old ids.
- Test: `shared/test/retheme-ids.test.ts` (create).

**Interfaces:**
- Produces the id and name tables of spec §4.2 (vehicles, weapons and items), verbatim. Ids are the kebab-case display names:
  - vehicles: `crate-tank`, `pod-launcher`, `salad-slinger`, `chili-blaster`, `popcorn-mortar`, `root-drill`;
  - weapons: `cabbage`, `twin-sprouts`, `mega-melon`, `bouncy-pea`, `rolling-onion`, `giant-pea`, `carrot-dart`, `pickle-jar`, `seed-rain`, `hot-chili`, `double-chili`, `chili-beam`, `popcorn`, `mega-popcorn`, `popcorn-storm`, `radish-drill`, `deep-root`, `groundbreaker`;
  - items: `herb-heal` and `power-spice` (the others are unchanged);
  - rank tiers: `seed`, `sprout`, `seedling`, `sapling`, `bloom`, `harvest`, `prize-pumpkin`, `golden-harvest`, with names as in §4.2.
- The rank tier art may keep its current drawings until Task 8. Only the keys change here.

- [ ] **Step 1: Write the failing test** (`retheme-ids.test.ts`):
  - `weapon numbers are unchanged`: map each old id to its new id, using a table copied from §4.2 into the test. For every pair, assert that the new `WEAPONS[new]` equals the old values with only `id` and `name` changed. Hard-code the old values: copy the current `WEAPONS` object into the test as `OLD`.
  - `vehicle numbers are unchanged`: the same approach for `VEHICLES`, minus `id`, `name` and `shots`, where `shots` maps through the weapon table.
  - `item numbers are unchanged`.
  - `rank thresholds are unchanged`: `RANK_TIERS.map(t => t.min)` equals `[0, 900, 1050, 1200, 1350, 1500, 1700, 1900]`.
  - `names match the spec`: assert every display name from §4.2.
  - `weaponInfo covers all 18 new ids`.
- [ ] **Step 2:** Run `npx vitest run shared/test/retheme-ids.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the renames everywhere listed.
- [ ] **Step 4:** Run `npx vitest run` (exit 0), the three `tsc` checks, `npm run build` and `npm run e2e` (2 passed). Check that a grep for each old vehicle, weapon, item and rank id finds nothing outside `retheme-ids.test.ts`'s `OLD` table and `docs/`.
- [ ] **Step 5:** Commit: `feat: kitchen-and-garden ids and names for vehicles, weapons, items and ranks`.

### Task 4: Character art module

**Files:**
- Create:
  - `client/src/art/characters/index.ts`, `face.ts`, `avocado.ts`, `tomato.ts`, `corn.ts`, `mushroom.ts`, `fit.ts`;
  - in `shared/src/look.ts`, add `CharacterId`, `CHARACTERS` and `CHARACTER_NAMES` (the `Look` switch is Task 5).
- Modify:
  - `client/src/art/vehicles/index.ts`: `UNIT_VISUAL_TOP`, and a rider-drawing entry point used by Task 5;
  - `client/src/art-gallery.ts`: a characters panel.
- Test: `client/test/characters.test.ts`.

**Interfaces:**
- Produces:
  ```ts
  // shared/src/look.ts (added; not yet used by Look)
  export type CharacterId = 'avocado' | 'tomato' | 'corn' | 'mushroom';
  export const CHARACTERS: readonly CharacterId[]; // ['avocado', 'tomato', 'corn', 'mushroom']
  export const CHARACTER_NAMES: Record<CharacterId, string>; // 'Avocado', 'Tomato', 'Corn', 'Mushroom'
  // client/src/art/characters/face.ts — eyes, brows, mouths for every Expression, lifted from art/cat.ts
  export interface FaceLayout { eyeL: Vec2; eyeR: Vec2; eyeRadius: number; mouth: Vec2; iris: string; blush?: string }
  export function drawFace(ctx: Ctx, layout: FaceLayout, face: Face): void;
  // client/src/art/characters/index.ts
  export interface CharacterArt {
    back(ctx: Ctx, t: number): void;      // behind the vehicle's back layer (e.g. corn husk leaves, mushroom stem shadow)
    body(ctx: Ctx, face: Face): void;     // the body and face, between the vehicle's back and front layers
    front(ctx: Ctx): void;                // the hands resting on the tub rim
    readonly bodyTop: number;             // world units above the feet, main body (≤ 107)
    readonly halfWidth: number;           // ≤ 35
    readonly decorationTop: number;       // ≤ bodyTop + 20
  }
  export const CHARACTER_ART: Record<CharacterId, CharacterArt>;
  export function drawCharacterPortrait(ctx: Ctx, id: CharacterId, size: number, expression?: Expression): void;
  // client/src/art/characters/fit.ts
  export interface FitSpec { hatAnchor: Vec2; hatScale: number; hatTilt: number; keepVisible: readonly Rect[]; topperOverHat: boolean }
  export const FIT: Record<CharacterId, FitSpec>;
  export function hatOutline(fit: FitSpec): readonly Vec2[]; // the reference beanie's outline placed by the fit
  ```
- **Faces:** `Face` and `Expression` come from the existing `client/src/art/cat.ts` and move into `face.ts`. `art/cat.ts` stays until Task 5 deletes it.
- **Visual top:** `UNIT_VISUAL_TOP` becomes the maximum over the vehicles and `max(decorationTop)` over the characters.

- [ ] **Step 1: Write the failing tests** (`characters.test.ts`):
  - `every character draws every expression without throwing`, on the mock canvas.
  - `characters fit the unchanged hitbox`: for every id, `bodyTop ≤ 107`, `halfWidth ≤ 35` and `decorationTop ≤ bodyTop + 20`.
  - `UNIT_VISUAL_TOP covers the tallest decoration`.
  - `hats never cover keep-visible zones`: for every id, `hatOutline(FIT[id])` intersects none of `FIT[id].keepVisible`. Use a polygon-vs-rect test.
  - `portraits draw for every character and expression`.
  - `CHARACTERS has four ids with names`.
- [ ] **Step 2:** Run `npx vitest run client/test/characters.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - Port the sketch designs into the art kit's style and helpers. Scale them so the hitbox limits hold; the corn shrinks the most.
  - Re-measure the fit values at the final size.
  - Add a gallery panel showing all four in every expression, wearing the reference beanie and shades, with the hitbox outlined under `?debug`, at desktop and phone scale.
- [ ] **Step 4:** Run `npx vitest run` (exit 0) and `tsc`. Screenshot `/art.html?t=1` with Playwright, on Vite at a free port. Save it to `.superpowers/combat-feel/retheme/task4-characters.png` and look at it: check every character reads at phone scale. Stop the server.
- [ ] **Step 5:** Commit: `feat(art): vegetable characters (avocado, tomato, corn, mushroom) with faces, portraits and hat fits`.

### Task 5: The look becomes a character, the schema starts fresh, and the picker

**Files:**
- Modify:
  - `shared/src/look.ts` (`Look`, `isValidLook`; remove `CatLook`, `COATS`, `SCARVES`);
  - `shared/src/protocol.ts`, `shared/src/validation.ts`;
  - `server/src/db/migrations.ts` (squash), `server/src/db/store.ts`, `server/src/players.ts`, `server/src/accounts.ts`;
  - `client/src/art/vehicles/index.ts` (`drawUnit` uses `CHARACTER_ART`);
  - `client/src/art/index.ts` (`drawPortrait`), `client/src/art/palette.ts` (remove `COAT_COLORS` and `SCARF_COLORS`), `client/src/cat-portrait.ts` → `client/src/portrait.ts`;
  - `client/src/look-picker.ts`, `client/src/screens/nickname.ts`, `signup.ts`, `profile.ts`, `lobby.ts`, `leaderboard.ts`, `client/src/net.ts`;
  - `client/src/battle/cut-in.ts` callers;
  - `e2e/helpers.ts`.
- Delete: `client/src/art/cat.ts`.
- Test: `shared/test/look.test.ts`, `server/test/store.test.ts`, `server/test/schema.test.ts` (create), `client/test/look-picker.test.ts` (create it, or extend an existing one), `client/test/identity.test.ts`.

**Interfaces:**
- Produces:
  - `export interface Look { character: CharacterId }`.
  - `isValidLook(x): x is Look`: true only for `{ character }` with a known id. Extra keys are rejected.
  - **Schema:** a single `migration 1` creates the final schema.
    - `accounts` has a `character TEXT NOT NULL` column and no `coat` or `scarf`.
    - Every other table and column is unchanged.
    - The `accounts_ladder` index is created in it.
    - `emptyStats().vehicles` has the new vehicle ids, each at 0.
  - `lookPicker(opts: { selected: CharacterId | null; onPick(id: CharacterId): void }): HTMLElement`. Four large portrait buttons, each with its name and `aria-pressed`. Keyboard and touch operable.
- **The first-time screens** (guest nickname, account signup):
  - The primary button is disabled, and `Pick your character` shows, until a character is picked.
  - Enter does not submit while nothing is picked.
  - A stored profile whose character is invalid, or in the old shape, gives `selected: null`.

- [ ] **Step 1: Write the failing tests:**
  - **`look.test.ts`:**
    - Accepts each of the four characters.
    - Rejects `{ coat: 'orange', scarf: 'red' }`.
    - Rejects `{ character: 'cat' }`.
    - Rejects `{ character: 'tomato', scarf: 'red' }`.
  - **`schema.test.ts`:**
    - A fresh database has `accounts.character` and no `coat` or `scarf`.
    - The `accounts_ladder` index exists.
    - `user_version` is 1.
    - Opening a database whose `user_version` is greater than 1 is refused, as today.
  - **`store.test.ts`:** create an account with `{ character: 'corn' }`, then read it back, change it, check the leaderboard rows carry `look.character`, and check that stats count rides under `crate-tank`.
  - **Server socket test:**
    - Sending `account.setLook` (or the existing look-change message) with `{ coat, scarf }` returns the look error.
    - The server keeps serving afterwards.
  - **`look-picker.test.ts`:**
    - Nothing is pressed when `selected` is null.
    - A click calls `onPick` and sets `aria-pressed`.
    - The nickname screen's Play button is disabled until a pick, and Enter in the name field doesn't submit before a pick.
    - A stored profile `{ look: { coat: 'orange', scarf: 'red' } }` gives no pre-selection and no throw.
  - **`art.test.ts`:** `drawUnit` draws each character in each vehicle.
- [ ] **Step 2:** Run those test files. Expected: FAIL.
- [ ] **Step 3:** Implement. Delete the cat art and every `COAT`/`SCARF` reference, and update e2e helpers to pick a character on the first-time screen.
- [ ] **Step 4:** Run `npx vitest run` (exit 0), the three `tsc` checks, `npm run build` and `npm run e2e` (2 passed). Check that a grep for `coat|scarf|CatLook|drawCat|COAT_COLORS` in `client/src`, `shared/src`, `server/src` and `e2e` finds nothing.
- [ ] **Step 5:** Commit: `feat: players pick a vegetable character; fresh schema; cat art removed`.

### Task 6: Vehicle re-skins

**Files:**
- Modify: `client/src/art/vehicles/{crate-tank,pod-launcher,salad-slinger,chili-blaster,popcorn-mortar,root-drill}.ts`, and `parts.ts` if shared parts change.
- Test: `client/test/art.test.ts`.

**Interfaces:**
- Unchanged: `drawUnit(ctx, vehicle, look, pose)`, every pose field, `PIVOT`, `BARREL_LEN`, the footprint, `barrelTip` and the hitbox.
- **Looks** (spec §4.4):

  | Vehicle | Look |
  |---|---|
  | Crate Tank | A **painted** (green) produce crate on treads with a stencilled leaf, not plain brown. |
  | Pod Launcher | A pea-pod-shaped launcher. |
  | Salad Slinger | A salad-bowl slingshot cart, NOT a catapult. |
  | Chili Blaster | A chili-red ray cannon. |
  | Popcorn Mortar | A popcorn-machine mortar. |
  | Root Drill | A garden-trowel drill rig. |

- [ ] **Step 1: Write the failing test:**
  - `vehicle geometry is unchanged`: for every vehicle and every angle in {min, mid, max}, `barrelTip` and the pivot equal the values recorded before this task. Record them into the test first, from HEAD.
  - `every vehicle draws with every character and pose without throwing`.
- [ ] **Step 2:** Run it. The geometry test passes before any art change, which proves it is recorded correctly. Then do the art.
- [ ] **Step 3:** Redraw the six vehicles. Screenshot the gallery's vehicle-by-character grid at desktop and phone scale to `.superpowers/combat-feel/retheme/task6-vehicles.png`, look at it, and iterate until every vehicle reads clearly and the golden mushroom separates from the Crate Tank.
- [ ] **Step 4:** Run `npx vitest run` (exit 0) and `tsc`.
- [ ] **Step 5:** Commit: `feat(art): kitchen-and-garden vehicles`.

### Task 7: Projectile re-skins

**Files:**
- Modify: `client/src/art/projectiles.ts`.
- Test: `client/test/art.test.ts`.

**Interfaces:**
- Unchanged: the `drawProjectile` signature and each weapon's drawn radius (`SHOTS[weapon].r`, or the current equivalent).
- **Looks:**

  | Weapon | Drawn as |
  |---|---|
  | Cabbage | a round cabbage |
  | Twin Sprouts | two small sprouts |
  | Mega Melon | a big striped melon |
  | Bouncy Pea | a pea with a shine |
  | Rolling Onion | a red onion |
  | Giant Pea | a big pea |
  | Carrot Dart | a slim carrot, point first |
  | Pickle Jar | a lidded jar |
  | Seed Rain | a seed packet that bursts; its children are seeds |
  | Hot Chili and Double Chili | red chilis |
  | Chili Beam | a glowing chili orb (the beam itself is Task 13 of combat-feel) |
  | Popcorn, Mega Popcorn, Popcorn Storm | kernels and popped puffs, bigger as the shot grows |
  | Radish Drill and Deep Root | a radish and a long root, spinning |
  | Groundbreaker | a heavy gnarled root ball |

- [ ] **Step 1: Write the failing test:**
  - `projectile radii are unchanged`: record every weapon's radius from HEAD into the test.
  - `every projectile draws without throwing`.
- [ ] **Step 2:** Run it; it should pass at HEAD as a guard. Then do the art.
- [ ] **Step 3:** Redraw all 18. Screenshot the gallery's projectile panel at 2× to `.superpowers/combat-feel/retheme/task7-projectiles.png`, look at it, and iterate.
- [ ] **Step 4:** Run `npx vitest run` (exit 0) and `tsc`.
- [ ] **Step 5:** Commit: `feat(art): produce projectiles`.

### Task 8: Garden rank badges

**Files:**
- Modify: `client/src/art/rank.ts`.
- Test: `client/test/rank-art.test.ts`.

**Interfaces:**
- Unchanged: `drawRankBadge`, `rankBadgeCanvas`, `rankBadgeLabel`, `rankBadgeTitle`, and the small-size detail drop below 28 px.
- **Look:** the tiers climb in size, richness and metal:

  | Tier | Badge |
  |---|---|
  | Seed | a seed in a little paper tag |
  | Sprout | a two-leaf sprout |
  | Seedling | a seedling in a pot |
  | Sapling | a young tree |
  | Bloom | a flower crest |
  | Harvest | a wheat-sheaf crest |
  | Prize Pumpkin | a pumpkin with a ribbon |
  | Golden Harvest | a gold cornucopia crest |

  The unranked "?" tag stays.
- [ ] **Step 1:** Update the tests: every tier draws at sizes 16, 28 and 64, and no paw or cat path names remain in `rank.ts`. That check is a grep test on the source text.
- [ ] **Step 2:** Run them. Expected: FAIL on the grep.
- [ ] **Step 3:** Redraw. Screenshot the gallery's rank panels to `.superpowers/combat-feel/retheme/task8-ranks.png` and look at them at 16 px and 64 px.
- [ ] **Step 4:** Run `npx vitest run` (exit 0).
- [ ] **Step 5:** Commit: `feat(art): garden rank badges`.

### Task 9: Words, sounds and text

**Files:**
- Modify:
  - `client/src/art/fx/lettering.ts` (`WORDS`);
  - `client/src/audio/sfx.ts` (`meow` → `squish`, a synthesised squish-pop);
  - `client/src/battle/scene.ts` (the death sound name);
  - `client/src/items-ui.ts` and any help or tooltip copy;
  - the controls help text in the HUD;
  - `README.md` (theme, controls, names, data notes for `game.db`).
- Test: `client/test/sfx.test.ts`, `client/test/fx-blast.test.ts` (or wherever `WORDS` is tested).

**Interfaces:**
- **Words:** `WORDS: Record<VehicleId, readonly string[]>`. Use original garden and kitchen words, 2–4 per vehicle, for example:

  | Vehicle | Words |
  |---|---|
  | Crate Tank | "THWOMP!", "KA-CRATE!" |
  | Pod Launcher | "BOING!", "POP-POP!" |
  | Salad Slinger | "SPLAT!", "TOSS!" |
  | Chili Blaster | "SIZZLE!", "HOT HOT!" |
  | Popcorn Mortar | "POP!", "KER-POP!" |
  | Root Drill | "CRUNCH!", "KER-SPROUT!" |

  Avoid "Kabloom".
- **Sound:** the `Sfx` name `'meow'` is replaced by `'squish'`.

- [ ] **Step 1: Write the failing tests:**
  - `WORDS has 2–4 words for every vehicle, all uppercase, none from the old cat list` (KRAK!, FWUMP!, SPLOOSH!, ZZAP!, HORK!, GRRIND!, and the rest of today's list).
  - `squish plays and stops`.
  - `no sound is named meow`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement and update the text.
- [ ] **Step 4:** Run `npx vitest run` (exit 0).
- [ ] **Step 5:** Commit: `feat: garden words, squish sound and copy`.

### Task 10: Combat-feel docs, cleanup and verification

**Files:**
- Modify:
  - `docs/superpowers/specs/2026-11-29-pawtillery-combat-feel-design.md` (§4.4 families) and `docs/superpowers/plans/2026-11-29-pawtillery-combat-feel.md` (Tasks 11–14 family names and file names). Use the new families:

    | Old family | New family | Effect, carried over |
    |---|---|---|
    | yarn | pod | vine threads |
    | fish | salad | juice splash |
    | laser | chili | chili beam |
    | hairball | popcorn | kernels |
    | drill | root | dirt geyser |
    | box | crate | as before |

    Keep the mechanics-based effect specs.
  - `.claude/agents/game-art-director.md`: describe the new world.
- Delete: the untracked sketch files `client/veg-sketch*.html` and `client/src/veg-sketch*.ts`.

- [ ] **Step 1:** Update the docs and the agent file.
- [ ] **Step 2:** Run the acceptance grep from the Global Constraints over `client shared server e2e` (excluding `node_modules`). Expected: matches only the three allowed exceptions.
- [ ] **Step 3:** Run `npx vitest run` (exit 0), the three `tsc` checks, `npm run build` and `npm run e2e` (2 passed).
- [ ] **Step 4:** Screenshot the gallery (characters, vehicles, projectiles, ranks) and one real match on desktop and phone (use the FX lab or e2e) to `.superpowers/combat-feel/retheme/final-*.png` for the owner.
- [ ] **Step 5:** Commit: `docs: combat-feel families follow the garden theme; art-director brief updated`.
- [ ] **Step 6 (controller):** Run the `game-art-director` agent on the finished art, focused on appeal, phone readability and originality (the Global Constraints avoid list). Bring the results to the owner.
