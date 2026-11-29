# Pawtillery Phase 2: Accounts, Stats, Rank Ladder, Gold

Date: 2026-11-23
Status: Approved in conversation. The owner chose "guest first, save later" and asked the designer to make the remaining calls. Those calls are marked **(designer's call)**.
Builds on: `docs/superpowers/specs/2026-11-22-cat-artillery-design.md` (Phase 1)

## 1. Intent

Players return. Phase 2 gives them a reason to and a place to keep what they earn:
- an account that carries over between visits and devices;
- saved stats;
- a rank on a ladder;
- gold earned from matches. Gold is spent in the Phase 3 shop, so in Phase 2 it only accumulates and is shown.

Entry stays frictionless. Anyone can still play instantly with just a nickname, as in Phase 1. A player who wants to keep their progress links a Google sign-in. Google is the only sign-in provider (owner's decision).

## 2. Goals, non-goals, anti-goals

**Goals**
- Guests play exactly as today.
- A guest can **save progress**, and a returning player can **sign in**, with Google.
- Accounts are persistent. They survive server restarts and can be used on any device.
- Signed-in players accumulate stats and gold from every match. In ranked matches they also gain or lose rating, which maps to a visible rank.
- A global leaderboard and a profile card per player.
- Account deletion: a player can delete their account and all its data.

**Non-goals for Phase 2**
- Spending gold. That's the Phase 3 shop.
- Guilds, friends lists, direct messages.
- Email or password accounts. Email verification and password reset are out.
- Seasons and rating resets.
- Multiple server processes or regions. The game stays a single process with a local database file.
- Moderation tooling (bans, reports) beyond what Phase 1 has.

**Anti-goals** (these would count as failure even if the feature works)
- Forcing sign-up before a stranger can play.
- A ladder that's easy to farm: alt accounts feeding wins, or a player quitting to dodge a loss.
- Losing a player's rank or gold on a server restart or deploy.
- Storing passwords, or any personal data beyond what sign-in needs.
- Rank names, insignia or art that copy an existing game. Everything stays original and cat-themed.

## 3. Constraints

- Builds on the Phase 1 stack: TypeScript monorepo (`shared/`, `server/`, `client/`), Node 22, Socket.IO, Vite, vanilla DOM.
- The single server process stays authoritative. Rating, gold and stats are computed only on the server, from the server's `MatchResult`.
- OAuth needs app registrations the **owner** must create: a Google Cloud OAuth client. It also needs a public HTTPS origin for the redirect URLs. Until those exist, a **dev sign-in provider** (local only, disabled in production) lets the whole flow be developed and tested.
- Phones are first-class, so the sign-in flow must work in mobile browsers. Use a full-page redirect, not popups.

## 4. Approaches considered (login)

| Approach | Trade-off | Decision |
|---|---|---|
| Username + password | Self-contained, but means storing password hashes, defending against brute force, and running an email service for recovery | Rejected |
| Sign in with Google/Discord only | No passwords, smooth on phones, but forces sign-up before play | Rejected (anti-goal) |
| **Guest first, link Google to save** (owner later dropped Discord: Google only) | Keeps instant play and gives real accounts. Needs a guest → account upgrade path | **Chosen by the owner** |

## 5. Design

### 5.1 Identity model

- **Guest:** exactly Phase 1. An in-memory session with a token in localStorage, a nickname and a look. Earns nothing persistent.
- **Account:** a row in the database, with:
  - `id`, a stable UUID; this becomes the `PlayerProfile.id` while signed in
  - `nickname`, unique and case-insensitive
  - `look`
  - `rating`, `gold`, stats
  - `created_at`, `last_seen_at`
- **Linked identities:** a separate table of `(provider, provider_user_id) → account_id`. Providers are `google`, plus `dev` in development only. The table stays provider-generic so another provider could be added later.
- **Personal data stored:** only the provider's user id **(designer's call)**. No email address or avatar URL is stored.
- **Signed-in session:**
  - After OAuth the server sets an **httpOnly, Secure, SameSite=Lax cookie** holding a random session id. The database stores a SHA-256 hash of it with a 30-day sliding expiry.
  - The Socket.IO handshake reads this cookie. If it's valid, `hello` binds the socket to the account profile, using the account's nickname and look. The payload's nickname is ignored.
  - The Phase 1 reconnect token and grace logic still apply on top of this, unchanged.
- **Nicknames:**
  - Registered nicknames are **reserved**. A guest can't take a nickname that belongs to an account (`nickname-taken`).
  - A guest who saves progress keeps their current nickname if it's free in the accounts table. Otherwise they pick another one during the link step.
  - Account holders can rename once every 30 days **(designer's call)**.
- **Look:** signed-in players can change coat and scarf from the lobby, and the change is saved to the account.

### 5.2 Sign-in and save-progress flows

- **Entry points:**
  - **Nickname screen:** a "Sign in with Google" button, below Play.
  - **Lobby header (guest):** "Save progress".
  - **Lobby header (signed in):** shows the account's rank badge and gold, a profile button, and "Sign out".
- **OAuth:**
  - Server-side authorization-code flow with PKCE and a `state` value, at `/auth/:provider/start` and `/auth/:provider/callback`.
  - After the callback the server redirects back to `/` with the session cookie set.
- **First sign-in for a new provider identity:**
  - If the request carries a guest session token, the guest's current nickname and look seed a **new account**. If the nickname is taken, the client shows a "choose a nickname" step before the account is finalized.
  - Without a guest session, the player picks a nickname and look on that same step.
- **Already signed in:** completing Google sign-in as a different Google identity switches the browser to that identity's account (or starts its signup). With one provider there is no account linking or merging **(designer's call)**.
- **Mid-match:** sign-in is not offered during a match. "Save progress" is available in the lobby and room screens only. Saving progress doesn't change the player's seat in a waiting room: the room member's profile is updated in place.
- **Sign out:** clears the cookie, deletes the session row, and returns the player to the nickname screen.
- **Delete account:** from the profile, with a typed confirmation. It deletes the account, its identities, its sessions and its stats, then signs out. Other players' own history rows keep the match (history rows don't list other participants in Phase 2).

### 5.3 Ranked vs casual matches

- A room has a new setting, **Ranked (on/off)**. Only the host can change it, and it's only allowed when **every member is signed in**.
  - While Ranked is on, guests can't join (`ranked-requires-account`).
  - The Start button stays disabled unless everyone is still signed in.
- **Rating moves only in ranked matches.** Stats and gold accrue in **every** match for signed-in players **(designer's call)**, so casual play with guests is still rewarded.
- **Ranked eligibility checks (designer's call):**
  - Teams must be the same size. Uneven ranked matches aren't allowed.
  - At most one ranked match per pair of players counts toward rating every 10 minutes. Gold and stats still count, but this limits win-trading.

### 5.4 Rating and rank (designer's call)

- **Elo, team-averaged.** Every account starts at 1000.
  - For a ranked match, each team's rating is the mean of its members' ratings.
  - Expected score: `E = 1 / (1 + 10^((R_other − R_team)/400))`.
  - Each member gets `Δ = K × (S − E)`, with S = 1 for a win, 0.5 for a draw, 0 for a loss.
  - K = 40 for an account's first 10 ranked matches, then 24.
  - The floor is 0. Rating is stored as an integer.
- **Forfeits:** a player who forfeits a ranked match, whether by leaving or by grace expiry, counts as a **loss**, even if their team goes on to win.
- **Ranks:** eight original, cat-themed tiers by rating, each with an insignia drawn in code in the Phase 1 art style. The tiers are:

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

- **Unranked badge:** shown until the player has completed 5 ranked matches.
- **Where the rank badge appears:** next to the nickname in the lobby header, on room member cards, on battle name plates (small), on results rows and on the leaderboard.
- **Results screen:** ranked matches show each player's rating change, e.g. "+18".

### 5.5 Gold (designer's call)

- Gold is awarded per match to signed-in players:
  - participation: 20
  - win: +30 (draw: +15)
  - damage dealt: +1 per 100
  - kills: +5 each
- Per-match cap: 100. Forfeiting earns 0.
- No daily cap: players can grind as much as they like (owner's decision). Anti-farming instead: a match pays gold only if it lasted at least 3 turns.
- Gold is shown in the lobby header and on the results screen ("+45 🪙"). Nothing spends it in Phase 2.

### 5.6 Stats

**Per account:**
- matches played, wins, losses, draws
- ranked versions of all of the above
- kills, damage dealt, shots fired, direct hits if available
- favourite vehicle (most played)
- per-vehicle matches played

**Match history:** the last 20 matches, with date, map, mode, team, result, rating change, gold earned and damage.

The profile card is reachable by tapping any signed-in player's name in the lobby, room, results or leaderboard. It shows the rank badge, rating (shown on the player's own profile only), stats and recent matches.

### 5.7 Leaderboard

- The top 100 by rating, among accounts with at least 5 ranked matches.
- Reached from the lobby. The signed-in player's own position is shown even if they're outside the top 100.
- Cached on the server and refreshed at most every 30 s.

### 5.8 Persistence (designer's call)

- **SQLite** via `better-sqlite3`, chosen over `node:sqlite`, which still prints an ExperimentalWarning on Node 22. One file at `DATA_DIR/pawtillery.db`, with `DATA_DIR` defaulting to `./data`, gitignored. WAL mode.
- Schema changes are plain numbered SQL migrations, applied at startup and recorded in a `migrations` table.
- Writes: all match results are applied in **one transaction per match end**, so a crash can't half-apply a match.
- Docker: the README and Dockerfile declare a `/app/data` volume. Deleting it loses all accounts, so this must be documented loudly.
- Backups: Phase 2 has none beyond the advice in the README. Recommend that the host snapshot the volume.

### 5.9 Protocol and server changes

- **New HTTP routes:** `/auth/:provider/start`, `/auth/:provider/callback`, `/auth/logout` (POST), `/auth/me` (GET; returns the account summary or 401).
- **New Socket.IO events (client → server, with ack):**
  - `account.finishSignup {nickname, look}`
  - `account.rename {nickname}`
  - `account.setLook {look}`
  - `account.delete {confirm: 'DELETE'}`
  - `profile.get {accountId}`
  - `leaderboard.get {}`
  - `room.settings` gains `ranked?: boolean`
- **New server → client events:**
  - `account.state` (own account summary, sent after hello and after changes)
  - `match.rewards {perPlayer: {playerId, ratingBefore?, ratingAfter?, gold, rankBefore?, rankAfter?}[]}`. Sent after `match.end` once the database write is done.
- **`PlayerProfile` additions:** `accountId?: string` and `rank?: RankBadge` (`{tier, unranked}`). Other players see only the rank tier, never the exact rating.
- **New error codes:**
  - `ranked-requires-account`
  - `nickname-reserved`
  - `rename-too-soon`
  - `not-signed-in`
- **Hooks:** the existing `createPlayerProfile` / hello path loads the account when the handshake cookie is valid. `MatchRunner`'s end flow calls a new `RewardsService.applyMatch(result, ranked, forfeits)`. It writes atomically and then emits `match.rewards`.
- **Security:**
  - Rate-limit the OAuth start routes per IP, reusing the Phase 1 limiter.
  - Session ids are 256-bit random values, stored hashed.
  - Cookies are `Secure` whenever the request is HTTPS or `TRUST_PROXY` is set.
  - OAuth `state` and the PKCE verifier are kept in a short-lived signed cookie.
  - Socket.IO checks the `Origin` header for cookie-authenticated handshakes, to prevent cross-site use.

### 5.10 Configuration

| Variable | Purpose |
|---|---|
| `PUBLIC_URL` | e.g. `https://pawtillery.example`; used to build redirect URLs |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth client |
| `SESSION_SECRET` | signs the short-lived OAuth state cookie |
| `DATA_DIR` | where the database file lives |
| `PAW_DEV_AUTH=1` | enables the dev provider; refused at startup if `NODE_ENV=production` |

Providers without credentials are hidden in the UI.

### 5.11 UI additions (Phase 1 art direction)

- **Nickname screen:** a "Sign in with Google" button. This is Google's standard button, as their brand rules require, and not imitations. A dev sign-in button appears only when `PAW_DEV_AUTH` is set.
- **Lobby header:**
  - guest: "Save progress ⭐"
  - signed in: rank badge, nickname, gold 🪙, profile and sign out
  - all: a Leaderboard button
- **Room:** a Ranked toggle for the host, disabled with an explanation when it isn't allowed. Member cards show rank badges.
- **Results:** rating change and gold earned per player, arriving with `match.rewards`. If it arrives late, the screen shows "saving…".
- **Profile modal** and **leaderboard modal**, in the same cel-shaded style. Both must be readable on a phone in landscape.
- **Rank insignia:** eight badges drawn in code in the art kit (`art.drawRankBadge(ctx, tier, size)`).

## 6. Quality bar

- **Unit tests:** Elo maths, tier mapping, gold formula and caps, the anti-farming window, migrations, and repository functions (in-memory SQLite).
- **Server tests:**
  - dev-provider sign-in (account creation, guest upgrade keeping the nickname, reserved nicknames)
  - cookie-authenticated hello
  - ranked gating
  - rewards written atomically, including a forfeit counting as a loss
  - persistence across a server restart using the same `DATA_DIR`
  - account deletion
  - leaderboard ordering
- **E2E:** two dev-provider accounts play a ranked 1v1 to the end. Both see rating changes and gold. After a server restart, both still have their new rating.
- **No secrets in the repo.** The README documents how to register the Google OAuth client.

## 7. Left to the builder

- Module layout inside `server/src` (e.g. `db/`, `auth/`, `rewards/`).
- Exact SQL schema, column names and indexes.
- The visual design of badges and modals, within the art direction.
- Leaderboard pagination details beyond the top 100.
