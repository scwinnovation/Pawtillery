import type { CatLook } from './look';
import type { MapId } from './maps';
import type { VehicleId, ShotSlot } from './vehicles';
import type { ItemId } from './items';
import type { TeamId } from './unit';
import type { ShotEvent } from './shot';
import type { MatchSnapshot, TurnInfo, MatchResult, MatchError } from './match';
import type { RankBadge } from './progression';

export type ErrorCode =
  | MatchError
  | 'nickname-invalid' | 'nickname-taken' | 'bad-request' | 'room-not-found' | 'room-full'
  | 'wrong-password' | 'not-host' | 'cannot-start' | 'rate-limited' | 'not-in-room'
  /** `hello` carried a token the server doesn't know (expired, or from before a restart). */
  | 'session-expired'
  /** The action needs a signed-in account (or, for `account.finishSignup`, a pending signup). */
  | 'not-signed-in'
  /** An account holds that nickname. */
  | 'nickname-reserved'
  /** The last rename was less than `RENAME_COOLDOWN_MS` ago. */
  | 'rename-too-soon'
  /** Ranked rooms take signed-in players only (create, join, or turning Ranked on with a guest seated). */
  | 'ranked-requires-account';

export const ERROR_CODES: ErrorCode[] = [
  'not-your-turn', 'match-over', 'bad-angle', 'bad-power', 'ss-not-ready',
  'item-unavailable', 'item-already-used', 'item-not-allowed', 'no-move-left',
  'nickname-invalid', 'nickname-taken', 'bad-request', 'room-not-found', 'room-full',
  'wrong-password', 'not-host', 'cannot-start', 'rate-limited', 'not-in-room', 'session-expired',
  'not-signed-in', 'nickname-reserved', 'rename-too-soon', 'ranked-requires-account',
];

export type AckResult = { ok: true; value?: unknown } | { ok: false; error: ErrorCode };
export type Ack = (res: AckResult) => void;

export type TeamSize = 1 | 2 | 3 | 4;
export type RoomStatus = 'waiting' | 'playing';

// DTOs
/**
 * `id` is the session-scoped player id, for guests and accounts alike. A signed-in player also
 * carries its `accountId` and rank badge (never the rating).
 */
export interface PlayerProfile { id: string; nickname: string; look: CatLook; accountId?: string; rank?: RankBadge }
export interface RoomSummary {
  id: string; name: string; teamSize: TeamSize; mapId: MapId | 'random';
  players: number; max: number; status: RoomStatus; locked: boolean;
  /** Signed-in players only; rating moves in its matches. */
  ranked: boolean;
}
/** A seat. A signed-in player's carries its `accountId` and rank badge (the tier only, never the rating). */
export interface RoomMember {
  playerId: string; nickname: string; look: CatLook; team: TeamId; vehicle: VehicleId;
  items: ItemId[]; ready: boolean; connected: boolean;
  accountId?: string; rank?: RankBadge;
}
export interface RoomState {
  id: string; name: string; teamSize: TeamSize; mapId: MapId | 'random'; hostId: string;
  status: RoomStatus; members: RoomMember[]; mode: 'teamDeathmatch';
  /** See `RoomSummary.ranked`. A ranked room starts only with equal teams, everyone still signed in. */
  ranked: boolean;
}
/** A signed-in player's own account, as `/auth/me` (and later `account.state`) sends it. */
export interface AccountSummary {
  id: string;
  nickname: string;
  look: CatLook;
  rating: number;
  rankedPlayed: number;
  rank: RankBadge;
  gold: number;
  /** Provider ids linked to the account. */
  providers: string[];
  /** When a rename is next allowed, or null when it is allowed now. */
  renameAvailableAt: number | null;
}
export interface AccountStats {
  matches: number;
  wins: number;
  losses: number;
  draws: number;
  rankedMatches: number;
  rankedWins: number;
  rankedLosses: number;
  rankedDraws: number;
  kills: number;
  damage: number;
  shots: number;
  vehicles: Record<VehicleId, number>;
}
/** One of an account's past matches (newest first in a profile). */
export interface HistoryRow {
  at: number;
  mapId: MapId;
  ranked: boolean;
  team: TeamId;
  result: 'win' | 'loss' | 'draw';
  ratingDelta: number | null;
  gold: number;
  damage: number;
  kills: number;
  vehicle: VehicleId;
}
/** `profile.get`'s answer. `rating` is present only on your own profile (`isSelf`). */
export interface ProfileView {
  accountId: string;
  nickname: string;
  look: CatLook;
  rank: RankBadge;
  stats: AccountStats;
  /** The last 20 matches. */
  history: HistoryRow[];
  /** Ladder position, or null while unranked. */
  position: number | null;
  isSelf: boolean;
  rating?: number;
}
/** A ladder row. `rating` is present only on the requester's own row. */
export interface LeaderboardEntry { accountId: string; nickname: string; look: CatLook; rank: RankBadge; rating?: number }
/** `leaderboard.get`'s answer: the top 100, and the requester's own standing (null for guests). */
export interface LeaderboardView { top: LeaderboardEntry[]; me: { position: number | null; rating: number } | null }
export interface ChatMessage { channel: 'lobby' | 'room' | 'all' | 'team'; from: string; text: string; at: number }

// Client -> server payloads
export interface HelloPayload { nickname: string; look: CatLook; token?: string }
/** Ends the caller's session now (as if its grace period lapsed); the server then disconnects the socket. */
export type SessionEndPayload = Record<string, never>;
export interface LobbyChatPayload { text: string }
/** `ranked: true` needs a signed-in creator (else `ranked-requires-account`). */
export interface RoomCreatePayload { name: string; teamSize: TeamSize; mapId: MapId | 'random'; password?: string; ranked?: boolean }
/** A ranked room refuses a guest with `ranked-requires-account`. */
export interface RoomJoinPayload { id: string; password?: string }
/** Joins the fullest open room (never a ranked one for a guest), or makes a new casual one. */
export type RoomQuickJoinPayload = Record<string, never>;
export type RoomLeavePayload = Record<string, never>;
export interface RoomUpdatePayload { team?: TeamId; vehicle?: VehicleId; items?: ItemId[]; ready?: boolean }
/**
 * Host only; resets every member's ready. Turning `ranked` on needs every member signed in (else
 * `ranked-requires-account`, and nothing changes); turning it off is always allowed.
 */
export interface RoomSettingsPayload { name?: string; teamSize?: TeamSize; mapId?: MapId | 'random'; password?: string | null; ranked?: boolean }
export interface RoomKickPayload { playerId: string }
export type RoomStartPayload = Record<string, never>;
export interface RoomChatPayload { text: string }
export interface MatchMovePayload { dir: -1 | 0 | 1 }
export interface MatchAnglePayload { deg: number }
export interface MatchSelectShotPayload { slot: ShotSlot }
export interface MatchUseItemPayload { item: ItemId }
export interface MatchFirePayload { power: number }
export interface MatchChatPayload { channel: 'all' | 'team'; text: string }
/** Pending signups only: creates the account and signs this session and live player in to it. Acks `AccountSummary`. */
export interface AccountFinishSignupPayload { nickname: string; look: CatLook }
/** Acks `AccountSummary`. Allowed once per `RENAME_COOLDOWN_MS`. */
export interface AccountRenamePayload { nickname: string }
/** Acks `AccountSummary`. */
export interface AccountSetLookPayload { look: CatLook }
/** Deletes the account and all its data, ends the session and disconnects. */
export interface AccountDeletePayload { confirm: 'DELETE' }
/** Acks `ProfileView`. */
export interface ProfileGetPayload { accountId: string }
/** Acks `LeaderboardView`. */
export type LeaderboardGetPayload = Record<string, never>;

export interface ClientToServer {
  'hello': (payload: HelloPayload, ack: Ack) => void;
  'session.end': (payload: SessionEndPayload, ack: Ack) => void;
  'lobby.chat': (payload: LobbyChatPayload, ack: Ack) => void;
  'room.create': (payload: RoomCreatePayload, ack: Ack) => void;
  'room.join': (payload: RoomJoinPayload, ack: Ack) => void;
  'room.quickJoin': (payload: RoomQuickJoinPayload, ack: Ack) => void;
  'room.leave': (payload: RoomLeavePayload, ack: Ack) => void;
  'room.update': (payload: RoomUpdatePayload, ack: Ack) => void;
  'room.settings': (payload: RoomSettingsPayload, ack: Ack) => void;
  'room.kick': (payload: RoomKickPayload, ack: Ack) => void;
  'room.start': (payload: RoomStartPayload, ack: Ack) => void;
  'room.chat': (payload: RoomChatPayload, ack: Ack) => void;
  'match.move': (payload: MatchMovePayload, ack: Ack) => void;
  'match.angle': (payload: MatchAnglePayload, ack: Ack) => void;
  'match.selectShot': (payload: MatchSelectShotPayload, ack: Ack) => void;
  'match.useItem': (payload: MatchUseItemPayload, ack: Ack) => void;
  'match.fire': (payload: MatchFirePayload, ack: Ack) => void;
  'match.chat': (payload: MatchChatPayload, ack: Ack) => void;
  'account.finishSignup': (payload: AccountFinishSignupPayload, ack: Ack) => void;
  'account.rename': (payload: AccountRenamePayload, ack: Ack) => void;
  'account.setLook': (payload: AccountSetLookPayload, ack: Ack) => void;
  'account.delete': (payload: AccountDeletePayload, ack: Ack) => void;
  'profile.get': (payload: ProfileGetPayload, ack: Ack) => void;
  'leaderboard.get': (payload: LeaderboardGetPayload, ack: Ack) => void;
}

// Server -> client payloads
export interface WelcomeMessage { token: string; you: PlayerProfile; resume: 'lobby' | 'room' | 'match' }
export interface LobbyStateMessage { rooms: RoomSummary[]; online: number }
// `serverNow` is the server clock when the message was sent: turn startsAt/deadline are
// server-absolute ms, so clients compute remaining time from the offset.
export interface MatchStartMessage { snapshot: MatchSnapshot; serverNow: number }
export interface MatchSnapshotMessage { snapshot: MatchSnapshot; serverNow: number }
export type MatchTurnMessage = TurnInfo & { serverNow: number };
export interface MatchWalkMessage { unitId: string; x: number; y: number; facing: -1 | 1; moveLeft: number }
export interface MatchAngleMessage { unitId: string; deg: number }
export interface MatchSelectShotMessage { unitId: string; slot: ShotSlot }
export interface MatchItemMessage { unitId: string; item: ItemId; events: ShotEvent[] }
export interface MatchShotMessage {
  unitId: string; slot: ShotSlot; angle: number; power: number;
  events: ShotEvent[]; durationMs: number; next: TurnInfo | null; serverNow: number;
}
export interface MatchEventsMessage { events: ShotEvent[] }
export type KickedMessage = Record<string, never>;
/**
 * Sent just before the server drops a signed-in socket whose browser session is gone: signed out
 * (here or in another tab), expired, or switched to another account. A takeover by another tab or
 * device sends no such event.
 */
export interface SessionRevokedMessage { reason: 'signed-out' }
/** One signed-in player's rewards, as everyone in the room sees them: gold and rank tiers, never a rating. */
export interface MatchRewardsEntry {
  playerId: string;
  gold: number;
  /** Ranked matches only. */
  rankBefore?: RankBadge;
  rankAfter?: RankBadge;
}
/**
 * After `match.end`, once the match's rewards are saved. Each socket gets its own copy: `perPlayer`
 * lists every signed-in player (guests are omitted) and `mine` is the receiver's own exact rating,
 * in a ranked match only (equal before and after when the pair window skipped the change).
 */
export interface MatchRewardsMessage {
  perPlayer: MatchRewardsEntry[];
  mine?: { ratingBefore: number; ratingAfter: number };
}

export interface ServerToClient {
  'welcome': (payload: WelcomeMessage) => void;
  'lobby.state': (payload: LobbyStateMessage) => void;
  /** null means "you are not in a room". */
  'room.state': (payload: RoomState | null) => void;
  'match.start': (payload: MatchStartMessage) => void;
  'match.snapshot': (payload: MatchSnapshotMessage) => void;
  'match.turn': (payload: MatchTurnMessage) => void;
  'match.walk': (payload: MatchWalkMessage) => void;
  'match.angle': (payload: MatchAngleMessage) => void;
  'match.selectShot': (payload: MatchSelectShotMessage) => void;
  'match.item': (payload: MatchItemMessage) => void;
  'match.shot': (payload: MatchShotMessage) => void;
  'match.events': (payload: MatchEventsMessage) => void;
  'match.end': (payload: MatchResult) => void;
  'match.rewards': (payload: MatchRewardsMessage) => void;
  'chat.message': (payload: ChatMessage) => void;
  'kicked': (payload: KickedMessage) => void;
  /** Your own account, after a signed-in hello and after every change to it. */
  'account.state': (payload: AccountSummary) => void;
  'session.revoked': (payload: SessionRevokedMessage) => void;
}
