import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AccountSummary, CatLook, MatchResult, MatchRewardsMessage, PlayerProfile, RoomState } from '@game/shared';
import type { AppContext, Router, ScreenName } from '../src/router';
import { RESULTS_MIN_MS, REWARDS_WAIT_MS, resultsScreen, type ResultsData } from '../src/screens/results';
import { account } from './auth-fetch';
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

function mount(
  data: ResultsData, as: PlayerProfile = me, status: RoomState['status'] = 'playing',
  extra: { account?: AccountSummary | null; rewards?: MatchRewardsMessage | null; openProfile?: AppContext['openProfile'] } = {},
) {
  const sock = new FakeSocket();
  const root = document.createElement('div');
  document.body.appendChild(root);
  const shown: ScreenName[] = [];
  const router = { show: (name: ScreenName) => shown.push(name) } as unknown as Router;
  const ctx: AppContext = {
    socket: sock.asSocket(), me: as, account: extra.account ?? null, router, room: room(status), lobby: null, match: null,
    rewards: extra.rewards ?? null, openProfile: extra.openProfile,
  };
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

  test('the table lists every unit with team, damage, kills and shots; my row is highlighted', () => {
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

  test('the top damage dealer gets the unit portrait', () => {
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

describe('results rewards', () => {
  const signedIn = { account: account({ id: 'acc-1' }) };
  /** Mochi (p1, me) and Tofu (p2) are signed in; Pudding and Noodle are guests. */
  const accounts: ResultsData['accounts'] = {
    p1: { accountId: 'acc-1', rank: { tier: 'alley-cat', unranked: false } },
    p2: { accountId: 'acc-2', rank: { tier: 'house-cat', unranked: false } },
  };
  const rewards: MatchRewardsMessage = {
    perPlayer: [
      { playerId: 'p1', gold: 68, rankBefore: { tier: 'alley-cat', unranked: false }, rankAfter: { tier: 'house-cat', unranked: false } },
      { playerId: 'p2', gold: 25, rankBefore: { tier: 'house-cat', unranked: false }, rankAfter: { tier: 'alley-cat', unranked: false } },
    ],
    mine: { ratingBefore: 1040, ratingAfter: 1060 },
  };
  const rowOf = (root: HTMLElement, name: string) =>
    [...root.querySelectorAll<HTMLTableRowElement>('.results-table tbody tr')].find((r) => r.cells[0]!.textContent!.includes(name))!;

  test("results show +Δ and gold after match.rewards, 'saving…' before", () => {
    const { root, sock, q } = mount({ result, looks, accounts }, me, 'playing', signedIn);
    expect(q('.reward-saving')!.textContent).toBe('saving…');
    expect(rowOf(root, 'Mochi').querySelector('.reward-gold')).toBeNull();

    sock.fire('match.rewards', rewards);
    expect(q('.reward-saving')).toBeNull();
    const mine = rowOf(root, 'Mochi');
    expect(mine.querySelector('.reward-gold')!.textContent).toBe('🪙 +68');
    expect(mine.querySelector('.reward-delta')!.textContent).toBe('+20');
    expect(mine.querySelector('.reward-rank.up')).not.toBeNull();
    expect(mine.querySelector('.reward-rank .rank-badge canvas')!.getAttribute('aria-label')).toBe('House Cat');
    const tofu = rowOf(root, 'Tofu');
    expect(tofu.querySelector('.reward-gold')!.textContent).toBe('🪙 +25');
    expect(tofu.querySelector('.reward-delta')).toBeNull(); // only my own rating change
    expect(tofu.querySelector('.reward-rank.down')).not.toBeNull();
    // Guests get nothing.
    expect(rowOf(root, 'Pudding').querySelector('.reward-gold')).toBeNull();
    // Ratings themselves never show.
    expect(root.textContent).not.toMatch(/1060|1040/);
  });

  test('a rating loss shows a minus sign; no change shows ±0', () => {
    const { root, sock } = mount({ result, looks, accounts }, me, 'playing', signedIn);
    sock.fire('match.rewards', { ...rewards, mine: { ratingBefore: 1040, ratingAfter: 1026 } });
    expect(rowOf(root, 'Mochi').querySelector('.reward-delta')!.textContent).toBe('−14');
    document.body.textContent = '';
    const again = mount({ result, looks, accounts }, me, 'playing', signedIn);
    again.sock.fire('match.rewards', { ...rewards, mine: { ratingBefore: 1040, ratingAfter: 1040 } });
    expect(rowOf(again.root, 'Mochi').querySelector('.reward-delta')!.textContent).toBe('±0');
  });

  test('rewards that arrived before the results screen show at once', () => {
    const { root, q } = mount({ result, looks, accounts }, me, 'playing', { ...signedIn, rewards });
    expect(q('.reward-saving')).toBeNull();
    expect(rowOf(root, 'Mochi').querySelector('.reward-gold')!.textContent).toBe('🪙 +68');
  });

  test('without rewards, "saving…" clears quietly after a few seconds', () => {
    const { root, q, sock } = mount({ result, looks, accounts }, me, 'waiting', signedIn);
    vi.advanceTimersByTime(REWARDS_WAIT_MS - 1);
    expect(q('.reward-saving')).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(q('.reward-saving')).toBeNull();
    expect(root.querySelector('.reward-gold')).toBeNull();
    expect(document.getElementById('toast')).toBeNull();
    // A late answer still shows.
    sock.fire('match.rewards', rewards);
    expect(rowOf(root, 'Mochi').querySelector('.reward-gold')!.textContent).toBe('🪙 +68');
  });

  test('guests see no rewards UI at all', () => {
    const { root, sock, q } = mount({ result, looks, accounts });
    expect(q('.reward-saving')).toBeNull();
    expect(root.querySelector('th.col-rewards')).toBeNull();
    sock.fire('match.rewards', rewards);
    expect(root.querySelector('.reward-gold')).toBeNull();
    expect(root.querySelector('.col-rewards')).toBeNull();
  });

  test('signed-in players get a badge and a name that opens their profile; guests a plain name', () => {
    const openProfile = vi.fn(() => () => {});
    const { root } = mount({ result, looks, accounts }, me, 'playing', { openProfile });
    const tofu = rowOf(root, 'Tofu');
    expect(tofu.querySelector('.rank-badge canvas')!.getAttribute('aria-label')).toBe('House Cat');
    tofu.querySelector<HTMLButtonElement>('button.name-link')!.click();
    expect(openProfile).toHaveBeenCalledWith('acc-2', expect.any(Function));
    const pudding = rowOf(root, 'Pudding');
    expect(pudding.querySelector('.rank-badge')).toBeNull();
    expect(pudding.querySelector('button')).toBeNull();
    // Escaped as text.
    expect(rowOf(root, 'Noodle').querySelector('b')).toBeNull();
  });

  test("buffered rewards from another match are ignored: it says saving… instead", () => {
    const stale: MatchRewardsMessage = { perPlayer: [{ playerId: 'p9', gold: 99 }] };
    const { root, q } = mount({ result, looks, accounts }, me, 'playing', { ...signedIn, rewards: stale });
    expect(q('.reward-saving')).not.toBeNull();
    expect(root.querySelector('.reward-gold')).toBeNull();
  });

  test('a profile opened from the results holds the trip back to the room until it closes', () => {
    let onClosed: (() => void) | undefined;
    const closeProfile = vi.fn(() => onClosed?.());
    const openProfile = vi.fn((_id: string, onClose?: () => void) => { onClosed = onClose; return closeProfile; });
    const { root, shown } = mount({ result, looks, accounts }, me, 'waiting', { openProfile });
    rowOf(root, 'Tofu').querySelector<HTMLButtonElement>('button.name-link')!.click();
    expect(openProfile).toHaveBeenCalledWith('acc-2', expect.any(Function));
    vi.advanceTimersByTime(RESULTS_MIN_MS * 3);
    expect(shown).toEqual([]);
    onClosed!(); // closed by Escape, the backdrop or its Close button
    expect(shown).toEqual(['room']);
  });

  test('unmount stops listening for rewards', () => {
    const { sock, screen } = mount({ result, looks, accounts }, me, 'playing', signedIn);
    screen.unmount();
    expect(sock.listenerCount('match.rewards')).toBe(0);
  });
});
