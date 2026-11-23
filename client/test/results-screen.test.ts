import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { CatLook, MatchResult, PlayerProfile, RoomState } from '@paw/shared';
import type { AppContext, Router, ScreenName } from '../src/router';
import { RESULTS_MIN_MS, resultsScreen, type ResultsData } from '../src/screens/results';
import { FakeSocket } from './fake-socket';

const me: PlayerProfile = { id: 'p1', nickname: 'Mochi', look: { coat: 'orange', scarf: 'red' } };
const result: MatchResult = {
  winner: 'A',
  turns: 12,
  players: [
    { playerId: 'p1', nickname: 'Mochi', team: 'A', damageDealt: 640, kills: 1, shotsFired: 6 },
    { playerId: 'p2', nickname: 'Tofu', team: 'B', damageDealt: 910, kills: 0, shotsFired: 6 },
    { playerId: 'p3', nickname: 'Pudding', team: 'A', damageDealt: 300, kills: 1, shotsFired: 5 },
    { playerId: 'p4', nickname: '<b>Noodle</b>', team: 'B', damageDealt: 120, kills: 0, shotsFired: 5 },
  ],
};
const looks: Record<string, CatLook> = {
  p1: me.look, p2: { coat: 'grey', scarf: 'blue' }, p3: { coat: 'cream', scarf: 'green' }, p4: { coat: 'tuxedo', scarf: 'yellow' },
};
const room = (status: RoomState['status']): RoomState => ({
  id: 'r1', name: 'Den', teamSize: 2, mapId: 'sunny-isles', hostId: 'p1', status, members: [], mode: 'teamDeathmatch', ranked: false,
});

beforeEach(() => {
  vi.useFakeTimers();
  document.body.textContent = '';
});

afterEach(() => {
  vi.useRealTimers();
});

function mount(data: ResultsData, as: PlayerProfile = me, status: RoomState['status'] = 'playing') {
  const sock = new FakeSocket();
  const root = document.createElement('div');
  document.body.appendChild(root);
  const shown: ScreenName[] = [];
  const router = { show: (name: ScreenName) => shown.push(name) } as unknown as Router;
  const ctx: AppContext = { socket: sock.asSocket(), me: as, account: null, router, room: room(status), lobby: null, match: null };
  const screen = resultsScreen();
  screen.mount(root, ctx, data);
  const q = (sel: string) => root.querySelector<HTMLElement>(sel);
  return { sock, root, screen, shown, ctx, q };
}

describe('results screen', () => {
  test('a win: "Victory!", the winning team in its colour, confetti', () => {
    const { q, root } = mount({ result, looks });
    expect(q('.results-title')!.textContent).toBe('Victory!');
    expect(q('.results-winner')!.textContent).toMatch(/Team A wins/);
    expect(q('.results-winner')!.classList.contains('team-A')).toBe(true);
    expect(root.querySelectorAll('.confetti > *').length).toBeGreaterThan(10);
    expect(root.textContent).toMatch(/12 turns/);
  });

  test('a loss says "Defeat", without confetti', () => {
    const { q } = mount({ result, looks }, { ...me, id: 'p2', nickname: 'Tofu' });
    expect(q('.results-title')!.textContent).toBe('Defeat');
    expect(q('.results-winner')!.textContent).toMatch(/Team A wins/);
    expect(q('.confetti')).toBeNull();
  });

  test('a draw says "Draw"', () => {
    const { q } = mount({ result: { ...result, winner: 'draw' }, looks });
    expect(q('.results-title')!.textContent).toBe('Draw');
    expect(q('.confetti')).toBeNull();
  });

  test('the table lists every cat with team, damage, kills and shots; my row is highlighted', () => {
    const { root } = mount({ result, looks });
    const rows = [...root.querySelectorAll<HTMLTableRowElement>('.results-table tbody tr')];
    expect(rows).toHaveLength(4);
    const cells = rows.map((r) => [...r.cells].map((c) => c.textContent!.trim()));
    // Winners first, then by damage.
    expect(cells.map((c) => c[0])).toEqual([expect.stringMatching(/Mochi/), 'Pudding', 'Tofu', '<b>Noodle</b>']);
    expect(cells[0]!.slice(1)).toEqual(['A', '640', '1', '6']);
    expect(rows[0]!.classList.contains('me')).toBe(true);
    expect(rows.filter((r) => r.classList.contains('me'))).toHaveLength(1);
    expect(rows[2]!.classList.contains('team-B')).toBe(true);
    // Nicknames are text, never HTML.
    expect(root.querySelector('.results-table b')).toBeNull();
  });

  test('the top damage dealer gets the cat portrait', () => {
    const { q } = mount({ result, looks });
    const mvp = q('.results-mvp')!;
    expect(mvp.textContent).toMatch(/Tofu/);
    expect(mvp.textContent).toMatch(/910/);
    expect(mvp.querySelector('canvas.cat-portrait')!.getAttribute('aria-label')).toMatch(/Grey tabby/);
  });

  test('a waiting room returns to the room, but not before the results have been up a while', () => {
    const { sock, shown } = mount({ result, looks });
    vi.advanceTimersByTime(1000);
    sock.fire('room.state', room('waiting'));
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(RESULTS_MIN_MS - 1000);
    expect(shown).toEqual(['room']);
  });

  test('after the hold, the waiting room returns at once; a still-playing room does not', () => {
    const { sock, shown } = mount({ result, looks });
    vi.advanceTimersByTime(RESULTS_MIN_MS + 500);
    sock.fire('room.state', room('playing'));
    expect(shown).toEqual([]);
    sock.fire('room.state', room('waiting'));
    expect(shown).toEqual(['room']);
  });

  test('if the room was already waiting when it opened, it goes back after the hold', () => {
    const { shown } = mount({ result, looks }, me, 'waiting');
    vi.advanceTimersByTime(RESULTS_MIN_MS - 1);
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual(['room']);
  });

  test('Leave sends room.leave', () => {
    const { root, sock } = mount({ result, looks });
    [...root.querySelectorAll('button')].find((b) => b.textContent === 'Leave')!.click();
    expect(sock.sent[0]?.event).toBe('room.leave');
  });

  test('unmount stops listening and cancels the hold', () => {
    const { sock, screen, shown } = mount({ result, looks });
    screen.unmount();
    expect(sock.listenerCount('room.state')).toBe(0);
    sock.fire('room.state', room('waiting'));
    vi.advanceTimersByTime(RESULTS_MIN_MS * 2);
    expect(shown).toEqual([]);
  });
});
