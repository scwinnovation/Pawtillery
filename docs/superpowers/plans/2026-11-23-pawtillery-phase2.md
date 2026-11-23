# Pawtillery Phase 2 (Accounts, Stats, Rank Ladder, Gold) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guests keep playing instantly. Players who sign in with Google or Discord get a persistent account with stats, Elo rating and rank tiers, gold from matches, a profile, and a leaderboard.

**Architecture:**
- **shared/** gains `progression.ts`: rank tiers, Elo and the gold formula, with no I/O.
- **server/** gains:
  - `db/`: better-sqlite3, migrations and a `Store` repository.
  - `auth/`: an HTTP router for OAuth code+PKCE, cookie sessions, and a dev provider.
  - `rewards.ts`: atomically applies a finished match.
  - Hooks into the existing hello, rooms and match runner.
- **client/** gains sign-in, save-progress and finish-signup UI, an account header, rank badges, profile and leaderboard modals, a Ranked room toggle, and rewards on the results screen.

**Tech Stack:** Phase 1 stack plus `better-sqlite3` (server). No other new runtime dependencies. OAuth uses `fetch` (Node 22) directly.

**Spec:** `docs/superpowers/specs/2026-11-23-pawtillery-phase2-accounts-design.md`. Phase 1 spec: `docs/superpowers/specs/2026-11-22-cat-artillery-design.md`.

## Global Constraints

- Guests behave exactly as in Phase 1. Every Phase 1 test keeps passing unless a task says otherwise.
- **Server authority:** rating, gold and stats are computed only on the server, from the server's `MatchResult`, in one SQLite transaction per match.
- **Personal data:** the only provider data stored is the provider's user id. No email, avatar or real name.
- **Credentials:** no secrets in the repo. Config comes from env: `PUBLIC_URL`, `GOOGLE_CLIENT_ID/SECRET`, `DISCORD_CLIENT_ID/SECRET`, `SESSION_SECRET`, `DATA_DIR` (default `./data`, gitignored), `PAW_DEV_AUTH=1`. The dev provider is refused when `NODE_ENV=production`.
- **Session cookie:** named `paw_sid`, httpOnly, SameSite=Lax, Secure when the request is HTTPS or `trustProxy` is on, 30-day sliding expiry. The DB stores only `sha256(sid)`.
- **Ratings:**
  - New accounts start at 1000.
  - K = 40 for the first 10 ranked games, then 24.
  - Floor 0, stored as an integer.
  - A player shows as unranked until 5 ranked games.
- **Rank tiers:**

  | Tier | Rating |
  |---|---|
  | Kitten | 0–899 |
  | Alley Cat | 900–1049 |
  | House Cat | 1050–1199 |
  | Tomcat | 1200–1349 |
  | Prowler | 1350–1499 |
  | Night Hunter | 1500–1699 |
  | Big Cat | 1700–1899 |
  | Lion Heart | 1900+ |

- **Gold per match:**
  - 20 for playing.
  - +30 for a win, or +15 for a draw.
  - +1 per 100 damage.
  - +5 per kill.
  - Capped at 100. A forfeit earns 0.
  - Once a player has earned 1000 in a UTC day, further awards that day are halved.
- **Ranked matches:**
  - Every member must be signed in, and teams must be equal size.
  - A forfeit counts as a loss.
  - A pair of players counts toward rating at most once per 10 minutes. Gold and stats still count.
- **Nicknames:**
  - Account nicknames are unique (case-insensitive) and reserved: guests can't use them.
  - Renaming is allowed once per 30 days.
- **Visibility:** other players see your rank tier, never your exact rating.
- **Art:** original, cat-themed rank art drawn in code, in the Phase 1 art style. Google and Discord buttons follow the providers' own brand guidelines.
- **Commits:** each commit ends with a `Co-Authored-By` trailer naming the model that wrote it.

## Review Focus

1. **OAuth callback with a missing, wrong or reused `state`, or an expired state cookie.** Refuse with a redirect to `/?auth_error=...` and create no session. Test in Task 4 (`callback rejects bad state`).
2. **The same account signing in on a second device while the first is in a room.** The second device takes over the one live session for that account (same player id), so an account can never sit twice in a room or match. Test in Task 5 (`one live session per account`).
3. **A match that ends without a result** (server shutdown, runner disposed, room closed). Nothing is written, and ratings and gold are unchanged. Test in Task 7 (`disposed runner writes nothing`).
4. **An account deleted while it is seated in a room or match.** The player is removed and forfeits exactly like a leave. The other players' history keeps the match, with that player shown as "deleted cat". Test in Task 7 (`delete account mid-match forfeits`).
5. **The daily gold cap across UTC midnight.** The counter resets on a new UTC day. Test in Task 2 (`daily cap resets on a new UTC day`) and Task 7 (`gold_today resets on day change`).

---

## File Structure

```
shared/src/progression.ts          rank tiers, Elo, gold formula, constants
shared/src/protocol.ts             (modify) RankBadge, AccountSummary, new events/errors, PlayerProfile/RoomMember/RoomState fields
server/src/db/index.ts             openDb(path|':memory:'), runMigrations
server/src/db/migrations.ts        numbered SQL migrations (as TS string array)
server/src/db/store.ts             Store: accounts, identities, sessions, history, pairs, leaderboard
server/src/auth/cookies.ts         parse/serialize cookies, signed short-lived cookie
server/src/auth/providers.ts       ProviderConfig for google/discord/dev; code exchange + user id
server/src/auth/router.ts          HTTP handler for /auth/*
server/src/accounts.ts             socket handlers account.*, profile.get, leaderboard.get; hello integration
server/src/rewards.ts              RewardsService.applyMatch
client/src/account.ts              account state, /auth/me, sign-in URLs, header widget
client/src/screens/signup.ts       finish-signup step (nickname + look)
client/src/screens/profile.ts      profile modal
client/src/screens/leaderboard.ts  leaderboard modal
client/src/art/rank.ts             drawRankBadge (8 tiers)
e2e/ranked.spec.ts                 ranked 1v1 with dev accounts + restart persistence
```

---

### Task 1: Database layer

**Files:**
- Create: `server/src/db/index.ts`, `server/src/db/migrations.ts`, `server/src/db/store.ts`
- Modify: `server/package.json` (dep `better-sqlite3`, devDep `@types/better-sqlite3`), `.gitignore` (`data/`)
- Test: `server/test/store.test.ts`

**Interfaces:**
- Produces:
  - `openDb(file: string): Database`. Pass `':memory:'` in tests. Sets WAL (file DBs only) and `foreign_keys=ON`, and runs migrations.
  - `MIGRATIONS: string[]`. Applied in order and recorded in `migrations(version INTEGER PRIMARY KEY, applied_at INTEGER)`.
  - Schema in migration 1:
    - `accounts(id TEXT PK, nickname TEXT, nickname_key TEXT UNIQUE, coat TEXT, scarf TEXT, rating INT DEFAULT 1000, ranked_played INT DEFAULT 0, gold INT DEFAULT 0, gold_day TEXT, gold_today INT DEFAULT 0, renamed_at INT, created_at INT, last_seen_at INT, stats TEXT /* JSON AccountStats */)`
    - `identities(provider TEXT, provider_user_id TEXT, account_id TEXT REFERENCES accounts ON DELETE CASCADE, PRIMARY KEY(provider, provider_user_id))`
    - `sessions(id_hash TEXT PK, account_id TEXT REFERENCES accounts ON DELETE CASCADE, pending_provider TEXT, pending_user_id TEXT, created_at INT, expires_at INT)`. A row with a null `account_id` is a pending signup.
    - `match_history(id INTEGER PK AUTOINCREMENT, account_id TEXT REFERENCES accounts ON DELETE CASCADE, at INT, map_id TEXT, ranked INT, team TEXT, result TEXT, rating_delta INT, gold INT, damage INT, kills INT, vehicle TEXT)` with index `(account_id, at DESC)`
    - `ranked_pairs(a TEXT, b TEXT, at INT, PRIMARY KEY(a,b))`, where `a < b`
  - `interface AccountStats { matches; wins; losses; draws; rankedMatches; rankedWins; rankedLosses; rankedDraws; kills; damage; shots; vehicles: Record<VehicleId, number> }` (all numbers)
  - `interface AccountRow { id; nickname; look: CatLook; rating; rankedPlayed; gold; goldDay: string | null; goldToday; renamedAt: number | null; createdAt; lastSeenAt; stats: AccountStats }`
  - `class Store`:
    - constructor: `constructor(db: Database)`
    - accounts:
      - `createAccount(a: { nickname; look }, now): AccountRow` (throws `NicknameTaken` on a UNIQUE clash)
      - `getAccount(id): AccountRow | null`
      - `isNicknameTaken(nickname): boolean`
    - identities:
      - `findIdentity(provider, userId): string | null` (returns the account id)
      - `linkIdentity(provider, userId, accountId)`
      - `identitiesOf(accountId): string[]`
    - sessions:
      - `createSession(idHash, accountId | null, pending: { provider; userId } | null, now, ttlMs)`
      - `getSession(idHash, now): { accountId: string | null; pending: { provider; userId } | null } | null` (expired → null and the row is deleted)
      - `touchSession(idHash, now, ttlMs)`
      - `deleteSession(idHash)`
      - `attachSession(idHash, accountId)`
    - account updates:
      - `rename(id, nickname, now)`
      - `setLook(id, look)`
      - `deleteAccount(id)`
    - history:
      - `history(id, limit = 20): HistoryRow[]`
      - `leaderboard(limit = 100, minRanked = 5): { id; nickname; look; rating; rankedPlayed }[]`
      - `positionOf(id, minRanked = 5): number | null`
    - pairs:
      - `pairCountedSince(a, b, since): boolean`
      - `recordPair(a, b, at)`
    - `transaction<T>(fn: () => T): T`
    - the low-level writers used by Task 7: `updateAfterMatch(id, patch: { rating?; rankedPlayed?; gold; goldDay; goldToday; stats; lastSeenAt })` and `addHistory(row)`

- [ ] **Step 1:** Install `better-sqlite3` in the server workspace. Verify that `node -e "require('better-sqlite3')(':memory:')"` works under Node 22.
- [ ] **Step 2: Write failing tests** in `server/test/store.test.ts` (all in-memory):
  - `migrations apply once`: run twice and expect the version count to be 1
  - `account create/get round-trips stats JSON`
  - `nickname uniqueness is case-insensitive`: creating `Mochi` then `mochi` throws
  - `identity link and lookup`
  - `session pending → attach`
  - `expired session returns null and is deleted`
  - `deleteAccount cascades identities, sessions and history`
  - `leaderboard orders by rating desc, ties by ranked_played desc then created_at asc, excludes < 5 ranked`
  - `positionOf matches leaderboard order`
  - `pair window`
- [ ] **Step 3:** Run `npx vitest run server/test/store.test.ts` and expect FAIL.
- [ ] **Step 4:** Implement `db/` and `store.ts`. Use prepared statements cached on the instance.
- [ ] **Step 5:** Run the tests and expect PASS. Run `tsc -p server` and expect it to be clean.
- [ ] **Step 6:** Commit `feat(server): sqlite store for accounts, sessions and history`.

---

### Task 2: Progression rules (shared)

**Files:**
- Create: `shared/src/progression.ts`
- Modify: `shared/src/index.ts`
- Test: `shared/test/progression.test.ts`

**Interfaces:**
- Produces:
  - `type RankTier = 'kitten' | 'alley-cat' | 'house-cat' | 'tomcat' | 'prowler' | 'night-hunter' | 'big-cat' | 'lion-heart'`
  - `RANK_TIERS: { id: RankTier; name: string; min: number }[]`, with the tiers and thresholds from Global Constraints
  - `interface RankBadge { tier: RankTier; unranked: boolean }`
  - `tierFor(rating): RankTier`
  - `rankBadge(rating, rankedPlayed): RankBadge` (`unranked` when `rankedPlayed < 5`)
  - Constants:
    - `START_RATING = 1000`
    - `RANKED_MIN_GAMES = 5`
    - `PAIR_WINDOW_MS = 600_000`
    - `MATCH_GOLD_CAP = 100`
    - `DAILY_GOLD_SOFT_CAP = 1000`
    - `RENAME_COOLDOWN_MS = 30 * 86_400_000`
  - `expectedScore(teamRating, otherRating): number`
  - `kFactor(rankedPlayed): number` (40 if `< 10`, else 24)
  - `nextRating(rating, rankedPlayed, expected, score: 0 | 0.5 | 1): number` (rounded, floored at 0)
  - `teamRating(ratings: number[]): number` (the mean)
  - `matchGold(p: { won: boolean; draw: boolean; damage: number; kills: number; forfeited: boolean }): number`
  - `applyDailyCap(award, goldDay: string | null, goldToday, now): { award; goldDay; goldToday }`:
    - Day key is `new Date(now).toISOString().slice(0, 10)`.
    - A day key different from `goldDay` resets the counter.
    - When `goldToday >= 1000` before the award, the award is `floor(award / 2)`.

- [ ] **Step 1: Write failing tests:**
  - tier boundaries (899 → kitten, 900 → alley-cat, 1900 → lion-heart)
  - `unranked` below 5 games
  - Elo:
    - equal teams with a win gives +20 at K=40 (expected 0.5)
    - floor at 0
    - K switches after 10 games
  - `matchGold`:
    - win, 1300 dmg, 1 kill → 20+30+13+5 = 68
    - cap at 100
    - forfeit gives 0
  - `daily cap halves after 1000`
  - `daily cap resets on a new UTC day`
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run and expect PASS.
- [ ] **Step 5:** Commit `feat(shared): rank tiers, elo and gold rules`.

---

### Task 3: Cookies, auth sessions, `/auth/me`, logout and the dev provider

**Files:**
- Create: `server/src/auth/cookies.ts`, `server/src/auth/router.ts` (dev provider only for now)
- Modify:
  - `server/src/app.ts`: route `/auth/*` before static, add options, and put `store` on Ctx.
  - `server/src/index.ts`: env → options (`DATA_DIR`, `PUBLIC_URL`, `SESSION_SECRET`, `PAW_DEV_AUTH`). Refuse `PAW_DEV_AUTH` in production.
  - `client/vite.config.ts`: proxy `/auth` → :3000.
- Test: `server/test/auth.test.ts`

**Interfaces:**
- Consumes: `Store` (Task 1).
- Produces:
  - `GameServerOptions` gains:
    - `dataFile?: string` (default `':memory:'` in tests; `index.ts` passes `${DATA_DIR}/pawtillery.db`)
    - `publicUrl?: string`
    - `sessionSecret?: string` (default: random per process)
    - `devAuth?: boolean`
    - `providers?: ProviderConfig[]` (Task 4)
    - `fetchImpl?: typeof fetch` (Task 4 tests)
  - `Ctx` gains:
    - `store: Store`
    - `accountOfSocket(socket): AccountRow | null`. This is resolved once at connection from the `paw_sid` cookie. A pending signup gives null, and the pending state is available through `pendingOfSocket`.
    - `onAccountBound: Array<(playerId: string, account: AccountRow) => void>`. Empty here; Task 4 calls it, Task 5 fills it.
  - `cookies.ts`:
    - `parseCookies(header?: string): Record<string, string>`
    - `serializeCookie(name, value, opts: { maxAgeSec; httpOnly; secure; sameSite: 'Lax'; path: '/' })`
    - `sign(value, secret)` / `unsign(signed, secret): string | null` (HMAC-SHA256, base64url)
  - Routes:
    - `GET /auth/me`: every response body includes `providers: string[]` (enabled provider ids, including `dev` when `devAuth`).
      - signed-in: 200 `{ account: AccountSummary }`
      - pending: 200 `{ pendingSignup: { provider } }`
      - otherwise 401
      - Sliding refresh: `touchSession` and re-set the cookie.
    - `POST /auth/logout`: 204. Deletes the session row and clears the cookie.
    - `GET /auth/dev/start?user=<id>&guest=<token>`: only when `devAuth`, else 404. Redirects to `/auth/dev/callback?code=<user>&state=…`, using the same state-cookie mechanism as real providers so the whole path is exercised.
    - `GET /auth/:provider/callback`: shared callback logic, specified in Task 4. For dev, the user id is the `code` value.
  - `AccountSummary` (in `shared/src/protocol.ts`): `{ id; nickname; look; rating; rankedPlayed; rank: RankBadge; gold; providers: string[]; renameAvailableAt: number | null }`

- [ ] **Step 1: Write failing tests** (dev provider, `fetch` against `startTestServer({ devAuth: true })`):
  - `GET /auth/me without cookie → 401`
  - `dev sign-in of a new identity without guest → pending signup cookie and /?signup=1 redirect`
  - `logout clears session`
  - `cookie is httpOnly and SameSite=Lax; Secure only with trustProxy/https`
  - `dev routes 404 without devAuth`
  - `index refuses PAW_DEV_AUTH with NODE_ENV=production` (unit-test the option builder function exported from `index.ts`)
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run and expect PASS. Run the full server suite, which must be unchanged.
- [ ] **Step 5:** Commit `feat(server): cookie sessions, /auth/me, logout and dev sign-in`.

---

### Task 4: OAuth providers (Google, Discord) and callback logic

**Files:**
- Create: `server/src/auth/providers.ts`
- Modify: `server/src/auth/router.ts`
- Test: `server/test/oauth.test.ts`

**Interfaces:**
- Produces:
  - `interface ProviderConfig { id: 'google' | 'discord' | 'dev'; authorizeUrl; tokenUrl; userUrl; clientId; clientSecret; scope: string; userIdFrom(json): string }`
    - Google: `https://accounts.google.com/o/oauth2/v2/auth`, `https://oauth2.googleapis.com/token`, `https://openidconnect.googleapis.com/v1/userinfo`, scope `openid`, user id from `sub`.
    - Discord: `https://discord.com/oauth2/authorize`, `https://discord.com/api/oauth2/token`, `https://discord.com/api/users/@me`, scope `identify`, user id from `id`.
  - `providersFromEnv(env): ProviderConfig[]`, which includes only providers whose credentials are set
  - `GET /auth/:provider/start?guest=<token>`:
    - Rate-limited per IP: reuse `helloLimiter` keyed `auth:<ip>`.
    - Creates `state` (32 random bytes) and a PKCE verifier (S256 challenge).
    - Sets the signed cookie `paw_oauth` = `{ state, verifier, provider, guest, exp: now + 10 min }`.
    - Responds 302 to the authorize URL with `redirect_uri = ${publicUrl}/auth/${provider}/callback`.
  - `GET /auth/:provider/callback?code&state`:
    1. Verify the `paw_oauth` cookie's signature, its expiry, and that its `state` and `provider` match. Clear it. On any failure → 302 `/?auth_error=state`.
    2. Exchange the code at `tokenUrl` (`fetchImpl`, form-encoded, with the verifier), then GET `userUrl` with the bearer token, then call `userIdFrom`. On failure → `/?auth_error=provider`.
    3. If the identity is already linked: if the request already has a signed-in session for a different account → `/?auth_error=provider-already-linked`. Otherwise sign in: create a session cookie for that account → `/`.
    4. If the identity is new and the request has a signed-in session → link it to that account → `/?linked=<provider>`.
    5. If the identity is new and `guest` names a live registry session whose nickname isn't taken by an account:
       - Create the account from the guest's nickname and look, and link the identity.
       - Create the session cookie.
       - Call `ctx.onAccountBound` hooks (Task 5) with `(guestPlayerId, account)`.
       - → `/?saved=1`.
    6. Otherwise create a pending session and cookie → `/?signup=1`.

- [ ] **Step 1: Write failing tests.** Inject a fake provider (`providers: [fakeProvider]`) plus `fetchImpl` stubbing the token and user endpoints.
  - `start redirects with S256 challenge and state cookie`
  - `callback rejects bad state` (missing cookie, wrong state, expired, wrong provider)
  - `callback signs in an existing identity`
  - `callback links a second provider to the signed-in account`
  - `provider-already-linked`
  - `guest upgrade keeps nickname and look`
  - `guest upgrade with a reserved nickname → pending signup`
  - `token exchange failure → auth_error=provider`
  - `providersFromEnv only includes configured providers`
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run and expect PASS.
- [ ] **Step 5:** Commit `feat(server): google and discord oauth with pkce`.

---

### Task 5: Accounts on the socket

**Files:**
- Create: `server/src/accounts.ts`
- Modify:
  - `server/src/app.ts`: at connection, resolve the account from the cookie. In `hello`, use the account. Check Origin. Wire `registerAccounts`.
  - `server/src/players.ts`: `PlayerProfile` carries `accountId`/`rank`. Add `bindAccount(playerId, profile)`. Make it one session per account.
  - `shared/src/protocol.ts`: new events, errors and fields.
- Test: `server/test/accounts.test.ts`

**Interfaces:**
- Consumes: `Store`, `rankBadge`, `AccountSummary`.
- Produces:
  - `PlayerProfile` adds `accountId?: string` and `rank?: RankBadge`. `id` remains the session-scoped player id.
  - `hello` behaviour:
    - With a signed-in account on the socket, the profile's nickname and look come from the account, and `accountId` and `rank` are set. The payload's nickname and look are ignored.
    - If that account already has a live or in-grace registry session, this hello **takes it over**: same player id, old socket disconnected, exactly like a token takeover.
    - A guest hello with a nickname that `store.isNicknameTaken` reports → `nickname-reserved`.
    - After hello, emit `account.state` (an `AccountSummary`) to signed-in sockets.
  - **Origin check:** when the handshake carries a `paw_sid` cookie, the handshake `Origin` must equal `publicUrl`'s origin or the request's own host. In non-production it may also be `http://localhost:5173`. Otherwise treat the socket as a guest and ignore the cookie.
  - `ctx.onAccountBound: Array<(playerId, account: AccountRow) => void>`:
    - Called after a guest upgrade.
    - Updates the live registry profile with `bindAccount`.
    - Updates the room member's nickname and look and broadcasts (lobby).
    - Emits `account.state` to that player's socket.
  - New ClientToServer events (all acked):
    - `account.finishSignup {nickname, look}`: pending sessions only. Creates the account, links the pending identity, attaches the session, binds it to this live player, and acks `AccountSummary`.
    - `account.rename {nickname}`: blocked by the 30-day cooldown (`rename-too-soon`) and by reserved nicknames.
    - `account.setLook {look}`
    - `account.delete {confirm: 'DELETE'}`: deletes the account, then runs the same path as `session.end`: forfeit or leave, free the session, disconnect.
    - `profile.get {accountId}` → `{ nickname; look; rank; stats; history: HistoryRow[] (20); position: number | null; isSelf }`. Rating is included only if `isSelf`.
    - `leaderboard.get {}` → `{ top: { accountId; nickname; look; rank; rating? }[]; me: { position; rating } | null }`. `rating` is omitted for others.
  - Error codes: `not-signed-in`, `nickname-reserved`, `rename-too-soon`, `provider-already-linked`, `ranked-requires-account`.
  - ServerToClient: `account.state AccountSummary`.

- [ ] **Step 1: Write failing tests.** Sign in through the dev provider using a fetch cookie jar, then pass `extraHeaders: { cookie }` and `origin` to the socket.
  - `hello with account cookie uses account nickname/look and sets accountId`
  - `one live session per account` (the second device takes over the same player id; the first socket gets disconnected)
  - `guest cannot use a reserved nickname`
  - `finishSignup creates account and binds the live player`
  - `guest upgrade updates the room member in place`
  - `rename cooldown`
  - `setLook persists`
  - `delete account removes data and ends session`
  - `cookie ignored from a foreign Origin`
  - `profile.get hides rating for others`
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run and expect PASS. Run the full suite.
- [ ] **Step 5:** Commit `feat(server): accounts on the socket`.

---

### Task 6: Ranked rooms

**Files:**
- Modify: `server/src/room.ts`, `server/src/lobby.ts`, `shared/src/protocol.ts`
- Test: `server/test/ranked-rooms.test.ts`

**Interfaces:**
- Produces:
  - `RoomState.ranked: boolean` and `RoomSummary.ranked: boolean`
  - `RoomMember.accountId?: string` and `RoomMember.rank?: RankBadge`, kept in sync on `onAccountBound` and on `account.setLook`
  - `room.settings { ranked?: boolean }`:
    - Host only.
    - Turning it on requires every member to be signed in, otherwise `ranked-requires-account`.
    - Readies reset, as with other settings.
  - `room.join` / `room.quickJoin`:
    - A guest joining a ranked room → `ranked-requires-account`.
    - Quick join skips ranked rooms for guests.
  - `canStart` for ranked rooms also requires:
    - equal team sizes
    - every member signed in (still)

- [ ] **Step 1: Write failing tests:**
  - `host can enable ranked when all signed in`
  - `ranked refused with a guest present`
  - `guest cannot join ranked room`
  - `ranked start requires equal teams`
  - `member rank badge shown in room.state`
  - `quickJoin skips ranked rooms for guests`
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run and expect PASS.
- [ ] **Step 5:** Commit `feat(server): ranked rooms`.

---

### Task 7: Rewards on match end

**Files:**
- Create: `server/src/rewards.ts`
- Modify:
  - `server/src/match-runner.ts`: add a hook `onResult(result, forfeited: Set<string>)`, called once before `match.end` is emitted.
  - `server/src/matches.ts`: wire `RewardsService`. Snapshot the room's `ranked` flag and each player's `accountId`/`vehicle` at start, since members can leave.
  - `shared/src/protocol.ts`: `match.rewards`.
- Test: `server/test/rewards.test.ts`

**Interfaces:**
- Produces:
  - `class RewardsService { constructor(store: Store, now: () => number); applyMatch(input: { result: MatchResult; ranked: boolean; mapId: MapId; players: { playerId; accountId?: string; team: TeamId; vehicle: VehicleId }[]; forfeited: Set<string> }): MatchRewardsMessage }`
  - `MatchRewardsMessage = { perPlayer: { playerId; gold; ratingBefore?; ratingAfter?; rankBefore?: RankBadge; rankAfter?: RankBadge }[] }`
  - Rules, all applied in **one** `store.transaction`:
    - Only players with an `accountId` that still exists get anything.
    - **Outcome:** each player's outcome comes from `result.winner` vs their team. A player in `forfeited` counts as a loss, whatever their team's outcome.
    - **Stats:** increment matches, W/L/D, kills, damage and shots from `result.players`, plus the per-vehicle count. When ranked, increment the ranked counters too.
    - **Gold:** `matchGold`, then `applyDailyCap`. Forfeiters get 0.
    - **Ranked rating:**
      - Team ratings are the mean of the account ratings captured at match start.
      - `nextRating` per player.
      - Pair anti-farm: for each cross-team pair of accounts, if `pairCountedSince(a, b, now − 10 min)`, that player's rating change is skipped if ANY of their opponent pairs was counted recently. Then record all pairs.
      - `rankedPlayed` increases only when the rating moved.
    - **History:** add a history row per account.
  - `matches.ts`: on `onResult`, call `applyMatch` and emit `match.rewards` to the room channel. Failures are logged and the match still ends normally, with nothing written thanks to the transaction rollback.
  - The runner never calls `onResult` when disposed without a result.

- [ ] **Step 1: Write failing tests.** Use a real 1v1 through the server, with dev accounts on a file-backed temp DB, or call `RewardsService` directly for the maths.
  - `ranked win: winner +Δ, loser −Δ, both get history and gold`
  - `casual match: stats and gold only`
  - `forfeit counts as loss and earns 0 gold`
  - `delete account mid-match forfeits` (and the others' history still records the match)
  - `pair anti-farm window`
  - `gold_today resets on day change`
  - `disposed runner writes nothing`
  - `failure in applyMatch rolls back and the match still ends`
  - `persists across a restart` (close the server, start a new one on the same `dataFile`, and `/auth/me` shows the new rating)
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run and expect PASS, then run the full suite 2×.
- [ ] **Step 5:** Commit `feat(server): match rewards — elo, gold, stats, history`.

---

### Task 8: Client account flows

**Files:**
- Create: `client/src/account.ts`, `client/src/screens/signup.ts`
- Modify: `client/src/app.ts`, `client/src/screens/nickname.ts`, `client/src/screens/lobby.ts`, `client/src/net.ts`, `client/src/styles.css`
- Test: `client/test/account.test.ts`, `client/test/signup.test.ts`

**Interfaces:**
- Produces:
  - `account.ts`:
    - `fetchMe(): Promise<{ account?: AccountSummary; pendingSignup?: { provider } } | null>`
    - `signInUrl(provider, guestToken?)`
    - `signOut(): Promise<void>` (POST `/auth/logout`, then reload to the nickname screen)
    - `enabledProviders()`. Source: the `providers` field of `/auth/me` (Task 3).
  - `AppContext.account: AccountSummary | null`, updated on `account.state`.
  - **Boot:**
    - Call `/auth/me` first.
    - If signed in, auto-hello (no nickname form) straight to lobby/room/match.
    - If a signup is pending (or `?signup=1`), show the signup screen (nickname + look picker reused from the nickname screen), then `account.finishSignup`.
    - Show the `?auth_error=…`, `?saved=1` and `?linked=…` notices, then strip the query from the URL.
  - **Nickname screen:**
    - Google and Discord buttons (official brand styling), shown only for enabled providers.
    - A dev button when `dev` is enabled.
    - "Play as guest" stays the primary action.
  - **Lobby header:**
    - Guest: "Save progress ⭐" (links to `signInUrl(provider, token)` through a small provider chooser).
    - Signed in: rank badge, nickname, gold 🪙, a profile button and "Sign out". "Change cat" becomes `account.setLook` for accounts.
  - Friendly text for the new error codes.

- [ ] **Step 1: Write failing tests** (jsdom + FakeSocket + stubbed fetch):
  - `signed-in boot skips nickname form`
  - `pending signup shows signup step and calls finishSignup`
  - `auth_error notice shown and query stripped`
  - `guest header shows Save progress; account header shows gold and badge`
  - `sign out calls /auth/logout`
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run and expect PASS. Then do a manual check: `PAW_DEV_AUTH=1 npm run dev`, sign in with the dev provider in a Playwright page, and save screenshots of the nickname screen, signup and lobby header.
- [ ] **Step 5:** Commit `feat(client): sign-in, save progress and account header`.

---

### Task 9: Rank badges (art)

**Files:**
- Create: `client/src/art/rank.ts`
- Modify: `client/src/art/index.ts` (export `drawRankBadge`), `client/src/art-gallery.ts` (badge row), and the places that render badges (Task 10 adds the rest)
- Test: `client/test/rank-art.test.ts`

**Interfaces:**
- Produces:
  - `drawRankBadge(ctx, badge: RankBadge, x, y, size)`. Eight distinct, original, cat-themed insignia in the Phase 1 style, with bold `#2a1a10` outlines. The tier progression should be visually obvious. One possible direction: paw-print, then collar tag, then bell, and so on up to a lion mane crest. The unranked style is a grey "?" tag.
  - `rankBadgeCanvas(badge, cssSize): HTMLCanvasElement`, a DPR-aware DOM helper cached by tier and size.

- [ ] **Step 1: Write failing test:** for every tier and for unranked, the mock context gets more than 20 calls, never throws, and leaves canvas state balanced.
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run and expect PASS. Then do a visual check: screenshot `art.html` (dev) with the badge row at 32, 64 and 128 px, and iterate. Save the screenshots to `.superpowers/screenshots-phase2/`.
- [ ] **Step 5:** Commit `feat(client): rank insignia`.

---

### Task 10: Profile, leaderboard, ranked toggle and rewards UI

**Files:**
- Create: `client/src/screens/profile.ts`, `client/src/screens/leaderboard.ts`
- Modify:
  - `client/src/screens/room.ts`: Ranked toggle and member badges.
  - `client/src/screens/lobby.ts`: Leaderboard button, plus badges and a 🏆 marker on ranked rooms.
  - `client/src/screens/results.ts`: listen for `match.rewards` and show rating change and gold, with "saving…" until it arrives.
  - `client/src/battle/scene.ts`: a small badge on name plates via `drawRankBadge`.
  - `client/src/styles.css`
- Test: `client/test/profile.test.ts`, `client/test/leaderboard.test.ts`, extend `client/test/results-screen.test.ts` and `room-screen.test.ts`

**Interfaces:**
- Consumes: `profile.get`, `leaderboard.get`, `match.rewards`, `RoomState.ranked`, `RoomMember.rank`.
- Produces:
  - `openProfile(ctx, accountId)`: a modal showing the badge, nickname, the portrait (`catPortrait`), stats with a win rate, favourite vehicle, the last 20 matches, and position. Rating appears only on the player's own profile. On their own profile it also has Rename, Link the other provider, Sign out and Delete account (with a typed `DELETE` confirmation).
  - `openLeaderboard(ctx)`: the top 100 with badge, nickname and portrait, plus the player's own row pinned if they're outside the top 100.
  - Any nickname of a signed-in player in the lobby, room member cards, results rows or leaderboard opens their profile. Text only, XSS-safe.

- [ ] **Step 1: Write failing tests:**
  - `profile hides rating for others`
  - `leaderboard pins own row`
  - `results show +Δ and gold after match.rewards, 'saving…' before`
  - `ranked toggle disabled with explanation when a guest is present`
  - `delete requires typing DELETE`
- [ ] **Step 2:** Run and expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run and expect PASS. Then do a manual check with two dev accounts in Playwright contexts: a ranked 1v1, then the results, profile and leaderboard, at desktop and phone landscape. Save the screenshots and iterate.
- [ ] **Step 5:** Commit `feat(client): profile, leaderboard, ranked rooms and rewards`.

---

### Task 11: E2E, Docker volume and docs

**Files:**
- Create: `e2e/ranked.spec.ts`
- Modify: `e2e/playwright.config.ts` (webServer env `PAW_DEV_AUTH=1`, `DATA_DIR` = a temp dir, `NODE_ENV` not production), `Dockerfile` (`VOLUME /app/data`, `ENV DATA_DIR=/app/data`), `README.md`, `.dockerignore` (add `data/`)

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the failing e2e test.** Two contexts sign in with the dev provider as `alice` and `bob`. Alice creates a room on `e2e-flat`, turns on Ranked, Bob joins, they play to the end using the Phase 1 aiming helper (extract it into `e2e/helpers.ts`).
  - Both results screens show a rating change and gold.
  - The restart part: stop the webServer's process, which isn't possible with `webServer`. So this spec starts its own server process via `child_process` on port 4101 with the same `DATA_DIR`, kills it, restarts it, and asserts that `/auth/me` for Alice shows `rankedPlayed: 1` and the new rating.
- [ ] **Step 2:** Run `npm run e2e` and expect FAIL until the wiring is complete.
- [ ] **Step 3:** Finish any wiring the test exposes.
- [ ] **Step 4:** Run `npm run e2e` 2× and `npm test`, and expect PASS.
- [ ] **Step 5:** Update the README:
  - A "Phase 2: accounts" section.
  - How to register a Google OAuth client and a Discord app, with redirect URIs `${PUBLIC_URL}/auth/google/callback` and `${PUBLIC_URL}/auth/discord/callback`.
  - All env vars.
  - The data volume and backups, with a **loud** warning that deleting the volume deletes every account.
  - `PAW_DEV_AUTH` for local development only.
  - The privacy note: only provider user ids are stored, and account deletion is available.
- [ ] **Step 6:** Commit `test: ranked e2e with persistence; docs and docker volume for accounts`.
