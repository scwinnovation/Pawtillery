# Cat Artillery (working title "Pawtillery"): Phase 1 Design

Date: 2026-11-22
Status: Draft for approval (builder check done)

## 1. Intent

Build a browser-based, online multiplayer, turn-based artillery game in the
style of classic 2000s online artillery games (Gunbound-like), with cats as
the characters. Players anywhere in the world open the game in a desktop or
phone browser, find each other in a lobby, form teams in a room, and fight
on destructible floating-island maps. Each player picks a cat-driven
"vehicle", angles and powers shots against wind, and manages turn order
through a delay system.

The game must be **original**. It plays in the genre and uses its familiar
mechanics, but its name, characters, vehicles, art, maps, sounds and UI are
our own. No names, sprites, sounds or layouts are copied from any existing
game.

### Phased roadmap (agreed)

- **Phase 1 (this document): battle-first.** Nickname entry (no accounts),
  lobby, rooms, chat, 1v1 to 4v4 team battles, 6 vehicles, wind, delay,
  items, special shots, phone and desktop support.
- **Phase 2 (later): progression.** Accounts and login, saved stats, a rank
  ladder, gold earned from matches. Needs a database.
- **Phase 3 (later): full package.** Cosmetic shop (cat outfits), guilds,
  more game modes.

Phase 1 must be built so that phases 2 and 3 can be added **without a
rewrite** (see section 9).

## 2. Goals, non-goals, anti-goals

**Goals**
- Strangers worldwide can play a full match together with no install, on a
  desktop or phone browser.
- The battle feels like the genre: angle and power aiming, wind every turn,
  Shot 1 / Shot 2 / Special Shot, delay-based turn order, destructible
  terrain, falling off the map, items, sudden death.
- The server is authoritative, so clients cannot cheat damage, positions,
  turn order or terrain.
- Matches survive brief phone disconnects (reconnect into the same match).
- It looks good: a bright, chibi, cel-shaded cartoon style, readable on a
  small phone.

**Non-goals for Phase 1**
- Accounts, passwords, persistent stats, ranks, gold, shop, guilds (phases 2
  and 3).
- Game modes other than team deathmatch (last team standing).
- Spectators, replays, voice chat.
- Horizontal scaling across many servers or regions. One server process is
  enough for Phase 1.
- Native mobile apps.

**Anti-goals (failure even if it "works")**
- Looks or reads like a copy of an existing game (names, art, UI layout,
  sounds).
- The client decides outcomes (cheatable).
- Unplayable on a phone (controls cramped, text unreadable, constant drops).
- Matches that drag on forever or stall when someone leaves.
- Architecture that forces a rewrite to add accounts or the shop.

## 3. Constraints

- Runs in current desktop and mobile browsers (Chrome, Safari incl. iOS,
  Firefox, Edge). No plugins.
- Phones play in **landscape**. In portrait, show a "rotate your phone"
  prompt.
- Players are worldwide: latency of 150–350 ms must not hurt gameplay.
  Turn-based play makes this tolerable. Only one shot is in flight at a time
  and nothing depends on reaction time across the network.
- All art is drawn in code (vector shapes rendered to canvas). There are no
  bitmap art assets in Phase 1. The art layer must be swappable for an
  artist's work later.
- Node.js 22 is available on the dev machine.

## 4. Approaches considered

| Approach | Summary | Trade-off | Decision |
|---|---|---|---|
| **A. TypeScript end to end, custom server, shared rules module** | Canvas 2D client and HTML/CSS UI. Node server with Socket.IO. One shared module holds physics, wind, damage, terrain and turn rules, run by the server (authoritative) and by clients (animation and aim preview). | We write rooms and lobby ourselves (modest for turn-based). A plain server that accounts and a database slot into later. | **Chosen.** |
| B. Phaser client + Colyseus server | Frameworks give rooms, matchmaking and state sync. | Heavier. Colyseus's state sync targets real-time games and fits pixel-terrain poorly. Ties us to two frameworks' conventions. | Rejected |
| C. Peer-to-peer (one player hosts) | No server cost. | Host can cheat, and the match dies when the host leaves. Unacceptable with strangers. | Rejected |

## 5. Decided design

Items marked **(builder's call)** were filled in by the designer as sensible
defaults. Everything else was agreed with the product owner.

### 5.1 Tech stack

- **Language:** TypeScript everywhere.
- **Repo layout (builder's call):** a single npm-workspaces monorepo:
  - `shared/`: pure game rules (no DOM, no Node APIs): physics, terrain mask,
    weapons, vehicles, items, delay, wind, match state machine, message
    types.
  - `server/`: Node + Socket.IO. Lobby, rooms, chat, match runner, static file
    hosting for the built client.
  - `client/`: Vite-built web app. Canvas 2D battle renderer, HTML/CSS screens
    for nickname, lobby and room, input handling (keyboard and touch), and the
    art module.
- **Testing:** Vitest for `shared/` rules and server room/match flow (using
  real Socket.IO clients in tests). Playwright is available on the machine
  for end-to-end smoke tests.
- **Deployment (builder's call):** one Node process serves the client files
  and the Socket.IO endpoint, so it can deploy to any single VPS or PaaS.
  Hosting provider choice is out of scope for Phase 1. Build a Dockerfile.

### 5.2 Authority model

- The client sends **intents** only: move left/right (start/stop), set
  angle, fire (shot type, power), use item, chat, ready, etc.
- The server validates each intent against the rules (is it your turn,
  enough move gauge, item owned and unused, angle within the vehicle's
  range, power within 0–100).
- On fire, the server **simulates the whole shot to completion** using
  `shared/`: projectile flight, bounces, splits, drilling, explosions,
  terrain carving, damage, knockback, cats falling, deaths. It then
  broadcasts a **shot result**: the input (vehicle, shot, angle, power,
  wind, start position), an ordered list of timed events (projectile paths
  as sampled points, impacts, crater circles, damage numbers, cat movements
  and falls, deaths), and the authoritative post-shot state.
- Clients **animate the event list** and then snap to the authoritative
  state. Clients never need to reproduce the simulation bit-for-bit, so
  floating-point differences across devices do not matter.
- Walking: the client predicts its own movement locally for responsiveness.
  The server runs the same walking rule, broadcasts positions at about 10 Hz
  during the turn, and sends the final authoritative position when movement
  stops. Opponents see the walker interpolated.
- The aim guide is client-side only and cosmetic (see 5.10).

### 5.3 World and terrain

- Fixed world size per map, about **2400 × 1200 world units** (builder may
  tune). 1 unit = 1 terrain pixel.
- Terrain is a **per-pixel material grid** with three values: empty,
  **dirt** (destructible) and **hard** (indestructible), stored as a byte
  array in `shared/` (designer's call, from the builder check). Maps are
  defined as vector polygons, each tagged with a material, that `shared/`
  rasterizes into the grid. This works identically on server and client
  without a canvas.
- Hard terrain is used sparingly for landmark obstacles that give a map its
  shape: the Garden Fence's fence, and the Kitchen Counter's appliances.
  Craters, drills and the Zap shaft remove only dirt. Drills stop and explode
  when they reach hard terrain, the Zap shaft stops at hard terrain, and
  Teleport can land on either material.
- Explosions carve circles out of the dirt in the grid. Clients carve the same circles
  from the rendered terrain image (destination-out compositing) so visuals
  match the mask.
- Below the bottom of the world is the void. A cat whose position goes below
  the world bottom dies ("fell off").
- Cats rest on the mask surface. When ground beneath a cat is removed, the
  cat falls straight down until it lands. There is **no fall damage** in
  Phase 1 (builder's call). Death comes only from falling into the void or
  from 0 HP.
- **Maps at launch (3):** each a different floating-island layout:
  1. *Sunny Isles*: two big islands with a gap, open sky (the art sample).
  2. *Kitchen Counter*: a long countertop with appliances as solid
     obstacles, and a sink gap.
  3. *Garden Fence*: hilly garden with a tall fence in the middle forcing
     high arcs.
- Spawn points: per map, a list of spawn x-positions per team. Players are
  dropped onto the surface at the start.

### 5.4 Shots, physics, wind

- Projectiles follow simple ballistic motion with fixed-timestep integration
  (e.g. 60 steps/second of game time): gravity plus wind acceleration plus
  per-weapon modifiers.
- **Power** 0–100 maps to launch speed (vehicle-specific max speed).
  **Angle** is measured from the horizontal in the cat's facing direction,
  limited to the vehicle's allowed range.
- **Wind** is a 2D vector: any direction, strength 0–12 (displayed as an
  arrow plus number). A new random wind is rolled at the start of each turn.
  Each weapon has a **wind factor** (e.g. 1.0 normal, 0.2 for the laser).
- Collision: a projectile hits when it enters solid terrain, a cat's hitbox,
  or leaves the world sides/bottom (no effect). The top is open (shots can
  go above the visible area and come back down).
- Explosion: damage falls off linearly from full at the center to 0 at the
  blast radius edge. Each weapon defines base damage, blast radius, and
  crater radius. Direct hits (projectile collides with the cat hitbox) add a
  +20% bonus (builder's call).
- **Friendly fire is on** (genre-typical).
- Cats do **not** get knocked back sideways in Phase 1 (builder's call).
  Only terrain removal moves them (falling).

### 5.5 Turn structure and delay

- **Turn timer:** 20 seconds per turn.
- During a turn the active player may, in any order: walk (limited by the
  move gauge), change angle, select Shot 1 / Shot 2 / Special Shot, use at
  most one item, then fire. **Firing ends the turn.** If the timer runs out,
  the turn ends with no shot.
- **Move gauge:** each turn starts with a full gauge (about 120 world units
  of walking). Walking drains it. Cats walk along the surface and can climb
  slopes up to about 60° (builder may tune).
- **Delay system:** every cat has a delay score. After its turn ends:
  `delay += shotDelay + itemDelay + movedUnits × 1 + secondsUsed × 10`, using
  the values in the vehicle/item tables below. A skipped turn (timeout) adds
  a fixed **+900**. The **next turn goes to the living cat with the lowest
  delay**. Ties break by who waited longest (earlier last-turn).
- **Starting delays:** randomized small values (0–200) so the first turn order
  is random.
- **Special Shot gauge (SS):** each cat has a gauge from 0 to 100. Dealing
  damage adds `damageDealt / 10`, and taking damage adds `damageTaken / 15`
  (builder may tune). When full, the Special Shot can be selected. Firing it
  empties the gauge.
- **Sudden death:** when the global turn count reaches **40**, every shot
  fires twice (as if the Double Shot item were used) for the rest of the
  match. Show a clear banner.
- **Win condition:** the match ends when only one team has living cats. If
  the last cats of all teams die from the same shot, it's a **draw**.
- Match results screen: winning team, per-player damage dealt, kills,
  shots fired. Then everyone returns to the room.

### 5.6 Vehicles (cats ride these)

All values are starting points for the builder to balance in playtesting.
Every vehicle has the same visual rig: a cat (chosen coat and scarf) seated
in or on the machine.

| Vehicle | HP | Angle range | Shot 1 | Shot 2 | Special Shot | Delay S1 / S2 / SS |
|---|---|---|---|---|---|---|
| **Box Tank** (cardboard box on treads; balanced, beginner) | 1000 | 10°–80° | *Cannonball*: 250 dmg, radius 40 | *Twin Balls*: 2 balls, slight spread, 170 each | *Mega Box*: huge ball, 550 dmg, radius 75, big crater | 700 / 850 / 1100 |
| **Yarn Launcher** (wicker basket on wheels) | 950 | 15°–75° | *Yarn Ball*: bounces up to 2 times off terrain, explodes on 3rd contact or on a cat, 210 dmg | *Tangle Roll*: lands and rolls along the surface ~150 units downhill/forward, then explodes, 280 dmg | *Giant Yarn*: bounces 3 times, exploding on each bounce, 200 per blast | 700 / 850 / 1150 |
| **Fishbone Catapult** (wooden catapult; heavy hitter) | 1050 | 30°–89° | *Fishbone*: 300 dmg, wind factor 1.3 | *Tuna Can*: 420 dmg, radius 55 | *Fish Rain*: at the apex it splits into 5 bones that fall straight down spread over ~200 units, 180 each | 850 / 1050 / 1300 |
| **Laser Pointer** (gadget cart; precise, low damage) | 900 | 0°–60° | *Red Dot*: fast, flat, wind factor 0.2, 180 dmg, small crater | *Double Dot*: two Red Dots fired 0.3 s apart, 150 each | *Zap*: on impact, a vertical lightning strike down through terrain at that x-position, 450 dmg to the first cat in the column, carves a narrow shaft | 650 / 800 / 1100 |
| **Hairball Mortar** (pot-bellied mortar; area denial) | 1000 | 25°–85° | *Hairball*: splits into 3 at the apex, 110 each | *Mega Hairball*: splits into 5 at the apex, 95 each | *Hairball Storm*: splits into 8 at the apex, 90 each, wider spread | 700 / 900 / 1150 |
| **Scratch Drill** (drill-nosed digger; terrain wrecker) | 1000 | 10°–80° | *Drill Bit*: on terrain contact it keeps tunneling ~60 units, then explodes, 230 dmg | *Deep Drill*: tunnels ~140 units, damaging cats it passes, explodes at end, 300 dmg | *Quake*: explodes with a very large crater (radius 110) but lower damage, 350, to drop enemies into the void | 700 / 900 / 1200 |

- Vehicle stats (HP, angle range, max launch speed, hitbox size, walk speed)
  live in one data table in `shared/` so phase 3 can add vehicles easily.
- **No armor or shield stat in Phase 1** (builder's call, simpler to
  balance).

### 5.7 Items

- Before the match (in the room) each player fills **6 item slots**. Items
  cost 1 or 2 slots. Each slot is a single use.
- At most **one item per turn**. Using an item adds its delay.

| Item | Slots | Effect | Delay |
|---|---|---|---|
| **Double Shot** | 2 | This turn's shot fires twice (second shot follows the first with the same angle/power). Not usable with Special Shot. | +300 |
| **Teleport** | 2 | This turn's shot teleports you to where it lands instead of exploding. | +200 |
| **Catnip Heal** | 1 | Heal yourself 300 HP (up to max). | +100 |
| **Team Heal** | 2 | Heal every living teammate (including you) 150 HP. | +200 |
| **Power Claw** | 1 | +25% damage on this turn's shot(s). | +100 |

Item interactions (designer's calls, from the builder check):
- **Teleport with a split or doubled shot:** you teleport to where the
  *first* projectile lands. The other projectiles do nothing. Teleport cannot
  be combined with Double Shot (only one item per turn anyway).
- **Double Shot during sudden death:** the item is disabled (greyed out)
  once sudden death begins, since every shot already fires twice. Shots
  never fire more than twice.
- **Facing:** pressing walk in a direction turns the cat to face it. A turn
  without moving costs no move gauge (a quick tap only turns the cat).
  Angle is always relative to facing.

### 5.8 Lobby, rooms and chat

- **Nickname screen:** enter a nickname (3–16 chars, letters, digits,
  `_`, `-`). It must be unique among currently-connected players. Choose a
  cat coat and scarf color (4 coats × 6 scarf colors to start). These are
  remembered in localStorage.
- **Lobby:** a list of rooms (name, team size, map, players/max, status
  waiting or playing), a "Quick Join" button (joins the fullest waiting room
  with space), "Create Room", and a lobby chat.
- **Create room:** name, team size (1v1, 2v2, 3v3, 4v4), map (or random),
  and an optional password.
- **Room screen:** two team columns (A/B) with player cards. Each player picks
  a vehicle, fills item slots, switches team if there's space, and toggles
  Ready. Room chat. The first player is the **host**. The host can change
  settings, kick players, and press Start when all non-host players are
  ready and both teams have at least one player. Uneven teams are allowed.
  If the host leaves, the oldest member becomes host.
- **In-match chat:** "All" and "Team" channels.
- **Chat rules:** max 200 chars, rate-limited to about 1 message per second
  per player, a basic word filter (builder's call: small built-in list,
  replace with `***`).

### 5.9 Disconnects and timeouts

- On joining, the server issues a **session token** (random) stored in
  localStorage. On reconnect within **60 seconds**, the token restores the
  player to their lobby/room/match seat.
- A disconnected player's turns are auto-skipped (counted as timeout, +900
  delay). After 60 seconds disconnected mid-match, their cat **forfeits**
  (removed as dead). Their team may still win.
- Leaving a room voluntarily mid-match counts as a forfeit immediately.
- If every player on a team has forfeited or died, the other team wins.
- If all players leave a room, the room is deleted.

### 5.10 Controls

**Desktop (keyboard and mouse):**
- ← / →: walk. ↑ / ↓: change angle (hold for faster).
- Space: hold to charge power, release to fire. The power bar fills over
  about 2.5 s at a constant rate and does not loop. Releasing at the top
  fires at 100.
- 1 / 2 / 3 (or Q/W/E): select Shot 1 / Shot 2 / Special Shot.
- Items: click item buttons or keys F1–F6 (builder's call: number keys might
  clash, so pick sensible keys).
- A marker on the power bar shows last turn's power.
- Mouse wheel or drag on empty sky: pan/zoom the camera.

**Phone (landscape, touch) (agreed: "drag to aim"):**
- Drag the **yellow aim handle** that orbits your cat to set the angle.
- Hold the large **Fire** button (bottom right) to charge power, and release
  to fire.
- **◀ / ▶** buttons (bottom left) to walk.
- S1 / S2 / SS buttons next to Fire. An item bar along the bottom.
- Drag on empty sky to pan the camera. Pinch to zoom.
- Large tap targets (≥ 44 px) throughout lobby and room screens.

**Aim guide (agreed: "short guide line"):** a short dotted line (about 80
world units) leaves the barrel in the launch direction at the current angle.
It **ignores wind and power** and does not show the arc or the landing
point. It confirms the angle only. Judging power against wind stays the
player's skill. No trajectory predictor is built. Balance assumes players
cannot see the path.

**Camera:** follows the active cat at turn start, follows the projectile in
flight, shows the impact, and lets players freely look around between
events. A minimap strip at the top shows all cats.

### 5.11 HUD

- Top: wind badge (arrow + number), turn timer, minimap, sudden-death
  banner when active.
- Above each cat: name plate with HP bar (team-colored outline).
- Bottom: angle readout, power bar with last-power marker, move gauge, SS
  gauge, shot buttons, item bar, and a delay/turn-order strip showing who's
  next.
- Floating damage numbers on hits.

### 5.12 Art direction (agreed: "round 3" sample)

- A bright, saturated, chibi cel-shaded cartoon. Big heads, big anime eyes with
  highlights, one hard shadow tone plus a highlight, dark outlines
  (`#2a1a10`), and whimsical home-object machines (cardboard, wicker, wood,
  yarn, fish).
- The reference mockup is
  `.superpowers/brainstorm/56111-1795355133/content/art-style-v3.html`
  (cat head rig, Box Tank, Yarn Launcher, floating island, sky layers, name
  plates, wind badge, coat variants).
- **Cat rig:** one parameterized drawing (fur, shade, light, stripe, iris,
  scarf, muzzle, paw colors) shared by all vehicles. Coats are color
  presets. Simple idle animation: blink, tail swish, scarf flutter.
  Firing: cannon recoil.
- Backgrounds: layered (sky gradient, sun, far islands with mist, clouds)
  with parallax when the camera pans.
- Effects: explosion bursts (cel-shaded puffs), dust when terrain breaks,
  shot trails, damage numbers.
- All art lives in `client/src/art/` behind a small interface (draw a cat,
  a vehicle, a projectile, an effect, a background), so it can later be
  replaced with sprite sheets from an artist without touching game logic.

### 5.13 Sound (builder's call)

- Short synthesized sound effects via Web Audio (fire, explosion, bounce,
  hit, turn start, UI click, meow on death). No music in Phase 1. A mute
  toggle is remembered in localStorage.

## 6. Server and protocol outline

- One Socket.IO namespace. Message names are listed in a typed union in
  `shared/protocol.ts`. Examples:
  - client → server: `hello{nickname, look, token?}`, `lobby.chat`,
    `room.create`, `room.join{id, password?}`, `room.leave`, `room.update`
    (vehicle, items, team, ready), `room.start`, `match.move{dir}`,
    `match.angle{deg}`, `match.selectShot`, `match.useItem`,
    `match.fire{power}`, `match.chat{channel,text}`.
  - server → client: `welcome{token, you}`, `lobby.state`, `room.state`,
    `match.start{map, cats, seed}`, `match.turn{catId, wind, deadline}`,
    `match.walk{catId, x, y}`, `match.shotResult{events, state}`,
    `match.end{result}`, `chat.message`, `error{code}`.
- The server re-validates everything. Unknown or invalid messages are
  ignored. Repeated abuse disconnects the socket.
- In-memory state only (lobby, rooms, matches). A server restart drops all
  matches (acceptable for Phase 1).

## 7. Quality bar

- `shared/` rules have unit tests: trajectory under wind, crater carving,
  damage falloff, each weapon's special behavior (bounce, roll, split,
  drill, lightning, teleport), delay ordering, SS gauge, sudden death, win
  and draw detection, falling into the void.
- Server tests cover nickname uniqueness, room lifecycle, host transfer,
  start conditions, turn timeout, reconnect within 60 s, and forfeit after
  60 s.
- End-to-end smoke test: two headless browsers play a 1v1 to completion.
- Performance: 60 fps on a mid-range phone during a shot. Shot-result
  messages under ~50 KB.

## 8. Left to the builder

- Exact physics constants, speeds, sizes and all balance numbers (tables above
  are starting points).
- Map polygon shapes and decoration placement, within the three themes.
- Visual layout details of lobby and room screens (follow the art direction,
  big touch targets).
- Sound design within the "short synthesized SFX" scope.
- Internal module structure inside `shared/`, `server/`, `client/`.

## 9. Designing for phases 2 and 3

- Player identity is a `PlayerProfile` object (id, nickname, look) created
  by a single function. Phase 2 swaps its source from "nickname form" to
  "logged-in account" without touching rooms or matches.
- Match results are produced as a structured `MatchResult`. Phase 2 persists
  it and computes rank and gold from it.
- The cat look is a data object (coat, scarf, future: hat, outfit). Phase 3
  outfits extend it, and the art rig draws optional accessory layers.
- Vehicles, weapons, items and maps are data-driven tables, so new content
  doesn't require engine changes.
- Game mode is a field on the room (only `"teamDeathmatch"` in Phase 1)
  with the win-condition check behind a small interface.
