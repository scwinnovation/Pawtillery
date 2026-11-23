import { beforeEach, describe, expect, test } from 'vitest';
import type { PlayerProfile, RoomState } from '@paw/shared';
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
