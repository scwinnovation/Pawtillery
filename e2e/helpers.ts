import { expect, type Page } from '@playwright/test';
import {
  E2E_MAP,
  SIM_DT,
  VEHICLES,
  WEAPONS,
  barrelTip,
  unitCollisionBox,
  launchVelocity,
  stepBody,
  terrainFromMap,
  type CharacterId,
  type TeamId,
  type Vec2,
  type Wind,
} from '@game/shared';
import { CHARGE_MS } from '../client/src/battle/charge';

/**
 * Playing a match through the real UI on the flat `e2e-flat` map (the server allows it in e2e
 * mode, GAME_E2E=1): the two units stand 300 units apart on level dirt, so the shooter can work out
 * its shot from the wind shown in the HUD.
 */

/**
 * Picks `character` on a first-time screen (nickname or signup): nothing is picked there, and the
 * primary button stays disabled with "Pick your character" until a pick. Checks both sides of that.
 */
export async function pickCharacter(page: Page, character: CharacterId, primary: string): Promise<void> {
  const button = page.getByRole('button', { name: primary });
  await expect(button).toBeDisabled();
  await expect(page.getByText('Pick your character')).toBeVisible();
  const card = page.getByRole('group', { name: 'Character' }).locator(`button[data-character="${character}"]`);
  await card.click();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await expect(button).toBeEnabled();
  await expect(page.getByText('Pick your character')).toBeHidden();
}

export const MAX_TURNS = 60;
const ANGLE = 45;
/** Everyone rides the default Crate Tank and fires its S1. */
const VEHICLE = VEHICLES['crate-tank'];
const WEAPON = WEAPONS[VEHICLE.shots.s1];

/** A player's browser; `touch` is a phone (a touch screen): its drags are fingers, not the mouse. */
export interface Player { page: Page; nickname: string; team: TeamId; touch?: boolean }

const spawnOf = (team: TeamId): number => E2E_MAP.spawnXs[team][0]!;
const GROUND_Y = terrainFromMap(E2E_MAP).surfaceBelow(spawnOf('A'), 0)!;

/**
 * The whole power (0–100) whose shot at `angle` lands closest to the other unit, flying the
 * shared physics over the level ground. Craters move the units a little; the blast covers that.
 */
function powerFor(team: TeamId, wind: Wind, angle: number): number {
  const shooter = { x: spawnOf(team), y: GROUND_Y, facing: team === 'A' ? 1 as const : -1 as const };
  const target = unitCollisionBox({ x: spawnOf(team === 'A' ? 'B' : 'A'), y: GROUND_Y });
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

/** How a shot is fired: hold Space (keys), pull back from my unit (pull), or drag the power bar (bar). */
export type ShotHow = 'keys' | 'pull' | 'bar';

/** The HUD's last-power marker: where my last fired shot's power sits along the bar (0–100). */
async function lastPower(page: Page): Promise<number | null> {
  return page.locator('.hud-power-last').evaluate((el) => {
    const m = el as HTMLElement;
    return m.hidden ? null : Number.parseFloat(m.style.left);
  });
}

/**
 * Where my unit is on screen in e2e mode: the body (where a pull grabs) and the barrel pivot, in
 * page px, once the camera has stopped following it (the same on two reads a few frames apart).
 * The scene only writes them on my turn, so this also waits for the turn to have started.
 */
async function aimPoints(page: Page): Promise<{ body: Vec2; pivot: Vec2 }> {
  const read = () => page.locator('canvas.battle-canvas').evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const r = c.getBoundingClientRect();
    const { aimBody, aimPivot } = c.dataset;
    return aimBody && aimPivot ? `${r.left},${r.top};${aimBody};${aimPivot}` : null;
  });
  const deadline = Date.now() + 10_000;
  let last: string | null = null;
  for (;;) {
    const now = await read();
    if (now !== null && now === last) {
      const [origin, body, pivot] = now.split(';').map((xy) => xy.split(',').map(Number) as [number, number]);
      const at = ([x, y]: [number, number]): Vec2 => ({ x: origin![0] + x, y: origin![1] + y });
      return { body: at(body!), pivot: at(pivot!) };
    }
    if (Date.now() > deadline) throw new Error(`My unit never settled on screen (last read: ${now ?? 'no aim on the canvas'})`);
    last = now;
    await page.waitForTimeout(150);
  }
}

/**
 * A drag from `from` to `to` (page px) in 6 steps: hold still past the 60 ms lift-off sample, run
 * `held` (still pressed), and let go. The mouse, or on a touch player's page one finger, sent as
 * real touch events over CDP (Playwright's touchscreen API can only tap).
 */
async function drag(p: Player, from: Vec2, to: Vec2, held: () => Promise<void>): Promise<void> {
  const page = p.page;
  const STEPS = 6;
  if (!p.touch) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: STEPS });
    await page.waitForTimeout(80);
    await held();
    await page.mouse.up();
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  try {
    const touch = (type: 'touchStart' | 'touchMove', { x, y }: Vec2) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x, y, id: 1 }] });
    await touch('touchStart', from);
    for (let i = 1; i <= STEPS; i++) {
      await touch('touchMove', { x: from.x + ((to.x - from.x) * i) / STEPS, y: from.y + ((to.y - from.y) * i) / STEPS });
    }
    await page.waitForTimeout(80);
    await held();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach();
  }
}

/**
 * While a drag is held: the readout chip (e2e mode puts its rect on the canvas) is on screen and
 * no item button covers it; a bar chip sits above the HUD's centre column (the item bar).
 */
async function expectChipClear(page: Page, how: 'pull' | 'bar'): Promise<void> {
  const seen = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas.battle-canvas')!;
    const chip = canvas.dataset.readoutChip?.split(',').map(Number);
    if (!chip) return null;
    const o = canvas.getBoundingClientRect();
    const [x, y, w, h] = [o.left + chip[0]!, o.top + chip[1]!, chip[2]!, chip[3]!];
    const points = [[x + 2, y + 2], [x + w - 2, y + 2], [x + 2, y + h - 2], [x + w - 2, y + h - 2], [x + w / 2, y + h / 2]];
    const covered = points.filter(([px, py]) => document.elementFromPoint(px!, py!)?.closest('.hud-item'));
    const centerTop = document.querySelector('.hud-center')!.getBoundingClientRect().top;
    return { chip: { x, y, w, h }, covered, centerTop };
  });
  expect(seen, `the ${how} readout chip should show while the drag is held`).not.toBeNull();
  expect(seen!.covered, `no item button should cover the ${how} chip at ${JSON.stringify(seen!.chip)}`).toEqual([]);
  if (how === 'bar') expect(seen!.chip.y + seen!.chip.h).toBeLessThanOrEqual(seen!.centerTop - 8 + 1);
}

/** The power bar's grab area on a touch screen (CSS px), as `elementFromPoint` finds it. */
interface GrabArea {
  /** The rows (top, bottom exclusive, and how many) that hit the bar, down the bar's middle. */
  top: number; bottom: number; height: number;
  /** The drawn bar, and the item buttons' lowest edge (null: no items). */
  barTop: number; barBottom: number; itemsBottom: number | null;
  /** Rows of item buttons (summed over all of them, down each one's middle) that hit the bar. */
  overItems: number;
}

async function barGrabArea(page: Page): Promise<GrabArea> {
  return page.evaluate(() => {
    const bar = document.querySelector('.hud-power[data-power-bar]')!.getBoundingClientRect();
    const onBar = (x: number, y: number) => !!document.elementFromPoint(x, y)?.closest('[data-power-bar]');
    const cx = bar.left + bar.width / 2;
    const rows: number[] = [];
    for (let y = Math.floor(bar.top - 60); y <= bar.bottom + 60; y++) if (onBar(cx, y + 0.5)) rows.push(y);
    let overItems = 0;
    let itemsBottom: number | null = null;
    for (const item of Array.from(document.querySelectorAll('.hud-item'))) {
      const r = item.getBoundingClientRect();
      itemsBottom = Math.max(itemsBottom ?? -Infinity, r.bottom);
      for (let y = Math.floor(r.top); y < r.bottom; y++) if (onBar(r.left + r.width / 2, y + 0.5)) overItems++;
    }
    return {
      top: rows[0] ?? NaN, bottom: (rows.at(-1) ?? NaN) + 1, height: rows.length,
      barTop: bar.top, barBottom: bar.bottom, itemsBottom, overItems,
    };
  });
}

/**
 * The slingshot pull: press on my unit's body, pull to `pivot − dir × (24 + power × 2)` (the shot
 * flies along `dir`, opposite the pull, at `angle` toward the other unit), hold still past the
 * 60 ms lift-off sample, and let go.
 */
async function pull(p: Player, angle: number, power: number): Promise<void> {
  const page = p.page;
  const { body, pivot } = await aimPoints(page);
  const onCanvas = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.matches('canvas.battle-canvas') ?? false, body);
  expect(onCanvas, `the battlefield should be under the pointer at my unit (${body.x},${body.y})`).toBe(true);
  const facing = p.team === 'A' ? 1 : -1;
  const a = (angle * Math.PI) / 180;
  const dir = { x: Math.cos(a) * facing, y: -Math.sin(a) };
  const reach = 24 + power * 2;
  await drag(p, body, { x: pivot.x - dir.x * reach, y: pivot.y - dir.y * reach }, () => expectChipClear(page, 'pull'));
}

/** The power-bar drag: press at the bar's left edge, drag to `power`, hold still, let go. */
async function dragBar(p: Player, power: number): Promise<void> {
  const page = p.page;
  const box = await page.locator('.hud-power[data-power-bar]').boundingBox();
  if (!box) throw new Error('The power bar is not on screen');
  if (p.touch) {
    const grab = await barGrabArea(page);
    console.log(`${p.nickname}: the power bar's grab area is ${JSON.stringify(grab)}`);
    expect(grab.height, 'the power bar should be at least 44 px tall to a finger').toBeGreaterThanOrEqual(44);
    expect(grab.overItems, 'the power bar should not take presses meant for the item buttons').toBe(0);
  }
  const y = box.y + box.height / 2;
  const onBar = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-power-bar]'), { x: box.x + 1, y });
  expect(onBar, `the power bar should take the pointer at its left edge (${box.x},${y})`).toBe(true);
  await drag(p, { x: box.x, y }, { x: box.x + (box.width * power) / 100, y }, () => expectChipClear(page, 'bar'));
}

async function shoot(p: Player, how: ShotHow): Promise<void> {
  const page = p.page;
  // The pull sets the angle itself; the other two aim with the keys.
  const angle = how === 'pull' ? ANGLE : await aim(page, ANGLE);
  const power = powerFor(p.team, await readWind(page), angle);
  if (how === 'keys') {
    await page.keyboard.down('Space');
    await page.waitForTimeout((power / 100) * CHARGE_MS);
    await page.keyboard.up('Space');
    // Fired: the HUD goes idle while the shot plays (or at the turn's end, should the fire be refused).
    await expect(page.locator('.hud')).toHaveClass(/\bidle\b/, { timeout: 25_000 });
    return;
  }
  if (how === 'pull') await pull(p, angle, power);
  else await dragBar(p, power);
  // Fired at once, not by the turn running out: the HUD goes idle within a few seconds, and the
  // last-power marker shows my shot's power (within one: the aim points are whole pixels).
  await expect(page.locator('.hud'), `the ${how} shot should fire`).toHaveClass(/\bidle\b/, { timeout: 5_000 });
  await expect
    .poll(async () => Math.abs((await lastPower(page) ?? Infinity) - power), {
      message: `the ${how} shot should fire at power ${power} (±1)`, timeout: 5_000,
    })
    .toBeLessThanOrEqual(1);
}

/**
 * Plays the started match on `players`' pages until a results screen is up: whoever's HUD is
 * live aims at 45° and fires at the other unit. Each player's n-th shot is fired the way
 * `opening[n]` says, and every shot after those with the keys. Returns how many shots were taken.
 */
export async function playToTheEnd(players: Player[], opening: ShotHow[] = []): Promise<number> {
  let turns = 0;
  const shots = new Map<Player, number>();
  for (;;) {
    const p = await nextTurn(players);
    if (p === 'over') return turns;
    expect(turns, 'the match should end within the turn cap').toBeLessThan(MAX_TURNS);
    turns += 1;
    const n = shots.get(p) ?? 0;
    shots.set(p, n + 1);
    await shoot(p, opening[n] ?? 'keys');
  }
}
