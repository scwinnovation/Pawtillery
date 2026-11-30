# Pawtillery

Pawtillery is a browser-based, online, turn-based artillery game set in a garden and a kitchen. Players pick a
nickname, meet in a lobby, form teams in a room (1v1 up to 4v4) and take turns lobbing shots
across destructible maps as a vegetable (an avocado, tomato, corn cob or golden mushroom) riding crate tanks, pod launchers, salad slingers and other kitchen-and-garden contraptions,
judging angle and power against the wind and managing turn order through a delay system. It is
an original game: its name, vegetable characters, vehicles, art, maps and sounds are our own. It runs on desktop
and phone browsers.

## Requirements

- Node 22 (with npm 10 or later)

## Develop

```sh
npm install
npm run dev     # server on :3000 (tsx watch), client on http://localhost:5173 (Vite, proxies /socket.io)
npm test        # unit tests: vitest, projects shared, server, client
npm run e2e     # builds the client, then Chromium browsers play a guest 1v1 (desktop vs phone) and a ranked 1v1 (Playwright)
```

To try accounts locally without Google, start the server with the dev sign-in provider:
`GAME_DEV_AUTH=1 npm run dev`. The nickname screen then has a **Dev sign-in** field that signs
you in as whatever user id you type. It is for local development only, and the server refuses
to start with it when `NODE_ENV=production`. Local accounts go to `./data/game.db`
(gitignored). The vegetable re-theme starts a fresh database: if the data directory still holds
the old `pawtillery.db`, the server logs one line about it and leaves it untouched, and accounts
start over in `game.db`.

The dev server also serves the art kit gallery at http://localhost:5173/art.html. The
production build leaves it out.

`npm run e2e` starts the built server on port 4100 with `GAME_E2E=1` and `GAME_DEV_AUTH=1`, on
a fresh temporary `DATA_DIR`. `GAME_E2E` mode uses a fixed match seed and allows a flat test map
(`e2e-flat`), which the room form offers only when the page URL has `?e2e`. Never set
`GAME_E2E` in production. The ranked test (`e2e/ranked.spec.ts`) runs a second server of its own
on a free port, because it restarts that server to check that accounts, ratings and gold
survive. The tests use Playwright's Chromium. If it is missing, run
`npx playwright install chromium`.

## Build and run in production

```sh
npm ci
npm run build             # client into client/dist
PORT=8080 npm start       # one Node process: the game server plus the built client (PORT defaults to 3000)
```

`npm start` runs the server's TypeScript with `tsx` (a dev dependency), so install with plain
`npm ci`, not `--omit=dev`. When `client/dist` exists, the server serves it on the same port
as the Socket.IO endpoint.

Serve production over **HTTPS** (directly, or behind a TLS-terminating proxy with
`TRUST_PROXY=1`). The session cookie is only marked Secure over HTTPS, and the same-origin
checks on sign-in and on the socket compare against the `https://` origin in `PUBLIC_URL`.

### Environment variables

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3000` | The HTTP and Socket.IO port. |
| `PUBLIC_URL` | unset | The public origin, e.g. `https://game.example`. Should be `https://` in production. Google sign-in needs it: it builds the redirect URI. |
| `GOOGLE_CLIENT_ID` | unset | Google OAuth client id. Google sign-in is on only when both Google variables are set. |
| `GOOGLE_CLIENT_SECRET` | unset | Google OAuth client secret. Keep it out of the repo. |
| `SESSION_SECRET` | random per process | Signs the short-lived sign-in state cookie. **Strongly recommended in production** (the server warns if unset; without it, in-flight sign-ins break on restart): a long random string (e.g. `openssl rand -base64 48`). |
| `DATA_DIR` | `./data` | Holds the SQLite database, `game.db` (plus its `-wal` and `-shm` files). Created if missing. `/app/data` in the Docker image. |
| `TRUST_PROXY` | off | `1` behind a reverse proxy you control: see below. |
| `GAME_DEV_AUTH` | off | `1` turns on the dev sign-in provider, which signs anyone in as anyone. **Local development only**: the server refuses to start with it when `NODE_ENV=production`. |
| `NODE_ENV` | unset | `production` in production (the Docker image sets it). |
| `GAME_E2E` | off | The end-to-end tests' mode. Never in production. |

### Google sign-in setup

1. In the [Google Cloud Console](https://console.cloud.google.com/), pick or create a project.
2. Set up the **OAuth consent screen** (Google Auth Platform, "Branding" and "Audience"): the
   app name, a support email, and your domain. The only scope Pawtillery asks for is
   `openid`, so no sensitive scopes need review. While the app is in "Testing", only the test
   users you list can sign in. Publish it to let everyone in.
3. Under **Clients** (APIs & Services, Credentials), create an **OAuth client ID** of type
   **Web application**.
4. Add the **authorized redirect URI** `${PUBLIC_URL}/auth/google/callback`, for example
   `https://game.example/auth/google/callback`. It must match `PUBLIC_URL` exactly: scheme,
   host and port.
5. Set the variables and start the server:

   ```sh
   PUBLIC_URL=https://game.example \
   GOOGLE_CLIENT_ID=… GOOGLE_CLIENT_SECRET=… \
   SESSION_SECRET="$(openssl rand -base64 48)" \
   NODE_ENV=production npm start
   ```

   Keep `SESSION_SECRET` the same across restarts (store it with the other secrets rather
   than generating it at each start).

The "Sign in with Google" button appears once both Google variables are set.

### Behind a reverse proxy

The per-IP limits below key on the client's address. Behind a reverse proxy or a PaaS router,
every socket comes from the proxy's address, so all players would share one limit. Set
`TRUST_PROXY=1` there:

```sh
TRUST_PROXY=1 PORT=8080 npm start
```

The server then keys the per-IP limits on the first address in `X-Forwarded-For`, and falls
back to the socket address when the header is missing. Only set it when a proxy you control
sets that header (overwriting whatever the client sent). Without a proxy, leave it unset, or
any client could claim any address. It is off by default.

### Abuse limits

These are `createGameServer` options (`server/src/app.ts`). The defaults are:

| Limit | Default |
| --- | --- |
| `hello` that starts a new session, per IP | 5 burst, then 1 every 2 s |
| `hello` that resumes a known session token, per IP | 30 burst, then 5 per second |
| `maxSessionsPerIp`: live plus in-grace sessions from one IP | 8 (one more gets `rate-limited`; resumes don't count) |
| `maxSessions`: live plus in-grace sessions in all | 5000 |
| `maxMatches`: matches running at once | 300 (`room.start` gets `cannot-start`) |

Each match holds its own copy of the map's terrain (about 3 MB), so `maxMatches` bounds the
server's memory.

## Docker

**Unverified.** Docker was not available when this was written, so the image has never been
built. The runtime stage's file layout was checked locally by running `npm start` from a copy
with the same files.

```sh
docker build -t pawtillery .
docker run -d --name pawtillery -p 3000:3000 \
  -v pawtillery-data:/app/data \
  -e PUBLIC_URL=https://game.example -e SESSION_SECRET=… \
  -e GOOGLE_CLIENT_ID=… -e GOOGLE_CLIENT_SECRET=… \
  pawtillery                                          # or -e PORT=8080 -p 8080:8080
```

The image keeps the database in the `/app/data` volume (`DATA_DIR=/app/data`), owned by the
`node` user the server runs as. Name the volume (`-v pawtillery-data:/app/data`) so it is easy
to find and back up. Without `-v`, Docker makes an anonymous volume, which `docker run --rm` or
`docker rm -v` throws away. A bind-mounted host directory must be writable by uid 1000.

> [!CAUTION]
> **The data volume IS every account.** Deleting it (`docker volume rm`, `docker rm -v`,
> `docker compose down -v`, `--rm` with an anonymous volume, or wiping `DATA_DIR`) deletes
> every account, nickname, rating, gold and match history, for good. There is no other copy.
> Back it up.

### Backups

Phase 2 has no built-in backup. Either:

- **Snapshot the volume** with your host's or cloud provider's volume snapshots, or
- **Copy the database safely.** The database runs in WAL mode, so recent writes may be in
  `game.db-wal` rather than `game.db`: copying `game.db` alone while the
  server runs can give a stale or corrupt copy. Use SQLite's online backup, which is safe while
  the server runs:

  ```sh
  # Without Docker, with the sqlite3 CLI:
  sqlite3 data/game.db ".backup 'pawtillery-backup.db'"
  # In the container (the image has no sqlite3 CLI; better-sqlite3 does the same backup):
  docker exec pawtillery node -e "require('better-sqlite3')('/app/data/game.db').backup('/app/data/backup.db')"
  docker cp pawtillery:/app/data/backup.db "pawtillery-$(date +%F).db"
  docker exec pawtillery rm /app/data/backup.db
  ```

  Or stop the server first (`docker stop pawtillery`), then copy the whole data directory.

To restore, stop the server, put the backup in place as `game.db` (with no leftover
`-wal` or `-shm` files beside it), and start it again.

## Project layout

```
shared/   game rules used by both sides: maps, terrain, physics, shots, turns, protocol types,
          progression (rating, rank tiers, gold)
server/   authoritative Node + Socket.IO server: sessions, lobby, rooms, match runner, static hosting
  src/db/           SQLite: migrations and the store (accounts, identities, sessions, stats, history)
  src/auth/         /auth routes: Google OAuth with PKCE, the dev provider, cookies, /auth/me
  src/accounts.ts   account events on the socket: signup, rename, character, delete, profile, leaderboard
  src/rewards.ts    a finished match's Elo, gold, stats and history, in one transaction
client/   Vite client: screens (nickname, signup, lobby, room, battle, results), profile and
          leaderboard, battle scene and HUD, controls, art drawn in code (client/src/art,
          rank insignia included), synthesized sound
e2e/      Playwright end-to-end tests (guest 1v1, ranked 1v1 with a restart) and config
docs/     design specs (docs/superpowers/specs/)
```

The server is authoritative: clients send intents only, and the server decides damage,
positions, terrain and turn order.

## Sessions and Change character

Your nickname and character are saved in the browser, along with a session token. Reloading or
reconnecting within 60 seconds puts you back where you were (lobby, room or match). If the
server no longer knows the token (it expired, or the server restarted), the nickname screen
opens filled in with your saved name and character, so you can change them or just press Play.

To change your name or character on purpose, press **Change character** in the lobby's top bar. It ends
your session at once, so your name is free again right away, and returns you to that filled-in
nickname screen.

## Phase 2: accounts

**Guests** play exactly as in Phase 1: a nickname, nothing saved on the server. **Signing in
with Google** (on the nickname screen, or "Save progress" in the lobby) keeps your account: its
nickname, character, rating, rank, gold, stats and recent matches, in SQLite. Signing in from a
guest session keeps that guest's nickname and character when the nickname is free; otherwise, or
without a guest, a signup step asks for one. Account nicknames are reserved (guests can't use
them) and can be changed once every 30 days.

**Privacy:** the only thing stored from Google is its user id for you (the OpenID `sub`).
Pawtillery asks for the `openid` scope only and stores no email address, name or picture. The
browser holds a random session id in an httpOnly cookie (`game_sid`, 30 days, renewed each time
you open the game); the database stores only its SHA-256 hash.

**Deleting your account:** open your profile (tap your name in the lobby header), press
**Delete account…** and type `DELETE`. It removes the account, its sign-in link, its sessions,
stats and history, and signs you out. Other players' history keeps their own row of a shared
match, which doesn't name you.

**Ranked rooms:** the host can turn on **🏆 Ranked** when everyone in the room is signed in.
Guests can't join a ranked room, teams must be the same size to start, and leaving a ranked
match counts as a loss. Rating moves only in ranked matches; a pair of players counts toward
rating at most once every 10 minutes (gold and stats still count). Stats and gold accrue for
signed-in players in every match, ranked or not.

**Rating and tiers:** team-averaged Elo. Everyone starts at 1000; K is 40 for your first 10
ranked matches, then 24; the floor is 0. You show as unranked until you have played 5 ranked
matches. Your exact rating and its change ("+20") are shown only to you; other players see
your tier.

| Tier | Rating |
| --- | --- |
| Seed | 0–899 |
| Sprout | 900–1049 |
| Seedling | 1050–1199 |
| Sapling | 1200–1349 |
| Bloom | 1350–1499 |
| Harvest | 1500–1699 |
| Prize Pumpkin | 1700–1899 |
| Golden Harvest | 1900+ |

**Gold** (signed-in players, every match): 20 for playing, +30 for a win (+15 for a draw), +1
per 100 damage dealt and +5 per kill, capped at **100 per match**. A match that lasted fewer
than **3 turns** pays no gold, and forfeiting pays none. There is no daily cap. Nothing spends
gold yet.

**Leaderboard** (🏆 in the lobby): the top 100 by rating among accounts with at least 5 ranked
matches, refreshed at most every 30 seconds. Your own position shows even outside the top 100.

The server is authoritative here too: rating, gold and stats are computed only on the server,
from its own match result, in one SQLite transaction per match.

## Controls

**Desktop:** ← / → walk. ↑ / ↓ aim. Hold Space to charge power (2.5 s to full) and release to
fire. 1 / 2 / 3 (or Q / W / E) pick Shot 1, Shot 2 or the Special Shot. Z X C V B N use the
items in bar order. The mouse wheel zooms and dragging the battlefield pans.

**Phone (landscape only):** drag the yellow aim handle next to your vegetable to aim. Hold FIRE
(bottom right) to charge and release to shoot. Hold ◀ / ▶ (bottom left) to walk. Tap S1 / S2 /
SS and the item bar. Drag the battlefield to pan and pinch to zoom.

**Slingshot (mouse or touch):** on your turn, press on your vegetable and pull back: the shot flies the
opposite way and a longer pull is more power. Let go to fire, or let go close to it to cancel.
On a phone, where the aim handle overlaps your vegetable, a press nearer the handle's knob aims and a
press nearer the middle of your vegetable pulls.

**Power bar (mouse or touch):** drag along the power bar to set the power and let go to fire at
the current angle; letting go at the empty end cancels.

## Combat feel

**Screen shake:** the **Shake** button at the battle HUD's top right cycles Full, Reduced and Off.
The browser remembers the choice in `localStorage` as `game.motion` (`full`, `reduced` or `off`).
Without a saved choice it is Reduced when the system asks for reduced motion, otherwise Full. It
changes only how impacts look (shake, roll, flashes, the slow-motion look, push-ins); a shot's
timing is the same for every player.

**FX lab** (dev only): with `npm run dev`, http://localhost:5173/fx-lab.html plays real shots
through the real battle scene against a local match on the flat test map. Its panel picks the
vehicle, fires S1, S2 or SS, charges and releases, sets the speed and the shake level, and runs
**Stress** (Popcorn Storm, Seed Rain and Giant Pea back to back). URL parameters:

| Parameter | What it does |
| --- | --- |
| `vehicle=<id>` | The vehicle, e.g. `crate-tank`, `pod-launcher`, `salad-slinger`, `chili-blaster`, `popcorn-mortar`, `root-drill` |
| `speed=0.25`, `0.5` or `1` | The playback speed |
| `auto=1` | Fires once on load, with `slot=s1`, `s2` or `ss` (default `s1`) |
| `charge=1` | With `auto=1`: a 1 s charge and a release instead |
| `stress=1` | Runs Stress once on load (`auto` is then ignored); `window.fxLab.stressDone` turns true at the end |

**Captures and performance** (by hand, not part of `npm run e2e`; each starts its own Vite on a
free port):

```sh
npx tsx e2e/fx-capture.ts <outDir>   # frame strips and videos of three shots, desktop and phone
npx tsx e2e/fx-perf.ts [--gpu]       # Stress at 844×390 @2x, CPU 4× throttled: frame-time average and p95
```

`fx-perf.ts` aims for an average under 16.7 ms and a 95th percentile under 25 ms. Headless
Chromium draws the canvas on the (throttled) main thread unless `--gpu` moves it to its GPU
process on SwiftShader; see the script's header.

## Known limits

- Accounts (and their sign-in sessions) are in SQLite and survive a restart. Everything else
  is in memory (lobby, rooms, matches, game sessions): a restart drops it, and a match in
  progress pays nothing.
- Single process only: no shared state between instances, so don't run more than one behind
  a load balancer.
- Behind a reverse proxy, set `TRUST_PROXY=1` (see "Behind a reverse proxy" above), or every
  player shares the proxy's per-IP limits.

## Roadmap

Phase 2 (accounts, saved stats, a rank ladder, gold) is done: see "Phase 2: accounts" above
and [its spec](docs/superpowers/specs/2026-11-23-pawtillery-phase2-accounts-design.md). Phase 3
adds the full package (cosmetic shop, guilds, more modes). See "Phased roadmap" and "Designing
for phases 2 and 3" in [the design spec](docs/superpowers/specs/2026-11-22-cat-artillery-design.md).
