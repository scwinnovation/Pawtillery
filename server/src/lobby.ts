import { randomUUID } from 'node:crypto';
import {
  CHAT_MAX_LENGTH,
  filterChat,
  type ErrorCode,
  type LobbyStateMessage,
  type PlayerProfile,
} from '@paw/shared';
import type { Ctx, GameSocket } from './app';
import { Room, isMapChoice, isTeamSize } from './room';

export type RoomOutcome = { ok: true; room: Room } | { ok: false; error: ErrorCode };
const bad = (error: ErrorCode = 'bad-request'): RoomOutcome => ({ ok: false, error });
const NAME_MAX = 24;
const PASSWORD_MAX = 32;
const roomChannel = (id: string) => `room:${id}`;

export const LOBBY_ROOM = 'lobby';
const STATE_MIN_INTERVAL_MS = 250; // at most 4 per second

export interface Lobby {
  /** Request a lobby.state broadcast (throttled, trailing emit). */
  scheduleState(): void;
  /** Send the current state to one socket, immediately. */
  sendState(socket: GameSocket): void;
  join(socket: GameSocket): void;
  leave(socket: GameSocket): void;
  register(socket: GameSocket): void;
  createRoom(player: PlayerProfile, payload: unknown): RoomOutcome;
  joinRoom(player: PlayerProfile, payload: unknown): RoomOutcome;
  quickJoin(player: PlayerProfile): RoomOutcome;
  /** Removes the player from their room (host transfer, deletion when empty) and returns them to the lobby. */
  leaveRoom(playerId: string): void;
  roomById(id: string): Room | undefined;
  /** Emit room.state to the room and schedule a lobby.state refresh. */
  broadcastRoom(room: Room): void;
  /** Match over: status back to 'waiting', everyone unready, broadcast. */
  finishMatch(room: Room): void;
  roomOf(playerId: string): Room | undefined;
  close(): void;
}

export function createLobby(ctx: Ctx): Lobby {
  let lastEmit = -Infinity;
  let timer: NodeJS.Timeout | null = null;

  const rooms = new Map<string, Room>();
  const roomByPlayer = new Map<string, Room>();

  const state = (): LobbyStateMessage => ({
    rooms: [...rooms.values()].map((r) => r.summary()),
    online: ctx.registry.onlineCount(),
  });

  const emitNow = () => {
    lastEmit = ctx.now();
    ctx.io.to(LOBBY_ROOM).emit('lobby.state', state());
  };

  const scheduleState = () => {
    if (timer) return;
    const wait = STATE_MIN_INTERVAL_MS - (ctx.now() - lastEmit);
    if (wait <= 0) return emitNow();
    timer = setTimeout(() => {
      timer = null;
      emitNow();
    }, wait);
    timer.unref();
  };

  const socketOf = (playerId: string): GameSocket | undefined => {
    const id = ctx.registry.socketOf(playerId);
    return id ? ctx.io.sockets.sockets.get(id) : undefined;
  };

  const broadcastRoom = (room: Room) => {
    ctx.io.to(roomChannel(room.id)).emit('room.state', room.state());
    scheduleState();
  };

  const enterRoom = (room: Room, playerId: string) => {
    roomByPlayer.set(playerId, room);
    const sock = socketOf(playerId);
    if (sock) {
      void sock.leave(LOBBY_ROOM);
      void sock.join(roomChannel(room.id));
    }
    broadcastRoom(room);
  };

  const runHooks = <A extends unknown[]>(hooks: Array<(...a: A) => void>, name: string, ...args: A) => {
    for (const fn of hooks) {
      try {
        fn(...args);
      } catch (err) {
        console.error(`${name} hook failed`, err);
      }
    }
  };

  const removePlayer = (playerId: string, reason: 'leave' | 'kick' | 'expire' = 'leave') => {
    const room = roomByPlayer.get(playerId);
    if (!room) return;
    room.remove(playerId);
    roomByPlayer.delete(playerId);
    runHooks(ctx.onRoomMemberRemoved, 'onRoomMemberRemoved', room, playerId, reason);
    if (room.members.length === 0) {
      rooms.delete(room.id);
      runHooks(ctx.onRoomClosed, 'onRoomClosed', room);
    }
    const sock = socketOf(playerId);
    if (sock) {
      void sock.leave(roomChannel(room.id));
      void sock.join(LOBBY_ROOM);
      sock.emit('room.state', null);
      sock.emit('lobby.state', state());
    }
    if (room.members.length > 0) broadcastRoom(room);
    else scheduleState();
  };

  const newRoom = (player: PlayerProfile, name: string, teamSize: 1 | 2 | 3 | 4, mapId: 'random' | string, password?: string): Room => {
    const room = new Room(randomUUID().slice(0, 8), name, teamSize, mapId as never, password);
    rooms.set(room.id, room);
    room.add(player);
    enterRoom(room, player.id);
    return room;
  };

  const createRoom = (player: PlayerProfile, payload: unknown): RoomOutcome => {
    if (roomByPlayer.has(player.id)) return bad();
    if (typeof payload !== 'object' || payload === null) return bad();
    const p = payload as Record<string, unknown>;
    if (typeof p.name !== 'string') return bad();
    const name = filterChat(p.name);
    if (name.length < 1 || name.length > NAME_MAX) return bad();
    if (!isTeamSize(p.teamSize) || !isMapChoice(p.mapId, ctx.extraMaps)) return bad();
    if (p.password !== undefined && !validPassword(p.password)) return bad();
    return { ok: true, room: newRoom(player, name, p.teamSize, p.mapId, p.password as string | undefined) };
  };

  const joinRoom = (player: PlayerProfile, payload: unknown): RoomOutcome => {
    if (roomByPlayer.has(player.id)) return bad();
    if (typeof payload !== 'object' || payload === null) return bad();
    const p = payload as Record<string, unknown>;
    if (typeof p.id !== 'string') return bad();
    const room = rooms.get(p.id);
    if (!room) return bad('room-not-found');
    if (room.status !== 'waiting') return bad();
    if (!room.checkPassword(p.password)) return bad('wrong-password');
    const added = room.add(player);
    if (!added.ok) return bad(added.error);
    enterRoom(room, player.id);
    return { ok: true, room };
  };

  const quickJoin = (player: PlayerProfile): RoomOutcome => {
    if (roomByPlayer.has(player.id)) return bad();
    let best: Room | undefined;
    for (const r of rooms.values()) {
      if (r.status !== 'waiting' || r.locked || r.isFull()) continue;
      if (!best || r.members.length > best.members.length) best = r;
    }
    if (!best) return { ok: true, room: newRoom(player, `${player.nickname}'s room`, 1, 'random') };
    const added = best.add(player);
    if (!added.ok) return bad(added.error);
    enterRoom(best, player.id);
    return { ok: true, room: best };
  };

  const validPassword = (pw: unknown): pw is string =>
    typeof pw === 'string' && pw.length >= 1 && pw.length <= PASSWORD_MAX;

  const withRoom = (
    playerId: string,
    ack: (r: { ok: false; error: ErrorCode }) => void,
    fn: (room: Room) => void,
  ) => {
    const room = roomByPlayer.get(playerId);
    if (!room) return ack({ ok: false, error: 'not-in-room' });
    fn(room);
  };

  ctx.resolveResume = (player) => (roomByPlayer.has(player.id) ? 'room' : 'lobby');

  ctx.onHello.push((socket, player, info) => {
    if (info.resume !== 'room') return;
    const room = roomByPlayer.get(player.id);
    if (!room) return;
    void socket.leave(LOBBY_ROOM);
    void socket.join(roomChannel(room.id));
    const m = room.member(player.id);
    if (m) m.connected = true;
    socket.emit('room.state', room.state());
    broadcastRoom(room);
  });

  ctx.onDisconnect.push((_socket, player) => {
    const room = roomByPlayer.get(player.id);
    const m = room?.member(player.id);
    if (!room || !m) return;
    m.connected = false;
    broadcastRoom(room);
  });

  ctx.onExpire.push((player) => removePlayer(player.id, 'expire'));

  const reply = (ack: (r: never) => void, out: RoomOutcome) =>
    ack((out.ok ? { ok: true, value: out.room.state() } : out) as never);

  return {
    scheduleState,
    sendState(socket) {
      socket.emit('lobby.state', state());
    },
    join(socket) {
      void socket.join(LOBBY_ROOM);
    },
    leave(socket) {
      void socket.leave(LOBBY_ROOM);
    },
    createRoom,
    joinRoom,
    quickJoin,
    leaveRoom: (id) => removePlayer(id),
    roomById: (id) => rooms.get(id),
    broadcastRoom,
    finishMatch(room) {
      room.status = 'waiting';
      for (const m of room.members) m.ready = false;
      broadcastRoom(room);
    },
    roomOf: (id) => roomByPlayer.get(id),
    register(socket) {
      ctx.handle(socket, 'room.create', (player, payload, ack) => reply(ack, createRoom(player, payload)), { intent: true });
      ctx.handle(socket, 'room.join', (player, payload, ack) => reply(ack, joinRoom(player, payload)), { intent: true });
      ctx.handle(socket, 'room.quickJoin', (player, _p, ack) => reply(ack, quickJoin(player)), { intent: true });
      ctx.handle(socket, 'room.leave', (player, _p, ack) => {
        withRoom(player.id, ack, () => {
          removePlayer(player.id);
          ack({ ok: true });
        });
      });
      ctx.handle(socket, 'room.update', (player, payload, ack) => {
        withRoom(player.id, ack, (room) => {
          const res = room.update(player.id, payload as never);
          if (!res.ok) return ack(res);
          broadcastRoom(room);
          ack({ ok: true });
        });
      }, { intent: true });
      ctx.handle(socket, 'room.settings', (player, payload, ack) => {
        withRoom(player.id, ack, (room) => {
          if (room.hostId !== player.id) return ack({ ok: false, error: 'not-host' });
          if (typeof payload !== 'object' || payload === null) return ack({ ok: false, error: 'bad-request' });
          const p = payload as Record<string, unknown>;
          let name: string | undefined;
          if (p.name !== undefined) {
            if (typeof p.name !== 'string') return ack({ ok: false, error: 'bad-request' });
            name = filterChat(p.name);
            if (name.length < 1 || name.length > NAME_MAX) return ack({ ok: false, error: 'bad-request' });
          }
          if (p.teamSize !== undefined && !isTeamSize(p.teamSize)) return ack({ ok: false, error: 'bad-request' });
          if (p.mapId !== undefined && !isMapChoice(p.mapId, ctx.extraMaps)) return ack({ ok: false, error: 'bad-request' });
          if (p.password !== undefined && p.password !== null && !validPassword(p.password)) {
            return ack({ ok: false, error: 'bad-request' });
          }
          const res = room.applySettings({ name, teamSize: p.teamSize as never, mapId: p.mapId as never });
          if (!res.ok) return ack(res);
          if (p.password !== undefined) room.setPassword(p.password as string | null);
          broadcastRoom(room);
          ack({ ok: true });
        });
      }, { intent: true });
      ctx.handle(socket, 'room.kick', (player, payload, ack) => {
        withRoom(player.id, ack, (room) => {
          if (room.hostId !== player.id) return ack({ ok: false, error: 'not-host' });
          // A kicked seat forfeits: mid-match that would hand the host a win.
          if (room.status === 'playing') return ack({ ok: false, error: 'bad-request' });
          const target = (payload as { playerId?: unknown } | null)?.playerId;
          if (typeof target !== 'string' || target === player.id || !room.member(target)) {
            return ack({ ok: false, error: 'bad-request' });
          }
          socketOf(target)?.emit('kicked', {});
          removePlayer(target, 'kick');
          ack({ ok: true });
        });
      }, { intent: true });
      ctx.handle(socket, 'room.start', (player, _p, ack) => {
        withRoom(player.id, ack, (room) => {
          if (room.hostId !== player.id) return ack({ ok: false, error: 'not-host' });
          if (!room.canStart()) return ack({ ok: false, error: 'cannot-start' });
          if ((ctx.matches?.count() ?? 0) >= ctx.maxMatches) return ack({ ok: false, error: 'cannot-start' });
          ctx.startMatch?.(room);
          room.status = 'playing';
          broadcastRoom(room);
          ack({ ok: true });
        });
      }, { intent: true });
      ctx.handle(socket, 'room.chat', (player, payload, ack) => {
        withRoom(player.id, ack, (room) => {
          const text = (payload as { text?: unknown } | null)?.text;
          if (typeof text !== 'string') return ack({ ok: false, error: 'bad-request' });
          const filtered = filterChat(text.slice(0, CHAT_MAX_LENGTH * 4));
          if (!filtered) return ack({ ok: false, error: 'bad-request' });
          if (!ctx.chatLimiter.take(player.id, ctx.now())) return ack({ ok: false, error: 'rate-limited' });
          ctx.io.to(roomChannel(room.id)).emit('chat.message', {
            channel: 'room',
            from: player.nickname,
            text: filtered,
            at: ctx.now(),
          });
          ack({ ok: true });
        });
      });
      ctx.handle(socket, 'lobby.chat', (player, payload, ack, sock) => {
        if (!sock.rooms.has(LOBBY_ROOM)) return ack({ ok: false, error: 'bad-request' });
        const text = (payload as { text?: unknown } | null)?.text;
        if (typeof text !== 'string') return ack({ ok: false, error: 'bad-request' });
        const filtered = filterChat(text.slice(0, CHAT_MAX_LENGTH * 4));
        if (!filtered) return ack({ ok: false, error: 'bad-request' });
        if (!ctx.chatLimiter.take(player.id, ctx.now())) return ack({ ok: false, error: 'rate-limited' });
        ctx.io.to(LOBBY_ROOM).emit('chat.message', {
          channel: 'lobby',
          from: player.nickname,
          text: filtered,
          at: ctx.now(),
        });
        ack({ ok: true });
      });
    },
    close() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
