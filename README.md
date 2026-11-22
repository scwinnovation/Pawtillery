# Pawtillery

Pawtillery is a browser-based, online, turn-based artillery game with cats. Players pick a
nickname, meet in a lobby, form teams in a room (1v1 up to 4v4) and take turns lobbing shots
across destructible maps from cardboard tanks, yarn launchers and other cat-made contraptions,
judging angle and power against the wind and managing turn order through a delay system. It is
an original game: its name, cats, vehicles, art, maps and sounds are our own. It runs on desktop
and phone browsers.

## Requirements

- Node 22 (with npm 10 or later)

## Develop

```sh
npm install
npm run dev     # server on :3000 (tsx watch), client on http://localhost:5173 (Vite, proxies /socket.io)
npm test        # unit tests: vitest, projects shared, server, client
npm run e2e     # builds the client, then two Chromium browsers play a whole 1v1 (Playwright)
```

The dev server also serves the art kit gallery at http://localhost:5173/art.html. The
production build leaves it out.

`npm run e2e` starts the built server on port 4100 with `PAW_E2E=1`. That mode uses a fixed
match seed and allows a flat test map (`e2e-flat`), which the room form offers only when the
page URL has `?e2e`. Never set `PAW_E2E` in production. The test uses Playwright's Chromium.
If it is missing, run `npx playwright install chromium`.

## Build and run in production

```sh
npm ci
npm run build             # client into client/dist
PORT=8080 npm start       # one Node process: the game server plus the built client (PORT defaults to 3000)
```

`npm start` runs the server's TypeScript with `tsx` (a dev dependency), so install with plain
`npm ci`, not `--omit=dev`. When `client/dist` exists, the server serves it on the same port
as the Socket.IO endpoint.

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
docker run --rm -p 3000:3000 pawtillery              # or -e PORT=8080 -p 8080:8080
```

## Project layout

```
shared/   game rules used by both sides: maps, terrain, physics, shots, turns, protocol types
server/   authoritative Node + Socket.IO server: sessions, lobby, rooms, match runner, static hosting
client/   Vite client: screens (nickname, lobby, room, battle, results), battle scene and HUD,
          controls, art drawn in code (client/src/art), synthesized sound
e2e/      Playwright end-to-end test and config
docs/     design spec (docs/superpowers/specs/)
```

The server is authoritative: clients send intents only, and the server decides damage,
positions, terrain and turn order.

## Sessions and Change cat

Your nickname and cat look are saved in the browser, along with a session token. Reloading or
reconnecting within 60 seconds puts you back where you were (lobby, room or match). If the
server no longer knows the token (it expired, or the server restarted), the nickname screen
opens filled in with your saved name and look, so you can change them or just press Play.

To change your name or look on purpose, press **Change cat** in the lobby's top bar. It ends
your session at once, so your name is free again right away, and returns you to that filled-in
nickname screen.

## Controls

**Desktop:** ← / → walk. ↑ / ↓ aim. Hold Space to charge power (2.5 s to full) and release to
fire. 1 / 2 / 3 (or Q / W / E) pick Shot 1, Shot 2 or the Special Shot. Z X C V B N use the
items in bar order. The mouse wheel zooms and dragging the battlefield pans.

**Phone (landscape only):** drag the yellow aim handle next to your cat to aim. Hold FIRE
(bottom right) to charge and release to shoot. Hold ◀ / ▶ (bottom left) to walk. Tap S1 / S2 /
SS and the item bar. Drag the battlefield to pan and pinch to zoom.

## Known Phase 1 limits

- All state is in memory (lobby, rooms, matches, sessions). A restart drops everything.
- Single process only: no shared state between instances, so don't run more than one behind
  a load balancer.
- Behind a reverse proxy, set `TRUST_PROXY=1` (see "Behind a reverse proxy" above), or every
  player shares the proxy's per-IP limits.

## Roadmap

Phase 2 adds progression (accounts, saved stats, a rank ladder, gold). Phase 3 adds the full
package (cosmetic shop, guilds, more modes). See "Phased roadmap" and "Designing for phases 2
and 3" in [the design spec](docs/superpowers/specs/2026-11-22-cat-artillery-design.md).
