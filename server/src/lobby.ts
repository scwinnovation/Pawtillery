import { CHAT_MAX_LENGTH, filterChat, type LobbyStateMessage } from '@paw/shared';
import type { Ctx, GameSocket } from './app';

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
  close(): void;
}

export function createLobby(ctx: Ctx): Lobby {
  let lastEmit = -Infinity;
  let timer: NodeJS.Timeout | null = null;

  const state = (): LobbyStateMessage => ({ rooms: [], online: ctx.registry.onlineCount() });

  const emitNow = () => {
    lastEmit = ctx.now();
    ctx.io.to(LOBBY_ROOM).emit('lobby.state', state());
  };

  return {
    scheduleState() {
      if (timer) return;
      const wait = STATE_MIN_INTERVAL_MS - (ctx.now() - lastEmit);
      if (wait <= 0) return emitNow();
      timer = setTimeout(() => {
        timer = null;
        emitNow();
      }, wait);
      timer.unref();
    },
    sendState(socket) {
      socket.emit('lobby.state', state());
    },
    join(socket) {
      void socket.join(LOBBY_ROOM);
    },
    leave(socket) {
      void socket.leave(LOBBY_ROOM);
    },
    register(socket) {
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
