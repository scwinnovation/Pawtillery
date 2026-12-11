/**
 * The battle scene: a full-viewport canvas (map, terrain, units, shots, effects) under a DOM HUD.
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
  UNIT_HEIGHT, MAPS, MOVE_GAUGE, VEHICLES, WEAPONS, barrelPivot, barrelTip, clamp, weaponInfo,
  type UnitState, type ChatMessage, type MapDef, type MatchAngleMessage, type MatchEventsMessage, type MatchItemMessage,
  type MatchResult, type MatchSelectShotMessage, type MatchShotMessage, type MatchSnapshot, type MatchTurnMessage,
  type MatchWalkMessage, type RankBadge, type RoomState, type ShotEvent, type ShotSlot, type TeamId, type TurnInfo, type Vec2,
  type Terrain, type VehicleId, type WeaponId,
} from '@game/shared';
import {
  art, isBlinking, OUTLINE, PHONE_OUTLINE_BOOST, rankBadgeCanvas, SHOT_SCALE, SS_SHOT_SCALE, UNIT_VISUAL_TOP,
  type Cam, type ProjectileLook, type UnitPose,
} from '../art';
import { FAMILY_FX } from '../art/fx/families';
import { Trails } from '../art/fx/trails';
import { BARREL_W, SHOUT_MS, hullSquashAt, recoilAt, slideAt } from '../art/fx/muzzle';
import { muteButton } from '../audio/mute-button';
import { BOOM_FOR } from '../audio/sfx';
import { h, toast } from '../dom';
import { errorText, request } from '../net';
import type { AppContext } from '../router';
import { scope } from '../scope';
import { teamColors } from '../team-colors';
import { HANDLE_DISTANCE, aimDirection, drawGuide, drawHandle, guideSegment } from './aim';
import { clampCamera, fitWorldZoom, follow, MAX_ZOOM, MIN_ZOOM, screenToWorld, worldToScreen, type Camera } from './camera';
import { ServerClock, secondsLeft } from './clock';
import { ChargeEase, GlintGate, SWEAT_FROM, chargeCrouch } from './charge';
import { BattleControls, type AimState } from './controls';
import { CUT_IN_MS, CutIn, introCharge, type CutInSpot } from './cut-in';
import { DirectDrag, type AimScreen, type DragFeedback, type DragReadout } from './drag';
import { BattleFx, DEFAULT_SHOT_COLOR, LATE_MS, hitReaction, type HitReaction } from './fx';
import { Hud, type HudState } from './hud';
import { bendsAfter, drillEntries, findImpacts, planBends, type Impact } from './impact-plan';
import { installKeyboard } from './input-keyboard';
import { installTouch } from './input-touch';
import type { Box } from './letter-layout';
import { createMatchChat, type MatchChat } from './match-chat';
import { MatchMirror } from './mirror';
import { MOTION, isPhoneView, loadMotion, saveMotion, type MotionLevel } from './motion';
import { motionButton } from './motion-button';
import { Playback, type PlaybackFrame } from './playback';
import { PHONE_SHAKE } from './shake';
import { TerrainLayer } from './terrain-layer';
import { TimeWarp, type Bend } from './time-warp';
import { SNAP_UNITS, WalkPredictor } from './walk-predict';


const FONT = 'ui-rounded, "Nunito", "Segoe UI Rounded", system-ui, sans-serif';
const DPR_CAP = 2;
const WALK_LERP_MS = 120;
const FALL_MS = 300;
const VOID_FALL_MS = 900;
const DEATH_FADE_MS = 900;
const HURT_MS = 700;
const HUD_EVERY_MS = 100;
/** Extra time to let item and forfeit events (all at t = 0) finish animating. */
const EVENTS_TAIL_MS = 900;
/** Where the camera looks on a unit: about the middle of the drawn unit. */
const UNIT_FOCUS_DY = -60;
const LEAVE_CONFIRM_MS = 3000;
/** After the last shot of the match has played out: a moment to see it land before the results. */
export const END_BEAT_MS = 1200;
/** The rank badge on a name plate (CSS px), and its gap to the name. */
const PLATE_BADGE = 16;
const PLATE_BADGE_GAP = 4;
/** An explosion this big sounds at intensity 1. */
const BOOM_RADIUS = 75;
/** Popcorn Storm's sub-shells pop at pitches up to this far either side of 1. */
const STORM_PITCH = 0.15;
/** A frame gap longer than this (a hidden tab back) drops the effects in flight instead of resuming them. */
const HUGE_GAP_MS = 1000;
/** Additive blending only while frames take at most this long. */
const ADDITIVE_MAX_MS = 20;
/** A direct hit's dizzy face (world ms). */
const DIZZY_MS = 900;
/** Units inside a blast flash white this much, for this many frames. */
const BLAST_TINT = 0.8;
const BLAST_TINT_FRAMES = 2;
/** Camera: push-in while holding on the last impact, a gentler zoom and a warm tint in a slow window. */
const PUSH_IN = 1.08;
/** A Special Shot's push-in: harder than a plain shot's, for the rest of the shot once one has landed. */
export const PUSH_IN_SS = 1.16;
const SLOW_ZOOM = 1.04;
/** Firing: the camera eases out to 0.9× of its zoom (most of the way in 400 ms) while the shot flies. */
const FIRE_ZOOM = 0.9;
const FIRE_ZOOM_RATE = 7.5;
const WARM_TINT = '#ff9d2e';
const WARM_ALPHA = 0.06;
/** Units are drawn while within this many world units of the view sideways (squash and knockback overhang). */
const UNIT_CULL_X = 100;
/** The SS cut-in's portrait bitmap (px): sharp at the desktop banner's size on 2× screens. */
const PORTRAIT_PX = 384;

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
  unit: UnitState;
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
  /** The release of its last shot (world ms): recoil, squash, slide and shout run from here. */
  firedAt: number;
  /** A direct hit (world ms) and which way it knocked the unit (visual only). */
  hitAt: number;
  knockDir: 1 | -1;
  dizzyUntil: number;
  /** Frames left of the white blast flash. */
  tintFrames: number;
  /** Fires the full-power glint once per charge. */
  readonly glint: GlintGate;
  /** My charge as its telegraph shows it: eased out on a release, so the crouch blends into the firing squash. */
  readonly ease: ChargeEase;
  /** Plate width; 0 until measured, and again when the badge changes. */
  plateW: number;
  /** Name widths, measured once: the plain name and the "away" one. */
  nameW: number;
  awayW: number;
  /** The rank badge's bitmap (drawn once by the art kit), or null for a guest. */
  badge: HTMLCanvasElement | null;
  badgeKey: string;
}

interface Running { pb: Playback; start: number }

/** The playing shot: its playback runs on presentation time (`warp.at(real ms since start)`). */
interface ShotRun extends Running {
  warp: TimeWarp;
  impacts: Impact[];
  /** The shot's events, for the families' look-ahead on its first frame. */
  events: readonly ShotEvent[];
  /** The shooter's family (from the first launch), for its dust; null if nothing launched. */
  vehicle: VehicleId | null;
  /** The terrain carves where a drill bites in, which kick up the family's dust. */
  drillEntries: ReadonlySet<ShotEvent>;
  /** The slow-motion window (presentation ms), if any. */
  slow: Extract<Bend, { kind: 'slow' }> | null;
  /** Presentation ms as of the last frame (null before the first). */
  lastMs: number | null;
  /** Something has landed: the camera may push in once nothing is flying. */
  landed: boolean;
  /** A Special Shot's explosion or strike has landed: the push-in goal is PUSH_IN_SS from then on. */
  ssLanded: boolean;
  /** A Special Shot (its release flash is doubled). */
  ss: boolean;
  /** The first projectile has launched (the release played, or was skipped as late). */
  released: boolean;
  /** A Special Shot's cut-in, until it has played (real time since `start`). */
  cutIn: CutIn | null;
  /** The SS sting has played (once per shot, on its first live SS impact). */
  stung: boolean;
}

const hashSeed = (s: string): number => {
  let x = 7;
  for (let i = 0; i < s.length; i++) x = (Math.imul(x, 31) + s.charCodeAt(i)) | 0;
  return Math.abs(x % 1000) + 1;
};

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** A Popcorn Storm sub-shell's pitch, spread over 1 ± STORM_PITCH by its place in the shot (golden-ratio steps). */
const stormPitch = (index: number): number => 1 + STORM_PITCH * (((index * 0.618034) % 1) * 2 - 1);

/** A comfortable zoom for the viewport: a unit about a sixth of the height on phones. */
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
  private readonly fx: BattleFx;
  /**
   * The world clock (perfNow-based ms) for unit tweens and effects: paced by the playing shot's
   * presentation time, so it stands still during a hit-stop.
   */
  private fxNow: number;
  private motion: MotionLevel = loadMotion();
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
  /** Render-only zoom factor (impact push-in, slow-motion look) and the warm tint's strength (0–1). */
  private push = 1;
  private warm = 0;
  /** The last frame's real duration (ms), for the additive-blending budget. */
  private lastFrameMs = 0;
  /** A coarse pointer (touch screen): the aim handle and the touch buttons show. */
  private touch = false;
  /** My turn's number while I may act in it (see `myTurn`), as of the last frame. */
  private activeTurn: number | null = null;
  /** The drag readout (band and chip) being shown, until it is cleared or my turn ends. */
  private readout: DragReadout | null = null;
  /** E2E mode (`?e2e`, the room form's test): the canvas tells the drag tests where my unit is. */
  private readonly e2e = new URLSearchParams(location.search).has('e2e');

  private shot: ShotRun | null = null;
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
  /** Stops the charge whine while it plays (see `syncWhine`). */
  private whineStop: (() => void) | null = null;

  // Reused every frame.
  private readonly pose: UnitPose = {
    x: 0, y: 0, facing: 1, angle: 0, recoil: 0, t: 0, blink: false, expression: 'idle',
    squashX: 1, squashY: 1, charge: 0, sweat: false, tint: 0,
  };
  /**
   * The camera as rendered this frame (the follow camera pushed in and shaken; see
   * `updateRenderCam`). The aim is hit-tested with it too, so what is drawn is what is grabbed.
   */
  private readonly renderCam: Camera = { x: 0, y: 0, zoom: 1 };
  private readonly shakeOut = { x: 0, y: 0, rot: 0 };
  private readonly react: HitReaction = { squashX: 1, squashY: 1, knock: 0 };
  private readonly squash: [number, number] = [1, 1];
  private readonly crouch: [number, number] = [1, 1];
  private readonly view = { left: 0, top: 0, right: 0, bottom: 0 };
  /**
   * The terrain as shown at this moment of playback, carved event by event with the terrain layer
   * (the mirror's is already the shot's end state). The effects read the ground from it.
   */
  private readonly shown: Terrain;
  /** The surface at x below height y, for debris bounces (on the terrain as shown). */
  private readonly groundY = (x: number, y: number): number | null => this.shown.surfaceBelow(x, y);
  private readonly bgCam: Cam = { x: 0, y: 0, zoom: 1 };
  private readonly target = { x: 0, y: 0 };
  private readonly spot: CutInSpot = { x: 0, y: 0, r: 0 };
  /** The shot's projectile trails, on the world clock (they hold still in a hit-stop). */
  private readonly trails = new Trails();
  private readonly shotLook: ProjectileLook = { scale: SHOT_SCALE, ss: false, outlineBoost: 0 };
  /** The HUD's top corners are stepped back for a cut-in (the `cut-in` class on the HUD root). */
  private hudFaded = false;
  /** The HUD's boxes over the canvas (CSS px) the comic word keeps off: measured on a resize and at each shot. */
  private hudBoxes: Box[] = [];
  /** The one canvas the SS cut-in's portrait is drawn into, redrawn for each Special Shot. */
  private portrait: { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D | null } | null = null;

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
    this.shown = this.mirror.terrain.clone();
    // The resume snapshot is taken before the server marks us back: we are here, so connected.
    const mine = this.meId ? this.mirror.unit(this.meId) : undefined;
    if (mine) mine.connected = true;

    this.terrain = new TerrainLayer(this.map, art);
    for (const change of snapshot.terrainChanges) this.terrain.apply(change);
    const ground = art.terrainStyle(this.map.theme);
    this.fxNow = this.perfNow();
    this.fx = new BattleFx({
      motion: () => MOTION[this.motion],
      phone: () => isPhoneView(this.viewW, this.viewH),
      terrainColors: [ground.dirt, ground.dirtShade, ground.grass],
      solid: (x, y) => this.shown.isSolid(x, y),
    });
    this.fx.onScorch = (x, y, r) => this.terrain.scorch(x, y, r);

    this.units = this.mirror.units.map((unit) => {
      const u: UnitView = {
        unit, seed: hashSeed(unit.id), x: unit.x, y: unit.y, hp: unit.hp, alive: unit.alive,
        angle: unit.angle, angleTarget: unit.angle, facing: unit.facing,
        fromX: unit.x, fromY: unit.y, toX: unit.x, toY: unit.y, moveStart: 0, moveDur: 0, easeIn: false,
        deathAt: unit.alive ? -1 : -Infinity, hurtUntil: 0, firedAt: -Infinity, hitAt: -Infinity, knockDir: 1, dizzyUntil: 0,
        tintFrames: 0, glint: new GlintGate(), ease: new ChargeEase(), plateW: 0, nameW: -1, awayW: -1, badge: null, badgeKey: '',
      };
      this.byId.set(unit.id, u);
      return u;
    });
    this.resolveBadges();

    this.canvas = h('canvas', { class: 'battle-canvas', 'aria-label': 'Battlefield' });
    this.g = this.canvas.getContext('2d');
    this.el = h('main', { class: 'battle', dataset: { theme: this.map.theme } }, this.canvas);
    root.appendChild(this.el);
    this.hud = new Hud(this.el, this.map.width);
    if (ctx.sound) this.hud.menuSlot.appendChild(muteButton(ctx.sound, 'btn btn-small btn-plain hud-mute'));
    this.hud.menuSlot.appendChild(motionButton(() => this.motion, (l) => this.setMotion(l), 'btn btn-small btn-plain hud-mute'));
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
      items: () => (this.meId ? (this.mirror.unit(this.meId)?.items ?? []) : []),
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
    const getAim = () => this.aimScreen(this.renderCam);
    this.drag = new DirectDrag(this.controls, this.feedback, getAim, this.perfNow);
    this.s.add(installKeyboard(this.controls, window, this.drag));
    this.s.add(installTouch(this.controls, this.canvas, this.hud.el, getAim, this.drag));
    this.s.on(window, 'blur', () => this.dropDrag());
    this.s.on(document, 'visibilitychange', () => {
      if (document.hidden) this.dropDrag();
    });
    this.s.add(() => this.stopWhine());

    this.resize();
    this.s.on(window, 'resize', () => this.resize());
    // Start wide on the whole map, then settle on the first unit.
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
    if (turn.startsAt <= this.clock.now()) this.fastForward();
    this.mirror.onTurn(turn);
  }

  onShot(msg: MatchShotMessage): void {
    this.clock.sync(msg.serverNow);
    const now = this.perfNow();
    this.fastForward();
    this.trails.clear();
    const fired = this.mirror.turn;
    // The time bends come from the events and where the shooter's enemies stood as it fired.
    const team = this.mirror.unit(msg.unitId)?.team;
    const enemies = this.mirror.units.filter((c) => c.alive && c.team !== team);
    const impacts = findImpacts(msg.events);
    const bends = planBends(impacts, enemies);
    this.mirror.onShot(msg);
    if (msg.unitId === this.meId) this.lastPower = msg.power;
    const u = this.byId.get(msg.unitId);
    if (u) u.angle = u.angleTarget = msg.angle;
    // Synced to the server clock, so every window shows the same moment of the shot. A late
    // joiner starts level with real time: the bends behind it are not replayed.
    const elapsed = Math.max(0, this.clock.now() - msg.serverNow);
    const ahead = bendsAfter(bends, elapsed);
    const launch = msg.events.find((e) => e.type === 'projectile');
    this.fx.shotColor = team ? this.teamColor[team] : DEFAULT_SHOT_COLOR;
    this.shot = {
      pb: new Playback(msg.events, msg.durationMs), start: now - elapsed, warp: new TimeWarp(ahead, msg.durationMs), impacts, events: msg.events,
      vehicle: launch?.type === 'projectile' ? weaponInfo(launch.weapon).vehicle : null, drillEntries: drillEntries(msg.events),
      slow: ahead.find((b): b is Extract<Bend, { kind: 'slow' }> => b.kind === 'slow') ?? null, lastMs: null, landed: false, ssLanded: false,
      ss: msg.slot === 'ss', released: false, cutIn: msg.slot === 'ss' && elapsed < CUT_IN_MS ? this.cutInFor(msg) : null,
      stung: false,
    };
    this.shooterId = msg.unitId;
    this.shotFrame = null;
    this.measureHud();
    this.shotTurn = fired ? { turn: fired, secondsLeft: secondsLeft(fired, msg.serverNow) } : null;
    this.freeLook = false;
    // The cut-in's sweep, for everyone who sees it start (not a late joiner).
    if (this.shot.cutIn && elapsed <= LATE_MS) this.ctx.sound?.play('sweep');
  }

  onWalk(msg: MatchWalkMessage): void {
    this.mirror.onWalk(msg);
    const u = this.byId.get(msg.unitId);
    if (!u) return;
    const p = this.predictor;
    if (p.unit && msg.unitId === this.meId) {
      // My own walk is predicted: the server only corrects it (the frame applies the result).
      p.onServer(msg, this.perfNow());
      if (!p.walking) p.face(msg.facing);
      return;
    }
    // Server updates come every ~100 ms: glide between them.
    this.moveTo(u, msg.x, msg.y, WALK_LERP_MS, false);
    u.facing = msg.facing;
  }

  onAngle(msg: MatchAngleMessage): void {
    this.mirror.onAngle(msg);
    // While I aim, my local angle leads (echoes of older sends would pull it back).
    if (msg.unitId === this.meId && this.activeTurn !== null) return;
    const u = this.byId.get(msg.unitId);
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
      const unit = this.mirror.unit(m.playerId);
      if (unit) unit.connected = m.playerId === this.meId || m.connected;
    }
    this.resolveBadges();
  }

  /** Each unit's plate badge, from the starting badges (fixed for the match once known). */
  private resolveBadges(): void {
    for (const u of this.units) {
      const rank = this.opts.accounts?.[u.unit.playerId]?.rank;
      const key = rank ? `${rank.unranked ? 'unranked' : rank.tier}` : '';
      if (key === u.badgeKey) continue;
      u.badgeKey = key;
      u.badge = rank ? rankBadgeCanvas(rank, PLATE_BADGE) : null;
      u.plateW = 0;
    }
  }

  /** The screen-shake setting (look only, never timing): applies from the next frame and is remembered. */
  setMotion(level: MotionLevel): void {
    this.motion = level;
    saveMotion(level);
  }

  dispose(): void {
    this.fadeHud(false);
    this.s.dispose();
    this.el.remove();
  }

  /** Advances the playback, camera and effects to `now` (`perfNow` ms: performance.now() unless injected) and draws a frame. */
  tick(now: number): void {
    const gapMs = this.lastNow ? Math.max(0, now - this.lastNow) : 0;
    const dt = Math.min(0.1, gapMs / 1000);
    this.lastNow = now;
    this.lastFrameMs = gapMs;
    if (gapMs > HUGE_GAP_MS) {
      // Back from a hidden tab: drop what was in flight rather than resume it stale.
      this.fx.particles.clear();
      this.fx.clearTransient();
    }
    this.advance(now, gapMs);
    this.controls.tick();
    this.syncTurn();
    this.syncWhine();
    this.updateUnits(now, dt);
    this.updateCamera(dt);
    this.updateRenderCam(now);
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

  /**
   * Moves the clocks on (`gapMs` of real time since the last frame), then fires what came due.
   * The shot plays on presentation time; the world clock follows it (standing still in a
   * hit-stop); item and forfeit events (extras) play on real time, never warped.
   */
  private advance(now: number, gapMs: number): void {
    const shot = this.shot;
    let ms = 0;
    if (shot) {
      ms = shot.warp.at(now - shot.start);
      const last = shot.lastMs;
      this.fxNow += last === null ? gapMs : Math.max(0, ms - last);
      shot.lastMs = ms;
      // The families look ahead on the shot's first frame (after any huge-gap clear), timed from
      // its t = 0 on the world clock, which from here follows presentation time.
      if (last === null) this.lookAhead(shot, this.fxNow - ms);
    } else {
      this.fxNow += gapMs;
    }
    this.fx.update(this.fxNow, gapMs, this.groundY);
    if (shot) {
      const f = shot.pb.at(ms);
      for (const e of f.newlyFired) {
        const live = ms - e.t <= LATE_MS;
        // The release is the first launch, on every client (an SS's comes after its cut-in).
        if (e.type === 'projectile' && !shot.released) {
          shot.released = true;
          if (live) this.release(shot, ms - e.t);
        }
        this.play(e, live, shot);
      }
      this.shotFrame = f;
      this.shotMs = ms;
      for (const p of f.projectiles) this.trails.push(FAMILY_FX[weaponInfo(p.weapon).vehicle].trail, p.id, p.x, p.y, this.fxNow);
      if (shot.pb.done(ms)) this.endShot();
    }
    for (let i = this.extras.length - 1; i >= 0; i--) {
      const r = this.extras[i]!;
      const rms = now - r.start;
      for (const e of r.pb.at(rms).newlyFired) this.play(e, rms - e.t <= LATE_MS);
      if (r.pb.done(rms)) this.extras.splice(i, 1);
    }
  }

  /** Each family in the shot schedules its look-ahead effects (shadows, threads), `shotStartNow` being t = 0. */
  private lookAhead(shot: ShotRun, shotStartNow: number): void {
    for (const vehicle of new Set(shot.impacts.map((i) => i.vehicle))) {
      FAMILY_FX[vehicle].onShotStart?.(this.fx, shot.impacts, shotStartNow, shot.events);
    }
  }

  /**
   * Fires every event still pending (silently: no sound, particles, lettering, flash or shake)
   * and snaps to the mirror (a newer shot or turn is here). No flash, lettering or push-in is
   * left over; particles already flying may finish.
   */
  private fastForward(): void {
    if (this.shot) {
      for (const e of this.shot.pb.at(Infinity).newlyFired) this.play(e, false);
      this.endShot();
    }
    for (const r of this.extras) for (const e of r.pb.at(Infinity).newlyFired) this.play(e, false);
    this.extras.length = 0;
    this.fx.clearTransient();
    this.push = 1;
    this.warm = 0;
  }

  /** The shot is over (the next turn starts): its follow-on effects are cut cleanly (see `shotEnded`). */
  private endShot(): void {
    this.fadeHud(false);
    this.fx.shotEnded();
    this.shot = null;
    this.shotFrame = null;
    this.shooterId = null;
    this.shotTurn = null;
    this.snap();
  }

  /** The views take the mirror's values (anything the events didn't say is settled here). */
  private snap(): void {
    for (const u of this.units) {
      const c = u.unit;
      u.hp = c.hp;
      u.facing = c.facing;
      u.angleTarget = c.angle;
      if (!c.alive) {
        if (u.alive) this.kill(u, false);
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

  private landedBy(shot: ShotRun, impact: Impact): void {
    shot.landed = true;
    if (impact.slot === 'ss') shot.ssLanded = true;
  }

  /**
   * One event, as it happens on screen (world clock `fxNow`), of `shot` (null: an item's or a
   * forfeit's). A `live` event also sounds and gets the flashy effects; a skipped
   * (fast-forwarded) or late one is silent: no particles, lettering, flash or shake, though
   * craters and scorch still apply. A shot's bounces, beam shafts and drill bites kick up its
   * family's dust.
   */
  private play(e: ShotEvent, live: boolean, shot: ShotRun | null = null): void {
    const now = this.fxNow;
    const vehicle = shot?.vehicle ?? null;
    const impact = e.type === 'explosion' || e.type === 'strike' ? this.impactFor(e) : null;
    if (live) this.sound(e, impact, shot);
    switch (e.type) {
      case 'projectile':
        break;
      case 'explosion':
        this.fx.impact(impact!, now, !live);
        if (live) this.blastTint(e.x, e.y, e.radius);
        if (this.shot) this.landedBy(this.shot, impact!);
        break;
      case 'terrain':
        this.terrain.apply(e.change);
        this.shown.apply(e.change);
        if (live && e.change.kind === 'column') this.fx.dust(e.change.x, e.change.fromY, now, vehicle);
        else if (live && e.change.kind === 'circle' && shot?.drillEntries.has(e)) this.fx.dust(e.change.x, e.change.y, now, vehicle);
        break;
      case 'damage': {
        const u = this.byId.get(e.unitId);
        if (!u) break;
        u.hp = e.hpAfter;
        u.hurtUntil = now + HURT_MS;
        this.fx.markHit(u.x, u.y);
        this.fx.number(u.x, u.y + UNIT_VISUAL_TOP, e.amount, e.direct ? 'direct' : 'damage', now, u.y);
        if (e.direct) this.directHit(u, e.t);
        break;
      }
      case 'heal': {
        const u = this.byId.get(e.unitId);
        if (!u) break;
        u.hp = e.hpAfter;
        this.fx.number(u.x, u.y + UNIT_VISUAL_TOP, e.amount, 'heal', now);
        break;
      }
      case 'fall': {
        const u = this.byId.get(e.unitId);
        if (!u) break;
        if (e.toY === null) this.moveTo(u, u.x, this.map.height + 320, VOID_FALL_MS, true);
        else this.moveTo(u, u.x, e.toY, FALL_MS, true);
        break;
      }
      case 'death': {
        const u = this.byId.get(e.unitId);
        if (u) this.kill(u, e.cause === 'void');
        break;
      }
      case 'teleport': {
        const u = this.byId.get(e.unitId);
        if (!u) break;
        if (live) this.fx.dust(u.x, u.y, now);
        u.moveDur = 0;
        u.x = e.x;
        u.y = e.y;
        if (live) this.fx.dust(e.x, e.y, now);
        break;
      }
      case 'bounce':
        if (live) this.fx.dust(e.x, e.y, now, vehicle);
        break;
      case 'strike':
        if (live) this.fx.strike(e.x, e.fromY, e.toY, now);
        this.fx.impact(impact!, now, !live);
        if (this.shot) this.landedBy(this.shot, impact!);
        break;
    }
  }

  /**
   * The shooter fires, `lateMs` of presentation time ago: the fire thump, the muzzle flash at the
   * barrel tip, and the unit's recoil, squash, slide and shout (from `firedAt`, see the pose in
   * `draw`). Live releases only: a late or fast-forwarded one is silent. An SS's comes after its
   * cut-in, so the thump lands with the flash, not with the sweep.
   */
  private release(shot: ShotRun, lateMs: number): void {
    this.ctx.sound?.play('fire');
    const u = this.shooterId ? this.byId.get(this.shooterId) : undefined;
    if (!u) return;
    u.firedAt = this.fxNow - lateMs;
    const tip = barrelTip(u, u.angle);
    const a = (u.angle * Math.PI) / 180;
    this.fx.muzzle(tip.x, tip.y, Math.atan2(-Math.sin(a), Math.cos(a) * u.facing), BARREL_W, u.firedAt, shot.ss, u.unit.vehicle);
  }

  /** A Special Shot's cut-in: the shooter's portrait (drawn once, into the reused canvas) and the SS name. */
  private cutInFor(msg: MatchShotMessage): CutIn | null {
    const u = this.byId.get(msg.unitId);
    if (!u) return null;
    if (!this.portrait) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = PORTRAIT_PX;
      this.portrait = { canvas, g: canvas.getContext('2d') };
    }
    const { canvas, g } = this.portrait;
    if (g) {
      g.clearRect(0, 0, PORTRAIT_PX, PORTRAIT_PX);
      art.drawPortrait(g, u.unit.look, PORTRAIT_PX, 'focus');
    }
    const launch = msg.events.find((e) => e.type === 'projectile');
    const weapon = launch?.type === 'projectile' ? launch.weapon : VEHICLES[u.unit.vehicle].shots.ss;
    // The banner comes in from behind the shooter, sweeping the way it fires.
    return new CutIn(canvas, WEAPONS[weapon].name, u.unit.team, u.facing === 1 ? 'left' : 'right');
  }

  /** The planned impact for an explosion or strike event (matched by t, x and y). */
  private impactFor(e: Extract<ShotEvent, { type: 'explosion' | 'strike' }>): Impact {
    const y = e.type === 'explosion' ? e.y : e.fromY;
    const planned = this.shot?.impacts.find((i) => i.t === e.t && i.x === e.x && i.y === y);
    return planned ?? findImpacts([e])[0]!;
  }

  /** A direct hit's reaction: dizzy, squashed and knocked away from the impact (visual only). */
  private directHit(u: UnitView, t: number): void {
    const imp = this.shot?.impacts.find((i) => i.t === t && i.direct);
    const away = imp ? Math.sign(u.x - imp.x) : 0;
    u.knockDir = away > 0 ? 1 : away < 0 ? -1 : u.facing === 1 ? -1 : 1;
    u.hitAt = this.fxNow;
    u.dizzyUntil = this.fxNow + DIZZY_MS;
  }

  /** Every unit inside the blast flashes white for a couple of frames (unless motion is off). */
  private blastTint(x: number, y: number, r: number): void {
    if (MOTION[this.motion].flash <= 0) return;
    for (const u of this.units) {
      if (u.alive && Math.hypot(u.x - x, u.y - UNIT_HEIGHT / 2 - y) < r) u.tintFrames = BLAST_TINT_FRAMES;
    }
  }

  /**
   * A live event's sound. An explosion is its family's boom (Popcorn Storm's sub-shells each at
   * their own pitch), a strike crackles like a chili, and a shot's first SS impact also stings.
   */
  private sound(e: ShotEvent, impact: Impact | null, shot: ShotRun | null): void {
    const sound = this.ctx.sound;
    if (!sound) return;
    switch (e.type) {
      case 'explosion': {
        const { vehicle, weapon, index } = impact!;
        if (weapon === 'popcorn-storm') sound.play(BOOM_FOR[vehicle], e.radius / BOOM_RADIUS, stormPitch(index));
        else sound.play(BOOM_FOR[vehicle], e.radius / BOOM_RADIUS);
        break;
      }
      case 'strike':
        sound.play('boom-chili');
        break;
      case 'damage':
        sound.play('hit');
        break;
      case 'death':
        sound.play('squish');
        break;
      case 'bounce':
      case 'heal':
      case 'teleport':
        sound.play(e.type);
        break;
    }
    if (impact?.slot === 'ss' && shot && !shot.stung) {
      shot.stung = true;
      sound.play('ss-sting');
    }
  }

  private kill(u: UnitView, voidFall: boolean): void {
    u.alive = false;
    u.deathAt = this.fxNow;
    u.hurtUntil = this.fxNow + DEATH_FADE_MS;
    const falling = u.moveDur > 0 && u.toY > this.map.height;
    if (voidFall && !falling) this.moveTo(u, u.x, this.map.height + 320, VOID_FALL_MS, true);
  }

  /** Tweens the unit to (x, y) over `dur` world ms. */
  private moveTo(u: UnitView, x: number, y: number, dur: number, easeIn: boolean): void {
    u.fromX = u.x;
    u.fromY = u.y;
    u.toX = x;
    u.toY = y;
    u.moveStart = this.fxNow;
    u.moveDur = dur;
    u.easeIn = easeIn;
  }

  // ---- my turn: input feedback, camera control ---------------------------------------------------

  private mine(): UnitView | undefined {
    return this.meId ? this.byId.get(this.meId) : undefined;
  }

  /** My turn's number while I may act: it has started (server clock), no shot plays, I'm alive. */
  private myTurn(): number | null {
    const t = this.mirror.turn;
    const u = this.mine();
    if (!t || !u || !u.alive || t.unitId !== this.meId || this.shot || this.mirror.result) return null;
    return this.clock.now() >= t.startsAt ? t.turnNumber : null;
  }

  private myAim(): AimState | null {
    const u = this.mine();
    if (!u) return null;
    const v = VEHICLES[u.unit.vehicle];
    return { angle: u.angleTarget, facing: u.facing, min: v.angleMin, max: v.angleMax };
  }

  /** Starts the walk prediction when my turn begins and drops it (and any drag) when it ends. */
  private syncTurn(): void {
    const t = this.myTurn();
    if (t === this.activeTurn) return;
    // The turn I could act in is over: a drag still held must not carry on (or into my next turn).
    if (this.activeTurn !== null) this.drag.cancelCurrent();
    this.activeTurn = t;
    if (t === null) this.readout = null;
    const unit = this.meId ? this.mirror.unit(this.meId) : undefined;
    if (t !== null && unit) this.predictor.begin(unit, this.mirror.moveLeft);
    else this.predictor.end();
  }

  /**
   * Focus lost or the tab hidden: any drag (a touch pull or bar drag too, not just the mouse's)
   * ends without firing. The controller still holding the pointer finds it gone, as after the
   * turn ending above.
   */
  private dropDrag(): void {
    this.drag.cancelCurrent();
    // At once: a hidden tab gets no frames to notice the charge has gone.
    this.stopWhine();
  }

  /**
   * The charge whine plays while I charge: Space or FIRE held, or a pull or bar drag holding a
   * power. Checked every frame, so firing, cancelling and the turn passing all stop it.
   */
  private syncWhine(): void {
    if (this.controls.charging && this.controls.myTurn()) this.whineStop ??= this.ctx.sound?.startLoop('charge') ?? null;
    else this.stopWhine();
  }

  private stopWhine(): void {
    this.whineStop?.();
    this.whineStop = null;
  }

  /**
   * My unit follows the prediction; once a walk has stopped it eases onto the server's word.
   * `now` is the predictor's clock (perfNow).
   */
  private updatePrediction(now: number, dt: number): void {
    const p = this.predictor;
    const u = this.mine();
    if (!p.unit || !u) return;
    p.step(dt);
    const server = this.mirror.unit(u.unit.id);
    if (server && p.shouldSettle(now)) {
      const off = Math.hypot(server.x - p.unit.x, server.y - p.unit.y);
      p.syncTo({ x: server.x, y: server.y, moveLeft: this.mirror.moveLeft });
      if (off > SNAP_UNITS) u.moveDur = 0;
      else if (off > 0) this.moveTo(u, server.x, server.y, WALK_LERP_MS, false);
    }
    u.facing = p.unit.facing;
    if (p.walking || u.moveDur === 0) {
      u.moveDur = 0;
      u.x = p.unit.x;
      u.y = p.unit.y;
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
      body: worldToScreen(cam, w, hgt, { x: u.x, y: u.y + UNIT_FOCUS_DY }),
    };
  }

  /**
   * E2E only: my unit's body and barrel pivot on screen (`"x,y"`, CSS px, rounded) on the canvas's
   * `data-aim-body` and `data-aim-pivot`, on my turn; removed otherwise. The readout chip's rect
   * (`"x,y,w,h"`) goes on `data-readout-chip` as it is drawn, and is removed here once none shows.
   */
  private exposeAim(): void {
    const s = this.aimScreen(this.renderCam);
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
      const v = VEHICLES[u.unit.vehicle];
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

  /** `now` is real (perfNow) time; the tweens run on the world clock. */
  private updateUnits(now: number, dt: number): void {
    this.updatePrediction(now, dt);
    const k = 1 - Math.exp(-14 * dt);
    for (const u of this.units) {
      if (u.moveDur > 0) {
        const p = clamp01((this.fxNow - u.moveStart) / u.moveDur);
        const e = u.easeIn ? p * p : p;
        u.x = u.fromX + (u.toX - u.fromX) * e;
        u.y = u.fromY + (u.toY - u.fromY) * e;
        if (p >= 1) u.moveDur = 0;
      }
      u.angle += (u.angleTarget - u.angle) * k;
    }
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
        this.target.y = shooter.y + UNIT_FOCUS_DY;
        has = true;
      }
    } else {
      const cur = this.mirror.current();
      const u = cur ? this.byId.get(cur.id) : undefined;
      if (u && u.alive) {
        this.target.x = u.x;
        this.target.y = u.y + UNIT_FOCUS_DY;
        has = true;
      }
    }
    let cam = has ? follow(this.cam, this.target, dt, stiffness) : this.cam;
    const zoom = cam.zoom + (this.zoomGoal() - cam.zoom) * (1 - Math.exp(-3 * dt));
    cam = clampCamera({ x: cam.x, y: cam.y, zoom }, this.viewW, this.viewH, this.map.width, this.map.height);
    this.cam = cam;
    this.updateLook(dt);
  }

  /**
   * The render-only look of the shot: once fired it eases out to ×0.9; once something has landed
   * and nothing flies, the camera holds on it pushing in to ×1.08 (×1.16 once a Special Shot has
   * landed, for the rest of the shot); in the slow-motion window it eases ×1.04 and warms the world.
   * All ease back once the shot ends (fastForward drops them at once). The motion setting's
   * `pushIn` switches the zoom-out and the push-in.
   */
  private updateLook(dt: number): void {
    const look = MOTION[this.motion];
    const shot = this.shot;
    let push = 1;
    let warm = 0;
    if (shot && look.pushIn && shot.landed && !this.shotFrame?.projectiles.length) {
      push = shot.ssLanded ? PUSH_IN_SS : PUSH_IN;
    } else if (shot?.slow && look.slowLook && this.shotMs >= shot.slow.from && this.shotMs < shot.slow.to) {
      push = SLOW_ZOOM;
      warm = 1;
    } else if (shot?.released && look.pushIn) {
      push = FIRE_ZOOM;
    }
    this.push += (push - this.push) * (1 - Math.exp(-(push === FIRE_ZOOM ? FIRE_ZOOM_RATE : 5) * dt));
    this.warm += (warm - this.warm) * (1 - Math.exp(-8 * dt));
  }

  /** Clears to the device-pixel transform, rolled about the view's centre by `rollDeg`. */
  private screenTransform(g: CanvasRenderingContext2D, rollDeg: number): void {
    const dpr = this.dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!rollDeg) return;
    g.translate(this.viewW / 2, this.viewH / 2);
    g.rotate((rollDeg * Math.PI) / 180);
    g.translate(-this.viewW / 2, -this.viewH / 2);
  }

  /**
   * The camera this frame renders with: the follow camera times the push-in, offset by the trauma
   * shake (real time, in screen px, scaled by the motion setting; less on phones) and the firing
   * kick. The shake's roll is kept in `shakeOut.rot`.
   */
  private updateRenderCam(now: number): void {
    const look = MOTION[this.motion];
    const so = this.shakeOut;
    this.fx.trauma.offset(now / 1000, look.shake * (isPhoneView(this.viewW, this.viewH) ? PHONE_SHAKE : 1), look.roll, so);
    this.fx.addKick(so);
    const rc = this.renderCam;
    const z = this.cam.zoom * this.push;
    rc.zoom = z;
    rc.x = this.cam.x + so.x / z;
    rc.y = this.cam.y + so.y / z;
  }

  /**
   * Draws a frame with the render camera (`updateRenderCam`): `now` is real (perfNow) time; the
   * world (units, effects) is drawn at `fxNow`.
   */
  private draw(now: number): void {
    const g = this.g;
    if (!g) return;
    const w = this.viewW;
    const hgt = this.viewH;
    const dpr = this.dpr;
    const t = now / 1000;
    const wt = this.fxNow / 1000;
    const so = this.shakeOut;
    const rc = this.renderCam;
    const z = rc.zoom;

    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bg = this.bgCam;
    bg.x = rc.x - w / 2 / z;
    bg.y = rc.y - hgt / 2 / z;
    bg.zoom = z;
    art.drawBackground(g, this.map.theme, bg, w, hgt, t);
    // The roll turns the terrain and the world; the far background stays put.
    this.screenTransform(g, so.rot);
    this.terrain.draw(g, rc, w, hgt);

    // World space.
    g.transform(z, 0, 0, z, w / 2 - rc.x * z, hgt / 2 - rc.y * z);
    const view = this.view;
    const left = (view.left = bg.x);
    const top = (view.top = bg.y);
    const right = (view.right = left + w / z);
    const bottom = (view.bottom = top + hgt / z);

    this.fx.drawUnderlay(g, view);

    const pose = this.pose;
    const react = this.react;
    const squash = this.squash;
    const crouch = this.crouch;
    const wnow = this.fxNow;
    const me = this.mine();
    const charging = this.controls.charging;
    const charge = charging ? clamp01(this.controls.power / 100) : 0;
    // A Special Shot's cut-in builds the shooter's charge, on every screen.
    const shot = this.shot;
    const intro = shot?.cutIn ? introCharge(now - shot.start) : 0;
    for (const u of this.units) {
      const tint = u.tintFrames > 0 ? BLAST_TINT : 0;
      if (u.tintFrames > 0) u.tintFrames--;
      const alpha = this.unitAlpha(u, wnow);
      if (alpha <= 0) continue;
      if (u.x + UNIT_CULL_X < left || u.x - UNIT_CULL_X > right || u.y + 10 < top || u.y + UNIT_VISUAL_TOP * 1.2 > bottom) continue;
      hitReaction(wnow - u.hitAt, react);
      const fired = wnow - u.firedAt;
      hullSquashAt(fired, squash);
      // Charging is mine alone (the others see only the release), but an SS intro is for all.
      const build = intro > 0 && u.unit.id === this.shooterId;
      const focus = (charging && u === me) || build;
      pose.x = u.x + react.knock * u.knockDir - slideAt(fired) * u.facing;
      pose.y = u.y;
      pose.facing = u.facing;
      pose.angle = u.angle;
      pose.recoil = recoilAt(fired);
      pose.t = wt + u.seed;
      pose.blink = isBlinking(wt, u.seed);
      pose.expression = wnow < u.dizzyUntil ? 'dizzy' : wnow < u.hurtUntil ? 'hurt'
        : fired >= 0 && fired < SHOUT_MS ? 'shout' : focus ? 'focus' : 'idle';
      // My charge eases out once released (or cancelled); the intro's build is shown as it is.
      const held = u.ease.update(charging && u === me ? charge : 0, now);
      const c = build ? Math.max(intro, held) : held;
      chargeCrouch(c, crouch);
      pose.squashX = react.squashX * squash[0] * crouch[0];
      pose.squashY = react.squashY * squash[1] * crouch[1];
      pose.charge = c;
      pose.sweat = c > SWEAT_FROM;
      if (u.glint.update(c)) {
        const tip = barrelTip(u, u.angle);
        this.fx.glint(tip.x, tip.y);
      }
      pose.tint = tint;
      g.globalAlpha = alpha;
      art.drawUnit(g, u.unit.vehicle, u.unit.look, pose);
    }
    g.globalAlpha = 1;

    this.trails.draw(g, wnow);
    const f = this.shotFrame;
    if (f && shot) {
      const st = this.shotMs / 1000;
      const sl = this.shotLook;
      sl.ss = shot.ss;
      sl.scale = shot.ss ? SS_SHOT_SCALE : SHOT_SCALE;
      sl.outlineBoost = isPhoneView(w, hgt) ? PHONE_OUTLINE_BOOST : 0;
      for (const p of f.projectiles) {
        if (p.x < left - 40 || p.x > right + 40 || p.y < top - 40 || p.y > bottom + 40) continue;
        art.drawProjectile(g, p.weapon, p.x, p.y, p.vx, p.vy, st, sl, p.child);
      }
    }
    this.fx.drawWorld(g, view, this.lastFrameMs <= ADDITIVE_MAX_MS);

    // Screen space: the slow-motion warmth, the sky dim, name plates, numbers, lettering, flash, markers.
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.warm > 0.001) {
      g.globalAlpha = WARM_ALPHA * this.warm;
      g.fillStyle = WARM_TINT;
      g.fillRect(0, 0, w, hgt);
      g.globalAlpha = 1;
    }
    this.fx.drawSkyDim(g, w, hgt);
    this.drawAim(g, rc);
    // The comic word keeps off the HUD and the name plates (drawPlates adds each plate).
    this.fx.clearScreenBoxes();
    for (const b of this.hudBoxes) this.fx.keepOff(b.x0, b.y0, b.x1, b.y1);
    this.drawPlates(g, wnow, rc);
    this.fx.drawScreen(g, w, hgt, rc, wnow);
    if (f) this.drawOffscreenShots(g, f, rc);
    // Last, over everything: the readout never shows while a shot plays.
    if (shot?.cutIn) this.drawCutIn(g, shot, shot.cutIn, now, rc);
  }

  /** The SS cut-in, aged on real time since the shot start; dropped once it has played. */
  private drawCutIn(g: CanvasRenderingContext2D, shot: ShotRun, cut: CutIn, now: number, cam: Camera): void {
    const age = now - shot.start;
    if (age >= CUT_IN_MS) {
      shot.cutIn = null;
      this.fadeHud(false);
      return;
    }
    this.fadeHud(true);
    const u = this.shooterId ? this.byId.get(this.shooterId) : undefined;
    const w = this.viewW;
    const hgt = this.viewH;
    const spot = this.spot;
    if (u) {
      // The shooter's body on screen (around the middle of the drawn unit).
      spot.x = (u.x - cam.x) * cam.zoom + w / 2;
      spot.y = (u.y + UNIT_VISUAL_TOP / 2 - cam.y) * cam.zoom + hgt / 2;
      spot.r = -UNIT_VISUAL_TOP * 0.75 * cam.zoom;
    }
    cut.draw(g, w, hgt, age, MOTION[this.motion], isPhoneView(w, hgt), u ? spot : null);
  }

  /** Steps the HUD's top corners back while a cut-in draws (the class is only touched on a change). */
  private fadeHud(on: boolean): void {
    if (on === this.hudFaded) return;
    this.hudFaded = on;
    this.hud.el.classList.toggle('cut-in', on);
  }

  private unitAlpha(u: UnitView, now: number): number {
    if (u.alive) return 1;
    return 1 - clamp01((now - u.deathAt) / DEATH_FADE_MS);
  }

  private drawPlates(g: CanvasRenderingContext2D, now: number, cam: Camera): void {
    const w = this.viewW;
    const hgt = this.viewH;
    const current = this.shot ? null : this.mirror.turn?.unitId;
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
      const c = u.unit;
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
      this.fx.plate(x0, cy - 12, x0 + pw, cy + 14);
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
      // The unit whose turn it is: a bobbing arrow.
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
    const mine = this.meId ? m.unit(this.meId) : undefined;
    const started = !!turn && turn.startsAt <= serverNow;
    const myTurn = started && turn!.unitId === this.meId && !this.shot;
    const vehicle = mine ? VEHICLES[mine.vehicle] : null;
    // While a shot plays: the turn it was fired in, its timer frozen.
    const shown = this.shotTurn?.turn ?? turn;
    const state: HudState = {
      wind: shown?.wind ?? { angleDeg: 0, strength: 0 },
      secondsLeft: this.shotTurn ? this.shotTurn.secondsLeft : turn ? secondsLeft(turn, serverNow) : 0,
      angle: mine ? (this.byId.get(mine.id)?.angleTarget ?? mine.angle) : 0,
      power: this.controls.power,
      lastPower: this.lastPower,
      moveLeft: myTurn ? (this.predictor.unit ? this.predictor.moveLeft : m.moveLeft) : MOVE_GAUGE,
      ss: mine?.ss ?? 0,
      slot: myTurn ? m.selectedSlot : 's1',
      items: mine?.items ?? [],
      itemUsed: myTurn ? m.itemUsed : null,
      myTurn,
      suddenDeath: shown?.suddenDeath ?? false,
      order: m.order().map((c) => ({ unitId: c.id, nickname: c.nickname, team: c.team, delay: c.delay })),
      minimap: this.units.map((u) => ({ x: u.x, team: u.unit.team, alive: u.alive })),
      shotNames: vehicle ? slotNames(vehicle.shots) : undefined,
      charging: this.controls.charging,
      freeLook: this.freeLook || this.userZoom !== null,
    };
    this.hud.update(state);

    // Announce each turn once it starts (after the previous shot has played out).
    if (turn && started && !this.shot && turn.turnNumber !== this.announced) {
      this.announced = turn.turnNumber;
      this.freeLook = false; // a new turn: the camera goes to its unit
      const unit = m.unit(turn.unitId);
      if (turn.unitId === this.meId) {
        this.hud.callout('Your turn!', 'mine');
        this.ctx.sound?.play('turn');
      } else if (unit) {
        this.hud.callout(`${unit.nickname}'s turn`, 'turn');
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
    this.measureHud();
  }

  /** Where the HUD sits over the canvas, for the comic word to keep off (reads the layout: not per frame). */
  private measureHud(): void {
    const c = this.canvas.getBoundingClientRect();
    this.hudBoxes = this.hud.keepOffBoxes(c.left, c.top, this.viewW, this.viewH);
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
