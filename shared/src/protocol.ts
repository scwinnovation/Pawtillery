import type { CatLook } from './look';
import type { MapId } from './maps';
import type { VehicleId, ShotSlot } from './vehicles';
import type { ItemId } from './items';
import type { TeamId } from './cat';
import type { ShotEvent } from './shot';
import type { MatchSnapshot, TurnInfo, MatchResult, MatchError } from './match';
import type { RankBadge } from './progression';

export type ErrorCode =
  | MatchError
  | 'nickname-invalid' | 'nickname-taken' | 'bad-request' | 'room-not-found' | 'room-full'
  | 'wrong-password' | 'not-host' | 'cannot-start' | 'rate-limited' | 'not-in-room'
  /** `hello` carried a token the server doesn't know (expired, or from before a restart). */
  | 'session-expired';

export const ERROR_CODES: ErrorCode[] = [
  'not-your-turn', 'match-over', 'bad-angle', 'bad-power', 'ss-not-ready',
  'item-unavailable', 'item-already-used', 'item-not-allowed', 'no-move-left',
  'nickname-invalid', 'nickname-taken', 'bad-request', 'room-not-found', 'room-full',
  'wrong-password', 'not-host', 'cannot-start', 'rate-limited', 'not-in-room', 'session-expired',
];

export type AckResult = { ok: true; value?: unknown } | { ok: false; error: ErrorCode };
export type Ack = (res: AckResult) => void;

export type TeamSize = 1 | 2 | 3 | 4;
export type RoomStatus = 'waiting' | 'playing';

// DTOs
export interface PlayerProfile { id: string; nickname: string; look: CatLook }
export interface RoomSummary {
  id: string; name: string; teamSize: TeamSize; mapId: MapId | 'random';
  players: number; max: number; status: RoomStatus; locked: boolean;
}
export interface RoomMember {
  playerId: string; nickname: string; look: CatLook; team: TeamId; vehicle: VehicleId;
  items: ItemId[]; ready: boolean; connected: boolean;
}
export interface RoomState {
  id: string; name: string; teamSize: TeamSize; mapId: MapId | 'random'; hostId: string;
  status: RoomStatus; members: RoomMember[]; mode: 'teamDeathmatch';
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
export interface ChatMessage { channel: 'lobby' | 'room' | 'all' | 'team'; from: string; text: string; at: number }

// Client -> server payloads
export interface HelloPayload { nickname: string; look: CatLook; token?: string }
/** Ends the caller's session now (as if its grace period lapsed); the server then disconnects the socket. */
export type SessionEndPayload = Record<string, never>;
export interface LobbyChatPayload { text: string }
export interface RoomCreatePayload { name: string; teamSize: TeamSize; mapId: MapId | 'random'; password?: string }
export interface RoomJoinPayload { id: string; password?: string }
export type RoomQuickJoinPayload = Record<string, never>;
export type RoomLeavePayload = Record<string, never>;
export interface RoomUpdatePayload { team?: TeamId; vehicle?: VehicleId; items?: ItemId[]; ready?: boolean }
export interface RoomSettingsPayload { name?: string; teamSize?: TeamSize; mapId?: MapId | 'random'; password?: string | null }
export interface RoomKickPayload { playerId: string }
export type RoomStartPayload = Record<string, never>;
export interface RoomChatPayload { text: string }
export interface MatchMovePayload { dir: -1 | 0 | 1 }
export interface MatchAnglePayload { deg: number }
export interface MatchSelectShotPayload { slot: ShotSlot }
export interface MatchUseItemPayload { item: ItemId }
export interface MatchFirePayload { power: number }
export interface MatchChatPayload { channel: 'all' | 'team'; text: string }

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
}

// Server -> client payloads
export interface WelcomeMessage { token: string; you: PlayerProfile; resume: 'lobby' | 'room' | 'match' }
export interface LobbyStateMessage { rooms: RoomSummary[]; online: number }
// `serverNow` is the server clock when the message was sent: turn startsAt/deadline are
// server-absolute ms, so clients compute remaining time from the offset.
export interface MatchStartMessage { snapshot: MatchSnapshot; serverNow: number }
export interface MatchSnapshotMessage { snapshot: MatchSnapshot; serverNow: number }
export type MatchTurnMessage = TurnInfo & { serverNow: number };
export interface MatchWalkMessage { catId: string; x: number; y: number; facing: -1 | 1; moveLeft: number }
export interface MatchAngleMessage { catId: string; deg: number }
export interface MatchSelectShotMessage { catId: string; slot: ShotSlot }
export interface MatchItemMessage { catId: string; item: ItemId; events: ShotEvent[] }
export interface MatchShotMessage {
  catId: string; slot: ShotSlot; angle: number; power: number;
  events: ShotEvent[]; durationMs: number; next: TurnInfo | null; serverNow: number;
}
export interface MatchEventsMessage { events: ShotEvent[] }
export type KickedMessage = Record<string, never>;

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
  'chat.message': (payload: ChatMessage) => void;
  'kicked': (payload: KickedMessage) => void;
}
