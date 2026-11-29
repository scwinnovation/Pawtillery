import {
  isValidLook,
  rankBadge,
  RENAME_COOLDOWN_MS,
  validateNickname,
  type Ack,
  type LeaderboardEntry,
  type PlayerProfile,
  type ProfileView,
} from '@game/shared';
import type { Ctx, GameSocket } from './app';
import { IdentityTakenError, NicknameTakenError, type AccountRow, type LeaderboardRow } from './db/store';
import { toAccountSummary } from './auth/router';
import type { AccountProfile } from './players';

/** `leaderboard.get` reads the ladder at most this often. */
export const LEADERBOARD_CACHE_MS = 30_000;
export const LEADERBOARD_SIZE = 100;
/** `profile.get` shows this many recent matches. */
export const PROFILE_HISTORY = 20;
/** Account ids are UUIDs; anything much longer is not one. */
const MAX_ACCOUNT_ID = 64;

/** What a live session shows of its account: nickname, look and rank badge (never the rating). */
export function accountProfile(a: AccountRow): AccountProfile {
  return { accountId: a.id, nickname: a.nickname, look: a.look, rank: rankBadge(a.rating, a.rankedPlayed) };
}

/** `attachSession` refused inside the signup transaction: roll it back. */
class SignupAborted extends Error {}

export interface Accounts {
  register(socket: GameSocket): void;
  /** See `Ctx.syncAccount`. */
  syncAccount(accountId: string): void;
}

const fields = (payload: unknown): Record<string, unknown> =>
  typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};

/** The `account.*`, `profile.get` and `leaderboard.get` events, and accounts on live sessions. */
export function createAccounts(ctx: Ctx): Accounts {
  const { store, registry } = ctx;
  const lobby = ctx.lobby!;
  const summary = (a: AccountRow) => toAccountSummary(store, a, ctx.now());
  const socketOf = (playerId: string): GameSocket | undefined => {
    const id = registry.socketOf(playerId);
    return id ? ctx.io.sockets.sockets.get(id) : undefined;
  };

  /**
   * Puts the account on live session `playerId` (its profile, its room seat, broadcast) and sends
   * its socket `account.state`. False when the session can't take the account.
   */
  const syncLive = (playerId: string, account: AccountRow): boolean => {
    const profile = accountProfile(account);
    if (!registry.bindAccount(playerId, profile)) return false;
    const room = lobby.roomOf(playerId);
    const member = room?.member(playerId);
    if (room && member) {
      member.nickname = profile.nickname;
      member.look = { coat: profile.look.coat, scarf: profile.look.scarf };
      member.accountId = profile.accountId;
      member.rank = { tier: profile.rank.tier, unranked: profile.rank.unranked };
      lobby.broadcastRoom(room);
    }
    socketOf(playerId)?.emit('account.state', summary(account));
    return true;
  };

  // A sign-in saved this live guest as a new account.
  ctx.onAccountBound.push((playerId, account) => {
    syncLive(playerId, account);
  });

  ctx.onHello.push((socket, player) => {
    if (player.accountId === undefined) return;
    store.touchAccount(player.accountId, ctx.now());
    const account = store.getAccount(player.accountId);
    if (account) socket.emit('account.state', summary(account));
  });

  /** Runs `fn` with the socket's account, when it is signed in and `player` is that account's session. */
  const withAccount = (player: PlayerProfile, socket: GameSocket, ack: Ack, fn: (account: AccountRow) => void) => {
    const account = ctx.sessionAccount(socket);
    if (!account || player.accountId !== account.id) return ack({ ok: false, error: 'not-signed-in' });
    fn(account);
  };

  /** Seated in a running match: nickname and look are frozen until it ends. */
  const inMatch = (playerId: string) => lobby.roomOf(playerId)?.status === 'playing';

  /** A changed account goes out to its live session, room and socket; the ack carries its summary. */
  const changed = (player: PlayerProfile, accountId: string, ack: Ack) => {
    const account = store.getAccount(accountId)!;
    syncLive(player.id, account);
    ack({ ok: true, value: summary(account) });
  };

  let ladder: { at: number; top: LeaderboardRow[]; positions: Map<string, number | null> } | null = null;
  /** The cached ladder, read again once it is `LEADERBOARD_CACHE_MS` old. */
  const currentLadder = () => {
    const now = ctx.now();
    if (!ladder || now - ladder.at >= LEADERBOARD_CACHE_MS) {
      ladder = { at: now, top: store.leaderboard(LEADERBOARD_SIZE), positions: new Map() };
    }
    return ladder;
  };

  return {
    syncAccount(accountId) {
      const player = registry.byAccount(accountId);
      const account = player && store.getAccount(accountId);
      if (player && account) syncLive(player.id, account);
    },
    register(socket) {
      ctx.handle(socket, 'account.finishSignup', (player, payload, ack, sock) => {
        const pending = ctx.pendingOfSocket(sock);
        const idHash = ctx.sessionHashOf(sock);
        if (!pending || !idHash || player.accountId !== undefined) return ack({ ok: false, error: 'not-signed-in' });
        const p = fields(payload);
        const nickname = validateNickname(p.nickname);
        if (nickname === null) return ack({ ok: false, error: 'nickname-invalid' });
        const look = p.look;
        if (!isValidLook(look)) return ack({ ok: false, error: 'bad-request' });
        if (store.isNicknameTaken(nickname)) return ack({ ok: false, error: 'nickname-reserved' });
        if (registry.nicknameInUse(nickname, player.id)) return ack({ ok: false, error: 'nickname-taken' });

        const now = ctx.now();
        let account: AccountRow;
        try {
          account = store.transaction(() => {
            const a = store.createAccount({ nickname, look: { coat: look.coat, scarf: look.scarf } }, now);
            store.linkIdentity(pending.provider, pending.userId, a.id);
            if (!store.attachSession(idHash, a.id, now)) throw new SignupAborted();
            return a;
          });
        } catch (err) {
          if (err instanceof NicknameTakenError) return ack({ ok: false, error: 'nickname-reserved' });
          // The identity got an account meanwhile, or the pending session expired or was used.
          if (err instanceof IdentityTakenError || err instanceof SignupAborted) return ack({ ok: false, error: 'not-signed-in' });
          throw err;
        }
        // The session keeps the pending hour until the client's /auth/me: that call slides it to 30
        // days and hands the browser the matching cookie (it only slides a session that needs it).
        ctx.setSocketAccount(sock, account.id);
        changed(player, account.id, ack);
      }, { intent: true });

      ctx.handle(socket, 'account.rename', (player, payload, ack, sock) => {
        withAccount(player, sock, ack, (account) => {
          const nickname = validateNickname(fields(payload).nickname);
          if (nickname === null) return ack({ ok: false, error: 'nickname-invalid' });
          if (inMatch(player.id)) return ack({ ok: false, error: 'bad-request' });
          if (nickname === account.nickname) return ack({ ok: true, value: summary(account) });
          const now = ctx.now();
          if (account.renamedAt !== null && now < account.renamedAt + RENAME_COOLDOWN_MS) {
            return ack({ ok: false, error: 'rename-too-soon' });
          }
          // A change of case only is still a rename, of a name the account already holds.
          const sameKey = nickname.toLowerCase() === account.nickname.toLowerCase();
          if (!sameKey && store.isNicknameTaken(nickname)) return ack({ ok: false, error: 'nickname-reserved' });
          if (registry.nicknameInUse(nickname, player.id)) return ack({ ok: false, error: 'nickname-taken' });
          try {
            store.rename(account.id, nickname, now);
          } catch (err) {
            if (err instanceof NicknameTakenError) return ack({ ok: false, error: 'nickname-reserved' });
            throw err;
          }
          changed(player, account.id, ack);
        });
      }, { intent: true });

      ctx.handle(socket, 'account.setLook', (player, payload, ack, sock) => {
        withAccount(player, sock, ack, (account) => {
          const look = fields(payload).look;
          if (!isValidLook(look) || inMatch(player.id)) return ack({ ok: false, error: 'bad-request' });
          store.setLook(account.id, { coat: look.coat, scarf: look.scarf });
          changed(player, account.id, ack);
        });
      }, { intent: true });

      // Exactly session.end's cleanup (leave or forfeit, free the session and its keys), then the data.
      ctx.handle(socket, 'account.delete', (player, payload, ack, sock) => {
        withAccount(player, sock, ack, (account) => {
          if (fields(payload).confirm !== 'DELETE') return ack({ ok: false, error: 'bad-request' });
          ctx.endSession(player.id);
          store.deleteAccount(account.id); // its identities, every session of it, its history
          ladder = null;
          ack({ ok: true });
          sock.disconnect(true);
        });
      }, { intent: true });

      ctx.handle(socket, 'profile.get', (_player, payload, ack, sock) => {
        const id = fields(payload).accountId;
        if (typeof id !== 'string' || id.length > MAX_ACCOUNT_ID) return ack({ ok: false, error: 'bad-request' });
        const a = store.getAccount(id);
        if (!a) return ack({ ok: false, error: 'bad-request' });
        // Read-only: a lapsed session just means "not you", never a disconnect.
        const isSelf = ctx.peekAccount(sock)?.id === a.id;
        const view: ProfileView = {
          accountId: a.id,
          nickname: a.nickname,
          look: { coat: a.look.coat, scarf: a.look.scarf },
          rank: rankBadge(a.rating, a.rankedPlayed),
          stats: a.stats,
          // Every account starts at 1000, so others' rating deltas would add up to the exact rating.
          history: store.history(a.id, PROFILE_HISTORY).map((h) => (isSelf ? h : { ...h, ratingDelta: null })),
          position: store.positionOf(a.id),
          isSelf,
        };
        // Others see the rank tier only, never the exact rating.
        if (isSelf) view.rating = a.rating;
        ack({ ok: true, value: view });
      }, { intent: true });

      ctx.handle(socket, 'leaderboard.get', (_player, _payload, ack, sock) => {
        const me = ctx.peekAccount(sock);
        const board = currentLadder();
        const top = board.top.map((r) => {
          const entry: LeaderboardEntry = {
            accountId: r.id,
            nickname: r.nickname,
            look: { coat: r.look.coat, scarf: r.look.scarf },
            rank: rankBadge(r.rating, r.rankedPlayed),
          };
          // Your own row shows your current rating and rank (the cached row may be older), as `me` does.
          if (me && r.id === me.id) {
            entry.rating = me.rating;
            entry.rank = rankBadge(me.rating, me.rankedPlayed);
          }
          return entry;
        });
        let position: number | null = null;
        if (me) {
          if (!board.positions.has(me.id)) board.positions.set(me.id, store.positionOf(me.id));
          position = board.positions.get(me.id)!;
        }
        ack({ ok: true, value: { top, me: me ? { position, rating: me.rating } : null } });
      }, { intent: true });
    },
  };
}
