# Vegetable re-theme: design

Status: approved direction, 2026-11-30. It runs on branch `combat-feel`, after combat-feel Task 10 and before its Tasks 11–15.
Evidence: throwaway sketches at `client/veg-sketch*.html` (uncommitted), with screenshots in `.superpowers/combat-feel/veg-sketch*/`.

## 1. Why

The owner felt cats "only cater to people who like cats". Characters will become the base for a future outfit shop, so they should be neutral and broadly appealing.

Players will pick one of several **vegetable characters**. This is a cosmetic choice only: the vehicle still decides the weapons. A neutral, round-ish body is a good canvas for outfits; this is the same reasoning behind the neutral characters in successful cosmetic-driven games.

The sketches confirmed that the vegetables are as cute and expressive as the cat. The game's existing focus, shout and dizzy faces carry over unchanged, and one shared outfit can fit every shape through a small per-character "fit".

**Success:** a new player sees a bright vegetable world with no cat left in it: characters, vehicles, weapons, ranks, words and sounds. Everything plays exactly as before, and every existing account and stat survives the change.

## 2. Scope

**Goals**
1. **Four launch characters:** avocado (lead mascot), tomato, corn and mushroom.
   - The mushroom has a **golden cap with cream spots**, chosen by the owner in sketch round 3: cap `#e8a536`, shade `#bf7418`, a dark caramel lip, a pale-gold rim light, and light gills with darker gill lines (`client/src/veg-sketch-3.ts`).
   - Each character supports every expression (idle, focus, shout, hurt, dizzy, blink) and a portrait, and has a fit spec for future outfits (§4.3).
2. **Kitchen-and-garden arsenal:** every vehicle, weapon and item gets a new name, id and art. **Mechanics and numbers stay identical.**
3. **Garden ranks:** new tier names, ids and badge art. The rating thresholds are unchanged.
4. **Words and sounds:** lettering per weapon family, a death sound in place of the meow, and in-game text.
5. **A full internal rename** (approach B): ids, types, art modules and tests. One database migration converts stored accounts, stats and match history.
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
- Renaming invisible plumbing: the `@paw/*` package names, the `PAW_*` environment variables, the `pawtillery.db` filename and the `pawtillery.*` localStorage keys. Renaming these would break deployments and log out every guest, and players never see them.

**Anti-goals**
- **Lost data:** any account, rating, gold, stat or history row lost or garbled by the migration.
- **Resemblance to existing IP:** nothing may look or sound like existing IP.
  - **Plants vs. Zombies** (EA/PopCap): don't use or echo these names: Peashooter, Repeater, Snow Pea, Split Pea, Threepeater, Gatling Pea, Cabbage-pult, Kernel-pult, Melon-pult, Winter Melon, Cob Cannon, Wall-nut, Tall-nut, Potato Mine, Jalapeno, Chomper, Squash, Torchwood, Kabloom. Our characters ride vehicles; they are not turrets planted in lanes.
  - **No red-cap white-spot mushroom** (Nintendo's Super Mushroom).
  - **No plug-in-face-parts potato** (Hasbro's Mr. Potato Head).
- **Leftover cat references** in anything a player can see.
- **A change to how any shot behaves.**

## 3. Approaches considered

- **A. Re-skin only.** New names and art, but internal ids keep the cat words. Fastest, but the code would permanently say "orange coat" for a tomato, and the outfit shop would build on that.
- **B. Full rename (chosen by the owner).** New ids everywhere, plus one migration for stored data. The game hasn't launched, so this is the cheapest the rename will ever be.
- **C. Rename only the characters.** A new `character` field, but vehicles, weapons and ranks keep cat ids. This mixes vocabularies.

## 4. Design

### 4.1 The look

`CatLook { coat, scarf }` becomes `Look { character: CharacterId }`.

```ts
export type CharacterId = 'avocado' | 'tomato' | 'corn' | 'mushroom';
export const CHARACTERS: readonly CharacterId[] = ['avocado', 'tomato', 'corn', 'mushroom'];
```

**The scarf is dropped.** Vegetables have no necks, and outfits will provide the personal touch later.

**Defaults:**
- A new player's default character is random. Today every guest starts as the same orange cat, so look collisions in matches are common.
- The look picker on the nickname, signup and profile screens shows the four characters as large portraits, with names.

**Converting saved looks:**

| Coat | Becomes |
|---|---|
| orange | tomato |
| tuxedo | avocado |
| cream | corn |
| grey | mushroom |

- `isValidLook` accepts only the new shape.
- The server answers an old-shape look from a stale client with the existing look error.
- The client converts a stored guest profile in the old shape on load, using the same table.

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

**Data:** ranks are computed from the rating and never stored, so they need no migration.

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

### 4.6 Migration (database migration 3, in the existing append-only system)

1. **Accounts:**
   - Add `character TEXT NOT NULL DEFAULT 'avocado'`.
   - Fill it from `coat` using the §4.1 table.
   - Drop `coat` and `scarf`. That needs a table rebuild, using the existing migration pattern with FKs off and then `foreign_key_check`.
2. **`accounts.stats`** is JSON: rename the keys in `vehicles` by the vehicle map, and add any missing keys at 0.
3. **`match_history.vehicle`:** map each value by the vehicle map.
4. **One transaction:** the whole migration commits together or not at all.
5. **Test:** seed a database at migration 2 with every coat, every vehicle and history rows, then migrate. Every row must map correctly, ratings, gold and counts must be unchanged, and nothing may be lost.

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
- **Defaults:** how the random default character is chosen and stored. It should be stable for a guest across reloads.
- **Fit values:** the exact numbers, measured as the sketch did.
- **Sketch files:** whether to delete the throwaway `client/veg-sketch*.html` and `.ts` files once their designs have moved into the art kit. They are never committed.

## 6. Testing and acceptance

**Unit tests**
- The look: validation, the old-to-new conversion table, and a random default.
- The fit-spec non-overlap check for each character.
- Every character, expression and vehicle draws without throwing.
- The new ids are consistent: `weaponInfo` covers all 18, and `WORDS` and `FAMILY_FX` cover all 6 vehicles.
- The migration test from §4.6.

**Ids are fully replaced:** a grep for every old id and display name in `client/`, `shared/` and `server/` (code and tests) finds nothing. The only exceptions are the migration's conversion tables and its test.

**E2E:** both specs pass. Their helpers reference vehicle and character names, so update those.

**Visual check:** the gallery (`/art.html`) shows the four characters in every vehicle and expression, the new projectiles and the new rank badges. Screenshots at desktop and phone size go to the owner.

**Re-review:** the `game-art-director` agent reviews the new character and vehicle art against the owner's goals (appeal, phone readability, originality). It looks especially for any resemblance to the IP on the §2 anti-goal list.
