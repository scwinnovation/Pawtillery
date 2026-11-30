import type {
  AccountSummary, Look, LobbyStateMessage, MatchRewardsMessage, MatchSnapshotMessage, PlayerProfile, RoomState,
} from '@game/shared';
import type { SoundBoard } from './audio/sfx';
import type { GameSocket, RequestResult } from './net';

export type ScreenName = 'nickname' | 'signup' | 'lobby' | 'room' | 'battle' | 'results';

export interface AppContext {
  socket: GameSocket;
  /** Set once the server welcomes us. */
  me: PlayerProfile | null;
  /** The signed-in account (from `/auth/me`, then every `account.state`); null for guests. */
  account: AccountSummary | null;
  router: Router;
  /** Latest pushed `room.state` (null: not in a room). */
  room: RoomState | null;
  /** Latest pushed `lobby.state`. */
  lobby: LobbyStateMessage | null;
  /** Latest `match.start` or `match.snapshot`; null outside a match and while resuming, before the snapshot. */
  match: MatchSnapshotMessage | null;
  /**
   * The last match's `match.rewards` for this socket (it usually lands before the results screen
   * shows); null from the next match on, and when none came (guests, forfeits, a drop in grace).
   */
  rewards?: MatchRewardsMessage | null;
  /** Sound effects (absent in tests and wherever audio isn't wanted). */
  sound?: SoundBoard;
  /**
   * "Change character": ends the session on the server, forgets the token and shows the nickname
   * form. Resolves with the server's answer (on failure nothing changes). Set by createApp.
   */
  endSession?: () => Promise<RequestResult>;
  /**
   * Signs out: ends the cookie session, then the socket session (the "Change character" way), and shows
   * the nickname form. If the server can't be reached it says so and nothing changes. Set by createApp.
   */
  signOut?: () => Promise<void>;
  /**
   * The signup step's "Save": says hello as a guest if there is no session yet, then
   * `account.finishSignup`, then routes to the lobby (or the room) signed in. Resolves with the
   * first refusal, or ok. Set by createApp.
   */
  finishSignup?: (nickname: string, look: Look) => Promise<RequestResult>;
  /** The signup step's "Not now": drops the pending sign-in and goes on as a guest. Set by createApp. */
  cancelSignup?: () => Promise<void>;
  /**
   * Deletes the signed-in account (`account.delete`), then shows the nickname form with nothing
   * saved, like signing out. Resolves with the server's answer (on failure nothing changes). Set by createApp.
   */
  deleteAccount?: () => Promise<RequestResult>;
  /**
   * Opens an account's profile in a modal and returns its `close`, for the opener's scope to call
   * on unmount. `onClose` runs once when it closes, however it closes. Set by createApp before the
   * first screen shows.
   */
  openProfile?: (accountId: string, onClose?: () => void) => () => void;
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
