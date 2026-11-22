import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  E2E_MAP,
  SIM_DT,
  VEHICLES,
  WEAPONS,
  barrelTip,
  catCollisionBox,
  launchVelocity,
  stepBody,
  terrainFromMap,
  type TeamId,
  type Wind,
} from '@paw/shared';
import { CHARGE_MS } from '../client/src/battle/charge';

/**
 * Two real browsers play a whole 1v1 through the UI: nickname, lobby, room, battle, results.
 * The server runs in e2e mode (PAW_E2E=1), which allows the flat `e2e-flat` map: the two cats
 * stand 300 units apart on level dirt, so the shooter can work out its shot from the wind shown
 * in the HUD.
 */

const MAX_TURNS = 60;
const ANGLE = 45;
/** Everyone rides the default Box Tank and fires its S1. */
const VEHICLE = VEHICLES['box-tank'];
const WEAPON = WEAPONS[VEHICLE.shots.s1];

interface Player { page: Page; nickname: string; team: TeamId }

async function enterLobby(browser: Browser, nickname: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  // The query flag lets the room form offer the e2e map (the server only accepts it in e2e mode).
  await page.goto('/?e2e');
  await page.locator('#nickname').fill(nickname);
  await page.getByRole('button', { name: 'Play!' }).click();
  await expect(page.locator('.lobby-screen')).toBeVisible();
  return page;
}

const spawnOf = (team: TeamId): number => E2E_MAP.spawnXs[team][0]!;
const GROUND_Y = terrainFromMap(E2E_MAP).surfaceBelow(spawnOf('A'), 0)!;

/**
 * The whole power (0–100) whose shot at `angle` lands closest to the other cat, flying the
 * shared physics over the level ground. Craters move the cats a little; the blast covers that.
 */
function powerFor(team: TeamId, wind: Wind, angle: number): number {
  const shooter = { x: spawnOf(team), y: GROUND_Y, facing: team === 'A' ? 1 as const : -1 as const };
  const target = catCollisionBox({ x: spawnOf(team === 'A' ? 'B' : 'A'), y: GROUND_Y });
  const targetX = (target.x0 + target.x1) / 2;
  let best = { power: 50, miss: Infinity };
  for (let power = 1; power <= 100; power++) {
    const pos = barrelTip(shooter, angle);
    const vel = launchVelocity(angle, shooter.facing, power, VEHICLE.maxSpeed * WEAPON.speedFactor);
    let miss = Infinity;
    for (let t = 0; t < 20; t += SIM_DT) {
      stepBody(pos, vel, wind, WEAPON, SIM_DT);
      if (pos.x >= target.x0 && pos.x <= target.x1 && pos.y >= target.y0 && pos.y <= target.y1) {
        miss = Math.abs(pos.x - targetX) / 10; // a direct hit beats any ground hit
        break;
      }
      if (pos.y >= GROUND_Y) {
        miss = Math.abs(pos.x - targetX);
        break;
      }
    }
    if (miss < best.miss) best = { power, miss };
  }
  return best.power;
}

/** The wind the HUD shows: the strength, and the arrow turned counter-clockwise by the angle. */
async function readWind(page: Page): Promise<Wind> {
  const strength = Number(await page.locator('.hud-wind-value').textContent());
  const transform = await page.locator('.hud-wind-arrow').evaluate((el) => (el as HTMLElement).style.transform);
  const deg = Number(/rotate\((-?[\d.]+)deg\)/.exec(transform)?.[1] ?? 0);
  return { angleDeg: (((-deg) % 360) + 360) % 360, strength };
}

async function readAngle(page: Page): Promise<number> {
  return Number.parseInt((await page.locator('.hud-angle-value').textContent()) ?? '', 10);
}

/** The HUD angle once it has settled: read after two more frames, when any pending update has drawn. */
async function settledAngle(page: Page): Promise<number> {
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  return readAngle(page);
}

/**
 * Taps ↑ or ↓ until the settled HUD shows `deg`, waiting after each tap for the HUD (redrawn
 * every frame) to show the change, so a stale read never costs an extra tap. Returns the angle
 * the HUD shows at the end, which is the angle the shot is computed for.
 */
async function aim(page: Page, deg: number): Promise<number> {
  const MAX_TAPS = 90;
  for (let i = 0; i < MAX_TAPS; i++) {
    const now = await settledAngle(page);
    if (now === deg) return now;
    await page.keyboard.press(now < deg ? 'ArrowUp' : 'ArrowDown');
    await expect
      .poll(() => readAngle(page), { message: `the HUD angle should move off ${now}° after a tap`, timeout: 5_000 })
      .not.toBe(now);
  }
  throw new Error(`Aiming gave up: ${MAX_TAPS} taps and the HUD shows ${await settledAngle(page)}°, not ${deg}°`);
}

/** Whose turn it is: the player whose HUD is live, or 'over' once a results screen is up. */
async function nextTurn(players: Player[]): Promise<Player | 'over'> {
  const deadline = Date.now() + 45_000; // longer than a whole turn plus the shot before it
  while (Date.now() < deadline) {
    for (const p of players) {
      const state = await p.page.evaluate(() => {
        if (document.querySelector('.results-screen')) return 'over';
        const hud = document.querySelector('.hud');
        // The timer is empty until the HUD's first update (until then `.idle` is not set either).
        const ready = !!hud?.querySelector('.hud-timer')?.textContent;
        return ready && !hud!.classList.contains('idle') ? 'mine' : 'wait';
      });
      if (state === 'over') return 'over';
      if (state === 'mine') return p;
    }
    await players[0]!.page.waitForTimeout(100);
  }
  throw new Error('No turn started and no results screen');
}

async function shoot(p: Player): Promise<void> {
  const angle = await aim(p.page, ANGLE);
  const power = powerFor(p.team, await readWind(p.page), angle);
  await p.page.keyboard.down('Space');
  await p.page.waitForTimeout((power / 100) * CHARGE_MS);
  await p.page.keyboard.up('Space');
  // Fired: the HUD goes idle while the shot plays (or at the turn's end, should the fire be refused).
  await expect(p.page.locator('.hud')).toHaveClass(/\bidle\b/, { timeout: 25_000 });
}

test('two browsers play a 1v1 to the end', async ({ browser }) => {
  const host = await enterLobby(browser, 'Mochi');
  const guest = await enterLobby(browser, 'Tofu');

  // Mochi creates a 1v1 room on the flat e2e map.
  await host.getByRole('button', { name: /Create Room/ }).click();
  await host.getByRole('radiogroup', { name: 'Team size' }).getByRole('radio', { name: '1v1' }).click();
  await host.getByRole('radiogroup', { name: 'Map' }).getByRole('radio', { name: E2E_MAP.name }).click();
  await host.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(host.locator('.room-screen')).toBeVisible();
  await expect(host.locator('.room-meta')).toContainText(E2E_MAP.name);

  // Tofu joins it from the lobby and gets ready; Mochi starts.
  await guest.getByRole('button', { name: "Join Mochi's room" }).click();
  await expect(guest.locator('.room-screen')).toBeVisible();
  await expect(host.locator('.team-col.team-A .member.me')).toBeVisible();
  await expect(guest.locator('.team-col.team-B .member.me')).toBeVisible();
  await guest.getByRole('button', { name: 'Ready?' }).click();
  await host.getByRole('button', { name: 'Start!' }).click();
  await expect(host.locator('.hud')).toBeVisible();
  await expect(guest.locator('.hud')).toBeVisible();

  const players: Player[] = [
    { page: host, nickname: 'Mochi', team: 'A' },
    { page: guest, nickname: 'Tofu', team: 'B' },
  ];
  let turns = 0;
  for (;;) {
    const p = await nextTurn(players);
    if (p === 'over') break;
    expect(turns, 'the match should end within the turn cap').toBeLessThan(MAX_TURNS);
    turns += 1;
    await shoot(p);
  }

  // Both browsers end on the results screen with the same winner, one won and one lost.
  const winner = (page: Page) => page.locator('.results-screen .results-winner');
  await expect(winner(host)).toHaveText(/^Team [AB] wins!$/, { timeout: 20_000 });
  await expect(winner(guest)).toHaveText(/^Team [AB] wins!$/, { timeout: 20_000 });
  expect(await winner(host).textContent()).toBe(await winner(guest).textContent());
  const titles = await Promise.all([host, guest].map((page) => page.locator('#results-title').textContent()));
  expect(titles.sort()).toEqual(['Defeat', 'Victory!']);

  await Promise.all([host, guest].map((page) => page.context().close()));
});
