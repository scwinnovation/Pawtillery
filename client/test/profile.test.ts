import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AccountStats, HistoryRow, ProfileView } from '@game/shared';
import type { AppContext, Router } from '../src/router';
import { openProfile } from '../src/screens/profile';
import { account, flush } from './auth-fetch';
import { FakeSocket } from './fake-socket';

const stats = (over: Partial<AccountStats> = {}): AccountStats => ({
  matches: 8, wins: 5, losses: 2, draws: 1,
  rankedMatches: 6, rankedWins: 4, rankedLosses: 1, rankedDraws: 1,
  kills: 9, damage: 4321, shots: 77,
  vehicles: { 'box-tank': 2, 'yarn-launcher': 5, 'fishbone-catapult': 1, 'laser-pointer': 0, 'hairball-mortar': 0, 'scratch-drill': 0 },
  ...over,
});

const row = (over: Partial<HistoryRow> = {}): HistoryRow => ({
  at: Date.UTC(2026, 10, 20, 12), mapId: 'sunny-isles', ranked: true, team: 'A', result: 'win',
  ratingDelta: null, gold: 68, damage: 640, kills: 1, vehicle: 'box-tank', ...over,
});

const view = (over: Partial<ProfileView> = {}): ProfileView => ({
  accountId: 'acc-2', nickname: 'Tofu', look: { coat: 'cream', scarf: 'green' },
  rank: { tier: 'tomcat', unranked: false }, stats: stats(),
  history: [row(), row({ ranked: false, result: 'loss', gold: 25, damage: 120 })],
  position: 12, isSelf: false, ...over,
});

function setup(over: Partial<AppContext> = {}) {
  const sock = new FakeSocket();
  const ctx: AppContext = {
    socket: sock.asSocket(), me: null, account: account(), router: {} as Router, room: null, lobby: null, match: null, ...over,
  };
  return { sock, ctx };
}

const modal = () => document.querySelector<HTMLElement>('.profile-modal')!;
const button = (text: string | RegExp, root: ParentNode = document) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    typeof text === 'string' ? b.textContent === text : text.test(b.textContent ?? ''));

beforeEach(() => {
  document.body.textContent = '';
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.textContent = '';
});

describe('profile modal', () => {
  test('asks for the profile and says it is loading', () => {
    const { sock, ctx } = setup();
    openProfile(ctx, 'acc-2');
    expect(sock.sent[0]).toMatchObject({ event: 'profile.get', payload: { accountId: 'acc-2' } });
    expect(modal().textContent).toMatch(/Loading/);
  });

  test('profile hides rating for others', async () => {
    const { sock, ctx } = setup();
    openProfile(ctx, 'acc-2');
    sock.sent[0]!.ack(null, { ok: true, value: view() });
    await flush();
    const m = modal();
    expect(m.querySelector('.profile-name')!.textContent).toBe('Tofu');
    expect(m.querySelector('.rank-badge canvas')!.getAttribute('aria-label')).toBe('Tomcat');
    expect(m.querySelector('.cat-portrait')).not.toBeNull();
    expect(m.querySelector('.profile-rating')).toBeNull();
    expect(m.textContent).not.toMatch(/Rating/);
    // No own-profile actions.
    expect(button('Rename', m)).toBeUndefined();
    expect(button('Sign out', m)).toBeUndefined();
    expect(button(/Delete account/, m)).toBeUndefined();
    expect(m.querySelector('.profile-position')!.textContent).toMatch(/#12/);
  });

  test('own profile shows the rating and the actions', async () => {
    const { sock, ctx } = setup();
    openProfile(ctx, 'acc-1');
    sock.sent[0]!.ack(null, { ok: true, value: view({ accountId: 'acc-1', nickname: 'Mochi', isSelf: true, rating: 1043 }) });
    await flush();
    const m = modal();
    expect(m.querySelector('.profile-rating')!.textContent).toMatch(/1043/);
    expect(button('Rename', m)).toBeDefined();
    expect(button('Sign out', m)).toBeDefined();
    expect(button(/Delete account/, m)).toBeDefined();
  });

  test('stats: totals, win rate, ranked record and the favourite ride', async () => {
    const { sock, ctx } = setup();
    openProfile(ctx, 'acc-2');
    sock.sent[0]!.ack(null, { ok: true, value: view() });
    await flush();
    const stat = (label: string) =>
      [...modal().querySelectorAll('.profile-stat')].find((s) => s.querySelector('dt')!.textContent === label)
        ?.querySelector('dd')!.textContent;
    expect(stat('Matches')).toBe('8');
    expect(stat('W / L / D')).toBe('5 / 2 / 1');
    expect(stat('Win rate')).toBe('63%');
    expect(stat('Ranked W / L / D')).toBe('4 / 1 / 1');
    expect(stat('Kills')).toBe('9');
    expect(stat('Damage')).toBe('4,321');
    expect(stat('Shots')).toBe('77');
    expect(stat('Favourite ride')).toBe('Yarn Launcher');
  });

  test('matches per ride: display names, most played first, zeros left out', async () => {
    const { sock, ctx } = setup();
    openProfile(ctx, 'acc-2');
    sock.sent[0]!.ack(null, { ok: true, value: view() });
    await flush();
    const rides = [...modal().querySelectorAll('.profile-ride')].map((li) => [
      li.querySelector('.ride-name')!.textContent, li.querySelector('.ride-count')!.textContent,
    ]);
    expect(rides).toEqual([['Yarn Launcher', '5'], ['Box Tank', '2'], ['Fishbone Catapult', '1']]);
    expect(modal().querySelector('.profile-rides')!.getAttribute('aria-label')).toBe('Matches per ride');
  });

  test('a new unit: no win rate and no favourite yet, Unplaced, an empty history note', async () => {
    const { sock, ctx } = setup();
    openProfile(ctx, 'acc-2');
    const zero = stats({
      matches: 0, wins: 0, losses: 0, draws: 0, kills: 0, damage: 0, shots: 0,
      vehicles: { 'box-tank': 0, 'yarn-launcher': 0, 'fishbone-catapult': 0, 'laser-pointer': 0, 'hairball-mortar': 0, 'scratch-drill': 0 },
    });
    sock.sent[0]!.ack(null, { ok: true, value: view({ stats: zero, history: [], position: null }) });
    await flush();
    const m = modal();
    expect(m.querySelector('.profile-position')!.textContent).toBe('Unplaced');
    expect(m.textContent).toMatch(/No matches yet/);
    const dd = [...m.querySelectorAll('.profile-stat dd')].map((d) => d.textContent);
    expect(dd).toContain('—');
    // No rides played: no per-ride list at all.
    expect(m.querySelector('.profile-rides')).toBeNull();
  });

  test('history: date, map, ranked tag, result, gold and damage; Δ only on your own', async () => {
    const { sock, ctx } = setup();
    openProfile(ctx, 'acc-2');
    sock.sent[0]!.ack(null, { ok: true, value: view() });
    await flush();
    const rows = [...modal().querySelectorAll<HTMLElement>('.history-row')];
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toMatch(/Sunny Isles/);
    expect(rows[0]!.querySelector('.history-ranked')).not.toBeNull();
    expect(rows[1]!.querySelector('.history-ranked')).toBeNull();
    expect(rows[0]!.querySelector('.history-result')!.textContent).toBe('W');
    expect(rows[1]!.querySelector('.history-result')!.textContent).toBe('L');
    expect(rows[0]!.textContent).toMatch(/🪙 68/);
    expect(rows[0]!.textContent).toMatch(/640/);
    expect(rows[0]!.querySelector('.history-delta')).toBeNull();
    expect(rows[0]!.querySelector('.history-date')!.textContent).not.toBe('');

    document.body.textContent = '';
    const own = setup();
    openProfile(own.ctx, 'acc-1');
    own.sock.sent[0]!.ack(null, { ok: true, value: view({
      accountId: 'acc-1', isSelf: true, rating: 1020,
      history: [row({ ratingDelta: 20 }), row({ result: 'loss', ratingDelta: -14 }), row({ ranked: false })],
    }) });
    await flush();
    const deltas = [...modal().querySelectorAll('.history-delta')].map((d) => d.textContent);
    expect(deltas).toEqual(['+20', '−14']);
  });

  test('history: a Team column tags each match A or B', async () => {
    const { sock, ctx } = setup();
    openProfile(ctx, 'acc-2');
    sock.sent[0]!.ack(null, { ok: true, value: view({ history: [row({ team: 'A' }), row({ team: 'B' })] }) });
    await flush();
    const heads = [...modal().querySelectorAll('.history-table thead th')].map((th) => th.textContent);
    expect(heads).toContain('Team');
    const tags = [...modal().querySelectorAll<HTMLElement>('.history-row .history-team')];
    expect(tags.map((t) => t.textContent)).toEqual(['A', 'B']);
    expect(tags.map((t) => t.className)).toEqual(['history-team team-A', 'history-team team-B']);
    expect(tags[1]!.getAttribute('aria-label')).toBe('Team B');
    // In the column under the Team header.
    const col = heads.indexOf('Team');
    const cells = [...modal().querySelectorAll('.history-row')].map((tr) => tr.children[col]!.textContent);
    expect(cells).toEqual(['A', 'B']);
  });

  test('names render as text, never markup', async () => {
    const { sock, ctx } = setup();
    openProfile(ctx, 'acc-2');
    sock.sent[0]!.ack(null, { ok: true, value: view({ nickname: '<img src=x onerror=alert(1)>' }) });
    await flush();
    expect(modal().querySelector('img')).toBeNull();
    expect(modal().querySelector('.profile-name')!.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  test('a failed fetch says why', async () => {
    const { sock, ctx } = setup();
    openProfile(ctx, 'acc-2');
    sock.sent[0]!.ack(null, { ok: false, error: 'bad-request' });
    await flush();
    expect(modal().textContent).toMatch(/didn't work/);
  });

  test('Escape closes it, and so does the returned close; an answer after closing is ignored', async () => {
    const { sock, ctx } = setup();
    openProfile(ctx, 'acc-2');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('.profile-modal')).toBeNull();
    const close = openProfile(ctx, 'acc-2');
    close();
    expect(document.querySelector('.profile-modal')).toBeNull();
    sock.sent[1]!.ack(null, { ok: true, value: view() });
    await flush();
    expect(document.querySelector('.profile-modal')).toBeNull();
  });
});

describe('own profile actions', () => {
  async function own(over: Partial<AppContext> = {}) {
    const s = setup(over);
    openProfile(s.ctx, 'acc-1');
    s.sock.sent[0]!.ack(null, { ok: true, value: view({ accountId: 'acc-1', nickname: 'Mochi', isSelf: true, rating: 1043 }) });
    await flush();
    s.sock.sent.length = 0;
    return s;
  }

  test('rename sends account.rename and shows the new name', async () => {
    const { sock } = await own();
    const input = modal().querySelector<HTMLInputElement>('#rename-input')!;
    expect(input.value).toBe('Mochi');
    input.value = 'Biscuit';
    button('Rename', modal())!.click();
    expect(sock.sent[0]).toMatchObject({ event: 'account.rename', payload: { nickname: 'Biscuit' } });
    sock.sent[0]!.ack(null, { ok: true, value: account({ nickname: 'Biscuit' }) });
    await flush();
    expect(modal().querySelector('.profile-name')!.textContent).toBe('Biscuit');
  });

  test('rename too soon says when it is allowed again', async () => {
    const at = new Date(2026, 11, 20).getTime();
    const { sock } = await own({ account: account({ renameAvailableAt: at }) });
    modal().querySelector<HTMLInputElement>('#rename-input')!.value = 'Biscuit';
    button('Rename', modal())!.click();
    sock.sent[0]!.ack(null, { ok: false, error: 'rename-too-soon' });
    await flush();
    const err = modal().querySelector('.rename-error')!.textContent!;
    expect(err).toMatch(/^You can rename again on /);
    expect(err).toContain(new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }));
  });

  test('sign out reuses ctx.signOut', async () => {
    const signOut = vi.fn(async () => {});
    await own({ signOut });
    button('Sign out', modal())!.click();
    expect(signOut).toHaveBeenCalledOnce();
  });

  test('delete requires typing DELETE', async () => {
    const deleteAccount = vi.fn(async () => ({ ok: true as const }));
    await own({ deleteAccount });
    button(/Delete account/, modal())!.click();
    const dialog = document.querySelector<HTMLElement>('.delete-modal')!;
    const input = dialog.querySelector<HTMLInputElement>('#delete-confirm')!;
    const go = button('Delete forever', dialog)!;
    expect(go.disabled).toBe(true);
    for (const typed of ['delete', 'DELET', 'DELETE ', ' DELETE']) {
      input.value = typed;
      input.dispatchEvent(new Event('input'));
      expect(go.disabled).toBe(true);
    }
    go.click();
    expect(deleteAccount).not.toHaveBeenCalled();
    input.value = 'DELETE';
    input.dispatchEvent(new Event('input'));
    expect(go.disabled).toBe(false);
    go.click();
    await flush();
    expect(deleteAccount).toHaveBeenCalledOnce();
  });

  test('a refused delete keeps the dialog open and says why', async () => {
    const deleteAccount = vi.fn(async () => ({ ok: false as const, error: 'timeout' as const }));
    await own({ deleteAccount });
    button(/Delete account/, modal())!.click();
    const dialog = document.querySelector<HTMLElement>('.delete-modal')!;
    const input = dialog.querySelector<HTMLInputElement>('#delete-confirm')!;
    input.value = 'DELETE';
    input.dispatchEvent(new Event('input'));
    button('Delete forever', dialog)!.click();
    await flush();
    expect(document.querySelector('.delete-modal')).not.toBeNull();
    expect(dialog.querySelector('.form-error')!.textContent).toMatch(/didn't answer/);
  });

  test('while the delete is out the dialog stays: no Cancel, Escape or backdrop', async () => {
    let answer!: (r: { ok: false; error: 'not-signed-in' }) => void;
    const deleteAccount = vi.fn(() => new Promise<{ ok: false; error: 'not-signed-in' }>((r) => { answer = r; }));
    await own({ deleteAccount });
    button(/Delete account/, modal())!.click();
    const dialog = document.querySelector<HTMLElement>('.delete-modal')!;
    const input = dialog.querySelector<HTMLInputElement>('#delete-confirm')!;
    input.value = 'DELETE';
    input.dispatchEvent(new Event('input'));
    button('Delete forever', dialog)!.click();
    await flush();
    expect(deleteAccount).toHaveBeenCalledOnce();
    const cancel = button('Cancel', dialog)!;
    expect(cancel.disabled).toBe(true);
    expect(button('Delete forever', dialog)!.disabled).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    const backdrop = dialog.parentElement!;
    backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(document.querySelector('.delete-modal')).not.toBeNull();
    expect(document.querySelector('.profile-modal')).not.toBeNull();
    // Answered: it can be dismissed again.
    answer({ ok: false, error: 'not-signed-in' });
    await flush();
    expect(cancel.disabled).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('.delete-modal')).toBeNull();
  });

  test('a profile tells its opener when it closes, however it closes', async () => {
    const { ctx } = setup();
    const onClose = vi.fn();
    openProfile(ctx, 'acc-2', onClose);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onClose).toHaveBeenCalledOnce();
    const close = openProfile(ctx, 'acc-2', onClose);
    close();
    close();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('Escape in the delete dialog closes only the dialog', async () => {
    await own({ deleteAccount: vi.fn() });
    button(/Delete account/, modal())!.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('.delete-modal')).toBeNull();
    expect(document.querySelector('.profile-modal')).not.toBeNull();
  });
});
