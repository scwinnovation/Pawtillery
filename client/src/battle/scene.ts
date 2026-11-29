/**
 * The battle scene: a full-viewport canvas (map, terrain, cats, shots, effects) under a DOM HUD.
 *
 * Two copies of the match are kept. The mirror (`MatchMirror`) is the best-known truth, updated
 * the moment a message arrives. The views (`UnitView`) are what is on screen: they lag behind
 * while a shot plays back, take each event as it fires, and snap to the mirror when the playback
 * ends.
 *
 * Input (keyboard, touch) goes through `BattleControls`, which applies the send rules; the scene
 * gives it local feedback: my angle and facing at once, my walk predicted ahead of the server
 * (`WalkPredictor`), and a free-look camera the player can pan and zoom.
 *
 * Events sound as they play (`ctx.sound`), and the HUD carries the match chat and a mute toggle.
 * When the match is over, the scene lets the last shot play out, waits `END_BEAT_MS`, and then
 * hands the result to `onResult` (the battle screen shows the results).
 */
import {
  MAPS, MOVE_GAUGE, VEHICLES, WEAPONS, barrelPivot, barrelTip, clamp,
  type CatState, type ChatMessage, type MapDef, type MatchAngleMessage, type MatchEventsMessage, type MatchItemMessage,
  type MatchResult, type MatchSelectShotMessage, type MatchShotMessage, type MatchSnapshot, type MatchTurnMessage,
  type MatchWalkMessage, type RankBadge, type RoomState, type ShotEvent, type ShotSlot, type TeamId, type TurnInfo, type Vec2,
  type WeaponId,
} from '@paw/shared';
import { art, isBlinking, OUTLINE, rankBadgeCanvas, UNIT_VISUAL_TOP, type Cam, type UnitPose } from '../art';
import { muteButton } from '../audio/mute-button';
import { h, toast } from '../dom';
import { errorText, request } from '../net';
import type { AppContext } from '../router';
import { scope } from '../scope';
import { teamColors } from '../team-colors';
import { HANDLE_DISTANCE, aimDirection, drawGuide, drawHandle, guideSegment } from './aim';
import { clampCamera, fitWorldZoom, follow, MAX_ZOOM, MIN_ZOOM, screenToWorld, worldToScreen, type Camera } from './camera';
import { ServerClock, secondsLeft } from './clock';
import { BattleControls, type AimState } from './controls';
import { DirectDrag, type AimScreen, type DragFeedback, type DragReadout } from './drag';
import { Hud, type HudState } from './hud';
import { installKeyboard } from './input-keyboard';
import { installTouch } from './input-touch';
import { createMatchChat, type MatchChat } from './match-chat';
import { MatchMirror } from './mirror';
import { Playback, type PlaybackFrame } from './playback';
import { TerrainLayer } from './terrain-layer';
import { SNAP_UNITS, WalkPredictor } from './walk-predict';


const FONT = 'ui-rounded, "Nunito", "Segoe UI Rounded", system-ui, sans-serif';
const DPR_CAP = 2;
const WALK_LERP_MS = 120;
const FALL_MS = 300;
const VOID_FALL_MS = 900;
const DEATH_FADE_MS = 900;
const HURT_MS = 700;
const RECOIL_MS = 260;
/** Barrel kick at the moment of firing, world units. */
const RECOIL_KICK = 8;
const NUMBER_MS = 1000;
const HUD_EVERY_MS = 100;
/** Extra time to let item and forfeit events (all at t = 0) finish animating. */
const EVENTS_TAIL_MS = 900;
/** Where the camera looks on a cat: about the middle of the drawn unit. */
const CAT_FOCUS_DY = -60;
const LEAVE_CONFIRM_MS = 3000;
/** After the last shot of the match has played out: a moment to see it land before the results. */
export const END_BEAT_MS = 1200;
/** The rank badge on a name plate (CSS px), and its gap to the name. */
const PLATE_BADGE = 16;
const PLATE_BADGE_GAP = 4;
/** An explosion this big sounds at intensity 1. */
const BOOM_RADIUS = 75;
/** Events that come due later than this (frames stopped: a hidden tab) play silently. */
const LATE_SOUND_MS = 250;

export interface SceneOptions {
  /** The match is over and everything has played out. Called once. */
  onResult?(result: MatchResult): void;
  /** Wall-clock ms, for the server clock (default Date.now). */
  now?: () => number;
  /** Frame-time ms, the clock `tick` is driven by (default performance.now). */
  perfNow?: () => number;
  /**
   * The signed-in players' starting rank badges, by player id (the battle screen's map, which it
   * fills from the room before `onRoomState`). Read when the scene starts and on each room state.
   */
  accounts?: Readonly<Record<string, { rank?: RankBadge }>>;
}

interface UnitView {
  cat: CatState;
  seed: number;
  x: number;
  y: number;
  hp: number;
  alive: boolean;
  angle: number;
  angleTarget: number;
  facing: 1 | -1;
  // Motion tween (walk, fall, void fall); moveDur 0 = still.
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  moveStart: number;
  moveDur: number;
  easeIn: boolean;
  deathAt: number;
  hurtUntil: number;
  recoilAt: number;
  /** Plate width; 0 until measured, and again when the badge changes. */
  plateW: number;
  /** Name widths, measured once: the plain name and the "away" one. */
  nameW: number;
  awayW: number;
  /** The rank badge's bitmap (drawn once by the art kit), or null for a guest. */
  badge: HTMLCanvasElement | null;
  badgeKey: string;
}

type Effect =
  | { kind: 'boom'; x: number; y: number; r: number; start: number; dur: number }
  | { kind: 'dust'; x: number; y: number; start: number; dur: number }
  | { kind: 'strike'; x: number; fromY: number; toY: number; start: number; dur: number }
  | { kind: 'number'; x: number; y: number; text: string; color: string; size: number; start: number; dur: number };

interface Running { pb: Playback; start: number }

const hashSeed = (s: string): number => {
  let x = 7;
  for (let i = 0; i < s.length; i++) x = (Math.imul(x, 31) + s.charCodeAt(i)) | 0;
  return Math.abs(x % 1000) + 1;
};

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** A comfortable zoom for the viewport: a cat about a sixth of the height on phones. */
export function defaultZoom(viewW: number, viewH: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min(viewW / 1300, viewH / 720)));
}

const READOUT_COLOR = '#ffcf3a';
const CHIP_OFFSET = 48;
const CHIP_MARGIN = 8;
const CHIP_H = 26;
const CHIP_PAD_X = 10;

/**
 * The readout chip's rect (screen px), clamped so the whole chip lies inside the view with an 8 px
 * margin. A pull's chip is centred 48 px above the pointer and 48 px toward the unit's body. A bar
 * chip follows the pointer's x and sits 8 px above `hudTop`, the top of the HUD's centre column
 * (the item bar over the power bar), so no item button covers it; without one, 48 px above the
 * pointer.
 */
export function chipRect(
  r: DragReadout, body: Vec2, textW: number, viewW: number, viewH: number, hudTop: number | null = null,
): { x: number; y: number; w: number; h: number } {
  const w = textW + CHIP_PAD_X * 2;
  const dx = r.kind === 'pull' ? Math.sign(body.x - r.pointer.x) * CHIP_OFFSET : 0;
  const cx = r.pointer.x + dx;
  const cy = r.kind === 'bar' && hudTop !== null ? hudTop - CHIP_MARGIN - CHIP_H / 2 : r.pointer.y - CHIP_OFFSET;
  const maxX = Math.max(CHIP_MARGIN, viewW - CHIP_MARGIN - w);
  const maxY = Math.max(CHIP_MARGIN, viewH - CHIP_MARGIN - CHIP_H);
  return {
    x: clamp(cx - w / 2, CHIP_MARGIN, maxX),
    y: clamp(cy - CHIP_H / 2, CHIP_MARGIN, maxY),
    w,
    h: CHIP_H,
  };
}

export class BattleScene implements DragFeedback {
  private readonly s = scope();
  private readonly map: MapDef;
  private readonly mirror: MatchMirror;
  private readonly terrain: TerrainLayer;
  private readonly hud: Hud;
  private readonly el: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D | null;
  private readonly clock: ServerClock;
  /** Frame-time ms (performance.now unless injected). */
  private readonly perfNow: () => number;
  private readonly meId: string | null;
  private readonly units: UnitView[];
  private readonly byId = new Map<string, UnitView>();
  private readonly effects: Effect[] = [];
  /** Name plate outlines: the stylesheet's team colours. */
  private readonly teamColor: Record<TeamId, string> = teamColors();
  private readonly controls: BattleControls;
  /** The one direct drag (slingshot pull or power bar), shared by the mouse and touch controllers. */
  private readonly drag: DirectDrag;
  private readonly predictor: WalkPredictor;
  private readonly chat: MatchChat;

  private viewW = 1;
  private viewH = 1;
  private dpr = 1;
  private cam: Camera;
  /** The player panned or zoomed: no following until the next shot or turn (or Recenter). */
  private freeLook = false;
  /** The player's zoom, kept across turns and resizes until Recenter; null = the default zoom. */
  private userZoom: number | null = null;
  private shake = 0;
  /** A coarse pointer (touch screen): the aim handle and the touch buttons show. */
  private touch = false;
  /** My turn's number while I may act in it (see `myTurn`), as of the last frame. */
  private activeTurn: number | null = null;
  /** The drag readout (band and chip) being shown, until it is cleared or my turn ends. */
  private readout: DragReadout | null = null;
  /** E2E mode (`?e2e`, the room form's test): the canvas tells the drag tests where my cat is. */
  private readonly e2e = new URLSearchParams(location.search).has('e2e');

  private shot: Running | null = null;
  private shotFrame: PlaybackFrame | null = null;
  private shotMs = 0;
  private shooterId: string | null = null;
  /**
   * The turn the playing shot was fired in, with the seconds that were left: the HUD shows it
   * (wind, sudden death, a frozen timer) until the shot has played out, though the mirror
   * already holds the next turn.
   */
  private shotTurn: { turn: TurnInfo; secondsLeft: number } | null = null;
  private extras: Running[] = [];

  private lastNow = 0;
  private hudAt = -Infinity;
  private announced = 0;
  private lastPower: number | null = null;
  /** When the match result was first seen with nothing left playing (null: not yet). */
  private endSeenAt: number | null = null;
  private resultSent = false;

  // Reused every frame.
  private readonly pose: UnitPose = {
    x: 0, y: 0, facing: 1, angle: 0, recoil: 0, t: 0, blink: false, expression: 'idle',
    squashX: 1, squashY: 1, charge: 0, tint: 0,
  };
  private readonly renderCam: Camera = { x: 0, y: 0, zoom: 1 };
  private readonly bgCam: Cam = { x: 0, y: 0, zoom: 1 };
  private readonly target = { x: 0, y: 0 };

  constructor(
    root: HTMLElement,
    private readonly ctx: AppContext,
    snapshot: MatchSnapshot,
    serverNow?: number,
    private readonly opts: SceneOptions = {},
  ) {
    const wallNow = opts.now ?? Date.now;
    this.perfNow = opts.perfNow ?? (() => performance.now());
    this.clock = new ServerClock(wallNow);
    this.clock.sync(serverNow ?? wallNow());
    this.meId = ctx.me?.id ?? null;
    this.map = MAPS[snapshot.mapId];
    this.mirror = new MatchMirror(snapshot);
    // The resume snapshot is taken before the server marks us back: we are here, so connected.
    const mine = this.meId ? this.mirror.cat(this.meId) : undefined;
    if (mine) mine.connected = true;

    this.terrain = new TerrainLayer(this.map, art);
    for (const change of snapshot.terrainChanges) this.terrain.apply(change);

    this.units = this.mirror.cats.map((cat) => {
      const u: UnitView = {
        cat, seed: hashSeed(cat.id), x: cat.x, y: cat.y, hp: cat.hp, alive: cat.alive,
        angle: cat.angle, angleTarget: cat.angle, facing: cat.facing,
        fromX: cat.x, fromY: cat.y, toX: cat.x, toY: cat.y, moveStart: 0, moveDur: 0, easeIn: false,
        deathAt: cat.alive ? -1 : -Infinity, hurtUntil: 0, recoilAt: -Infinity, plateW: 0, nameW: -1, awayW: -1, badge: null, badgeKey: '',
      };
      this.byId.set(cat.id, u);
      return u;
    });
    this.resolveBadges();

    this.canvas = h('canvas', { class: 'battle-canvas', 'aria-label': 'Battlefield' });
    this.g = this.canvas.getContext('2d');
    this.el = h('main', { class: 'battle', dataset: { theme: this.map.theme } }, this.canvas);
    root.appendChild(this.el);
    this.hud = new Hud(this.el, this.map.width);
    if (ctx.sound) this.hud.menuSlot.appendChild(muteButton(ctx.sound, 'btn btn-small btn-plain hud-mute'));
    this.hud.menuSlot.appendChild(this.leaveButton());
    this.chat = createMatchChat(ctx.socket, this.s);
    this.hud.chatSlot.appendChild(this.chat.el);
    this.s.on(this.hud.recenterButton, 'click', () => this.recenter());

    const coarse = window.matchMedia?.('(pointer: coarse)');
    const setTouch = () => {
      this.touch = !!coarse?.matches;
      this.el.classList.toggle('touch', this.touch);
    };
    setTouch();
    if (coarse) this.s.on(coarse, 'change', setTouch);

    this.predictor = new WalkPredictor(this.mirror.terrain, mine ? VEHICLES[mine.vehicle].walkSpeed : 0);
    this.controls = new BattleControls(ctx.socket, {
      myTurn: () => this.myTurn(),
      aim: () => this.myAim(),
      items: () => (this.meId ? (this.mirror.cat(this.meId)?.items ?? []) : []),
      showAngle: (deg) => {
        const u = this.mine();
        if (u) u.angleTarget = deg;
      },
      walk: (dir) => this.predictor.setDir(dir, this.perfNow()),
      face: (dir) => {
        this.predictor.face(dir);
        const u = this.mine();
        if (u) u.facing = dir;
      },
      pan: (dx, dy) => this.pan(dx, dy),
      zoom: (factor, at) => this.zoomAt(factor, at),
    }, this.perfNow);
    this.s.add(() => this.controls.dispose());
    const getAim = () => this.aimScreen(this.cam);
    this.drag = new DirectDrag(this.controls, this.feedback, getAim, this.perfNow);
    this.s.add(installKeyboard(this.controls, window, this.drag));
    this.s.add(installTouch(this.controls, this.canvas, this.hud.el, getAim, this.drag));
    this.s.on(window, 'blur', () => this.dropDrag());
    this.s.on(document, 'visibilitychange', () => {
      if (document.hidden) this.dropDrag();
    });

    this.resize();
    this.s.on(window, 'resize', () => this.resize());
    // Start wide on the whole map, then settle on the first cat.
    this.cam = clampCamera(
      { x: this.map.width / 2, y: this.map.height / 2, zoom: fitWorldZoom(this.viewW, this.viewH, this.map.width, this.map.height) },
      this.viewW, this.viewH, this.map.width, this.map.height,
    );

    if (snapshot.result) this.onEnd(snapshot.result);
    this.s.frame(this.loop);
  }

  // ---- server messages ------------------------------------------------------------------------

  onTurn(msg: MatchTurnMessage): void {
    this.clock.sync(msg.serverNow);
    const { serverNow: _, ...turn } = msg;
    // The turn has already started: whatever is still animating is old news.
    if (turn.startsAt <= this.clock.now()) this.fastForward(this.perfNow());
    this.mirror.onTurn(turn);
  }

  onShot(msg: MatchShotMessage): void {
    this.clock.sync(msg.serverNow);
    const now = this.perfNow();
    this.fastForward(now);
    const fired = this.mirror.turn;
    this.mirror.onShot(msg);
    if (msg.catId === this.meId) this.lastPower = msg.power;
    const u = this.byId.get(msg.catId);
    if (u) {
      u.angle = u.angleTarget = msg.angle;
      u.recoilAt = now;
    }
    // Synced to the server clock, so every window shows the same moment of the shot.
    const elapsed = Math.max(0, this.clock.now() - msg.serverNow);
    this.shot = { pb: new Playback(msg.events, msg.durationMs), start: now - elapsed };
    this.shooterId = msg.catId;
    this.shotFrame = null;
    this.shotTurn = fired ? { turn: fired, secondsLeft: secondsLeft(fired, msg.serverNow) } : null;
    this.freeLook = false;
    this.ctx.sound?.play('fire');
  }

  onWalk(msg: MatchWalkMessage): void {
    this.mirror.onWalk(msg);
    const u = this.byId.get(msg.catId);
    if (!u) return;
    const p = this.predictor;
    if (p.cat && msg.catId === this.meId) {
      // My own walk is predicted: the server only corrects it (the frame applies the result).
      p.onServer(msg, this.perfNow());
      if (!p.walking) p.face(msg.facing);
      return;
    }
    // Server updates come every ~100 ms: glide between them.
    this.moveTo(u, msg.x, msg.y, WALK_LERP_MS, false, this.perfNow());
    u.facing = msg.facing;
  }

  onAngle(msg: MatchAngleMessage): void {
    this.mirror.onAngle(msg);
    // While I aim, my local angle leads (echoes of older sends would pull it back).
    if (msg.catId === this.meId && this.activeTurn !== null) return;
    const u = this.byId.get(msg.catId);
    if (u) u.angleTarget = msg.deg;
  }

  onSelectShot(msg: MatchSelectShotMessage): void {
    this.mirror.onSelectShot(msg);
  }

  onItem(msg: MatchItemMessage): void {
    this.mirror.onItem(msg);
    this.runEvents(msg.events);
  }

  onEvents(msg: MatchEventsMessage): void {
    this.mirror.onEvents(msg);
    this.runEvents(msg.events);
  }

  onEnd(result: MatchResult): void {
    this.mirror.onEnd(result);
  }

  onChat(msg: ChatMessage): void {
    this.chat.add(msg);
  }

  /** Live connection flags (the snapshot's go stale); we ourselves are always here. */
  onRoomState(room: RoomState): void {
    for (const m of room.members) {
      const cat = this.mirror.cat(m.playerId);
      if (cat) cat.connected = m.playerId === this.meId || m.connected;
    }
    this.resolveBadges();
  }

  /** Each cat's plate badge, from the starting badges (fixed for the match once known). */
  private resolveBadges(): void {
    for (const u of this.units) {
      const rank = this.opts.accounts?.[u.cat.playerId]?.rank;
      const key = rank ? `${rank.unranked ? 'unranked' : rank.tier}` : '';
      if (key === u.badgeKey) continue;
      u.badgeKey = key;
      u.badge = rank ? rankBadgeCanvas(rank, PLATE_BADGE) : null;
      u.plateW = 0;
    }
  }

  dispose(): void {
    this.s.dispose();
    this.el.remove();
  }

  /** Advances the playback, camera and effects to `now` (`perfNow` ms: performance.now() unless injected) and draws a frame. */
  tick(now: number): void {
    const dt = this.lastNow ? Math.min(0.1, Math.max(0, now - this.lastNow) / 1000) : 0;
    this.lastNow = now;
    this.advance(now);
    this.controls.tick();
    this.syncTurn();
    this.updateUnits(now, dt);
    this.updateCamera(dt);
    if (this.e2e) this.exposeAim();
    this.draw(now);
    if (now - this.hudAt >= HUD_EVERY_MS) {
      this.hudAt = now;
      this.updateHud();
    }
    // Last: the results may unmount the scene.
    this.checkEnd(now);
  }

  /** Once the match is over and nothing is left playing, the results follow after a beat. */
  private checkEnd(now: number): void {
    const result = this.mirror.result;
    if (!result || this.resultSent) return;
    if (this.shot || this.extras.length) {
      this.endSeenAt = null;
      return;
    }
    this.endSeenAt ??= now;
    if (now - this.endSeenAt < END_BEAT_MS) return;
    this.resultSent = true;
    this.opts.onResult?.(result);
  }

  private loop = (now: number): void => {
    this.tick(now);
    this.s.frame(this.loop);
  };

  // ---- playback ---------------------------------------------------------------------------------

  private runEvents(events: ShotEvent[]): void {
    if (!events.length) return;
    const end = events.reduce((m, e) => Math.max(m, e.t), 0) + EVENTS_TAIL_MS;
    this.extras.push({ pb: new Playback(events, end), start: this.perfNow() });
  }

  private advance(now: number): void {
    if (this.shot) {
      const ms = now - this.shot.start;
      const f = this.shot.pb.at(ms);
      for (const e of f.newlyFired) this.play(e, now, ms - e.t <= LATE_SOUND_MS);
      this.shotFrame = f;
      this.shotMs = ms;
      if (this.shot.pb.done(ms)) this.endShot(now);
    }
    for (let i = this.extras.length - 1; i >= 0; i--) {
      const r = this.extras[i]!;
      const ms = now - r.start;
      for (const e of r.pb.at(ms).newlyFired) this.play(e, now, ms - e.t <= LATE_SOUND_MS);
      if (r.pb.done(ms)) this.extras.splice(i, 1);
    }
  }

  /** Fires every event still pending (silently) and snaps to the mirror (a newer shot or turn is here). */
  private fastForward(now: number): void {
    if (this.shot) {
      for (const e of this.shot.pb.at(Infinity).newlyFired) this.play(e, now, false);
      this.endShot(now);
    }
    for (const r of this.extras) for (const e of r.pb.at(Infinity).newlyFired) this.play(e, now, false);
    this.extras.length = 0;
  }

  private endShot(now: number): void {
    this.shot = null;
    this.shotFrame = null;
    this.shooterId = null;
    this.shotTurn = null;
    this.snap(now);
  }

  /** The views take the mirror's values (anything the events didn't say is settled here). */
  private snap(now: number): void {
    for (const u of this.units) {
      const c = u.cat;
      u.hp = c.hp;
      u.facing = c.facing;
      u.angleTarget = c.angle;
      if (!c.alive) {
        if (u.alive) this.kill(u, now, false);
        continue;
      }
      if (u.moveDur > 0) {
        u.toX = c.x;
        u.toY = c.y;
      } else {
        u.x = c.x;
        u.y = c.y;
      }
    }
  }

  /** One event, as it happens on screen (and, unless skipped over, as it sounds). */
  private play(e: ShotEvent, now: number, audible: boolean): void {
    if (audible) this.sound(e);
    switch (e.type) {
      case 'projectile':
        break;
      case 'explosion':
        this.effects.push({ kind: 'boom', x: e.x, y: e.y, r: e.radius, start: now, dur: 700 });
        this.shake = Math.max(this.shake, 3 + e.radius / 7);
        break;
      case 'terrain':
        this.terrain.apply(e.change);
        if (e.change.kind === 'column') this.effects.push({ kind: 'dust', x: e.change.x, y: e.change.fromY, start: now, dur: 600 });
        break;
      case 'damage': {
        const u = this.byId.get(e.catId);
        if (!u) break;
        u.hp = e.hpAfter;
        u.hurtUntil = now + HURT_MS;
        this.number(u, `-${e.amount}`, e.direct ? '#ffcf3a' : '#ff5a64', e.direct ? 30 : 24, now);
        break;
      }
      case 'heal': {
        const u = this.byId.get(e.catId);
        if (!u) break;
        u.hp = e.hpAfter;
        this.number(u, `+${e.amount}`, '#6ee36e', 24, now);
        break;
      }
      case 'fall': {
        const u = this.byId.get(e.catId);
        if (!u) break;
        if (e.toY === null) this.moveTo(u, u.x, this.map.height + 320, VOID_FALL_MS, true, now);
        else this.moveTo(u, u.x, e.toY, FALL_MS, true, now);
        break;
      }
      case 'death': {
        const u = this.byId.get(e.catId);
        if (u) this.kill(u, now, e.cause === 'void');
        break;
      }
      case 'teleport': {
        const u = this.byId.get(e.catId);
        if (!u) break;
        this.effects.push({ kind: 'dust', x: u.x, y: u.y, start: now, dur: 600 });
        u.moveDur = 0;
        u.x = e.x;
        u.y = e.y;
        this.effects.push({ kind: 'dust', x: e.x, y: e.y, start: now, dur: 600 });
        break;
      }
      case 'bounce':
        this.effects.push({ kind: 'dust', x: e.x, y: e.y, start: now, dur: 600 });
        break;
      case 'strike':
        this.effects.push({ kind: 'strike', x: e.x, fromY: e.fromY, toY: e.toY, start: now, dur: 500 });
        this.shake = Math.max(this.shake, 6);
        break;
    }
  }

  private sound(e: ShotEvent): void {
    const sound = this.ctx.sound;
    if (!sound) return;
    switch (e.type) {
      case 'explosion':
        sound.play('explosion', e.radius / BOOM_RADIUS);
        break;
      case 'damage':
        sound.play('hit');
        break;
      case 'death':
        sound.play('meow');
        break;
      case 'bounce':
      case 'heal':
      case 'teleport':
        sound.play(e.type);
        break;
    }
  }

  private kill(u: UnitView, now: number, voidFall: boolean): void {
    u.alive = false;
    u.deathAt = now;
    u.hurtUntil = now + DEATH_FADE_MS;
    const falling = u.moveDur > 0 && u.toY > this.map.height;
    if (voidFall && !falling) this.moveTo(u, u.x, this.map.height + 320, VOID_FALL_MS, true, now);
  }

  private moveTo(u: UnitView, x: number, y: number, dur: number, easeIn: boolean, now: number): void {
    u.fromX = u.x;
    u.fromY = u.y;
    u.toX = x;
    u.toY = y;
    u.moveStart = now;
    u.moveDur = dur;
    u.easeIn = easeIn;
  }

  private number(u: UnitView, text: string, color: string, size: number, now: number): void {
    this.effects.push({ kind: 'number', x: u.x, y: u.y + UNIT_VISUAL_TOP, text, color, size, start: now, dur: NUMBER_MS });
  }

  // ---- my turn: input feedback, camera control ---------------------------------------------------

  private mine(): UnitView | undefined {
    return this.meId ? this.byId.get(this.meId) : undefined;
  }

  /** My turn's number while I may act: it has started (server clock), no shot plays, I'm alive. */
  private myTurn(): number | null {
    const t = this.mirror.turn;
    const u = this.mine();
    if (!t || !u || !u.alive || t.catId !== this.meId || this.shot || this.mirror.result) return null;
    return this.clock.now() >= t.startsAt ? t.turnNumber : null;
  }

  private myAim(): AimState | null {
    const u = this.mine();
    if (!u) return null;
    const v = VEHICLES[u.cat.vehicle];
    return { angle: u.angleTarget, facing: u.facing, min: v.angleMin, max: v.angleMax };
  }

  /** Starts the walk prediction when my turn begins and drops it (and any drag) when it ends. */
  private syncTurn(): void {
    const t = this.myTurn();
    if (t === this.activeTurn) return;
    // The turn I could act in is over: a drag still held must not carry on (or into my next turn).
    if (this.activeTurn !== null) this.drag.cancel();
    this.activeTurn = t;
    if (t === null) this.readout = null;
    const cat = this.meId ? this.mirror.cat(this.meId) : undefined;
    if (t !== null && cat) this.predictor.begin(cat, this.mirror.moveLeft);
    else this.predictor.end();
  }

  /**
   * Focus lost or the tab hidden: any drag (a touch pull or bar drag too, not just the mouse's)
   * ends without firing. The controller still holding the pointer finds it gone, as after the
   * turn ending above.
   */
  private dropDrag(): void {
    this.drag.cancel();
  }

  /** My unit follows the prediction; once a walk has stopped it eases onto the server's word. */
  private updatePrediction(now: number, dt: number): void {
    const p = this.predictor;
    const u = this.mine();
    if (!p.cat || !u) return;
    p.step(dt);
    const server = this.mirror.cat(u.cat.id);
    if (server && p.shouldSettle(now)) {
      const off = Math.hypot(server.x - p.cat.x, server.y - p.cat.y);
      p.syncTo({ x: server.x, y: server.y, moveLeft: this.mirror.moveLeft });
      if (off > SNAP_UNITS) u.moveDur = 0;
      else if (off > 0) this.moveTo(u, server.x, server.y, WALK_LERP_MS, false, now);
    }
    u.facing = p.cat.facing;
    if (p.walking || u.moveDur === 0) {
      u.moveDur = 0;
      u.x = p.cat.x;
      u.y = p.cat.y;
    }
  }

  /** Screen px; the world moves with the finger or mouse. */
  private pan(dx: number, dy: number): void {
    const z = this.cam.zoom;
    this.freeLook = true;
    this.cam = clampCamera({ x: this.cam.x - dx / z, y: this.cam.y - dy / z, zoom: z }, this.viewW, this.viewH, this.map.width, this.map.height);
  }

  /** Zooms by `factor` keeping the world point under screen point `at` where it is. */
  private zoomAt(factor: number, at: Vec2): void {
    const w = this.viewW;
    const hgt = this.viewH;
    const p = screenToWorld(this.cam, w, hgt, at);
    const zoom = clamp(this.cam.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    this.userZoom = zoom;
    this.freeLook = true;
    this.cam = clampCamera({ x: p.x - (at.x - w / 2) / zoom, y: p.y - (at.y - hgt / 2) / zoom, zoom }, w, hgt, this.map.width, this.map.height);
  }

  private recenter(): void {
    this.freeLook = false;
    this.userZoom = null;
  }

  private zoomGoal(): number {
    return clamp(this.userZoom ?? defaultZoom(this.viewW, this.viewH), MIN_ZOOM, MAX_ZOOM);
  }

  /** The drag feedback sink for the touch and mouse controllers. */
  get feedback(): DragFeedback {
    return this;
  }

  show(r: DragReadout | null): void {
    this.readout = r;
  }

  /** My aim on screen (any pointer type, my turn only). */
  private aimScreen(cam: Camera): AimScreen | null {
    if (this.activeTurn === null) return null;
    const u = this.mine();
    if (!u) return null;
    const pivot = barrelPivot(u);
    const d = aimDirection(u.angleTarget, u.facing);
    const w = this.viewW;
    const hgt = this.viewH;
    return {
      pivot: worldToScreen(cam, w, hgt, pivot),
      handle: worldToScreen(cam, w, hgt, { x: pivot.x + d.x * HANDLE_DISTANCE, y: pivot.y + d.y * HANDLE_DISTANCE }),
      body: worldToScreen(cam, w, hgt, { x: u.x, y: u.y + CAT_FOCUS_DY }),
    };
  }

  /**
   * E2E only: my unit's body and barrel pivot on screen (`"x,y"`, CSS px, rounded) on the canvas's
   * `data-aim-body` and `data-aim-pivot`, on my turn; removed otherwise. The readout chip's rect
   * (`"x,y,w,h"`) goes on `data-readout-chip` as it is drawn, and is removed here once none shows.
   */
  private exposeAim(): void {
    const s = this.aimScreen(this.cam);
    const d = this.canvas.dataset;
    if (!this.readout) delete d.readoutChip;
    if (!s) {
      delete d.aimBody;
      delete d.aimPivot;
      return;
    }
    d.aimBody = `${Math.round(s.body.x)},${Math.round(s.body.y)}`;
    d.aimPivot = `${Math.round(s.pivot.x)},${Math.round(s.pivot.y)}`;
  }

  /** My aim guide (and on touch screens the handle) while I may aim. */
  private drawAim(g: CanvasRenderingContext2D, cam: Camera): void {
    const u = this.mine();
    if (this.activeTurn === null || !u) return;
    const s = this.aimScreen(cam);
    if (s && this.touch) {
      const v = VEHICLES[u.cat.vehicle];
      drawHandle(g, s.pivot, s.handle, u.facing, u.angleTarget, v.angleMin, v.angleMax);
    }
    // Over the handle: on phones the knob sits on the guide's line.
    const [a, b] = guideSegment(barrelTip(u, u.angleTarget), u.angleTarget, u.facing);
    drawGuide(g, worldToScreen(cam, this.viewW, this.viewH, a), worldToScreen(cam, this.viewW, this.viewH, b));
    if (s && this.readout) this.drawReadout(g, this.readout, s);
  }

  /** The rubber band (pull only) and the angle/power chip, in screen space. */
  private drawReadout(g: CanvasRenderingContext2D, r: DragReadout, s: AimScreen): void {
    g.save();
    if (r.kind === 'pull') {
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(s.pivot.x, s.pivot.y);
      g.lineTo(r.pointer.x, r.pointer.y);
      g.lineWidth = 3;
      g.strokeStyle = READOUT_COLOR;
      g.stroke();
    }
    // The bar leaves the aim to ↑ ↓ (or the handle): show it live, not as of the last move.
    const angle = r.kind === 'bar' ? Math.round(this.myAim()?.angle ?? r.angle) : r.angle;
    const text = `${angle}° · ${r.power}`;
    g.font = `800 14px ${FONT}`;
    const hudTop = r.kind === 'bar'
      ? this.hud.center.getBoundingClientRect().top - this.canvas.getBoundingClientRect().top
      : null;
    const c = chipRect(r, s.body, g.measureText(text).width, this.viewW, this.viewH, hudTop);
    if (this.e2e) this.canvas.dataset.readoutChip = [c.x, c.y, c.w, c.h].map(Math.round).join(',');
    g.beginPath();
    g.roundRect(c.x, c.y, c.w, c.h, 12);
    g.fillStyle = 'rgba(29, 26, 46, 0.85)';
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = READOUT_COLOR;
    g.stroke();
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, c.x + c.w / 2, c.y + c.h / 2 + 1);
    g.restore();
  }

  // ---- per frame ------------------------------------------------------------------------------

  private updateUnits(now: number, dt: number): void {
    this.updatePrediction(now, dt);
    const k = 1 - Math.exp(-14 * dt);
    for (const u of this.units) {
      if (u.moveDur > 0) {
        const p = clamp01((now - u.moveStart) / u.moveDur);
        const e = u.easeIn ? p * p : p;
        u.x = u.fromX + (u.toX - u.fromX) * e;
        u.y = u.fromY + (u.toY - u.fromY) * e;
        if (p >= 1) u.moveDur = 0;
      }
      u.angle += (u.angleTarget - u.angle) * k;
    }
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i]!;
      if (now - fx.start >= fx.dur) this.effects.splice(i, 1);
    }
    this.shake = this.shake > 0.25 ? this.shake * Math.exp(-7 * dt) : 0;
  }

  private updateCamera(dt: number): void {
    let has = false;
    let stiffness = 5;
    if (this.freeLook) {
      // The player is looking around.
    } else if (this.shot) {
      const f = this.shotFrame?.focus;
      const shooter = this.shooterId ? this.byId.get(this.shooterId) : undefined;
      if (f) {
        this.target.x = f.x;
        this.target.y = f.y;
        has = true;
        stiffness = 7;
      } else if (shooter) {
        this.target.x = shooter.x;
        this.target.y = shooter.y + CAT_FOCUS_DY;
        has = true;
      }
    } else {
      const cur = this.mirror.current();
      const u = cur ? this.byId.get(cur.id) : undefined;
      if (u && u.alive) {
        this.target.x = u.x;
        this.target.y = u.y + CAT_FOCUS_DY;
        has = true;
      }
    }
    let cam = has ? follow(this.cam, this.target, dt, stiffness) : this.cam;
    const zoom = cam.zoom + (this.zoomGoal() - cam.zoom) * (1 - Math.exp(-3 * dt));
    cam = clampCamera({ x: cam.x, y: cam.y, zoom }, this.viewW, this.viewH, this.map.width, this.map.height);
    this.cam = cam;
  }

  private draw(now: number): void {
    const g = this.g;
    if (!g) return;
    const w = this.viewW;
    const hgt = this.viewH;
    const dpr = this.dpr;
    const t = now / 1000;
    const z = this.cam.zoom;

    // Screen shake, in screen px.
    const amp = this.shake;
    const rc = this.renderCam;
    rc.zoom = z;
    rc.x = this.cam.x + (amp ? Math.sin(now * 0.09) * amp : 0) / z;
    rc.y = this.cam.y + (amp ? Math.cos(now * 0.113) * amp : 0) / z;

    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bg = this.bgCam;
    bg.x = rc.x - w / 2 / z;
    bg.y = rc.y - hgt / 2 / z;
    bg.zoom = z;
    art.drawBackground(g, this.map.theme, bg, w, hgt, t);
    this.terrain.draw(g, rc, w, hgt);

    // World space.
    g.setTransform(dpr * z, 0, 0, dpr * z, dpr * (w / 2 - rc.x * z), dpr * (hgt / 2 - rc.y * z));
    const left = bg.x;
    const top = bg.y;
    const right = left + w / z;
    const bottom = top + hgt / z;

    const pose = this.pose;
    for (const u of this.units) {
      const alpha = this.unitAlpha(u, now);
      if (alpha <= 0) continue;
      if (u.x + 70 < left || u.x - 70 > right || u.y + 10 < top || u.y + UNIT_VISUAL_TOP > bottom) continue;
      pose.x = u.x;
      pose.y = u.y;
      pose.facing = u.facing;
      pose.angle = u.angle;
      pose.recoil = RECOIL_KICK * clamp01(1 - (now - u.recoilAt) / RECOIL_MS);
      pose.t = t + u.seed;
      pose.blink = isBlinking(t, u.seed);
      pose.expression = now < u.hurtUntil ? 'hurt' : 'idle';
      g.globalAlpha = alpha;
      art.drawUnit(g, u.cat.vehicle, u.cat.look, pose);
    }
    g.globalAlpha = 1;

    const f = this.shotFrame;
    if (f) {
      const st = this.shotMs / 1000;
      for (const p of f.projectiles) {
        if (p.x < left - 40 || p.x > right + 40 || p.y < top - 40 || p.y > bottom + 40) continue;
        art.drawProjectile(g, p.weapon, p.x, p.y, p.vx, p.vy, st);
      }
    }

    for (const fx of this.effects) {
      const p = (now - fx.start) / fx.dur;
      if (fx.kind === 'boom') {
        if (fx.x + fx.r * 2 < left || fx.x - fx.r * 2 > right || fx.y + fx.r * 2 < top || fx.y - fx.r * 2 > bottom) continue;
        art.drawExplosion(g, fx.x, fx.y, fx.r, p);
      } else if (fx.kind === 'dust') {
        if (fx.x + 60 < left || fx.x - 60 > right) continue;
        art.drawDust(g, fx.x, fx.y, p);
      } else if (fx.kind === 'strike') {
        if (fx.x + 40 < left || fx.x - 40 > right) continue;
        art.drawStrike(g, fx.x, fx.fromY, fx.toY, p);
      }
    }

    // Screen space: name plates, numbers, markers (a fixed size at any zoom).
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawAim(g, rc);
    this.drawPlates(g, now, rc);
    this.drawNumbers(g, now, rc);
    if (f) this.drawOffscreenShots(g, f, rc);
  }

  private unitAlpha(u: UnitView, now: number): number {
    if (u.alive) return 1;
    return 1 - clamp01((now - u.deathAt) / DEATH_FADE_MS);
  }

  private drawPlates(g: CanvasRenderingContext2D, now: number, cam: Camera): void {
    const w = this.viewW;
    const hgt = this.viewH;
    const current = this.shot ? null : this.mirror.turn?.catId;
    g.font = `800 12px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    for (const u of this.units) {
      const alpha = this.unitAlpha(u, now);
      if (alpha <= 0) continue;
      const s = worldToScreen(cam, w, hgt, { x: u.x, y: u.y + UNIT_VISUAL_TOP });
      const cy = s.y - 16;
      if (s.x < -60 || s.x > w + 60 || cy < -30 || cy > hgt + 30) continue;
      const c = u.cat;
      const away = !c.connected && c.id !== this.meId;
      const label = away ? `${c.nickname} 💤` : c.nickname;
      // Widths are measured once (measureText allocates): the plate never resizes mid-match.
      if (u.nameW < 0) {
        u.nameW = g.measureText(c.nickname).width;
        u.awayW = g.measureText(`${c.nickname} 💤`).width;
      }
      const badgeW = u.badge ? PLATE_BADGE + PLATE_BADGE_GAP : 0;
      if (!u.plateW) u.plateW = Math.max(64, u.awayW + 18 + badgeW);
      const pw = u.plateW;
      const x0 = s.x - pw / 2;
      g.globalAlpha = alpha * (away ? 0.7 : 1);
      // Plate: dark pill, team-coloured outline (thicker for me), name and HP bar.
      g.beginPath();
      g.roundRect(x0, cy - 12, pw, 26, 12);
      g.fillStyle = 'rgba(29, 26, 46, 0.82)';
      g.fill();
      g.lineWidth = c.id === this.meId ? 3 : 2;
      g.strokeStyle = this.teamColor[c.team];
      g.stroke();
      g.fillStyle = '#ffffff';
      if (u.badge) {
        // Badge (a cached bitmap) and name, centred together.
        const tw = away ? u.awayW : u.nameW;
        const left = s.x - (badgeW + tw) / 2;
        g.drawImage(u.badge, left, cy - 3 - PLATE_BADGE / 2, PLATE_BADGE, PLATE_BADGE);
        g.fillText(label, left + badgeW + tw / 2, cy - 3);
      } else {
        g.fillText(label, s.x, cy - 3);
      }
      const bw = pw - 20;
      const frac = clamp01(u.hp / c.maxHp);
      g.beginPath();
      g.roundRect(s.x - bw / 2, cy + 5, bw, 5, 2.5);
      g.fillStyle = '#3a3448';
      g.fill();
      if (frac > 0) {
        g.beginPath();
        g.roundRect(s.x - bw / 2, cy + 5, Math.max(3, bw * frac), 5, 2.5);
        g.fillStyle = frac > 0.5 ? '#6ee36e' : frac > 0.25 ? '#ffb03a' : '#ff5a64';
        g.fill();
      }
      // The cat whose turn it is: a bobbing arrow.
      if (u.alive && c.id === current) {
        const ay = cy - 22 + Math.sin(now / 160) * 3;
        g.beginPath();
        g.moveTo(s.x - 9, ay - 9);
        g.lineTo(s.x + 9, ay - 9);
        g.lineTo(s.x, ay + 2);
        g.closePath();
        g.fillStyle = '#ffcf3a';
        g.fill();
        g.lineWidth = 2.5;
        g.strokeStyle = OUTLINE;
        g.stroke();
      }
    }
    g.globalAlpha = 1;
  }

  private drawNumbers(g: CanvasRenderingContext2D, now: number, cam: Camera): void {
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    for (const fx of this.effects) {
      if (fx.kind !== 'number') continue;
      const p = clamp01((now - fx.start) / fx.dur);
      const s = worldToScreen(cam, this.viewW, this.viewH, fx);
      const y = s.y - 40 - 50 * (1 - (1 - p) * (1 - p));
      const pop = p < 0.12 ? 0.6 + (p / 0.12) * 0.4 : 1;
      g.globalAlpha = p > 0.7 ? (1 - p) / 0.3 : 1;
      g.font = `900 ${Math.round(fx.size * pop)}px ${FONT}`;
      g.lineWidth = 5;
      g.strokeStyle = OUTLINE;
      g.strokeText(fx.text, s.x, y);
      g.fillStyle = fx.color;
      g.fillText(fx.text, s.x, y);
    }
    g.globalAlpha = 1;
  }

  /** A shot above the top of the screen: a small arrow at the edge where it will come down. */
  private drawOffscreenShots(g: CanvasRenderingContext2D, f: PlaybackFrame, cam: Camera): void {
    for (const p of f.projectiles) {
      const s = worldToScreen(cam, this.viewW, this.viewH, p);
      if (s.y >= 0 || s.x < 0 || s.x > this.viewW) continue;
      g.beginPath();
      g.moveTo(s.x, 4);
      g.lineTo(s.x - 8, 16);
      g.lineTo(s.x + 8, 16);
      g.closePath();
      g.fillStyle = '#ffcf3a';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = OUTLINE;
      g.stroke();
    }
  }

  // ---- HUD and DOM ------------------------------------------------------------------------------

  private updateHud(): void {
    const m = this.mirror;
    const turn = m.turn;
    const serverNow = this.clock.now();
    const mine = this.meId ? m.cat(this.meId) : undefined;
    const started = !!turn && turn.startsAt <= serverNow;
    const myTurn = started && turn!.catId === this.meId && !this.shot;
    const vehicle = mine ? VEHICLES[mine.vehicle] : null;
    // While a shot plays: the turn it was fired in, its timer frozen.
    const shown = this.shotTurn?.turn ?? turn;
    const state: HudState = {
      wind: shown?.wind ?? { angleDeg: 0, strength: 0 },
      secondsLeft: this.shotTurn ? this.shotTurn.secondsLeft : turn ? secondsLeft(turn, serverNow) : 0,
      angle: mine ? (this.byId.get(mine.id)?.angleTarget ?? mine.angle) : 0,
      power: this.controls.power,
      lastPower: this.lastPower,
      moveLeft: myTurn ? (this.predictor.cat ? this.predictor.moveLeft : m.moveLeft) : MOVE_GAUGE,
      ss: mine?.ss ?? 0,
      slot: myTurn ? m.selectedSlot : 's1',
      items: mine?.items ?? [],
      itemUsed: myTurn ? m.itemUsed : null,
      myTurn,
      suddenDeath: shown?.suddenDeath ?? false,
      order: m.order().map((c) => ({ catId: c.id, nickname: c.nickname, team: c.team, delay: c.delay })),
      minimap: this.units.map((u) => ({ x: u.x, team: u.cat.team, alive: u.alive })),
      shotNames: vehicle ? slotNames(vehicle.shots) : undefined,
      charging: this.controls.charging,
      freeLook: this.freeLook || this.userZoom !== null,
    };
    this.hud.update(state);

    // Announce each turn once it starts (after the previous shot has played out).
    if (turn && started && !this.shot && turn.turnNumber !== this.announced) {
      this.announced = turn.turnNumber;
      this.freeLook = false; // a new turn: the camera goes to its cat
      const cat = m.cat(turn.catId);
      if (turn.catId === this.meId) {
        this.hud.callout('Your turn!', 'mine');
        this.ctx.sound?.play('turn');
      } else if (cat) {
        this.hud.callout(`${cat.nickname}'s turn`, 'turn');
      }
    }
  }

  private resize(): void {
    const w = Math.max(1, this.el.clientWidth || window.innerWidth);
    const hgt = Math.max(1, this.el.clientHeight || window.innerHeight);
    const dpr = Math.min(DPR_CAP, window.devicePixelRatio || 1);
    this.viewW = w;
    this.viewH = hgt;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(hgt * dpr);
  }

  private leaveButton(): HTMLButtonElement {
    let armed = false;
    const btn = h('button', {
      type: 'button',
      class: 'btn btn-small btn-plain hud-leave',
      'aria-label': 'Leave match',
      title: 'Leave match',
      on: {
        click: async () => {
          if (!armed) {
            armed = true;
            btn.textContent = 'Forfeit?';
            btn.classList.replace('btn-plain', 'btn-red');
            this.s.timeout(() => {
              armed = false;
              btn.textContent = '✕';
              btn.classList.replace('btn-red', 'btn-plain');
            }, LEAVE_CONFIRM_MS);
            return;
          }
          btn.disabled = true;
          const res = await request(this.ctx.socket, 'room.leave', {});
          if (!this.s.alive) return;
          btn.disabled = false;
          if (!res.ok) toast(errorText(res.error), 'error');
        },
      },
    }, '✕');
    return btn;
  }
}

function slotNames(shots: Record<ShotSlot, WeaponId>): Record<ShotSlot, string> {
  return { s1: WEAPONS[shots.s1].name, s2: WEAPONS[shots.s2].name, ss: WEAPONS[shots.ss].name };
}
