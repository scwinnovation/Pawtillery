import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AccountSummary, PlayerProfile, RoomState } from '@game/shared';
import { fetchMe } from '../src/account';
import { saveToken } from '../src/net';
import { account, signedOut, stubAuthFetch } from './auth-fetch';
import type { AppContext, Router } from '../src/router';
import { roomScreen } from '../src/screens/room';
import { FakeSocket } from './fake-socket';

const me: PlayerProfile = { id: 'p1', nickname: 'Mochi', look: { character: 'tomato' } };
const state: RoomState = {
  id: 'r1', name: 'Den', teamSize: 1, mapId: 'random', hostId: 'p2', status: 'waiting', mode: 'teamDeathmatch', ranked: false,
  members: [
    { playerId: 'p2', nickname: 'Tofu', look: { character: 'avocado' }, team: 'B', vehicle: 'crate-tank',
      items: [], ready: false, connected: true },
    { playerId: 'p1', nickname: 'Mochi', look: me.look, team: 'A', vehicle: 'crate-tank',
      items: ['herb-heal', 'power-spice', 'teleport', 'team-heal'], ready: false, connected: true },
  ],
};

const settle = () => new Promise((r) => setTimeout(r, 0));

function mount() {
  const sock = new FakeSocket();
  const root = document.createElement('div');
  const ctx: AppContext = {
    socket: sock.asSocket(), me, account: null, router: {} as Router, room: structuredClone(state), lobby: null, match: null,
  };
  const screen = roomScreen();
  screen.mount(root, ctx);
  const used = () => root.querySelector('.slot-meter')!.getAttribute('aria-valuenow');
  const click = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
  return { sock, root, used, click, screen };
}

beforeEach(() => {
  document.body.textContent = '';
});

describe('room screen item loadout', () => {
  test('a rejected room.update rolls the optimistic loadout back to the server state', async () => {
    const { sock, used, click } = mount();
    expect(used()).toBe('6');
    click('Remove Teleport');
    expect(used()).toBe('4');
    expect(sock.sent[0]).toMatchObject({ event: 'room.update', payload: { items: ['herb-heal', 'power-spice', 'team-heal'] } });
    sock.sent[0]!.ack(null, { ok: false, error: 'rate-limited' });
    await settle();
    expect(used()).toBe('6');
  });

  test('a lost ack (timeout) rolls back too', async () => {
    const { sock, used, click } = mount();
    click('Remove Team Heal');
    sock.sent[0]!.ack(new Error('operation has timed out'));
    await settle();
    expect(used()).toBe('6');
  });

  test('an accepted update keeps the optimistic loadout until room.state arrives', async () => {
    const { sock, used, click } = mount();
    click('Remove Teleport');
    sock.sent[0]!.ack(null, { ok: true });
    await settle();
    expect(used()).toBe('4');
  });

  test('a failure of an older click does not undo a newer one still in flight', async () => {
    const { sock, used, click } = mount();
    click('Remove Teleport');
    click('Remove Team Heal');
    expect(used()).toBe('2');
    sock.sent[0]!.ack(null, { ok: false, error: 'rate-limited' });
    await settle();
    expect(used()).toBe('2');
    sock.sent[1]!.ack(null, { ok: false, error: 'rate-limited' });
    await settle();
    expect(used()).toBe('6');
  });
});

describe('ranked rooms', () => {
  const signedMe: PlayerProfile = { ...me, accountId: 'acc-1', rank: { tier: 'sprout', unranked: false } };
  /** I (p1) host; Tofu (p2) is signed in unless `guestTofu`. */
  const rankedState = (opts: { guestTofu?: boolean; ranked?: boolean } = {}): RoomState => ({
    ...structuredClone(state),
    hostId: 'p1',
    ranked: opts.ranked ?? false,
    members: [
      { ...structuredClone(state.members[0]!),
        ...(opts.guestTofu ? {} : { accountId: 'acc-2', rank: { tier: 'harvest' as const, unranked: false } }) },
      { ...structuredClone(state.members[1]!), accountId: 'acc-1', rank: { tier: 'sprout' as const, unranked: false } },
    ],
  });

  function mountRanked(room: RoomState, acct: AccountSummary | null = account(), profile: PlayerProfile = signedMe) {
    const sock = new FakeSocket();
    const root = document.createElement('div');
    document.body.append(root);
    const openProfile = vi.fn(() => () => {});
    const ctx: AppContext = {
      socket: sock.asSocket(), me: profile, account: acct, router: {} as Router, room, lobby: null, match: null, openProfile,
    };
    const screen = roomScreen();
    screen.mount(root, ctx);
    const openSettings = () => {
      [...root.querySelectorAll('button')].find((b) => b.textContent === '⚙ Settings')!.click();
      return document.querySelector<HTMLElement>('.modal')!;
    };
    return { sock, root, ctx, openProfile, openSettings };
  }

  test('ranked toggle disabled with explanation when a guest is present', () => {
    const { openSettings } = mountRanked(rankedState({ guestTofu: true }));
    const modal = openSettings();
    const toggle = modal.querySelector<HTMLInputElement>('#room-ranked')!;
    expect(toggle.disabled).toBe(true);
    expect(toggle.checked).toBe(false);
    expect(modal.querySelector('.ranked-note')!.textContent).toBe('Everyone must be signed in');
  });

  test('a guest host gets the sign-in explanation', () => {
    const { openSettings } = mountRanked(
      { ...rankedState({ guestTofu: true }), members: rankedState({ guestTofu: true }).members.map((m) => ({ ...m, accountId: undefined, rank: undefined })) },
      null, me,
    );
    const modal = openSettings();
    expect(modal.querySelector<HTMLInputElement>('#room-ranked')!.disabled).toBe(true);
    expect(modal.querySelector('.ranked-note')!.textContent).toBe('Sign in with Google to play ranked');
  });

  test('with everyone signed in the host can turn Ranked on', () => {
    const { openSettings, sock } = mountRanked(rankedState());
    const modal = openSettings();
    const toggle = modal.querySelector<HTMLInputElement>('#room-ranked')!;
    expect(toggle.disabled).toBe(false);
    expect(modal.querySelector('.ranked-note')!.textContent).toBe('');
    toggle.click();
    modal.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(sock.sent[0]).toMatchObject({ event: 'room.settings', payload: { ranked: true } });
  });

  test('settings leave ranked out when it did not change', () => {
    const { openSettings, sock } = mountRanked(rankedState({ ranked: true }));
    const modal = openSettings();
    expect(modal.querySelector<HTMLInputElement>('#room-ranked')!.checked).toBe(true);
    modal.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(sock.sent[0]!.payload).not.toHaveProperty('ranked');
  });

  test('member cards show rank badges and open signed-in profiles; guests have neither', () => {
    const { root, openProfile } = mountRanked(rankedState({ guestTofu: true }));
    const cards = [...root.querySelectorAll<HTMLElement>('.member:not(.open-seat)')];
    const tofu = cards.find((c) => c.textContent!.includes('Tofu'))!;
    const mochi = cards.find((c) => c.textContent!.includes('Mochi'))!;
    expect(tofu.querySelector('.rank-badge')).toBeNull();
    expect(tofu.querySelector('button.name-link')).toBeNull();
    expect(mochi.querySelector('.rank-badge canvas')!.getAttribute('aria-label')).toBe('Sprout');
    mochi.querySelector<HTMLButtonElement>('button.name-link')!.click();
    expect(openProfile).toHaveBeenCalledWith('acc-1');
  });

  test('ranked Start: disabled with why unless everyone is signed in and the teams are equal', () => {
    const ready = (room: RoomState): RoomState => ({ ...room, members: room.members.map((m) => ({ ...m, ready: true })) });
    const startOf = (root: HTMLElement) => ({
      button: [...root.querySelectorAll<HTMLButtonElement>('.action-bar button')].find((b) => b.textContent === 'Start!')!,
      hint: root.querySelector('.action-hint')!.textContent,
    });

    // Everyone signed in, 1 v 1, all ready: Start is on.
    let { root, ctx, sock } = mountRanked(ready(rankedState({ ranked: true })));
    expect(startOf(root).button.disabled).toBe(false);
    startOf(root).button.click();
    expect(sock.sent[0]).toMatchObject({ event: 'room.start' });

    // A member no longer signed in (no account on their seat): off, and it says why.
    const guestSeat = ready(rankedState({ ranked: true }));
    guestSeat.members[0] = { ...guestSeat.members[0]!, accountId: undefined, rank: undefined };
    ctx.room = guestSeat;
    sock.fire('room.state', guestSeat);
    expect(startOf(root).button.disabled).toBe(true);
    expect(startOf(root).hint).toBe('Ranked matches need every player signed in.');

    // A seat with an account id but no rank badge doesn't count either.
    const noBadge = ready(rankedState({ ranked: true }));
    noBadge.members[0] = { ...noBadge.members[0]!, rank: undefined };
    ctx.room = noBadge;
    sock.fire('room.state', noBadge);
    expect(startOf(root).button.disabled).toBe(true);

    // Uneven teams (2 v 1), everyone signed in: off.
    document.body.textContent = '';
    const uneven = ready({ ...rankedState({ ranked: true }), teamSize: 2 });
    uneven.members.push({ ...structuredClone(uneven.members[0]!), playerId: 'p3', nickname: 'Pudding', accountId: 'acc-3' });
    ({ root } = mountRanked(uneven));
    expect(startOf(root).button.disabled).toBe(true);
    expect(startOf(root).hint).toBe('Ranked matches need even teams.');

    // A casual room doesn't care who is signed in.
    document.body.textContent = '';
    const casual = ready(rankedState({ guestTofu: true }));
    ({ root } = mountRanked(casual));
    expect(startOf(root).button.disabled).toBe(false);
  });

  test('a ranked room says so in its heading', () => {
    const { root } = mountRanked(rankedState({ ranked: true }));
    expect(root.querySelector('.room-meta')!.textContent).toMatch(/Ranked/);
    document.body.textContent = '';
    const casual = mountRanked(rankedState());
    expect(casual.root.querySelector('.room-meta')!.textContent).not.toMatch(/Ranked/);
    expect(casual.root.querySelector('.room-meta')!.textContent).toMatch(/ · \d+\/\d+ players$/);
  });
});

describe('save progress from the room', () => {
  /** The hidden sign-in forms `startSignIn` submits (jsdom can't navigate, so `submit` is spied). */
  let submitted: HTMLFormElement[] = [];
  const fields = (f: HTMLFormElement) => Object.fromEntries(new FormData(f));

  beforeEach(() => {
    localStorage.clear();
    saveToken('tok-1');
    submitted = [];
    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
      submitted.push(this);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** Mounts the room with `providers` enabled (as /auth/me last reported them). */
  async function mountWith(providers: string[], acct: AccountSummary | null = null, room: RoomState = structuredClone(state)) {
    stubAuthFetch([signedOut(providers)]);
    await fetchMe();
    const sock = new FakeSocket();
    const root = document.createElement('div');
    document.body.append(root);
    const ctx: AppContext = {
      socket: sock.asSocket(), me: acct ? { ...me, accountId: acct.id, rank: acct.rank } : me, account: acct,
      router: {} as Router, room, lobby: null, match: null,
    };
    roomScreen().mount(root, ctx);
    const save = () => [...root.querySelectorAll<HTMLButtonElement>('.room-screen header button')].find((b) => b.textContent === 'Save progress ⭐');
    return { sock, root, ctx, save };
  }

  test('a guest in a waiting room can save progress: straight to Google with the guest token', async () => {
    const { save } = await mountWith(['google']);
    const button = save()!;
    expect(button).toBeDefined();
    expect(button.hidden).toBe(false);
    button.click();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]!.getAttribute('action')).toBe('/auth/google/start');
    expect(submitted[0]!.getAttribute('method')).toBe('post');
    expect(fields(submitted[0]!)).toEqual({ guest: 'tok-1' });
    // Pressed once: no second POST.
    expect(button.disabled).toBe(true);
    button.click();
    expect(submitted).toHaveLength(1);
  });

  test('with dev sign-in enabled too it offers both, each carrying the guest token', async () => {
    const { save } = await mountWith(['dev', 'google']);
    save()!.click();
    const modal = document.querySelector<HTMLElement>('.modal')!;
    modal.querySelector<HTMLInputElement>('.dev-signin input')!.value = 'bob';
    modal.querySelector<HTMLButtonElement>('.dev-signin button')!.click();
    expect(fields(submitted[0]!)).toEqual({ guest: 'tok-1', user: 'bob' });
  });

  test('hidden once the match is playing, and back when the room waits again', async () => {
    const { sock, ctx, save } = await mountWith(['google']);
    ctx.room = { ...structuredClone(state), status: 'playing' };
    sock.fire('room.state', ctx.room);
    expect(save()!.hidden).toBe(true);
    ctx.room = structuredClone(state);
    sock.fire('room.state', ctx.room);
    expect(save()!.hidden).toBe(false);
  });

  test('not offered to a signed-in player, nor when no provider is enabled', async () => {
    const signed = await mountWith(['google'], account());
    expect(signed.save()?.hidden ?? true).toBe(true);
    document.body.textContent = '';
    const none = await mountWith([]);
    expect(none.save()?.hidden ?? true).toBe(true);
  });

  test('goes away when the account arrives (account.state)', async () => {
    const { sock, ctx, save } = await mountWith(['google']);
    expect(save()!.hidden).toBe(false);
    ctx.account = account();
    sock.fire('account.state', ctx.account);
    expect(save()!.hidden).toBe(true);
  });
});
