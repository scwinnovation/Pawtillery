# Cat Artillery ("Pawtillery") Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser-based, online, turn-based artillery game with cats. Players
enter a nickname, meet in a lobby, form 1v1–4v4 teams in rooms, and battle on
destructible floating islands, on desktop and phone.

**Architecture:** An npm-workspaces TypeScript monorepo. `shared/` holds pure
game rules (terrain, physics, weapons, turns, match engine, protocol types).
`server/` (Node + Socket.IO) is authoritative: it runs the match engine and
broadcasts shot results as timed event lists. `client/` (Vite, Canvas 2D +
DOM) sends intents, animates event lists, and draws all art in code.

**Tech Stack:** TypeScript 5, Node 22, Socket.IO 4, Vite 6, Vitest 3,
Playwright (e2e), plain Canvas 2D (no game framework), no UI framework.

**Spec:** `docs/superpowers/specs/2026-11-22-cat-artillery-design.md`
(the source of truth for every rule; section numbers below refer to it).

## Global Constraints

- Original IP only: no names, art, sounds or layouts copied from any existing game. Product name `Pawtillery`.
- Server is authoritative. Clients send intents only (spec 5.2). The client never decides damage, positions, terrain or turn order.
- `shared/` imports nothing from DOM or Node APIs (runs in both).
- World coordinates: x right, **y down** (canvas convention). Cat position `(x, y)` = bottom-center of its hitbox (its feet).
- Map size 2400 × 1200 world units. 1 unit = 1 terrain cell.
- Turn 20 s. Move gauge 120 units. Timeout delay +900. Sudden death at turn 40. SS gauge 0–100. 6 item slots. Reconnect grace 60 s.
- Delay formula: `shotDelay + itemDelay + movedUnits × 1 + round(secondsUsed × 10)`.
- Wind: any direction (0–359°), strength integer 0–12, rerolled every turn.
- Nickname: 3–16 chars of `[A-Za-z0-9_-]`, unique among connected players.
- Chat: max 200 chars, ~1 msg/s per player, word filter replaces with `***`.
- Phones: landscape only (portrait shows a rotate prompt). Touch targets ≥ 44 px.
- All art drawn in code under `client/src/art/`, behind the `ArtKit` interface (Task 16).
- localStorage keys: `pawtillery.token`, `pawtillery.profile`, `pawtillery.muted`.
- Commit after each task with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Refreshing the page mid-match** (same token): the player gets back their seat with the current terrain (all craters replayed), HP and whose turn it is. Test in Task 14 (`reconnect restores seat and terrain`).
2. **Double-tapping Fire on a phone** sends `match.fire` twice: exactly one shot happens, and the second is rejected as `not-your-turn`. Test in Task 10 (`second fire in same turn is rejected`).
3. **A shot that never lands**, for example fired straight up into strong wind, or a split piece flying off the side: the simulation ends within its 20 s cap and the turn passes. Test in Task 6 (`simulation terminates for shots that leave the world or hang`).
4. **Walking off a cliff edge into the void during your own turn:** the cat dies and the turn passes immediately, so the match never stalls. Test in Task 10 (`walking into the void kills and passes the turn`).
5. **A whole team disconnecting mid-match:** after the 60 s grace their cats forfeit, the other team wins, and the room returns to waiting. Test in Task 14 (`all of one team gone past grace ends the match`).

---

## File Structure

```
package.json                 workspaces root, scripts: test, build, dev, start, e2e
tsconfig.base.json           strict, ES2022, moduleResolution bundler
vitest.workspace.ts          projects: shared, server, client
Dockerfile, README.md
shared/
  package.json  tsconfig.json
  src/index.ts               re-exports
  src/math.ts                Vec2, clamp, degToRad
  src/rng.ts                 seeded RNG
  src/terrain.ts             material grid, rasterize, carve, surface queries
  src/maps.ts                3 map definitions
  src/look.ts                cat coats and scarves
  src/vehicles.ts            6 vehicle defs
  src/weapons.ts             18 weapon defs
  src/items.ts               5 item defs, loadout validation
  src/physics.ts             constants, wind, launch, projectile step
  src/cat.ts                 CatState, settle, walk
  src/shot.ts                simulateShot (orchestrator, explosion, damage)
  src/shot-behaviors.ts      bounce, roll, split, rain, drill, zap
  src/turn.ts                delay, next turn, wind roll, SS, win check
  src/match.ts               Match engine (pure, time passed in)
  src/protocol.ts            Socket.IO event maps, error codes, DTOs
  src/validation.ts          nickname, chat filter, rate limiter
  test/*.test.ts
server/
  package.json  tsconfig.json
  src/index.ts               entry: createGameServer().listen
  src/app.ts                 createGameServer(opts)
  src/players.ts             PlayerRegistry, sessions, createPlayerProfile
  src/lobby.ts               Lobby (room list, quick join, lobby chat)
  src/room.ts                Room (members, teams, host, start)
  src/match-runner.ts        timers, walking ticks, broadcasts, grace
  test/helpers.ts            startTestServer, connectClient
  test/*.test.ts
client/
  package.json  tsconfig.json  vite.config.ts  index.html  art.html
  src/main.ts                boot, router
  src/net.ts                 typed socket, storage
  src/router.ts              screen switching
  src/styles.css
  src/screens/nickname.ts lobby.ts room.ts results.ts chat-box.ts
  src/battle/scene.ts        BattleScene: rAF loop, glue
  src/battle/playback.ts     pure: ShotEvent timeline → render state
  src/battle/camera.ts       pure camera math
  src/battle/terrain-layer.ts offscreen terrain canvas + carving
  src/battle/hud.ts          DOM HUD overlay
  src/battle/input-keyboard.ts input-touch.ts aim.ts charge.ts
  src/art/index.ts palette.ts cat.ts vehicles.ts projectiles.ts effects.ts background.ts
  src/audio/sfx.ts
  test/*.test.ts
e2e/
  playwright.config.ts  match.spec.ts
```

---

### Task 1: Monorepo scaffold, math and RNG

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `vitest.workspace.ts`, `shared/package.json`, `shared/tsconfig.json`, `shared/src/index.ts`, `shared/src/math.ts`, `shared/src/rng.ts`
- Test: `shared/test/rng.test.ts`

**Interfaces:**
- Produces: package name `@paw/shared` (workspace, `"main": "src/index.ts"`, consumed as TS source by server via `tsx` and by client via Vite).
  - `interface Vec2 { x: number; y: number }`, `clamp(v, min, max): number`, `degToRad(d): number`
  - `type Rng = () => number` (returns [0,1)), `createRng(seed: number): Rng` (mulberry32), `randInt(rng: Rng, min: number, max: number): number` (inclusive)

- [ ] **Step 1:** Create root `package.json` with `"private": true`, `"workspaces": ["shared","server","client"]`, `"type": "module"`, devDeps `typescript`, `vitest`, `tsx`, and script `"test": "vitest run"`. Add `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`, ES2022, `moduleResolution: "bundler"`). Add `vitest.workspace.ts` listing `shared`, `server`, `client`. Run `npm install`.
- [ ] **Step 2: Write the failing test** `shared/test/rng.test.ts`

```ts
test('same seed gives same sequence', () => {
  const a = createRng(42), b = createRng(42);
  expect([a(), a(), a()]).toEqual([b(), b(), b()]);
});
test('values in [0,1) and randInt inclusive', () => {
  const r = createRng(7);
  const ints = Array.from({ length: 2000 }, () => randInt(r, 0, 12));
  expect(Math.min(...ints)).toBe(0); expect(Math.max(...ints)).toBe(12);
});
```
- [ ] **Step 3:** Run `npx vitest run shared/test/rng.test.ts`. Expect FAIL (module not found).
- [ ] **Step 4:** Implement `math.ts` and `rng.ts`, and re-export from `index.ts`.
- [ ] **Step 5:** Run the test. Expect PASS.
- [ ] **Step 6:** Commit `chore: monorepo scaffold with shared math and rng`.

---

### Task 2: Terrain material grid

**Files:**
- Create: `shared/src/terrain.ts`
- Test: `shared/test/terrain.test.ts`

**Interfaces:**
- Produces:
  - `const MAT = { Empty: 0, Dirt: 1, Hard: 2 } as const; type Material = 0 | 1 | 2`
  - `type TerrainChange = { kind: 'circle'; x: number; y: number; r: number } | { kind: 'column'; x: number; halfWidth: number; fromY: number; toY: number }`
  - `class Terrain { readonly width; readonly height; readonly cells: Uint8Array; constructor(width, height); get(x, y): Material /* out of bounds → Empty; x,y floored */; isSolid(x, y): boolean; fillPolygon(points: [number, number][], material: Material): void; carveCircle(cx, cy, r): number /* removes Dirt only; returns cells removed */; carveColumn(x, halfWidth, fromY): number /* removes Dirt downward from fromY; stops at first Hard cell or bottom; returns stop y */; apply(change: TerrainChange): void; surfaceBelow(x, y): number | null /* smallest y' ≥ y where isSolid(x, y') and !isSolid(x, y'-1); null if no solid below */; clone(): Terrain }`

- [ ] **Step 1: Write the failing tests**

```ts
test('fillPolygon rasterizes with even-odd scanlines', () => {
  const t = new Terrain(100, 100);
  t.fillPolygon([[10,50],[90,50],[90,90],[10,90]], MAT.Dirt);
  expect(t.get(50,70)).toBe(MAT.Dirt); expect(t.get(50,40)).toBe(MAT.Empty);
  expect(t.get(-5,70)).toBe(MAT.Empty);
});
test('carveCircle removes dirt but not hard', () => {
  const t = new Terrain(100, 100);
  t.fillPolygon([[0,50],[100,50],[100,100],[0,100]], MAT.Dirt);
  t.fillPolygon([[48,40],[52,40],[52,100],[48,100]], MAT.Hard);
  const removed = t.carveCircle(50, 60, 10);
  expect(removed).toBeGreaterThan(200);
  expect(t.get(45, 60)).toBe(MAT.Empty); expect(t.get(50, 60)).toBe(MAT.Hard);
});
test('carveColumn stops at hard', () => {
  const t = new Terrain(100, 100);
  t.fillPolygon([[0,50],[100,50],[100,100],[0,100]], MAT.Dirt);
  t.fillPolygon([[0,80],[100,80],[100,100],[0,100]], MAT.Hard);
  expect(t.carveColumn(50, 3, 50)).toBe(80);
  expect(t.get(50, 70)).toBe(MAT.Empty); expect(t.get(50, 80)).toBe(MAT.Hard);
});
test('surfaceBelow finds top of ground or null over void', () => {
  const t = new Terrain(100, 100);
  t.fillPolygon([[0,60],[50,60],[50,100],[0,100]], MAT.Dirt);
  expect(t.surfaceBelow(20, 0)).toBe(60); expect(t.surfaceBelow(80, 0)).toBeNull();
});
test('apply replays changes identically to direct carving', () => { /* two clones, one carved directly, one via apply(change); cells equal */ });
```
- [ ] **Step 2:** Run `npx vitest run shared/test/terrain.test.ts`. Expect FAIL.
- [ ] **Step 3:** Implement `terrain.ts`. `fillPolygon` uses a scanline even-odd fill at cell centers (y + 0.5). A later polygon overwrites an earlier one.
- [ ] **Step 4:** Run the tests. Expect PASS.
- [ ] **Step 5:** Commit `feat(shared): terrain material grid`.

---

### Task 3: Cat looks and the three maps

**Files:**
- Create: `shared/src/look.ts`, `shared/src/maps.ts`
- Test: `shared/test/maps.test.ts`

**Interfaces:**
- Produces:
  - `type CoatId = 'orange' | 'grey' | 'tuxedo' | 'cream'`, `type ScarfId = 'red' | 'blue' | 'yellow' | 'purple' | 'green' | 'pink'`, `interface CatLook { coat: CoatId; scarf: ScarfId }`, `COATS: CoatId[]`, `SCARVES: ScarfId[]`, `isValidLook(x: unknown): x is CatLook`
  - `type MapId = 'sunny-isles' | 'kitchen-counter' | 'garden-fence'`, `type MapTheme = 'sunny' | 'kitchen' | 'garden'`
  - `interface MapPolygon { material: 'dirt' | 'hard'; points: [number, number][] }`
  - `interface MapDef { id: MapId; name: string; width: 2400; height: 1200; theme: MapTheme; polygons: MapPolygon[]; spawnXs: { A: number[]; B: number[] } /* 4 each */ }`
  - `MAPS: Record<MapId, MapDef>`, `MAP_IDS: MapId[]`, `terrainFromMap(map: MapDef): Terrain`

Map shapes (spec 5.3). Use polygon point lists you author, roughly:
- **Sunny Isles:** two big dirt islands (x 100–1050 and 1350–2300) with a gap. Wavy tops around y 600–750, jagged undersides to about y 950. Team A spawns on the left island, team B on the right.
- **Kitchen Counter:** one long dirt counter (x 80–2320, top about y 700) with a sink gap (x 1100–1300). Hard polygons for a toaster (x 500–620, up to y 560) and a kettle (x 1700–1800, up to y 580).
- **Garden Fence:** hilly dirt garden (x 60–2340) with a hard fence (x 1170–1230, top y 300) in the middle.

- [ ] **Step 1: Write the failing tests**

```ts
test.each(MAP_IDS)('%s: every spawn x has ground below', (id) => {
  const t = terrainFromMap(MAPS[id]);
  for (const x of [...MAPS[id].spawnXs.A, ...MAPS[id].spawnXs.B]) expect(t.surfaceBelow(x, 0)).not.toBeNull();
  expect(MAPS[id].spawnXs.A).toHaveLength(4); expect(MAPS[id].spawnXs.B).toHaveLength(4);
});
test('garden fence and kitchen appliances are hard', () => {
  expect(terrainFromMap(MAPS['garden-fence']).get(1200, 400)).toBe(MAT.Hard);
  expect(terrainFromMap(MAPS['kitchen-counter']).get(560, 600)).toBe(MAT.Hard);
});
test('sunny isles has a void gap between islands', () => {
  expect(terrainFromMap(MAPS['sunny-isles']).surfaceBelow(1200, 0)).toBeNull();
});
test('isValidLook', () => { expect(isValidLook({ coat: 'grey', scarf: 'red' })).toBe(true); expect(isValidLook({ coat: 'tiger', scarf: 'red' })).toBe(false); });
```
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement `look.ts` and `maps.ts`.
- [ ] **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit `feat(shared): cat looks and three maps`.

---

### Task 4: Vehicles, weapons and items data

**Files:**
- Create: `shared/src/vehicles.ts`, `shared/src/weapons.ts`, `shared/src/items.ts`
- Test: `shared/test/data.test.ts`

**Interfaces:**
- Produces:
  - `type ShotSlot = 's1' | 's2' | 'ss'`
  - `type VehicleId = 'box-tank' | 'yarn-launcher' | 'fishbone-catapult' | 'laser-pointer' | 'hairball-mortar' | 'scratch-drill'`
  - `interface VehicleDef { id; name; hp; angleMin; angleMax; maxSpeed; walkSpeed: 60; hitbox: { w: 60; h: 50 }; shots: Record<ShotSlot, WeaponId>; delay: Record<ShotSlot, number> }`, `VEHICLES: Record<VehicleId, VehicleDef>`, `VEHICLE_IDS`
  - `type WeaponBehavior = { kind: 'explode' } | { kind: 'multi'; count: number; spreadDeg: number; intervalMs: number } | { kind: 'bounce'; bounces: number; explodeEachBounce: boolean } | { kind: 'roll'; distance: number } | { kind: 'split-apex'; count: number; spreadSpeed: number } | { kind: 'rain-apex'; count: number; spread: number } | { kind: 'drill'; length: number; passDamage: number } | { kind: 'zap'; strikeDamage: number; halfWidth: number }`
  - `interface WeaponDef { id: WeaponId; name; damage; blastRadius; craterRadius; windFactor; gravityFactor; speedFactor; behavior: WeaponBehavior }`, `WEAPONS: Record<WeaponId, WeaponDef>`
  - `type ItemId = 'double-shot' | 'teleport' | 'catnip-heal' | 'team-heal' | 'power-claw'`, `interface ItemDef { id; name; slots: 1 | 2; delay: number }`, `ITEMS`, `ITEM_SLOT_CAPACITY = 6`, `loadoutSlots(items: ItemId[]): number`, `isValidLoadout(items: unknown): items is ItemId[]` (all known ids, total slots ≤ 6)

Values. HP, angles, damage and delay come from spec 5.6. Radii and speeds are starting values decided here:

| Vehicle | hp | angle | maxSpeed | delay s1/s2/ss |
|---|---|---|---|---|
| box-tank | 1000 | 10–80 | 900 | 700/850/1100 |
| yarn-launcher | 950 | 15–75 | 880 | 700/850/1150 |
| fishbone-catapult | 1050 | 30–89 | 920 | 850/1050/1300 |
| laser-pointer | 900 | 0–60 | 1100 | 650/800/1100 |
| hairball-mortar | 1000 | 25–85 | 900 | 700/900/1150 |
| scratch-drill | 1000 | 10–80 | 900 | 700/900/1200 |

| WeaponId | dmg | blast/crater | wind/grav/speed | behavior |
|---|---|---|---|---|
| cannonball | 250 | 40/36 | 1/1/1 | explode |
| twin-balls | 170 | 36/32 | 1/1/1 | multi count 2, spread 4°, interval 0 |
| mega-box | 550 | 75/75 | 1/1/1 | explode |
| yarn-ball | 210 | 40/34 | 1/1/1 | bounce 2, explodeEachBounce false |
| tangle-roll | 280 | 45/40 | 1/1/1 | roll 150 |
| giant-yarn | 200 | 45/40 | 1/1/1 | bounce 2, explodeEachBounce true |
| fishbone | 300 | 42/38 | 1.3/1/1 | explode |
| tuna-can | 420 | 55/55 | 1/1/1 | explode |
| fish-rain | 180 | 38/34 | 1/1/1 | rain-apex count 5, spread 200 |
| red-dot | 180 | 28/18 | 0.2/0.35/1 | explode |
| double-dot | 150 | 28/18 | 0.2/0.35/1 | multi count 2, spread 0, interval 300 |
| zap | 0 | 0/14 | 0.2/0.35/1 | zap strike 450, halfWidth 12 |
| hairball | 110 | 32/28 | 1/1/1 | split-apex 3, spreadSpeed 60 |
| mega-hairball | 95 | 32/28 | 1/1/1 | split-apex 5, spreadSpeed 90 |
| hairball-storm | 90 | 34/30 | 1/1/1 | split-apex 8, spreadSpeed 140 |
| drill-bit | 230 | 40/36 | 1/1/1 | drill length 60, passDamage 0 |
| deep-drill | 300 | 45/40 | 1/1/1 | drill length 140, passDamage 120 |
| quake | 350 | 70/110 | 1/1/1 | explode |

Items (spec 5.7): double-shot 2 slots/+300, teleport 2/+200, catnip-heal 1/+100, team-heal 2/+200, power-claw 1/+100.

- [ ] **Step 1: Write the failing tests**

```ts
test('every vehicle shot references an existing weapon', () => { for (const v of Object.values(VEHICLES)) for (const s of ['s1','s2','ss'] as const) expect(WEAPONS[v.shots[s]]).toBeDefined(); });
test('spec values', () => {
  expect(VEHICLES['fishbone-catapult']).toMatchObject({ hp: 1050, angleMin: 30, angleMax: 89, delay: { s1: 850, s2: 1050, ss: 1300 } });
  expect(WEAPONS['quake']).toMatchObject({ damage: 350, craterRadius: 110 });
  expect(ITEMS['double-shot']).toMatchObject({ slots: 2, delay: 300 });
});
test('loadout validation', () => {
  expect(isValidLoadout(['double-shot','teleport','team-heal'])).toBe(true);    // 6 slots
  expect(isValidLoadout(['double-shot','teleport','team-heal','power-claw'])).toBe(false); // 7
  expect(isValidLoadout(['nope'])).toBe(false);
});
```
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement the three data files from the tables.
- [ ] **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit `feat(shared): vehicle, weapon and item tables`.

---

### Task 5: Physics primitives

**Files:**
- Create: `shared/src/physics.ts`
- Test: `shared/test/physics.test.ts`

**Interfaces:**
- Produces:
  - `GRAVITY = 400` (units/s²), `WIND_ACCEL = 8` (units/s² per wind strength point), `SIM_DT = 1 / 60`, `MAX_SIM_SECONDS = 20`, `OUT_MARGIN = 200`
  - `interface Wind { angleDeg: number; strength: number }` (0° = blowing right, 90° = blowing up, i.e. the vector is `(cos, -sin)`)
  - `windVector(w: Wind): Vec2` (acceleration)
  - `launchVelocity(angleDeg: number, facing: 1 | -1, power: number, maxSpeed: number): Vec2`. Speed = maxSpeed × power/100. `vx = cos·speed·facing`, `vy = −sin·speed`.
  - `stepBody(pos: Vec2, vel: Vec2, wind: Wind, w: Pick<WeaponDef, 'windFactor' | 'gravityFactor'>, dt: number): void` (semi-implicit Euler, mutates)
  - `isOutOfWorld(pos: Vec2, width: number, height: number): boolean`. True if x < −200, x > width + 200, or y > height + 50. The top is open.
  - `barrelTip(cat: { x: number; y: number; facing: 1 | -1 }, angleDeg: number): Vec2`. The launch origin: pivot `(x + 12·facing, y − 34)` plus 40 units along the angle.

- [ ] **Step 1: Write the failing tests**

```ts
test('no wind 45° range ≈ v²/g', () => {
  const pos = { x: 0, y: 0 }, vel = launchVelocity(45, 1, 100, 900);
  const noWind = { angleDeg: 0, strength: 0 }, w = { windFactor: 1, gravityFactor: 1 };
  do stepBody(pos, vel, noWind, w, SIM_DT); while (pos.y <= 0);
  expect(pos.x).toBeGreaterThan(2000 * 0.97); expect(pos.x).toBeLessThan(2025 * 1.03);
});
test('facing left mirrors x', () => { expect(launchVelocity(30, -1, 50, 900).x).toBeLessThan(0); });
test('tailwind increases range; windFactor 0.2 reduces its effect', () => { /* compare landing x with wind {0°,12} vs none, for windFactor 1 and 0.2 */ });
test('isOutOfWorld top is open', () => { expect(isOutOfWorld({ x: 100, y: -5000 }, 2400, 1200)).toBe(false); expect(isOutOfWorld({ x: 100, y: 1300 }, 2400, 1200)).toBe(true); });
```
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement `physics.ts`.
- [ ] **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit `feat(shared): physics primitives`.

---

### Task 6: Cat state and the shot simulation core

**Files:**
- Create: `shared/src/cat.ts` (state and settling only; walking is Task 8), `shared/src/shot.ts`
- Test: `shared/test/shot-core.test.ts`

**Interfaces:**
- Consumes: Terrain (T2), VehicleDef/WeaponDef (T4), physics (T5).
- Produces:
  - `type TeamId = 'A' | 'B'`
  - `interface CatStats { damageDealt: number; kills: number; shotsFired: number }`
  - `interface CatState { id: string; playerId: string; nickname: string; team: TeamId; vehicle: VehicleId; look: CatLook; x: number; y: number; facing: 1 | -1; angle: number; hp: number; maxHp: number; alive: boolean; delay: number; ss: number; items: ItemId[]; lastTurnIndex: number; stats: CatStats; connected: boolean; forfeited: boolean }`
  - `catHitbox(cat): { x0; y0; x1; y1 }` (60 × 50, feet at bottom center)
  - `settleCat(cat, terrain): { fromY: number; toY: number | null }`. Drops the cat to `surfaceBelow(x, y − 50)`. `toY === null` means it fell into the void (caller kills it).
  - `type ShotEvent` (`t` = ms since shot start, sampled at 1000·SIM_DT per step):
    `{ t; type: 'projectile'; id: number; weapon: WeaponId; path: [number, number][] /* every 2nd step, integer-rounded */ } | { t; type: 'explosion'; x; y; radius } | { t; type: 'terrain'; change: TerrainChange } | { t; type: 'damage'; catId; amount; hpAfter; direct: boolean } | { t; type: 'fall'; catId; fromY; toY: number | null } | { t; type: 'death'; catId; cause: 'hp' | 'void' | 'forfeit' } | { t; type: 'teleport'; catId; x; y } | { t; type: 'heal'; catId; amount; hpAfter } | { t; type: 'bounce'; x; y } | { t; type: 'strike'; x; fromY; toY }`
  - `interface ShotInput { shooterId: string; slot: ShotSlot; angle: number; power: number; mods: { double: boolean; teleport: boolean; powerClaw: boolean } }`
  - `interface ShotContext { terrain: Terrain; cats: CatState[]; wind: Wind; suddenDeath: boolean }`
  - `interface ShotOutcome { events: ShotEvent[]; durationMs: number; terrainChanges: TerrainChange[]; dealtToEnemies: number; takenByCat: Record<string, number> }`
  - `simulateShot(ctx: ShotContext, input: ShotInput): ShotOutcome`. Mutates `ctx.terrain` and `ctx.cats` (hp, alive, y, stats).
  - internal, used by Task 7: `explode(sim: Sim, x, y, weapon, opts?: { damage?: number; directCatId?: string })`, and a `Sim` object holding ctx, the active projectile list, events, clock, and shooter.

Rules this task implements (spec 5.4):
- Fixed-step loop over all active projectiles at `SIM_DT`, until none remain or `MAX_SIM_SECONDS` passes.
- A projectile collides with: solid terrain at its rounded position, any alive cat hitbox (the shooter's own hitbox is ignored for the first 0.25 s), or the out-of-world test (removed silently).
- `explode`: push `explosion`; carve `craterRadius` (push `terrain` and record the change); damage every alive cat whose hitbox center is within `blastRadius` with `round(damage × (1 − dist/blastRadius))` (direct hit = the collided cat takes full `damage × 1.2`); × 1.25 if powerClaw; friendly fire on; push `damage`; hp ≤ 0 → `death` cause 'hp'. Then `settleCat` every alive cat → `fall` events; `null` → `death` cause 'void'.
- Credit: damage to *enemies* adds to shooter `stats.damageDealt` and `dealtToEnemies`. Each enemy killed adds 1 to shooter `stats.kills`. `takenByCat` records damage taken by every cat.
- `shotsFired += 1` per fired input (not per projectile).
- Double: when `mods.double || ctx.suddenDeath` (and the slot is not `ss` for the item, but sudden death applies to all slots), run the same input again after the first finishes, with t offset `+500 ms`, from the shooter's *current* position. Never more than twice.
- Teleport: the first projectile's impact moves the shooter to the impact x (settle from impact y − 50, `teleport` event) **instead of** exploding. If the first projectile leaves the world, nothing happens. Other projectiles do nothing.
- `durationMs` = last event t + 600.

- [ ] **Step 1: Write the failing tests** (build a flat 2400 × 1200 dirt slab at y 800 and two cats, using a test helper `makeCtx(cats)`)

```ts
test('cannonball direct hit deals 300 and carves a crater', () => { /* aim with power found by scanning 0..100 so the shell hits B; expect damage event amount 300 direct true; terrainChanges length 1 */ });
test('splash damage falls off linearly', () => { /* explode at 20 units from hitbox center with blast 40 → 125 */ });
test('power claw multiplies by 1.25', () => {});
test('friendly fire damages teammates but does not add to damageDealt', () => {});
test('crater under a cat makes it fall; over void it dies', () => {});
test('simulation terminates for shots that leave the world or hang', () => {
  /* angle 89, power 100, wind {angleDeg: 90, strength: 12} (blowing up) → returns, durationMs ≤ 20_600 */
});
test('double mod fires twice, second starts after first; suddenDeath behaves the same', () => {});
test('teleport moves shooter to first impact instead of exploding', () => {});
```
- [ ] **Step 2:** Run `npx vitest run shared/test/shot-core.test.ts`. Expect FAIL.
- [ ] **Step 3:** Implement `cat.ts` (state, hitbox, settle) and `shot.ts`, with only the `explode` and `multi` behaviors (`multi`: spawn `count` projectiles at angle offsets `±spreadDeg/2` spread evenly, each delayed by `i × intervalMs`).
- [ ] **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit `feat(shared): shot simulation core`.

---

### Task 7: Special weapon behaviors

**Files:**
- Create: `shared/src/shot-behaviors.ts` (called from `shot.ts` per projectile on contact and per step)
- Modify: `shared/src/shot.ts` (dispatch on `behavior.kind`)
- Test: `shared/test/shot-behaviors.test.ts`

**Interfaces:**
- Consumes: `Sim`, `explode` (T6).
- Produces: `onStep(sim, proj): void` (apex detection for split and rain), `onContact(sim, proj, hit: { kind: 'terrain' | 'cat'; catId?: string }): 'remove' | 'continue'`.

Behavior rules (spec 5.6):
- **bounce:** a cat contact always explodes. A terrain contact before `bounces` are used reflects velocity about the terrain normal (normal = negative gradient of solidity sampled in a 5 × 5 box) with restitution 0.6, emits `bounce`, and explodes too if `explodeEachBounce`. The contact after the bounces are used explodes.
- **roll:** the first terrain contact switches to rolling. It moves horizontally along `surfaceBelow` at 120 units/s in sign(vx) for up to `distance`. It stops (explodes) on a step steeper than 60° (dy > 1.73 per unit), on a cat, or at the end. If there is no surface ahead, it returns to ballistic flight and explodes on the next contact.
- **split-apex:** when vy changes from < 0 to ≥ 0, replace the projectile with `count` children at the same position. Child i gets `vx + spreadSpeed × (2i/(count−1) − 1)`, the same vy, and weapon damage per child.
- **rain-apex:** at the apex, replace with `count` children evenly spaced over `spread` units centered on the apex x, with velocity (0, 0), windFactor 0 and gravityFactor 1.
- **drill:** on the first terrain contact, keep moving along the current direction at the current speed. Every 8 units carve a circle of radius 14 (recorded as terrain changes) until `length` units of dirt are traveled. Stop early at a Hard cell or on exiting into air after ≥ 10 units, then explode. Each cat whose hitbox the drill passes through takes `passDamage` once (if > 0).
- **zap:** on contact at (x, y), emit `strike`, call `carveColumn(x, halfWidth, y)` (recorded as a `column` change), and deal `strikeDamage` (× power claw) to the first alive cat whose hitbox spans x with its top at or below y − 50, nearest first. Then settle cats.

- [ ] **Step 1: Write the failing tests**

```ts
test('yarn-ball bounces twice then explodes', () => { /* events: 2 'bounce' then 1 'explosion' */ });
test('giant-yarn explodes on each of 3 contacts', () => {});
test('tangle-roll rolls up to 150 units then explodes', () => { /* explosion x within [impactX, impactX+150] */ });
test('hairball splits into 3 at apex, mega into 5, storm into 8', () => {});
test('fish-rain drops 5 bones spread over 200 units', () => {});
test('drill stops at hard terrain', () => { /* hard wall 20 units inside dirt → explosion before it */ });
test('deep drill damages cats it passes', () => {});
test('zap carves a shaft that stops at hard and strikes the first cat below', () => {});
```
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement `shot-behaviors.ts` and wire the dispatch.
- [ ] **Step 4:** Run the whole shared suite `npx vitest run --project shared`. Expect PASS.
- [ ] **Step 5:** Commit `feat(shared): special weapon behaviors`.

---

### Task 8: Walking and facing

**Files:**
- Modify: `shared/src/cat.ts`
- Test: `shared/test/walk.test.ts`

**Interfaces:**
- Produces: `walkCat(cat: CatState, terrain: Terrain, dir: 1 | -1, maxUnits: number): { moved: number; fell: boolean }`. It sets `facing = dir` first (free). It steps 1 unit at a time, up to `maxUnits`. A step is allowed if the new surface is at most 1.73 units higher (60° slope) and the 50-unit-tall body fits (no solid cells in the hitbox column above the new feet). Stepping down any amount moves the cat onto the lower surface. If there is no surface below (`null`), it stops and returns `fell: true` with `y` past the world bottom (the caller kills the cat). `moved` counts horizontal units.

- [ ] **Step 1: Write the failing tests**

```ts
test('walks on flat ground and turns to face direction', () => {});
test('climbs a 45° slope but not a 70° wall', () => {});
test('cannot pass through a hard fence', () => {});
test('dir change with maxUnits 0 only turns', () => { /* moved 0, facing updated */ });
test('walking off a cliff over the void reports fell', () => {});
```
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement `walkCat`.
- [ ] **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit `feat(shared): walking and facing`.

---

### Task 9: Turn rules

**Files:**
- Create: `shared/src/turn.ts`
- Test: `shared/test/turn.test.ts`

**Interfaces:**
- Produces:
  - constants `TURN_MS = 20_000`, `TIMEOUT_DELAY = 900`, `SUDDEN_DEATH_TURN = 40`, `MOVE_GAUGE = 120`, `SS_MAX = 100`, `START_DELAY_MAX = 200`
  - `turnDelay(p: { shotDelay: number; itemDelay: number; movedUnits: number; secondsUsed: number }): number`
  - `pickNextCat(cats: CatState[]): CatState | null`. The lowest `delay` among alive cats. Ties go to the lowest `lastTurnIndex`, then array order.
  - `rollWind(rng: Rng): Wind` (`angleDeg = randInt(0,359)`, `strength = randInt(0,12)`)
  - `addSs(cat: CatState, dealt: number, taken: number): void` (`ss = min(100, ss + dealt/10 + taken/15)`)
  - `checkWinner(cats: CatState[]): { over: false } | { over: true; winner: TeamId | 'draw' }` (alive means `alive && !forfeited`)

- [ ] **Step 1: Write the failing tests**

```ts
test('turnDelay formula', () => { expect(turnDelay({ shotDelay: 700, itemDelay: 300, movedUnits: 40, secondsUsed: 7.26 })).toBe(1113); });
test('pickNextCat lowest delay, tie by lastTurnIndex, skips dead', () => {});
test('rollWind ranges', () => {});
test('addSs caps at 100', () => {});
test('winner when one team left; draw when none left', () => {});
```
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement `turn.ts`.
- [ ] **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit `feat(shared): turn rules`.

---

### Task 10: Match engine

**Files:**
- Create: `shared/src/match.ts`
- Test: `shared/test/match.test.ts`

**Interfaces:**
- Consumes: everything in Tasks 2–9.
- Produces:
  - `interface MatchPlayerConfig { playerId: string; nickname: string; team: TeamId; vehicle: VehicleId; look: CatLook; items: ItemId[] }`
  - `interface MatchConfig { mapId: MapId; players: MatchPlayerConfig[]; seed: number; mode: 'teamDeathmatch' }`
  - `interface TurnInfo { catId: string; wind: Wind; turnNumber: number; startsAt: number; deadline: number; suddenDeath: boolean }`
  - `interface MatchResult { winner: TeamId | 'draw'; turns: number; players: { playerId: string; nickname: string; team: TeamId; damageDealt: number; kills: number; shotsFired: number }[] }`
  - `interface MatchSnapshot { mapId; cats: CatState[]; turn: TurnInfo | null; terrainChanges: TerrainChange[]; moveLeft: number; selectedSlot: ShotSlot; itemUsedThisTurn: ItemId | null; result: MatchResult | null }`
  - `type MatchError = 'not-your-turn' | 'match-over' | 'bad-angle' | 'bad-power' | 'ss-not-ready' | 'item-unavailable' | 'item-already-used' | 'item-not-allowed' | 'no-move-left'`
  - `type R<T = void> = { ok: true; value: T } | { ok: false; error: MatchError }` (exported. Server code reuses the shape with `ErrorCode`.)
  - `interface TurnEnd { events: ShotEvent[]; durationMs: number; next: TurnInfo | null; result: MatchResult | null }`
  - `class Match { constructor(config: MatchConfig, now: number, opts?: { turnMs?: number /* default TURN_MS */ }); readonly terrain: Terrain; snapshot(): MatchSnapshot; currentCat(): CatState | null; setAngle(playerId, deg): R<number> /* clamps to vehicle range; error only if NaN */; selectShot(playerId, slot): R<ShotSlot>; useItem(playerId, item): R<ShotEvent[]>; walk(playerId, dir: 1 | -1, units: number): R<{ x: number; y: number; facing: 1 | -1; moveLeft: number; turnEnd?: TurnEnd }>; fire(playerId, power, now): R<TurnEnd>; timeout(now): TurnEnd; forfeit(playerId, now): TurnEnd | null /* TurnEnd if it changed whose turn it is or ended the match */; setConnected(playerId, connected: boolean): void }`

Rules (spec 5.5, 5.7):
- Constructor: rasterize the map, place cats at the team's `spawnXs[i]` and settle them, set `hp = maxHp = vehicle.hp`, `angle = 45` clamped to range, facing toward the map center, `delay = randInt(0, 200)` from `createRng(seed)`, `ss = 0`. Start turn 1 with `rollWind`. `startsAt = now`, `deadline = startsAt + TURN_MS`.
- Every action method rejects `not-your-turn` unless `playerId` owns the current cat and `now ≥ startsAt`. It rejects `match-over` if there's a result.
- `useItem`: at most one per turn (`item-already-used`); the item must be in `cat.items` (`item-unavailable`; consume one entry). `double-shot` is `item-not-allowed` during sudden death or with the `ss` slot selected, and selecting `ss` after using double-shot is rejected the same way. Heals apply immediately and return `heal` events (Catnip 300 to self, Team 150 to each alive teammate, capped at maxHp). The other items set mods for this turn's fire.
- `selectShot('ss')` requires `ss >= 100` (`ss-not-ready`).
- `walk`: deducts from `moveLeft` (starts at `MOVE_GAUGE` each turn; `no-move-left` when 0 and units > 0). If the cat fell, it dies (`death` cause 'void') and the turn passes immediately (returns `turnEnd`).
- `fire`: validates power 0–100 (`bad-power`). Runs `simulateShot`. Applies `addSs` to the shooter (dealt) and every cat (taken). If the slot was `ss`, sets `ss = 0`. `delay += turnDelay({ shotDelay: vehicle.delay[slot], itemDelay: item?.delay ?? 0, movedUnits: MOVE_GAUGE − moveLeft, secondsUsed: clamp((now − startsAt)/1000, 0, 20) })`. Sets `lastTurnIndex = turnNumber`. Then checks the winner, else starts the next turn: `turnNumber + 1`, `suddenDeath = turnNumber >= SUDDEN_DEATH_TURN`, new wind, `startsAt = now + durationMs`, `deadline = startsAt + TURN_MS`. Resets moveLeft, selectedSlot `s1` and itemUsedThisTurn.
- `timeout`: the current cat gets `delay += TIMEOUT_DELAY`, then the next turn (`startsAt = now`).
- `forfeit`: marks the cat `forfeited`, `alive = false`, and adds a `death` event with cause 'forfeit'. If it was that cat's turn, the next turn starts. Checks the winner.
- `MatchResult.turns` = turnNumber at the end.

- [ ] **Step 1: Write the failing tests** (2-player sunny-isles config, seed 1)

```ts
test('initial snapshot: cats on ground, turn 1 to lowest delay, wind in range', () => {});
test('actions from the wrong player are rejected', () => {});
test('second fire in same turn is rejected', () => {
  const m = new Match(cfg, 0); const p = m.currentCat()!.playerId;
  expect(m.fire(p, 60, 5000).ok).toBe(true);
  expect(m.fire(p, 60, 5001)).toEqual({ ok: false, error: 'not-your-turn' });
});
test('delay accumulates and decides the next turn', () => {});
test('angle clamps to vehicle range', () => {});
test('ss requires full gauge and resets after firing', () => {});
test('one item per turn; double-shot not allowed in sudden death', () => {});
test('timeout adds 900 and passes turn', () => {});
test('walking into the void kills and passes the turn', () => {});
test('forfeit of last enemy ends match with winner', () => {});
test('sudden death starts at turn 40', () => { /* loop timeouts to turn 40, snapshot().turn.suddenDeath true */ });
```
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement `match.ts`.
- [ ] **Step 4:** Run the shared suite. Expect PASS.
- [ ] **Step 5:** Commit `feat(shared): match engine`.

---

### Task 11: Protocol and validation

**Files:**
- Create: `shared/src/protocol.ts`, `shared/src/validation.ts`
- Test: `shared/test/validation.test.ts`

**Interfaces:**
- Produces:
  - `validateNickname(s: unknown): string | null` (trimmed, `/^[A-Za-z0-9_-]{3,16}$/`)
  - `filterChat(text: string): string` (≤ 200 chars after trim, words from a built-in list → `***`, case-insensitive, whole words)
  - `class RateLimiter { constructor(capacity: number, refillPerSec: number); take(key: string, now: number): boolean }` (token bucket. Chat uses `(3, 1)`. Intents use `(20, 10)`.)
  - DTOs: `PlayerProfile { id: string; nickname: string; look: CatLook }`. `RoomSummary { id; name; teamSize: 1|2|3|4; mapId: MapId | 'random'; players: number; max: number; status: 'waiting' | 'playing'; locked: boolean }`. `RoomMember { playerId; nickname; look; team: TeamId; vehicle: VehicleId; items: ItemId[]; ready: boolean; connected: boolean }`. `RoomState { id; name; teamSize; mapId; hostId; status; members: RoomMember[]; mode: 'teamDeathmatch' }`. `ChatMessage { channel: 'lobby' | 'room' | 'all' | 'team'; from: string; text: string; at: number }`.
  - `ErrorCode = MatchError | 'nickname-invalid' | 'nickname-taken' | 'bad-request' | 'room-not-found' | 'room-full' | 'wrong-password' | 'not-host' | 'cannot-start' | 'rate-limited' | 'not-in-room'`
  - `interface ClientToServer` (Socket.IO event map, each handler `(payload, ack?: (res: { ok: true; value?: unknown } | { ok: false; error: ErrorCode }) => void)`):
    `hello { nickname; look; token?: string }`, `lobby.chat { text }`, `room.create { name; teamSize; mapId; password?: string }`, `room.join { id; password?: string }`, `room.quickJoin {}`, `room.leave {}`, `room.update { team?; vehicle?; items?; ready? }`, `room.settings { name?; teamSize?; mapId?; password?: string | null }`, `room.kick { playerId }`, `room.start {}`, `room.chat { text }`, `match.move { dir: -1 | 0 | 1 }`, `match.angle { deg }`, `match.selectShot { slot }`, `match.useItem { item }`, `match.fire { power }`, `match.chat { channel: 'all' | 'team'; text }`
  - `interface ServerToClient`: `welcome { token; you: PlayerProfile; resume: 'lobby' | 'room' | 'match' }`, `lobby.state { rooms: RoomSummary[]; online: number }`, `room.state RoomState | null`, `match.start { snapshot: MatchSnapshot }`, `match.snapshot { snapshot: MatchSnapshot }` (used on reconnect), `match.turn TurnInfo`, `match.walk { catId; x; y; facing; moveLeft }`, `match.angle { catId; deg }`, `match.selectShot { catId; slot }`, `match.item { catId; item; events: ShotEvent[] }`, `match.shot { catId; slot; angle; power; events: ShotEvent[]; durationMs; next: TurnInfo | null }`, `match.events { events: ShotEvent[] }` (deaths from walking or forfeit), `match.end MatchResult`, `chat.message ChatMessage`, `kicked {}`

- [ ] **Step 1: Write the failing tests** for `validateNickname` (valid, too short, unicode, spaces trimmed), `filterChat` (length cap, masking, no masking inside other words) and `RateLimiter` (burst of 3 passes then 4th fails, refills after 1 s).
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement both files (`protocol.ts` is types plus `ErrorCode` only).
- [ ] **Step 4:** Run. Expect PASS. Also run `npx tsc -p shared --noEmit`. Expect no errors.
- [ ] **Step 5:** Commit `feat(shared): protocol types and input validation`.

---

### Task 12: Server bootstrap, players and lobby chat

**Files:**
- Create: `server/package.json` (deps `socket.io`, `@paw/shared`; devDeps `socket.io-client`; scripts `dev: tsx watch src/index.ts`, `start: tsx src/index.ts`), `server/tsconfig.json`, `server/src/index.ts`, `server/src/app.ts`, `server/src/players.ts`, `server/src/lobby.ts`, `server/test/helpers.ts`
- Test: `server/test/players.test.ts`

**Interfaces:**
- Produces:
  - `interface Timing { turnMs: number; graceMs: number; walkTickMs: number; resultsMs: number }`, `DEFAULT_TIMING = { turnMs: 20000, graceMs: 60000, walkTickMs: 50, resultsMs: 8000 }`
  - `createGameServer(opts: { port?: number; staticDir?: string; timing?: Partial<Timing>; seed?: () => number }): Promise<{ port: number; close(): Promise<void> }>`. An HTTP server serves `staticDir` (client build, SPA fallback to index.html) when given, plus Socket.IO typed with `ClientToServer`/`ServerToClient`. CORS is allowed for the Vite dev origin.
  - `createPlayerProfile(nickname: string, look: CatLook): PlayerProfile` (id = `crypto.randomUUID()`). This is the single place phase 2 will swap for accounts.
  - `class PlayerRegistry { hello(socketId, payload, now): { ok: true; profile; token; resume } | { ok: false; error }; onDisconnect(socketId, now): PlayerProfile | null; expire(now): PlayerProfile[] /* sessions disconnected > graceMs */; bySocket(socketId); byId(playerId); socketOf(playerId): string | null; onlineCount(): number }`. A nickname is "taken" if held by another *live or in-grace* session. A valid `token` reattaches its session (same profile, new socket).
  - `test/helpers.ts`: `startTestServer(timing?)` → `{ url, close }`. `connectClient(url, nickname, token?)` → `{ socket, welcome, emit<T>(event, payload): Promise<AckResult>, next<T>(event): Promise<T> }`.

Behavior: every event except `hello` requires a session (`bad-request` otherwise). Each socket's intents pass through a `RateLimiter(20, 10)`. Lobby members receive `lobby.state` on join and on any room change, throttled to at most 4/s. `lobby.chat` is filtered, rate-limited `(3,1)` and broadcast to players in the lobby.

- [ ] **Step 1: Write the failing tests**

```ts
test('hello with valid nickname returns welcome and token', async () => {});
test('duplicate nickname is rejected while first is connected', async () => {});
test('reconnect with token within grace restores same profile', async () => {});
test('nickname frees after grace expires', async () => { /* timing.graceMs = 200 */ });
test('lobby chat is filtered and delivered to others', async () => {});
test('chat flood is rate-limited', async () => {});
```
- [ ] **Step 2:** Run `npx vitest run --project server`. Expect FAIL.
- [ ] **Step 3:** Implement `app.ts`, `players.ts`, `lobby.ts` (chat and broadcast only; rooms come next), and `index.ts` (port from `PORT` env, default 3000, `staticDir` = `../client/dist` if it exists).
- [ ] **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit `feat(server): bootstrap, sessions and lobby chat`.

---

### Task 13: Rooms

**Files:**
- Create: `server/src/room.ts`
- Modify: `server/src/lobby.ts`, `server/src/app.ts`
- Test: `server/test/rooms.test.ts`

**Interfaces:**
- Produces: `class Room { id; name; teamSize; mapId; passwordHash?: string; hostId; status: 'waiting' | 'playing'; members: RoomMember[]; summary(): RoomSummary; state(): RoomState; add(profile): R; remove(playerId): void /* transfers host to the oldest member */; update(playerId, patch): R; canStart(): boolean; }`. `Lobby.createRoom`, `joinRoom`, `quickJoin` (the fullest waiting, unlocked room with space; if none, creates "<nickname>'s room" 1v1 random map), `leaveRoom`.

Rules (spec 5.8):
- Capacity is `teamSize` per team. New members join the smaller team (A on ties) with defaults vehicle `box-tank` and items `['catnip-heal','power-claw','teleport','team-heal']` (6 slots), not ready.
- Team switch only if the target team has space. Items must pass `isValidLoadout`. Updates are rejected while `status === 'playing'`.
- Settings, kick and start are host only (`not-host`). Changing settings resets everyone's ready.
- Password: compare via `crypto.timingSafeEqual` on a SHA-256 hash. Missing or wrong → `wrong-password`.
- `canStart`: both teams ≥ 1 member, and every non-host member is ready. Otherwise `cannot-start`.
- When the room empties, it is deleted. `room.state` goes to all members on every change, and `lobby.state` refreshes.

- [ ] **Step 1: Write the failing tests**

```ts
test('create, join, both appear in room.state on opposite teams', async () => {});
test('room full rejects', async () => { /* 1v1 with 2 members, third → room-full */ });
test('password required', async () => {});
test('host leaves → oldest member becomes host', async () => {});
test('start requires non-host ready and both teams', async () => {});
test('kick by host only', async () => {});
test('quick join picks fullest waiting room or creates one', async () => {});
test('invalid loadout is rejected', async () => {});
```
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expect PASS.
- [ ] **Step 5:** Commit `feat(server): rooms`.

---

### Task 14: Match runner

**Files:**
- Create: `server/src/match-runner.ts`
- Modify: `server/src/room.ts` (start creates a runner), `server/src/app.ts` (route `match.*`, reconnect)
- Test: `server/test/match.test.ts`

**Interfaces:**
- Consumes: `Match` (T10), `Room` (T13), `Timing` (T12).
- Produces: `class MatchRunner { constructor(room: Room, io, timing: Timing, now: () => number, seed: number); handle(playerId, event, payload): R<unknown>; onDisconnect(playerId): void; onReconnect(playerId, socket): void /* emits match.snapshot */; dispose(): void }`

Behavior (spec 5.2, 5.9):
- On start: room `status = 'playing'`. The map is `random` → a pick from `MAP_IDS`. It builds `MatchConfig` from members and emits `match.start` with the snapshot, then `match.turn`.
- **Turn timer:** a `setTimeout` at `turn.deadline` (the runner passes `timing.turnMs` as the `Match` constructor's `opts.turnMs`) calls `match.timeout`. If the current cat's player is disconnected, timeout immediately at `startsAt`.
- **Walking:** `match.move {dir}` sets the player's held direction. An interval of `walkTickMs` calls `match.walk(dir, walkSpeed × tick/1000)` while dir ≠ 0, and broadcasts `match.walk` every 2nd tick plus once when stopping or the gauge empties. A walk turnEnd broadcasts `match.events` and the turn.
- `match.angle` and `match.selectShot` are broadcast (others see the barrel move, throttled to 10/s). `match.useItem` broadcasts `match.item`. `match.fire` broadcasts `match.shot`, whose `next` field is the next turn (no separate `match.turn`). Timeouts, forfeits and walk deaths broadcast `match.turn`. If there's a result, it broadcasts `match.end`. After `resultsMs` the room goes back to `waiting`, ready flags reset, and `room.state` is broadcast.
- `match.chat`: `all` goes to the whole room, `team` to the sender's team only.
- Disconnect: `match.setConnected(false)`. After `graceMs`, `match.forfeit` (and the registry expires the session). Leaving the room voluntarily mid-match forfeits immediately.
- Reconnect (`hello` with a token, `resume: 'match'`): sends `room.state` and `match.snapshot`, then `setConnected(true)`.

- [ ] **Step 1: Write the failing tests** (timing `{ turnMs: 400, graceMs: 300, walkTickMs: 20, resultsMs: 100 }`)

```ts
test('start broadcasts match.start and match.turn to both players', async () => {});
test('only the current player can fire; both receive match.shot', async () => {});
test('turn timeout passes the turn', async () => {});
test('walking broadcasts positions and stops at gauge end', async () => {});
test('team chat reaches teammates only', async () => {});
test('reconnect restores seat and terrain', async () => {
  /* fire once (crater), disconnect the other, reconnect with token → match.snapshot.terrainChanges deep-equals the shooter's view */
});
test('all of one team gone past grace ends the match', async () => {
  /* 1v1: B disconnects; after 300ms → match.end winner 'A'; after resultsMs room.state.status 'waiting' */
});
test('match end returns the room to waiting with ready reset', async () => {});
```
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test`. Expect all PASS.
- [ ] **Step 5:** Commit `feat(server): match runner with timers and reconnect`.

---

### Task 15: Client scaffold and menu screens

**Files:**
- Create: `client/package.json` (deps `socket.io-client`, `@paw/shared`; devDeps `vite`, `jsdom`), `client/tsconfig.json`, `client/vite.config.ts` (dev proxy `/socket.io` → `http://localhost:3000`, ws true), `client/index.html`, `client/src/main.ts`, `client/src/net.ts`, `client/src/router.ts`, `client/src/styles.css`, `client/src/screens/nickname.ts`, `lobby.ts`, `room.ts`, `chat-box.ts`
- Modify: root `package.json` scripts: `dev` (runs server and client dev concurrently via `npm run dev -w server & npm run dev -w client`), `build` (`npm run build -w client`), `start` (`npm start -w server`)
- Test: `client/test/net.test.ts` (vitest environment `jsdom`)

**Interfaces:**
- Produces:
  - `type GameSocket = Socket<ServerToClient, ClientToServer>`
  - `net.ts`: `connect(): GameSocket` (same origin), `request<E extends keyof ClientToServer>(sock, event, payload): Promise<AckResult>`, `loadProfile(): { nickname: string; look: CatLook } | null`, `saveProfile(p)`, `loadToken(): string | null`, `saveToken(t)`
  - `router.ts`: `type ScreenName = 'nickname' | 'lobby' | 'room' | 'battle' | 'results'`, `interface Screen { mount(root: HTMLElement, ctx: AppContext): void; unmount(): void }`, `class Router { show(name: ScreenName, data?: unknown): void }`
  - `interface AppContext { socket: GameSocket; me: PlayerProfile | null; router: Router }`
  - `chat-box.ts`: `createChatBox(opts: { channels: ChatMessage['channel'][]; onSend(channel, text): void }): { el: HTMLElement; add(msg: ChatMessage): void }`

Screens (spec 5.8, 5.12 look: bold outlines `#2a1a10`, bright sky blue and yellow, rounded chunky buttons ≥ 44 px):
- **Nickname:** an input, a coat picker (4 swatches) and a scarf picker (6 swatches), and "Play". It shows server errors inline. On boot, if a token exists, it auto-sends `hello` with the saved profile, and `welcome.resume` routes to lobby/room/battle.
- **Lobby:** a room list table (name, size, map, players/max, status, 🔒), Quick Join, a Create Room dialog (name, team size, map incl. random, optional password), online count, and lobby chat.
- **Room:** two team columns of member cards (nickname, coat swatch, vehicle, ready ✓, host 👑, kick for host), a vehicle picker (6 cards showing the name and a one-line description from spec 5.6), an item slot picker (6-slot meter, add/remove items), switch team, ready toggle, a host settings panel and Start, room chat, and Leave.
- Portrait phones: a full-screen "Rotate your phone 📱↻" overlay via `@media (orientation: portrait) and (max-width: 900px)`.

- [ ] **Step 1: Write the failing test** `net.test.ts`: `saveProfile`/`loadProfile` round-trip, a corrupted JSON returns null, and the token round-trip.
- [ ] **Step 2:** Run `npx vitest run --project client`. Expect FAIL.
- [ ] **Step 3:** Implement the scaffold and the three screens.
- [ ] **Step 4:** Run the test. Expect PASS. Then manual check: `npm run dev`, open two browser windows at the Vite URL, enter different nicknames, create a room in one, join from the other, toggle ready, and see both update live. Run `npx tsc -p client --noEmit`. Expect no errors.
- [ ] **Step 5:** Commit `feat(client): scaffold, nickname, lobby and room screens`.

---

### Task 16: Art kit

**Files:**
- Create: `client/src/art/index.ts`, `palette.ts`, `cat.ts`, `vehicles.ts`, `projectiles.ts`, `effects.ts`, `background.ts`, `client/art.html` + `client/src/art-gallery.ts` (dev-only page, added to the Vite multi-page `build.rollupOptions.input`)
- Test: `client/test/art.test.ts`

**Interfaces:**
- Produces:
  - `interface CatColors { fur; shade; light; stripe; iris; muzzle; paw }`, `COAT_COLORS: Record<CoatId, CatColors>`, `SCARF_COLORS: Record<ScarfId, string>`, `OUTLINE = '#2a1a10'`
  - `interface UnitPose { x: number; y: number; facing: 1 | -1; angle: number; recoil: number /* 0..1 */; t: number /* seconds, for idle anim */; blink: boolean; hurt: boolean }`
  - `interface ArtKit { drawUnit(ctx: CanvasRenderingContext2D, vehicle: VehicleId, look: CatLook, pose: UnitPose): void; drawProjectile(ctx, weapon: WeaponId, x: number, y: number, vx: number, vy: number, t: number): void; drawExplosion(ctx, x, y, radius, progress: number): void; drawDust(ctx, x, y, progress: number): void; drawStrike(ctx, x, fromY, toY, progress: number): void; drawBackground(ctx, theme: MapTheme, cam: { x: number; y: number; zoom: number }, w: number, h: number, t: number): void; terrainStyle(theme: MapTheme): { dirt: string; dirtShade: string; grass: string; grassLight: string; hard: string; hardShade: string }; drawPortrait(ctx, look: CatLook, size: number): void }`
  - `export const art: ArtKit`

Art rules (spec 5.12; port the shapes from `.superpowers/brainstorm/56111-1795355133/content/art-style-v3.html` into `Path2D` calls):
- The cat rig draws a tail, body, paws, head (ears with pink inside, cel shade crescent, highlight, tabby stripes, goggles, big anime eyes with 2 highlights, blush, nose, mouth, whiskers) and a scarf with a flowing end. Tuxedo has a white muzzle and paws. Idle: blink every ~3–5 s for 120 ms, tail swish `sin(t×2)`, scarf flutter `sin(t×6)`.
- Six vehicles, each with outlines, a shade tone and a highlight. The barrel rotates with `angle` and recoils along its axis by `recoil × 8`:
  - Box Tank: cardboard box, flaps, tape, paw stamp, treads with yellow wheels, blue cannon.
  - Yarn Launcher: wicker basket, wooden wheels, pink barrel with a yarn ball.
  - Fishbone Catapult: wooden frame, wheels, arm with a fish-shaped bucket.
  - Laser Pointer: rounded gadget cart, antenna, a red lens barrel that glows.
  - Hairball Mortar: pot-bellied ceramic mortar on stubby legs, a fur tuft on the rim.
  - Scratch Drill: drill-nosed digger with a scratching-post-rope texture.
- Mirror with `ctx.scale(-1, 1)` for `facing = -1`. Name plates and HP bars are drawn by the HUD, not here.
- Backgrounds: sky gradient, sun glow, clouds with cel shade bottoms, misty far islands, with parallax factor 0.2 (far) and 0.5 (near clouds). Kitchen: a warm wall with tiles and a window. Garden: a sunset sky, a far fence line and trees.
- Projectiles: per weapon, recognizable (ball, yarn, fishbone, tuna can, red dot glow, hairball, drill bit, giant yarn, mega box). Explosions: cel-shaded puff rings (yellow core → orange → grey smoke) scaled by radius.

- [ ] **Step 1: Write the failing test** `art.test.ts` (jsdom plus a recording mock 2D context created with a Proxy that records method names): `drawUnit` for every `VehicleId × CoatId` issues > 50 drawing calls and never throws. `COAT_COLORS` has all coats. `drawProjectile` works for every `WeaponId`.
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement the art kit and `art.html`, which renders a gallery grid: every vehicle (facing right, angle 40) × 4 coats on a sunny background, every projectile, explosion frames at progress 0.2/0.5/0.8, and the three backgrounds.
- [ ] **Step 4:** Run the test. Expect PASS. Visual check: `npm run dev -w client`, then screenshot `http://localhost:5173/art.html` with headless Chromium at 1400×1800, inspect it, and fix anything that reads poorly (broken shapes, off-model faces, unreadable at 50% scale).
- [ ] **Step 5:** Commit `feat(client): art kit drawn in code`.

---

### Task 17: Battle scene, playback, camera, terrain and HUD

**Files:**
- Create: `client/src/battle/scene.ts`, `playback.ts`, `camera.ts`, `terrain-layer.ts`, `hud.ts`
- Modify: `client/src/main.ts` (router `battle` screen on `match.start` or `match.snapshot`)
- Test: `client/test/playback.test.ts`, `client/test/camera.test.ts`

**Interfaces:**
- Consumes: protocol (T11), `ArtKit` (T16), `Terrain`, `terrainFromMap`, `MAPS` (shared).
- Produces:
  - `playback.ts`: `class Playback { constructor(events: ShotEvent[], durationMs: number); at(ms: number): PlaybackFrame; done(ms: number): boolean }`. `interface PlaybackFrame { projectiles: { id: number; weapon: WeaponId; x: number; y: number; vx: number; vy: number }[] /* linearly interpolated along path points; a path point lasts 2 × SIM_DT */; newlyFired: ShotEvent[] /* events with t in (prevMs, ms], in order */; focus: { x: number; y: number } | null /* lead projectile, else last explosion */ }`
  - `camera.ts`: `interface Camera { x: number; y: number; zoom: number }` (x, y = world point at screen center), `clampCamera(cam, viewW, viewH, worldW, worldH): Camera` (zoom 0.35–1.5, allows 300 units of sky above y=0), `follow(cam, target, dtSec, stiffness = 6): Camera`, `worldToScreen(cam, viewW, viewH, p): Vec2`, `screenToWorld(...)`, `fitWorldZoom(viewW, viewH, worldW, worldH): number`
  - `terrain-layer.ts`: `class TerrainLayer { constructor(map: MapDef, art: ArtKit); apply(change: TerrainChange): void; draw(ctx, cam, viewW, viewH): void }`. Paints polygons to an offscreen canvas (dirt fill, darker strata band near the bottom edge, grass cap stroke on upward-facing edges, hard material in its own style). Carves with `globalCompositeOperation = 'destination-out'` (circle, or rect for a column) and re-strokes a thin dark rim inside the crater.
  - `hud.ts`: `class Hud { constructor(root: HTMLElement); update(s: HudState): void }` with `HudState { wind: Wind; secondsLeft: number; angle: number; power: number; lastPower: number | null; moveLeft: number; ss: number; slot: ShotSlot; items: ItemId[]; itemUsed: ItemId | null; myTurn: boolean; suddenDeath: boolean; order: { catId; nickname; team; delay }[]; minimap: { x: number; team: TeamId; alive: boolean }[] }`. HP name plates are drawn on canvas by the scene above each unit (team-colored outline: A `#3ea8ff`, B `#ff4d5e`).
  - `scene.ts`: `class BattleScene { constructor(root: HTMLElement, ctx: AppContext, snapshot: MatchSnapshot); onTurn(t: TurnInfo); onShot(msg); onWalk(msg); onAngle(msg); onItem(msg); onEvents(msg); onEnd(r: MatchResult); dispose() }`. It keeps a local mirror of the cats, applies the playback events to the mirror as they fire (hp from `hpAfter`, `fall` → tween y over 300 ms, `death` → fade, `teleport`, `terrain` → `TerrainLayer.apply`, `explosion` → effect plus screen shake), and at the end snaps to authoritative values. The camera follows the active cat at turn start and the playback focus during shots. Floating damage numbers rise for 1 s. A sudden-death banner shows when `turn.suddenDeath` first turns true.

- [ ] **Step 1: Write the failing tests**

```ts
test('playback interpolates projectile along path', () => {});
test('newlyFired returns each event exactly once across frames', () => {});
test('focus follows lead projectile then last explosion', () => {});
test('clampCamera keeps view inside world plus sky margin', () => {});
test('worldToScreen and screenToWorld are inverses', () => {});
```
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement the five files and wire the router. The battle screen is a full-viewport `<canvas>` (devicePixelRatio-aware, resized on `resize`) plus the HUD overlay. Reconnect: build the `TerrainLayer`, then apply every `snapshot.terrainChanges` in order.
- [ ] **Step 4:** Run the tests. Expect PASS. Manual check: `npm run dev`, play a 1v1 in two windows using a temporary dev console hook (`window.__fire(power)` exposed only when `import.meta.env.DEV`). Shots animate, craters appear in both windows identically, and HP drops.
- [ ] **Step 5:** Commit `feat(client): battle scene with playback, camera, terrain and HUD`.

---

### Task 18: Input (keyboard, touch, aim guide)

**Files:**
- Create: `client/src/battle/input-keyboard.ts`, `input-touch.ts`, `aim.ts`, `charge.ts`
- Modify: `client/src/battle/scene.ts` (install the controllers, draw the aim guide), `client/src/battle/hud.ts` (touch buttons)
- Test: `client/test/aim.test.ts`, `client/test/charge.test.ts`

**Interfaces:**
- Produces:
  - `charge.ts`: `CHARGE_MS = 2500`, `powerAt(heldMs: number): number` (`min(100, heldMs / 2500 × 100)`, no looping)
  - `aim.ts`: `angleFromDrag(pivot: Vec2, point: Vec2, facing: 1 | -1, min: number, max: number): { angle: number; facing: 1 | -1 }`. The angle is measured from the horizontal toward the drag side. Dragging to the other side flips facing. The result is clamped to [min, max]. `guideSegment(tip: Vec2, angle, facing): [Vec2, Vec2]` (80 units long, spec 5.10).
  - `interface InputSink { move(dir: -1 | 0 | 1): void; setAngle(deg: number): void; selectShot(slot: ShotSlot): void; useItem(item: ItemId): void; chargeStart(): void; chargeRelease(): void; pan(dx: number, dy: number): void; zoom(factor: number, at: Vec2): void }` (implemented by the scene. It sends intents only when it's my turn. Angle sends are throttled to 10/s and sent on change.)
  - `installKeyboard(sink, target: Window): () => void`: ←/→ move (keyup → 0), ↑/↓ angle ±1° per 50 ms held, Space charge/release, 1/2/3 and Q/W/E slots, Z X C V B N items in slot order, mouse wheel zoom, middle or left drag on the canvas pans.
  - `installTouch(sink, canvas, hudRoot, getPivotScreen: () => Vec2 | null): () => void`: a pointer-down within 70 px of the yellow aim handle starts an aim drag. Elsewhere on the canvas, one finger pans and two fingers pinch-zoom. HUD buttons: ◀ ▶ (hold), FIRE (hold = charge, release = fire), S1/S2/SS, an item bar.
- The aim guide: the scene draws the dotted `guideSegment` from `barrelTip` for the local player's own cat only, and the yellow aim handle (touch devices only, `matchMedia('(pointer: coarse)')`) at 70 units from the pivot along the angle. The last-power marker is on the power bar.

- [ ] **Step 1: Write the failing tests**

```ts
test('powerAt ramps to 100 at 2500ms and clamps', () => { expect(powerAt(1250)).toBe(50); expect(powerAt(4000)).toBe(100); });
test('angleFromDrag up-right gives 45 facing right', () => {});
test('dragging to the left flips facing', () => {});
test('angle clamps to vehicle range', () => {});
test('guideSegment is 80 units long and ignores wind', () => {});
```
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement and wire. Remove the Task 17 dev hook.
- [ ] **Step 4:** Run the tests. Expect PASS. Manual check: desktop keyboard play in two windows. Then Chromium device emulation (Pixel 7 landscape) with touch: drag to aim, hold fire, pan, pinch. Portrait shows the rotate prompt.
- [ ] **Step 5:** Commit `feat(client): keyboard and touch controls with aim guide`.

---

### Task 19: Results, match chat and sound

**Files:**
- Create: `client/src/screens/results.ts`, `client/src/audio/sfx.ts`
- Modify: `client/src/battle/scene.ts` (chat overlay with All/Team tabs, mute toggle), `client/src/main.ts`
- Test: `client/test/sfx.test.ts`

**Interfaces:**
- Produces:
  - `type Sfx = 'fire' | 'explosion' | 'bounce' | 'hit' | 'turn' | 'click' | 'meow' | 'heal' | 'teleport'`
  - `class SoundBoard { constructor(audioCtxFactory?: () => AudioContext); play(s: Sfx, intensity?: number): void; setMuted(m: boolean): void; readonly muted: boolean }`. It synthesizes with oscillators and noise buffers, unlocks on the first user gesture, and persists `pawtillery.muted`.
  - Results screen: the winner banner (team color, or "Draw"), a table of nickname/team/damage/kills/shots, and an auto return to the room on the next `room.state` with status `waiting`.
- Scene hooks: `fire` on the shot start, `explosion` per explosion event (intensity = radius/75), `bounce`, `hit` per damage, `meow` on death, `turn` when my turn starts, `heal` and `teleport` on those events.

- [ ] **Step 1: Write the failing test**: a `SoundBoard` with a fake AudioContext factory. `play` when muted creates no nodes. The muted state persists to localStorage.
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expect PASS. Manual check: finish a 1v1 and see the results, then the room again. Team chat isn't visible to the enemy in a 2v2 with four windows.
- [ ] **Step 5:** Commit `feat(client): results screen, in-match chat and sound`.

---

### Task 20: End-to-end test, Docker and README

**Files:**
- Create: `e2e/playwright.config.ts`, `e2e/match.spec.ts`, `Dockerfile`, `README.md`
- Modify: root `package.json` (devDep `@playwright/test`; script `e2e: npm run build && playwright test -c e2e`)

**Interfaces:**
- Consumes: the whole app. The server exposes a test-only shortcut: when `PAW_E2E=1`, `createGameServer` uses timing `{ turnMs: 20000 }` and a fixed seed, and maps get an extra entry `e2e-flat` (flat ground, cats 300 units apart) selectable only in that mode.

- [ ] **Step 1: Write the failing e2e test** `match.spec.ts`: launch the server (`PAW_E2E=1 PORT=4100 npm start` via `webServer`). Two browser contexts. Both enter nicknames. A creates a 1v1 room on `e2e-flat`. B joins and readies. A starts. Then whoever has the turn presses ArrowUp/Down to set 45° and holds Space for a power found by the test (`page.keyboard.down/up` with `waitForTimeout`), repeating until a results screen appears in both pages (cap at 60 turns). Assert both show the same winner text.
- [ ] **Step 2:** Run `npm run e2e`. Expect FAIL. If Playwright's browser is missing, run `npx playwright install chromium` first.
- [ ] **Step 3:** Implement the e2e mode and fix anything the test exposes.
- [ ] **Step 4:** Run `npm run e2e`. Expect PASS. Run `npm test`. Expect all PASS.
- [ ] **Step 5:** Write the `Dockerfile` (node:22-slim, `npm ci`, `npm run build`, `CMD npm start`, `EXPOSE 3000`). Then `docker build -t pawtillery .` if Docker is available, otherwise note it as unverified. Write a `README.md` covering what the game is, `npm install`, `npm run dev`, `npm test`, `npm run e2e`, deploy (single process, `PORT`), and the phase 2 and 3 roadmap pointer to the spec.
- [ ] **Step 6:** Commit `test: end-to-end 1v1 match; add Dockerfile and README`.
