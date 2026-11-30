import { beforeEach, describe, expect, test, vi } from 'vitest';
import { io } from 'socket.io-client';
import { ERROR_CODES } from '@game/shared';
import { connect, errorText, loadProfile, loadToken, request, saveProfile, saveToken, SOCKET_OPTIONS } from '../src/net';

vi.mock('socket.io-client', () => ({ io: vi.fn(() => ({})) }));
import { FakeSocket } from './fake-socket';

const PROFILE_KEY = 'game.profile';
const TOKEN_KEY = 'game.token';

beforeEach(() => localStorage.clear());

describe('profile storage', () => {
  test('round-trips nickname and look', () => {
    saveProfile({ nickname: 'Mochi', look: { character: 'corn' } });
    expect(localStorage.getItem(PROFILE_KEY)).not.toBeNull();
    expect(loadProfile()).toEqual({ nickname: 'Mochi', look: { character: 'corn' } });
  });

  test('returns null when nothing is saved', () => {
    expect(loadProfile()).toBeNull();
  });

  test('returns null for corrupted JSON', () => {
    localStorage.setItem(PROFILE_KEY, '{"nickname":"Mo');
    expect(loadProfile()).toBeNull();
  });

  test('returns null for JSON with the wrong shape', () => {
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ nickname: 'Mochi', look: { character: 'cat' } }));
    expect(loadProfile()).toBeNull();
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ nickname: 'Mochi', look: { coat: 'orange', scarf: 'red' } }));
    expect(loadProfile()).toBeNull();
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ nickname: 42, look: { character: 'corn' } }));
    expect(loadProfile()).toBeNull();
    localStorage.setItem(PROFILE_KEY, 'null');
    expect(loadProfile()).toBeNull();
  });
});

describe('token storage', () => {
  test('round-trips the session token', () => {
    expect(loadToken()).toBeNull();
    saveToken('abc-123');
    expect(localStorage.getItem(TOKEN_KEY)).toBe('abc-123');
    expect(loadToken()).toBe('abc-123');
  });

  test('saveToken(null) forgets the token', () => {
    saveToken('abc-123');
    saveToken(null);
    expect(loadToken()).toBeNull();
  });
});

describe('request', () => {
  test('resolves with the server ack', async () => {
    const sock = new FakeSocket();
    const p = request(sock.asSocket(), 'room.join', { id: 'r1' });
    expect(sock.sent[0]).toMatchObject({ event: 'room.join', payload: { id: 'r1' } });
    sock.sent[0]!.ack(null, { ok: false, error: 'room-full' });
    await expect(p).resolves.toEqual({ ok: false, error: 'room-full' });
  });

  test('a missing ack resolves as a timeout instead of hanging', async () => {
    const sock = new FakeSocket();
    const p = request(sock.asSocket(), 'room.leave', {});
    sock.sent[0]!.ack(new Error('operation has timed out'));
    await expect(p).resolves.toEqual({ ok: false, error: 'timeout' });
  });
});

describe('errorText', () => {
  test('maps error codes to friendly messages', () => {
    expect(errorText('nickname-taken')).toBe('That name is taken — try another!');
    expect(errorText('wrong-password')).toBe('Wrong password.');
    expect(errorText('timeout')).toMatch(/server/i);
  });

  test('session-expired welcomes the player back', () => {
    expect(errorText('session-expired')).toBe('Welcome back! Pick your character and jump in.');
  });

  test('no message uses the engine word "unit" or the old cushion line', () => {
    for (const code of [...ERROR_CODES, 'timeout' as const]) expect(errorText(code), code).not.toMatch(/\bunits?\b|cushion/i);
    expect(errorText('room-full')).toBe("That's full — no room in the garden!");
  });

  test('has a message for every server error code', () => {
    for (const code of ERROR_CODES) expect(errorText(code), code).not.toBe('');
  });
});

describe('connect', () => {
  test('tries WebSocket first and really falls back to polling when it fails', () => {
    // WebSocket first: its handshake carries an Origin (the server's cookie check). engine.io only
    // moves on to the next transport after a failure with tryAllTransports.
    expect(SOCKET_OPTIONS).toEqual({ autoConnect: true, transports: ['websocket', 'polling'], tryAllTransports: true });
    connect();
    expect(io).toHaveBeenCalledWith(SOCKET_OPTIONS);
  });
});
