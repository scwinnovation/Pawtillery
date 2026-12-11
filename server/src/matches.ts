import type { MatchResult, MatchRewardsEntry, MatchRewardsMessage } from '@game/shared';
import type { Ctx, GameSocket } from './app';
import { MATCH_EVENTS, MatchRunner, roomChannel } from './match-runner';
import type { Room } from './room';
import { RewardsService, type MatchRewards, type RewardsPlayer } from './rewards';

export interface Matches {
  register(socket: GameSocket): void;
  runnerOf(roomId: string): MatchRunner | undefined;
  /** Matches running now (including ones showing their results). */
  count(): number;
  close(): void;
}

/** Wires runners into the lobby: room.start, match.* routing, disconnect/resume and room lifetime. */
export function createMatches(ctx: Ctx): Matches {
  const lobby = ctx.lobby!;
  const runners = new Map<string, MatchRunner>();
  const socketOf = (playerId: string): GameSocket | undefined => {
    const id = ctx.registry.socketOf(playerId);
    return id ? ctx.io.sockets.sockets.get(id) : undefined;
  };
  const runnerFor = (playerId: string): MatchRunner | undefined => {
    const room = lobby.roomOf(playerId);
    const runner = room && runners.get(room.id);
    return runner?.has(playerId) ? runner : undefined;
  };

  const rewards = new RewardsService(ctx.store, ctx.now);

  /**
   * Each socket still in the room gets `match.rewards`: everyone's gold and rank tiers, plus its own
   * exact rating (others never see it).
   */
  const sendRewards = (room: Room, out: MatchRewards) => {
    const perPlayer = out.perPlayer.map(({ playerId, gold, rankBefore, rankAfter }): MatchRewardsEntry => ({
      playerId, gold, ...(rankBefore && rankAfter ? { rankBefore, rankAfter } : {}),
    }));
    for (const sid of [...(ctx.io.sockets.adapter.rooms.get(roomChannel(room.id)) ?? [])]) {
      const playerId = ctx.registry.bySocket(sid)?.id;
      const own = out.perPlayer.find((p) => p.playerId === playerId);
      const msg: MatchRewardsMessage = { perPlayer };
      if (own?.ratingBefore !== undefined && own.ratingAfter !== undefined) {
        msg.mine = { ratingBefore: own.ratingBefore, ratingAfter: own.ratingAfter };
      }
      ctx.io.sockets.sockets.get(sid)?.emit('match.rewards', msg);
    }
  };

  /** Saves the match's rewards (all or nothing), tells the room, then refreshes the live accounts. */
  const reward = (
    room: Room, runner: MatchRunner, lineup: { ranked: boolean; players: RewardsPlayer[] }, result: MatchResult, forfeited: Set<string>,
  ) => {
    let out: MatchRewards;
    try {
      out = rewards.applyMatch({ result, ranked: lineup.ranked, mapId: runner.mapId, players: lineup.players, forfeited });
    } catch (err) {
      console.error('match rewards failed', err); // rolled back: nothing was written
      return;
    }
    if (out.perPlayer.length === 0) return;
    sendRewards(room, out);
    for (const p of out.perPlayer) {
      try {
        ctx.syncAccount(p.accountId);
      } catch (err) {
        console.error('account sync after rewards failed', err);
      }
    }
  };

  ctx.startMatch = (room) => {
    runners.get(room.id)?.dispose();
    // Who played on which account, as room.start confirmed it: members may leave mid-match, and the
    // room's snapshot is replaced by its next start.
    const snapshot = room.startSnapshot;
    const lineup = {
      ranked: snapshot?.ranked ?? false,
      players: room.members.map((m): RewardsPlayer => {
        const accountId = snapshot?.accountIds.get(m.playerId);
        return { playerId: m.playerId, team: m.team, vehicle: m.vehicle, ...(accountId ? { accountId } : {}) };
      }),
    };
    const runner: MatchRunner = new MatchRunner(room, ctx.io, ctx.timing, ctx.now, ctx.seed(), {
      chatLimiter: ctx.chatLimiter,
      socketOf,
      onFinish: () => {
        runners.delete(room.id);
        if (lobby.roomById(room.id) === room) lobby.finishMatch(room);
      },
      onResult: (result, forfeited) => reward(room, runner, lineup, result, forfeited),
    });
    runners.set(room.id, runner);
    runner.start();
  };

  const baseResume = ctx.resolveResume;
  ctx.resolveResume = (player) => (runnerFor(player.id) ? 'match' : baseResume(player));

  ctx.onHello.push((socket, player, info) => {
    if (info.resume !== 'match') return;
    const runner = runnerFor(player.id);
    if (!runner) return;
    const room = runner.room;
    void socket.join(roomChannel(room.id));
    const m = room.member(player.id);
    if (m) m.connected = true;
    lobby.broadcastRoom(room); // room.state reaches the resumed socket too
    runner.onReconnect(player.id, socket);
  });

  ctx.onDisconnect.push((_socket, player) => runnerFor(player.id)?.onDisconnect(player.id));

  // Runs after the member left room.members (leave, kick or grace expiry): forfeit at once.
  ctx.onRoomMemberRemoved.push((room, playerId) => runners.get(room.id)?.forfeit(playerId));

  ctx.onRoomClosed.push((room) => {
    runners.get(room.id)?.dispose();
    runners.delete(room.id);
  });

  return {
    register(socket) {
      for (const event of MATCH_EVENTS) {
        ctx.handle(socket, event, (player, payload, ack) => {
          const room = lobby.roomOf(player.id);
          if (!room) return ack({ ok: false, error: 'not-in-room' });
          const runner = runners.get(room.id);
          if (!runner?.has(player.id)) return ack({ ok: false, error: 'bad-request' });
          ack(runner.handle(player.id, event, payload));
        }, { intent: event !== 'match.chat' });
      }
    },
    runnerOf: (roomId) => runners.get(roomId),
    count: () => runners.size,
    close() {
      for (const r of runners.values()) r.dispose();
      runners.clear();
    },
  };
}
