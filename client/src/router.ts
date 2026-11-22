import type { LobbyStateMessage, MatchSnapshotMessage, PlayerProfile, RoomState } from '@paw/shared';
import type { SoundBoard } from './audio/sfx';
import type { GameSocket, RequestResult } from './net';

export type ScreenName = 'nickname' | 'lobby' | 'room' | 'battle' | 'results';

export interface AppContext {
  socket: GameSocket;
  /** Set once the server welcomes us. */
  me: PlayerProfile | null;
  router: Router;
  /** Latest pushed `room.state` (null: not in a room). */
  room: RoomState | null;
  /** Latest pushed `lobby.state`. */
  lobby: LobbyStateMessage | null;
  /** Latest `match.start` or `match.snapshot`; null outside a match and while resuming, before the snapshot. */
  match: MatchSnapshotMessage | null;
  /** Sound effects (absent in tests and wherever audio isn't wanted). */
  sound?: SoundBoard;
  /**
   * "Change cat": ends the session on the server, forgets the token and shows the nickname
   * form. Resolves with the server's answer (on failure nothing changes). Set by createApp.
   */
  endSession?: () => Promise<RequestResult>;
}

export interface Screen {
  /** `data` is whatever was passed to `router.show`. */
  mount(root: HTMLElement, ctx: AppContext, data?: unknown): void;
  unmount(): void;
}

export type ScreenFactory = () => Screen;

/** Mounts one screen at a time into `root`. A fresh screen instance per `show`. */
export class Router {
  private active: Screen | null = null;
  private name: ScreenName | null = null;
  private ctx: AppContext | null = null;

  constructor(
    private root: HTMLElement,
    private screens: Partial<Record<ScreenName, ScreenFactory>>,
  ) {}

  /** Must be called once before `show` (the context holds the router, so it comes second). */
  attach(ctx: AppContext): void {
    this.ctx = ctx;
  }

  get current(): ScreenName | null {
    return this.name;
  }

  show(name: ScreenName, data?: unknown): void {
    const factory = this.screens[name];
    if (!factory) throw new Error(`No screen registered for "${name}"`);
    if (!this.ctx) throw new Error('Router.attach(ctx) was not called');
    this.active?.unmount();
    this.root.textContent = '';
    this.root.dataset.screen = name;
    this.name = name;
    this.active = factory();
    this.active.mount(this.root, this.ctx, data);
  }
}
