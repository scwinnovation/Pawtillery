import { expect, test, type Browser, type Page } from '@playwright/test';
import { E2E_MAP, type CharacterId } from '@game/shared';
import { pickCharacter, playToTheEnd, type Player } from './helpers';

/**
 * Two real browsers play a whole 1v1 through the UI: nickname, lobby, room, battle, results.
 * The server runs in e2e mode (GAME_E2E=1), which allows the flat `e2e-flat` map (see helpers.ts).
 * The host plays on a desktop with the mouse; the guest on a phone in landscape, with touch.
 */

/** A phone in landscape: at its default zoom the aim handle sits on the unit. */
const PHONE = { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true };

async function enterLobby(browser: Browser, nickname: string, character: CharacterId, phone = false): Promise<Page> {
  const page = await (await browser.newContext(phone ? PHONE : {})).newPage();
  // The query flag lets the room form offer the e2e map (the server only accepts it in e2e mode).
  await page.goto('/?e2e');
  await page.locator('#nickname').fill(nickname);
  await pickCharacter(page, character, 'Play!');
  await page.getByRole('button', { name: 'Play!' }).click();
  await expect(page.locator('.lobby-screen')).toBeVisible();
  return page;
}

test('two browsers play a 1v1 to the end', async ({ browser }) => {
  const host = await enterLobby(browser, 'Mochi', 'tomato');
  const guest = await enterLobby(browser, 'Tofu', 'mushroom', true);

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
    { page: guest, nickname: 'Tofu', team: 'B', touch: true },
  ];
  // Each unit's first shot is a slingshot pull and its second a power-bar drag (Mochi's with the
  // mouse, Tofu's with a finger, pressing the middle of the unit); the rest use the keys.
  await playToTheEnd(players, ['pull', 'bar']);

  // Both browsers end on the results screen with the same winner, one won and one lost.
  const winner = (page: Page) => page.locator('.results-screen .results-winner');
  await expect(winner(host)).toHaveText(/^Team [AB] wins!$/, { timeout: 20_000 });
  await expect(winner(guest)).toHaveText(/^Team [AB] wins!$/, { timeout: 20_000 });
  expect(await winner(host).textContent()).toBe(await winner(guest).textContent());
  const titles = await Promise.all([host, guest].map((page) => page.locator('#results-title').textContent()));
  expect(titles.sort()).toEqual(['Defeat', 'Victory!']);

  await Promise.all([host, guest].map((page) => page.context().close()));
});
