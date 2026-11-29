import { expect, type Page } from '@playwright/test';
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
 * Playing a match through the real UI on the flat `e2e-flat` map (the server allows it in e2e
 * mode, PAW_E2E=1): the two cats stand 300 units apart on level dirt, so the shooter can work out
 * its shot from the wind shown in the HUD.
 */

export const MAX_TURNS = 60;
const ANGLE = 45;
/** Everyone rides the default Box Tank and fires its S1. */
const VEHICLE = VEHICLES['box-tank'];
const WEAPON = WEAPONS[VEHICLE.shots.s1];

export interface Player { page: Page; nickname: string; team: TeamId }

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

/**
 * Plays the started match on `players`' pages until a results screen is up: whoever's HUD is
 * live aims at 45° and fires at the other cat. Returns how many shots were taken.
 */
export async function playToTheEnd(players: Player[]): Promise<number> {
  let turns = 0;
  for (;;) {
    const p = await nextTurn(players);
    if (p === 'over') return turns;
    expect(turns, 'the match should end within the turn cap').toBeLessThan(MAX_TURNS);
    turns += 1;
    await shoot(p);
  }
}
