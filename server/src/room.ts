import { createHash, timingSafeEqual } from 'node:crypto';
import {
  MAP_IDS,
  VEHICLE_IDS,
  isValidLoadout,
  type ErrorCode,
  type ItemId,
  type MapId,
  type PlayerProfile,
  type RoomMember,
  type RoomState,
  type RoomStatus,
  type RoomSummary,
  type RoomUpdatePayload,
  type TeamId,
  type TeamSize,
  type VehicleId,
} from '@paw/shared';

export type RoomResult = { ok: true } | { ok: false; error: ErrorCode };
const OK: RoomResult = { ok: true };
const fail = (error: ErrorCode): RoomResult => ({ ok: false, error });

export const DEFAULT_VEHICLE: VehicleId = 'box-tank';
export const DEFAULT_ITEMS: ItemId[] = ['catnip-heal', 'power-claw', 'teleport', 'team-heal'];

export const isTeamSize = (n: unknown): n is TeamSize => n === 1 || n === 2 || n === 3 || n === 4;
/** 'random', a real map, or one of `extra` (the e2e map in e2e mode). */
export const isMapChoice = (m: unknown, extra: readonly MapId[] = []): m is MapId | 'random' =>
  m === 'random' || (MAP_IDS as unknown[]).includes(m) || (extra as unknown[]).includes(m);

export const hashPassword = (pw: string): string => createHash('sha256').update(pw).digest('hex');

export interface RoomSettings { name?: string; teamSize?: TeamSize; mapId?: MapId | 'random' }

export class Room {
  status: RoomStatus = 'waiting';
  /** Oldest member first. */
  members: RoomMember[] = [];
  hostId = '';
  passwordHash?: string;

  constructor(
    public readonly id: string,
    public name: string,
    public teamSize: TeamSize,
    public mapId: MapId | 'random',
    password?: string,
  ) {
    if (password !== undefined) this.passwordHash = hashPassword(password);
  }

  get locked(): boolean {
    return this.passwordHash !== undefined;
  }

  checkPassword(password: unknown): boolean {
    if (this.passwordHash === undefined) return true;
    if (typeof password !== 'string') return false;
    const a = Buffer.from(hashPassword(password), 'hex');
    const b = Buffer.from(this.passwordHash, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  setPassword(password: string | null): void {
    this.passwordHash = password === null ? undefined : hashPassword(password);
  }

  count(team: TeamId): number {
    return this.members.filter((m) => m.team === team).length;
  }

  member(playerId: string): RoomMember | undefined {
    return this.members.find((m) => m.playerId === playerId);
  }

  isFull(): boolean {
    return this.members.length >= this.teamSize * 2;
  }

  summary(): RoomSummary {
    return {
      id: this.id,
      name: this.name,
      teamSize: this.teamSize,
      mapId: this.mapId,
      players: this.members.length,
      max: this.teamSize * 2,
      status: this.status,
      locked: this.locked,
    };
  }

  state(): RoomState {
    return {
      id: this.id,
      name: this.name,
      teamSize: this.teamSize,
      mapId: this.mapId,
      hostId: this.hostId,
      status: this.status,
      members: this.members.map((m) => ({ ...m, items: [...m.items] })),
      mode: 'teamDeathmatch',
    };
  }

  add(profile: PlayerProfile): RoomResult {
    if (this.member(profile.id)) return fail('bad-request');
    if (this.isFull()) return fail('room-full');
    const team: TeamId = this.count('A') <= this.count('B') ? 'A' : 'B';
    this.members.push({
      playerId: profile.id,
      nickname: profile.nickname,
      look: profile.look,
      team,
      vehicle: DEFAULT_VEHICLE,
      items: [...DEFAULT_ITEMS],
      ready: false,
      connected: true,
    });
    if (!this.hostId) this.hostId = profile.id;
    return OK;
  }

  /** Works in any status. Host passes to the oldest remaining member. */
  remove(playerId: string): void {
    const i = this.members.findIndex((m) => m.playerId === playerId);
    if (i < 0) return;
    this.members.splice(i, 1);
    if (this.hostId === playerId) this.hostId = this.members[0]?.playerId ?? '';
  }

  update(playerId: string, patch: RoomUpdatePayload): RoomResult {
    const m = this.member(playerId);
    if (!m) return fail('not-in-room');
    if (this.status === 'playing') return fail('bad-request');
    if (typeof patch !== 'object' || patch === null) return fail('bad-request');
    if (patch.team !== undefined) {
      if (patch.team !== 'A' && patch.team !== 'B') return fail('bad-request');
      if (patch.team !== m.team && this.count(patch.team) >= this.teamSize) return fail('room-full');
    }
    if (patch.vehicle !== undefined && !(VEHICLE_IDS as readonly unknown[]).includes(patch.vehicle)) {
      return fail('bad-request');
    }
    if (patch.items !== undefined && !isValidLoadout(patch.items)) return fail('bad-request');
    if (patch.ready !== undefined && typeof patch.ready !== 'boolean') return fail('bad-request');
    if (patch.team !== undefined) m.team = patch.team;
    if (patch.vehicle !== undefined) m.vehicle = patch.vehicle;
    if (patch.items !== undefined) m.items = [...patch.items];
    if (patch.ready !== undefined) m.ready = patch.ready;
    return OK;
  }

  /** Host-side settings change (already validated). Resets everyone's ready. */
  applySettings(s: RoomSettings): RoomResult {
    if (this.status === 'playing') return fail('bad-request');
    const size = s.teamSize ?? this.teamSize;
    if (this.count('A') > size || this.count('B') > size) return fail('bad-request');
    if (s.name !== undefined) this.name = s.name;
    this.teamSize = size;
    if (s.mapId !== undefined) this.mapId = s.mapId;
    for (const m of this.members) m.ready = false;
    return OK;
  }

  /** Both teams seated, every non-host ready, and nobody disconnected (in their grace period). */
  canStart(): boolean {
    if (this.status !== 'waiting') return false;
    if (this.count('A') < 1 || this.count('B') < 1) return false;
    return this.members.every((m) => m.connected && (m.playerId === this.hostId || m.ready));
  }
}
