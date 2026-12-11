# Vegetable re-theme: design

Status: approved direction, 2026-11-30. It runs on branch `combat-feel`, after combat-feel Task 10 and before its Tasks 11–15.
Evidence: throwaway sketches at `client/veg-sketch*.html` (uncommitted), with screenshots in `.superpowers/combat-feel/veg-sketch*/`.

## 1. Why

The owner felt cats "only cater to people who like cats". Characters will become the base for a future outfit shop, so they should be neutral and broadly appealing.

Players will pick one of several **vegetable characters**. This is a cosmetic choice only: the vehicle still decides the weapons. A neutral, round-ish body is a good canvas for outfits; this is the same reasoning behind the neutral characters in successful cosmetic-driven games.

The sketches confirmed that the vegetables are as cute and expressive as the cat. The game's existing focus, shout and dizzy faces carry over unchanged, and one shared outfit can fit every shape through a small per-character "fit".

**Success:** a new player sees a bright vegetable world with no cat left in it: characters, vehicles, weapons, ranks, words and sounds. Everything plays exactly as before. Accounts start fresh; the owner is the only player.

## 2. Scope

**Goals**
1. **Four launch characters:** avocado (lead mascot), tomato, corn and mushroom.
   - The mushroom is a **golden chanterelle**: a trumpet or funnel cap with a wavy, upturned rim and forked false gills running down a tapering stem, with no spots and no dome. It uses the same warm gold (`#e8a536` / `#bf7418`). The owner chose this redesign on 2026-12-02, after the art-director flagged the earlier spotted dome as too close to Nintendo's Super Mushroom; the spotted golden cap from sketch round 3 is superseded.
   - Each character supports every expression (idle, focus, shout, hurt, dizzy, blink) and a portrait, and has a fit spec for future outfits (§4.3).
2. **Kitchen-and-garden arsenal:** every vehicle, weapon and item gets a new name, id and art. **Mechanics and numbers stay identical.**
3. **Garden ranks:** new tier names, ids and badge art. The rating thresholds are unchanged.
4. **Words and sounds:** lettering per weapon family, a death sound in place of the meow, and in-game text.
5. **A full internal rename** (approach B): ids, types, art modules and tests. Stored data is not converted; it is wiped (§4.6). The owner is the only player and will recreate their accounts.
   - **The invisible plumbing is renamed too** (owner: "wipe the internal names"). It gets neutral names that never need to change again, whatever the final game name turns out to be:
     - package scope `@paw/*` → `@game/*`, and the root package name → `game`;
     - environment variables `PAW_*` → `GAME_*` (`GAME_DEV_AUTH`, `GAME_E2E`, `GAME_SERVER_URL`);
     - the database file `pawtillery.db` → `game.db`;
     - localStorage keys `pawtillery.*` → `game.*`.

     The GitHub repository's name is the owner's to change and is out of scope.
   - This includes the engine's word for a unit. **"cat" becomes "unit"** everywhere in code and on the wire (builder check; my call, following the owner's choice of approach B: "the code matches the game"). For example: `CatState` → `UnitState`, `catId` → `unitId` on every event and message, `cats` → `units`, `shared/src/cat.ts` → `unit.ts`, and contact kind `'cat'` → `'unit'`.
   - The `WeaponBehavior` kind `'zap'` becomes `'beam'`.
   - This is a purely mechanical rename, done as its own first step before any art. The full unit suite and both e2e specs pass unchanged afterwards, apart from the renamed identifiers. Client and server deploy together, so the protocol needs no compatibility layer.
6. **The game name in one place:** a single `GAME_NAME` constant, so the owner's eventual name is a one-line change.

**Non-goals**
- Choosing the final game name. The owner is still deciding, so "Pawtillery" stays as the placeholder value of `GAME_NAME`.
- The outfit shop itself (Phase 3). This work only stores the fit specs it will need.
- More characters. The pumpkin is the next candidate, later.
- Balance changes.
- Map changes. The three maps (Sunny Isles, Kitchen Counter, Garden Fence) already fit the theme.
- Converting existing data. There are no other players, so a database and browser storage written by the old build are simply discarded (§4.6).

**Anti-goals**
- **Data from the new build corrupted:** accounts created after the switch must keep rating, gold, stats and history exactly as before. The old build's data is intentionally discarded.
- **Resemblance to existing IP:** nothing may look or sound like existing IP.
  - **Plants vs. Zombies** (EA/PopCap): don't use or echo these names: Peashooter, Repeater, Snow Pea, Split Pea, Threepeater, Gatling Pea, Cabbage-pult, Kernel-pult, Melon-pult, Winter Melon, Cob Cannon, Wall-nut, Tall-nut, Potato Mine, Jalapeno, Chomper, Squash, Torchwood, Kabloom. Our characters ride vehicles; they are not turrets planted in lanes.
  - **No red-cap white-spot mushroom** (Nintendo's Super Mushroom).
  - **No plug-in-face-parts potato** (Hasbro's Mr. Potato Head).
- **Leftover cat references** in anything a player can see.
- **A change to how any shot behaves.**

## 3. Approaches considered

- **A. Re-skin only.** New names and art, but internal ids keep the cat words. Fastest, but the code would permanently say "orange coat" for a tomato, and the outfit shop would build on that.
- **B. Full rename (chosen by the owner).** New ids everywhere. The owner then chose to start the data fresh instead of converting it (§4.6). The game hasn't launched, so this is the cheapest the rename will ever be.
- **C. Rename only the characters.** A new `character` field, but vehicles, weapons and ranks keep cat ids. This mixes vocabularies.

## 4. Design

### 4.1 The look

`CatLook { coat, scarf }` becomes `Look { character: CharacterId }`.

```ts
export type CharacterId = 'avocado' | 'tomato' | 'corn' | 'mushroom';
export const CHARACTERS: readonly CharacterId[] = ['avocado', 'tomato', 'corn', 'mushroom'];
```

**The scarf is dropped.** Vegetables have no necks, and outfits will provide the personal touch later.

**Players choose their character** (owner's decision):
- The first-time screen (nickname for guests, signup for accounts) shows the four characters as large portraits with their names. **Nothing is pre-selected.** The Play / Create button stays disabled, with the hint "Pick your character", until one is chosen.
- A returning player's saved choice is pre-selected.
- The character can be changed later wherever the look can be changed today: lobby and profile, but not during a match.

**Validation:**
- `isValidLook` accepts only the new shape.
- The server answers anything else with the existing look error.

### 4.2 Names and ids

The internal id is the kebab-case form of the display name, for example `crate-tank` and `twin-sprouts`. Every `WEAPONS` number stays the same; only `id` and `name` change.

| Old vehicle → new | S1 | S2 | SS |
|---|---|---|---|
| Box Tank → **Crate Tank** | Cannonball → **Cabbage** | Twin Balls → **Twin Sprouts** | Mega Box → **Mega Melon** |
| Yarn Launcher → **Pod Launcher** | Yarn Ball → **Bouncy Pea** | Tangle Roll → **Rolling Onion** | Giant Yarn → **Giant Pea** |
| Fishbone Catapult → **Salad Slinger** | Fishbone → **Carrot Dart** | Tuna Can → **Pickle Jar** | Fish Rain → **Seed Rain** |
| Laser Pointer → **Chili Blaster** | Red Dot → **Hot Chili** | Double Dot → **Double Chili** | Zap → **Chili Beam** |
| Hairball Mortar → **Popcorn Mortar** | Hairball → **Popcorn** | Mega Hairball → **Mega Popcorn** | Hairball Storm → **Popcorn Storm** |
| Scratch Drill → **Root Drill** | Drill Bit → **Radish Drill** | Deep Drill → **Deep Root** | Quake → **Groundbreaker** |

**Items:**
- Catnip Heal → **Herb Heal** (`herb-heal`).
- Power Claw → **Power Spice** (`power-spice`).
- Double Shot, Teleport and Team Heal are unchanged.

**Ranks:** the ids follow the names, and the `min` ratings are unchanged.

| Old tier | New tier | Minimum rating |
|---|---|---|
| Kitten | **Seed** | 0 |
| Alley Cat | **Sprout** | 900 |
| House Cat | **Seedling** | 1050 |
| Tomcat | **Sapling** | 1200 |
| Prowler | **Bloom** | 1350 |
| Night Hunter | **Harvest** | 1500 |
| Big Cat | **Prize Pumpkin** | 1700 |
| Lion Heart | **Golden Harvest** | 1900 |

**Data:** ranks are computed from the rating and never stored, so they need no data change.

**Naming:** the display names above are the builder's starting set. The owner may rename any of them later; that is a one-line data change.

### 4.3 Characters (art)

The cat in `client/src/art/cat.ts` is replaced by a character module.

**Layout:**
- `art/characters/{avocado,tomato,corn,mushroom}.ts` hold the body, the face placement and the signature parts.
- A shared `art/characters/face.ts` holds the eyes, brows and mouths for every expression. It is lifted from today's cat faces and shared by all four characters, so the expression set is identical.
- A character module provides `back`, `body` and `front` layers that `drawUnit` composes with the vehicle, just as the cat's back, head and paws are composed today.

**Look:** use the sketch's designs as the starting point (`client/src/veg-sketch-2.ts`, with the mushroom from round 3). Style: the `OUTLINE` ink, 3-unit lines, cel shading, and big eyes with double highlights.

**Size: the hitbox is unchanged** (owner's decision). `CAT_COLLISION_HEIGHT` (105, renamed `UNIT_COLLISION_HEIGHT`) and the ±30 width stay exactly as they are.
- Each character's main body tops out at about the cat head's height (about 107 world units above the feet) and stays within about ±35 units horizontally.
- Only thin decorations may extend beyond that: the corn's silk and husk tips, the tomato's leaves, and the mushroom cap's rim lip, up to about +20 units.
- That makes the characters about 10–15% smaller than in the sketches, most of all the corn. The sketch-measured fit specs are re-measured at the final size.
- Phone readability is re-checked at that size; this is part of the visual check in §6.
- Name plates and `UNIT_VISUAL_TOP` account for the tallest decoration.

**Fit spec** (stored now; the Phase 3 shop will use it):

```ts
interface FitSpec { hatAnchor: Vec2; hatScale: number; hatTilt: number; keepVisible: Rect[]; topper?: 'redraw-over-hat' }
```

- The values come from the sketch's measured fits.
- A unit test checks that a reference hat, placed by each fit, never overlaps that character's keep-visible zones. This is the sketch's "fit ok" check, made permanent.

**Portraits:** `drawPortrait(ctx, look, size, expression?)` draws the character's head and upper body. It is used by the menus, the profile and leaderboard, and the Special Shot cut-in.

**Phone size:** every character must read at a unit height of about 65 px (the phone zoom) on all three maps. The sketch shows they do.

### 4.4 Vehicles and projectiles (art)

**Vehicles:** each vehicle is re-skinned in its new theme. The footprint, the barrel pivot and length, and every geometry constant stay the same, so hitboxes and aiming are untouched.

| Vehicle | Look |
|---|---|
| Crate Tank | A **painted** produce crate on treads (for example, a green-painted wooden crate with a stencilled leaf). It must not be plain brown, so the golden mushroom's cap doesn't sit on brown-on-brown at phone size (builder check; my call). Today's Box Tank is cardboard. |
| Pod Launcher | A pea-pod-shaped launcher. |
| Salad Slinger | A salad-bowl slingshot cart. It must not be a catapult, because PvZ's catapult plants are close. |
| Chili Blaster | A chili-red ray cannon. |
| Popcorn Mortar | A popcorn-machine mortar. |
| Root Drill | A garden-trowel drill rig. |

**Projectiles:** all 18 are redrawn as their new produce. The sizes stay the same as today; combat-feel Task 11 applies its scale and caps later.

### 4.5 Words, sounds and text

- **Lettering:** `WORDS` is keyed by the new vehicle ids, with garden and kitchen words such as "SPLAT!", "CRUNCH!", "POP!", "SIZZLE!", "THWOMP!" and "KER-SPROUT!". All are original.
- **Death sound:** "meow" is replaced by a synthesised squish-pop.
- **`GAME_NAME`:** every visible "Pawtillery" reads `GAME_NAME` from one shared constant. That covers the logo, the page `<title>` and in-game strings.
- **Item and help texts and the README** are updated.

### 4.6 Data: start fresh (owner's decision; no conversion)

**The schema:**
- The migration list is squashed into a single new **migration 1** that creates the final schema directly.
- `accounts` gets a `character` column and no `coat` or `scarf`.
- The ladder index is included.
- `stats.vehicles` uses the new vehicle ids, and so does `match_history.vehicle`.
- The append-only rule applies again from this new baseline.

**Old databases:**
- A database file from the old build is `pawtillery.db` in the same data directory, and it is never opened: the new file is `game.db`.
- At startup, if `pawtillery.db` exists, the server logs one line saying it is from an old build and can be deleted. It does not delete it.

**Old browser storage:**
- `pawtillery.*` localStorage keys are ignored, because the new keys are `game.*`.
- The client removes the old keys once at startup.

**Tests:**
- The old migration tests are replaced by a schema test, which checks a fresh database has the expected tables, columns and index.
- The store tests run against the new schema.

**Docs:** the README's backup and data notes are updated for the new filename.

### 4.7 Effect on the combat-feel work

**What's already done:** combat-feel Tasks 1–10 are built and reviewed, and they reference vehicle and weapon ids, for example `WORDS`, `FAMILY_FX` keys and tests. This re-theme renames those references.

**What's still to come:** the combat-feel spec (§4.4) and plan (Tasks 11–14) describe families as yarn, fish, laser, hairball and drill. Once this work lands, they are updated to the new families. The mechanics-based effect ideas carry over directly:
- bounce threads become pea-pod vines;
- the splash crown becomes a juice splash;
- fur tufts become popcorn kernels;
- the laser beam becomes the chili beam;
- the dirt geyser stays.

The owner's pending checkpoint feedback on the impact look (flash size, fireball duration, phone lettering placement, debris size) is still open. It is separate from this re-theme.

## 5. Left to the builder

- **Art:** the exact shapes and colours of the vehicles and projectiles, within the themes above and the anti-goals.
- **Words:** the lettering list for each family.
- **Fit values:** the exact numbers, measured as the sketch did.
- **Sketch files:** whether to delete the throwaway `client/veg-sketch*.html` and `.ts` files once their designs have moved into the art kit. They are never committed.

## 6. Testing and acceptance

**Unit tests**
- The look: validation, and that the first-time screen can't continue until a character is picked.
- The fit-spec non-overlap check for each character.
- Every character, expression and vehicle draws without throwing.
- The new ids are consistent: `weaponInfo` covers all 18, and `WORDS` and `FAMILY_FX` cover all 6 vehicles.
- The schema test from §4.6.

**Ids are fully replaced:** a grep for every old id, display name, `cat`/`Cat` entity name, `@paw/`, `PAW_` and `pawtillery` in `client/`, `shared/`, `server/` and `e2e/` (code and tests) finds nothing. The only exceptions are:
- the old-database log line and the old-localStorage cleanup;
- `GAME_NAME`'s placeholder value;
- the docs.

**E2E:** both specs pass. Their helpers reference vehicle and character names, so update those.

**Visual check:** the gallery (`/art.html`) shows the four characters in every vehicle and expression, the new projectiles and the new rank badges. Screenshots at desktop and phone size go to the owner.

**Re-review:** the `game-art-director` agent reviews the new character and vehicle art against the owner's goals (appeal, phone readability, originality). It looks especially for any resemblance to the IP on the §2 anti-goal list.
