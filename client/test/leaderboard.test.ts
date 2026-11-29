import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { LeaderboardEntry, LeaderboardView } from '@game/shared';
import type { AppContext, Router } from '../src/router';
import { openLeaderboard } from '../src/screens/leaderboard';
import { account, flush } from './auth-fetch';
import { FakeSocket } from './fake-socket';

const entry = (i: number, over: Partial<LeaderboardEntry> = {}): LeaderboardEntry => ({
  accountId: `acc-top-${i}`, nickname: `Cat${i}`, look: { coat: 'orange', scarf: 'red' },
  rank: { tier: 'prowler', unranked: false }, ...over,
});
const top100 = Array.from({ length: 100 }, (_, i) => entry(i + 1));

function setup(over: Partial<AppContext> = {}) {
  const sock = new FakeSocket();
  const ctx: AppContext = {
    socket: sock.asSocket(), me: null, account: account(), router: {} as Router, room: null, lobby: null, match: null, ...over,
  };
  return { sock, ctx };
}

async function open(v: LeaderboardView, over: Partial<AppContext> = {}) {
  const s = setup(over);
  const close = openLeaderboard(s.ctx);
  expect(s.sock.sent[0]).toMatchObject({ event: 'leaderboard.get', payload: {} });
  s.sock.sent[0]!.ack(null, { ok: true, value: v });
  await flush();
  const rows = [...document.querySelectorAll<HTMLElement>('.leaderboard-modal .lb-row')];
  return { ...s, close, rows };
}

beforeEach(() => {
  document.body.textContent = '';
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.textContent = '';
});

describe('leaderboard modal', () => {
  test('the top 100 with place, badge, portrait and name; no ratings on others', async () => {
    const { rows } = await open({ top: top100, me: null }, { account: null });
    expect(rows).toHaveLength(100);
    expect(rows[0]!.querySelector('.lb-pos')!.textContent).toBe('1');
    expect(rows[99]!.querySelector('.lb-pos')!.textContent).toBe('100');
    expect(rows[0]!.querySelector('.rank-badge canvas')!.getAttribute('aria-label')).toBe('Prowler');
    expect(rows[0]!.querySelector('.cat-portrait')).not.toBeNull();
    expect(rows[0]!.querySelector('.lb-name')!.textContent).toBe('Cat1');
    expect(document.querySelectorAll('.lb-rating')).toHaveLength(0);
    expect(document.querySelector('.lb-row.me')).toBeNull();
  });

  test('leaderboard pins own row', async () => {
    const { rows } = await open({ top: top100, me: { position: 150, rating: 1061 } });
    expect(rows).toHaveLength(101);
    const mine = rows[100]!;
    expect(mine.classList.contains('me')).toBe(true);
    expect(mine.classList.contains('pinned')).toBe(true);
    expect(mine.querySelector('.lb-pos')!.textContent).toBe('150');
    expect(mine.querySelector('.lb-name')!.textContent).toBe('Mochi');
    expect(mine.querySelector('.lb-rating')!.textContent).toMatch(/1061/);
    expect(mine.querySelector('.rank-badge canvas')!.getAttribute('aria-label')).toBe('Alley Cat');
    expect(document.querySelectorAll('.lb-rating')).toHaveLength(1);
  });

  test('an unplaced player is pinned as Unplaced', async () => {
    const { rows } = await open({ top: top100.slice(0, 3), me: { position: null, rating: 1000 } });
    const mine = rows.at(-1)!;
    expect(mine.classList.contains('pinned')).toBe(true);
    expect(mine.querySelector('.lb-pos')!.textContent).toBe('—');
    expect(mine.textContent).toMatch(/Unplaced/);
  });

  test('inside the top 100 your row is highlighted in place, with your rating', async () => {
    const top = top100.map((e, i) => (i === 4 ? entry(5, { accountId: 'acc-1', nickname: 'Mochi', rating: 1400 }) : e));
    const { rows } = await open({ top, me: { position: 5, rating: 1400 } });
    expect(rows).toHaveLength(100);
    expect(rows[4]!.classList.contains('me')).toBe(true);
    expect(rows[4]!.classList.contains('pinned')).toBe(false);
    expect(rows[4]!.querySelector('.lb-rating')!.textContent).toMatch(/1400/);
    expect(document.querySelectorAll('.lb-row.me')).toHaveLength(1);
  });

  test('an empty ladder has a friendly note', async () => {
    await open({ top: [], me: null }, { account: null });
    expect(document.querySelector('.leaderboard-modal')!.textContent).toMatch(/No ranked units yet/);
  });

  test('a name opens that profile; names are text only', async () => {
    const openProfile = vi.fn(() => () => {});
    const { rows } = await open({ top: [entry(1, { nickname: '<b>x</b>' })], me: null }, { openProfile });
    expect(rows[0]!.querySelector('b')).toBeNull();
    const name = rows[0]!.querySelector<HTMLButtonElement>('button.lb-name')!;
    expect(name.textContent).toBe('<b>x</b>');
    name.click();
    expect(openProfile).toHaveBeenCalledWith('acc-top-1');
  });

  test('closing the leaderboard closes a profile it opened', async () => {
    const closeProfile = vi.fn();
    const { rows, close } = await open({ top: [entry(1)], me: null }, { openProfile: () => closeProfile });
    rows[0]!.querySelector<HTMLButtonElement>('button.lb-name')!.click();
    close();
    expect(closeProfile).toHaveBeenCalled();
    expect(document.querySelector('.leaderboard-modal')).toBeNull();
  });
});
