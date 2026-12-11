import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { E2E_MAP, matchGold, type AccountSummary } from '@game/shared';
import { pickCharacter, playToTheEnd, type Player } from './helpers';

/**
 * A ranked 1v1 between two signed-in accounts, through the real UI, and its rewards surviving a
 * server restart. The webServer can't be restarted mid-test, so this spec runs its own server
 * (e2e mode plus the dev sign-in provider) on a free port against a fresh data directory, then
 * kills it and starts it again on the same directory.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** A decisive 1v1 at equal ratings, inside the first 10 ranked games: K 40 × (1 − 0.5). */
const START_RATING = 1000;
const RATING_STEP = 20;

/** The OS picks a port nothing listens on; the restart reuses it. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const addr = probe.address();
      probe.close(() => (typeof addr === 'object' && addr ? resolve(addr.port) : reject(new Error('no port'))));
    });
  });
}

/** One run of the real server (`server/src/index.ts`, as `npm start` runs it) as a child process. */
class ServerProcess {
  private child: ChildProcess | null = null;
  private log = '';

  constructor(private readonly port: number, private readonly dataDir: string) {}

  get origin(): string {
    return `http://localhost:${this.port}`;
  }

  /** Starts the server and resolves once `/auth/me` answers. */
  async start(): Promise<void> {
    if (this.child) throw new Error('the server is already running');
    this.log = '';
    const child = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
      cwd: ROOT,
      env: {
        ...process.env,
        GAME_E2E: '1',
        GAME_DEV_AUTH: '1',
        NODE_ENV: 'development',
        PORT: String(this.port),
        DATA_DIR: this.dataDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    let exited: string | null = null;
    child.once('exit', (code, signal) => { exited = `exited (code ${code}, signal ${signal})`; });
    child.stdout!.on('data', (d: Buffer) => { this.log += d.toString(); });
    child.stderr!.on('data', (d: Buffer) => { this.log += d.toString(); });

    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      if (exited) throw new Error(`The server ${exited} before it was ready:\n${this.log}`);
      try {
        const res = await fetch(`${this.origin}/auth/me`, { signal: AbortSignal.timeout(2_000) });
        // A signed-out browser's answer: 401 with the enabled providers, dev among them.
        if (res.status === 401 && ((await res.json()) as { providers: string[] }).providers.includes('dev')) return;
      } catch {
        // Not listening yet.
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`The server wasn't ready within 60 s:\n${this.log}`);
  }

  /** Stops the server (SIGTERM, its graceful close; SIGKILL if that hangs) and waits for it to exit. */
  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.child = null;
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exit = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    await exit;
    clearTimeout(timer);
  }
}

let server: ServerProcess;
let dataDir: string;

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'game-ranked-'));
  server = new ServerProcess(await freePort(), dataDir);
  await server.start();
});

test.afterAll(async () => {
  await server?.stop();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

/**
 * A fresh browser signs in with the dev provider as `user`, names its new account `nickname` at
 * the signup step, and lands in the lobby (reopened with `?e2e`, which the sign-in redirects drop,
 * so Create Room offers the flat map).
 */
async function signUp(browser: Browser, user: string, nickname: string): Promise<Page> {
  const page = await (await browser.newContext({ baseURL: server.origin })).newPage();
  await page.goto('/?e2e');
  await page.locator('#dev-user').fill(user);
  await page.getByRole('button', { name: 'Dev sign-in' }).click();
  await expect(page.locator('.signup-screen')).toBeVisible();
  await page.locator('#signup-nickname').fill(nickname);
  await pickCharacter(page, 'corn', 'Save my character!');
  await page.getByRole('button', { name: 'Save my character!' }).click();
  await expect(page.locator('.lobby-screen')).toBeVisible();
  await expect(page.locator('.me-badge .me-name')).toHaveText(nickname);
  await page.goto('/?e2e');
  await expect(page.locator('.lobby-screen')).toBeVisible();
  await expect(page.locator('.me-badge .me-name')).toHaveText(nickname);
  return page;
}

/** Your own row's numbers on the results screen, and the gold its rewards cell shows. */
async function myResults(page: Page): Promise<{ damage: number; kills: number; gold: number }> {
  const me = page.locator('.results-table tbody tr.me');
  const nums = await me.locator('td.num').allTextContents(); // damage, kills, shots
  const gold = me.locator('.reward-gold');
  await expect(gold).toHaveText(/^🪙 \+\d+$/);
  return { damage: Number(nums[0]), kills: Number(nums[1]), gold: Number((await gold.textContent())!.replace(/\D/g, '')) };
}

async function me(page: Page): Promise<AccountSummary> {
  const res = await page.context().request.get('/auth/me');
  expect(res.status()).toBe(200);
  return ((await res.json()) as { account: AccountSummary }).account;
}

test('a ranked 1v1 moves both ratings and pays gold, and it all survives a restart', async ({ browser }) => {
  const alice = await signUp(browser, 'alice', 'Alice');
  const bob = await signUp(browser, 'bob', 'Bob');

  // Alice creates a ranked 1v1 room on the flat e2e map.
  await alice.getByRole('button', { name: /Create Room/ }).click();
  await alice.getByRole('radiogroup', { name: 'Team size' }).getByRole('radio', { name: '1v1' }).click();
  await alice.getByRole('radiogroup', { name: 'Map' }).getByRole('radio', { name: E2E_MAP.name }).click();
  await alice.getByRole('checkbox', { name: /Ranked/ }).check();
  await alice.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(alice.locator('.room-screen')).toBeVisible();
  await expect(alice.locator('.room-meta')).toContainText(E2E_MAP.name);
  await expect(alice.locator('.ranked-tag')).toBeVisible();

  // Bob joins and gets ready; Alice starts.
  await bob.getByRole('button', { name: "Join Alice's room" }).click();
  await expect(bob.locator('.room-screen')).toBeVisible();
  await expect(bob.locator('.ranked-tag')).toBeVisible();
  await expect(alice.locator('.team-col.team-A .member.me')).toBeVisible();
  await expect(bob.locator('.team-col.team-B .member.me')).toBeVisible();
  await bob.getByRole('button', { name: 'Ready?' }).click();
  await alice.getByRole('button', { name: 'Start!' }).click();
  await expect(alice.locator('.hud')).toBeVisible();
  await expect(bob.locator('.hud')).toBeVisible();

  const players: Player[] = [
    { page: alice, nickname: 'Alice', team: 'A' },
    { page: bob, nickname: 'Bob', team: 'B' },
  ];
  await playToTheEnd(players);

  // One won and one lost.
  for (const page of [alice, bob]) await expect(page.locator('#results-title')).toHaveText(/^(Victory!|Defeat)$/, { timeout: 20_000 });
  const aliceWon = (await alice.locator('#results-title').textContent()) === 'Victory!';
  await expect(bob.locator('#results-title')).toHaveText(aliceWon ? 'Defeat' : 'Victory!');
  const turns = Number.parseInt((await alice.locator('.results-turns').textContent())!, 10);

  const expected = new Map<Page, { won: boolean; gold: number; rating: number }>();
  for (const [page, won] of [[alice, aliceWon], [bob, !aliceWon]] as const) {
    // Both players' rows carry a gold pill; yours is what the server's rules pay for your line.
    await expect(page.locator('.results-table .reward-gold')).toHaveCount(2);
    const mine = await myResults(page);
    expect(mine.gold, 'a 3+ turn match pays gold').toBeGreaterThan(0);
    expect(mine.gold).toBe(matchGold({ won, draw: false, damage: mine.damage, kills: mine.kills, forfeited: false, turns }));
    // Only your own rating change: the other player's stays private.
    const deltas = page.locator('.results-table .reward-delta');
    await expect(deltas).toHaveCount(1);
    await expect(page.locator('.results-table tbody tr.me .reward-delta')).toHaveText(won ? `+${RATING_STEP}` : `−${RATING_STEP}`);
    expected.set(page, { won, gold: mine.gold, rating: START_RATING + (won ? RATING_STEP : -RATING_STEP) });
  }

  // The same accounts, read back from the database by a fresh server process.
  await server.stop();
  await server.start();

  for (const [page, nickname] of [[alice, 'Alice'], [bob, 'Bob']] as const) {
    const want = expected.get(page)!;
    // The session cookie still works: sessions live in the database too.
    const account = await me(page);
    expect(account).toMatchObject({ nickname, rankedPlayed: 1, rating: want.rating, gold: want.gold });

    // A reload lands signed in, the header showing the rank badge and the gold.
    await page.reload();
    await expect(page.locator('.lobby-screen')).toBeVisible();
    await expect(page.locator('.me-badge .me-name')).toHaveText(nickname);
    await expect(page.locator('.me-badge .rank-badge')).toBeVisible();
    await expect(page.locator('.topbar-me .gold')).toHaveText(`🪙 ${want.gold}`);
  }

  await Promise.all([alice, bob].map((page) => page.context().close()));
});
