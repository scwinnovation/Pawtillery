import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { AccountSummary, PlayerProfile, RoomState } from '@paw/shared';
import { account } from './auth-fetch';
import type { AppContext, Router } from '../src/router';
import { roomScreen } from '../src/screens/room';
import { FakeSocket } from './fake-socket';

const me: PlayerProfile = { id: 'p1', nickname: 'Mochi', look: { coat: 'orange', scarf: 'red' } };
const state: RoomState = {
  id: 'r1', name: 'Den', teamSize: 1, mapId: 'random', hostId: 'p2', status: 'waiting', mode: 'teamDeathmatch', ranked: false,
  members: [
    { playerId: 'p2', nickname: 'Tofu', look: { coat: 'grey', scarf: 'blue' }, team: 'B', vehicle: 'box-tank',
      items: [], ready: false, connected: true },
    { playerId: 'p1', nickname: 'Mochi', look: me.look, team: 'A', vehicle: 'box-tank',
      items: ['catnip-heal', 'power-claw', 'teleport', 'team-heal'], ready: false, connected: true },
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
    expect(sock.sent[0]).toMatchObject({ event: 'room.update', payload: { items: ['catnip-heal', 'power-claw', 'team-heal'] } });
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
  const signedMe: PlayerProfile = { ...me, accountId: 'acc-1', rank: { tier: 'alley-cat', unranked: false } };
  /** I (p1) host; Tofu (p2) is signed in unless `guestTofu`. */
  const rankedState = (opts: { guestTofu?: boolean; ranked?: boolean } = {}): RoomState => ({
    ...structuredClone(state),
    hostId: 'p1',
    ranked: opts.ranked ?? false,
    members: [
      { ...structuredClone(state.members[0]!),
        ...(opts.guestTofu ? {} : { accountId: 'acc-2', rank: { tier: 'night-hunter' as const, unranked: false } }) },
      { ...structuredClone(state.members[1]!), accountId: 'acc-1', rank: { tier: 'alley-cat' as const, unranked: false } },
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
    expect(mochi.querySelector('.rank-badge canvas')!.getAttribute('aria-label')).toBe('Alley Cat');
    mochi.querySelector<HTMLButtonElement>('button.name-link')!.click();
    expect(openProfile).toHaveBeenCalledWith('acc-1');
  });

  test('a ranked room says so in its heading', () => {
    const { root } = mountRanked(rankedState({ ranked: true }));
    expect(root.querySelector('.room-meta')!.textContent).toMatch(/Ranked/);
    document.body.textContent = '';
    const casual = mountRanked(rankedState());
    expect(casual.root.querySelector('.room-meta')!.textContent).not.toMatch(/Ranked/);
  });
});
