import { beforeEach, describe, expect, test } from 'vitest';
import { Hud, type HudState } from '../src/battle/hud';

const state = (over: Partial<HudState> = {}): HudState => ({
  wind: { angleDeg: 90, strength: 7 },
  secondsLeft: 17,
  angle: 45,
  power: 30,
  lastPower: 62,
  moveLeft: 60,
  ss: 40,
  slot: 's1',
  items: ['catnip-heal', 'teleport'],
  itemUsed: null,
  myTurn: true,
  suddenDeath: false,
  order: [
    { unitId: 'p1', nickname: 'Mochi', team: 'A', delay: 700 },
    { unitId: 'p2', nickname: 'Tofu', team: 'B', delay: 820 },
  ],
  minimap: [{ x: 600, team: 'A', alive: true }, { x: 1800, team: 'B', alive: false }],
  charging: false,
  freeLook: false,
  ...over,
});

let root: HTMLElement;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;

beforeEach(() => {
  document.body.textContent = '';
  root = document.createElement('div');
  document.body.appendChild(root);
});

describe('Hud', () => {
  test('shows wind, timer, angle and gauges', () => {
    const hud = new Hud(root);
    hud.update(state());
    expect(q('.hud-wind-value').textContent).toBe('7');
    // 90° blows up: the arrow (pointing right at 0°) turns counter-clockwise.
    expect(q('.hud-wind-arrow').style.transform).toBe('rotate(-90deg)');
    expect(q('.hud-timer').textContent).toBe('17');
    expect(q('.hud-angle-value').textContent).toBe('45°');
    expect(q('.hud-power-fill').style.width).toBe('30%');
    expect(q('.hud-power-last').style.left).toBe('62%');
    expect(q('.hud-power-last').hidden).toBe(false);
    expect(q('.hud-move-fill').style.width).toBe('50%');
    expect(q('.hud-ss-fill').style.width).toBe('40%');
    expect(q('.hud-ss').classList.contains('full')).toBe(false);

    hud.update(state({ lastPower: null, ss: 100, secondsLeft: 4, wind: { angleDeg: 0, strength: 0 } }));
    expect(q('.hud-power-last').hidden).toBe(true);
    expect(q('.hud-ss').classList.contains('full')).toBe(true);
    expect(q('.hud-timer').classList.contains('low')).toBe(true);
    expect(q('.hud-wind').classList.contains('calm')).toBe(true);
  });

  test('marks the selected shot and lists items, with mount points for touch controls', () => {
    const hud = new Hud(root);
    hud.update(state({ slot: 's2', shotNames: { s1: 'Cannonball', s2: 'Twin Balls', ss: 'Mega Box' } }));
    expect(hud.slotButtons.s2.getAttribute('aria-pressed')).toBe('true');
    expect(hud.slotButtons.s1.getAttribute('aria-pressed')).toBe('false');
    expect(hud.slotButtons.s2.textContent).toContain('Twin Balls');
    expect(hud.slotButtons.ss.dataset.slot).toBe('ss');
    const items = [...hud.itemBar.querySelectorAll<HTMLButtonElement>('button[data-item]')];
    expect(items.map((b) => b.dataset.item)).toEqual(['catnip-heal', 'teleport']);
    expect(items.every((b) => !b.disabled)).toBe(true);
    expect(hud.moveSlot.isConnected && hud.fireSlot.isConnected).toBe(true);

    // Used this turn: shown, and the rest can't be used until next turn.
    hud.update(state({ items: ['teleport'], itemUsed: 'catnip-heal' }));
    expect(q('.hud-item-used').hidden).toBe(false);
    expect(hud.itemBar.querySelector<HTMLButtonElement>('button[data-item="teleport"]')!.disabled).toBe(true);
  });

  test('dims the controls when it is not my turn', () => {
    const hud = new Hud(root);
    hud.update(state({ myTurn: false }));
    expect(hud.el.classList.contains('idle')).toBe(true);
    hud.update(state());
    expect(hud.el.classList.contains('idle')).toBe(false);
  });

  test('turn order: the current unit first, the rest with their delay gap', () => {
    const hud = new Hud(root);
    hud.update(state());
    const chips = [...root.querySelectorAll('.hud-order-chip')];
    expect(chips.map((c) => c.textContent)).toEqual(['Mochi', 'Tofu+120']);
    expect(chips[0]!.classList.contains('current')).toBe(true);
    expect(chips[1]!.classList.contains('team-B')).toBe(true);
  });

  test('minimap places a dot per unit; the fallen are greyed', () => {
    const hud = new Hud(root);
    hud.update(state());
    const dots = [...root.querySelectorAll<HTMLElement>('.hud-minimap-dot')];
    expect(dots.map((d) => d.style.left)).toEqual(['25%', '75%']);
    expect(dots[1]!.classList.contains('down')).toBe(true);
    expect(dots[0]!.classList.contains('team-A')).toBe(true);
  });

  test('the sudden-death banner shows when sudden death first turns on, then a badge stays', () => {
    const hud = new Hud(root);
    hud.update(state());
    expect(q('.hud-sd-banner').hidden).toBe(true);
    expect(q('.hud-sd-badge').hidden).toBe(true);
    hud.update(state({ suddenDeath: true }));
    expect(q('.hud-sd-banner').hidden).toBe(false);
    expect(q('.hud-sd-badge').hidden).toBe(false);
  });

  test('resuming into sudden death shows the badge without the banner', () => {
    const hud = new Hud(root);
    hud.update(state({ suddenDeath: true }));
    expect(q('.hud-sd-banner').hidden).toBe(true);
    expect(q('.hud-sd-badge').hidden).toBe(false);
  });

  test('callout shows a short message', () => {
    const hud = new Hud(root);
    hud.callout('Your turn!', 'mine');
    expect(q('.hud-callout').textContent).toBe('Your turn!');
    expect(q('.hud-callout').classList.contains('mine')).toBe(true);
  });

  test('power bar has data-power-bar', () => {
    const hud = new Hud(root);
    hud.update(state());
    expect(q('.hud-power').hasAttribute('data-power-bar')).toBe(true);
  });
});
