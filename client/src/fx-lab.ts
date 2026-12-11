/**
 * The FX lab (client/fx-lab.html, dev only): real shots played through the real BattleScene against
 * a local Match on the flat e2e map, so the combat effects can be looked at closely. The page
 * plays the server: it answers the scene's socket and broadcasts selections, shots and turns to the
 * scene as the game server would (the battle-scene tests' match harness, in the browser). Nothing
 * of the scene is copied.
 *
 * Time is the lab's own: a clock running at the chosen speed (0.25×, 0.5×, 1×), or held and
 * stepped by hand (captures). It is the scene's injected `now` and `perfNow`, and it stamps the
 * scene's animation frames, so everything (hit-stops and the cut-in too) plays at that speed.
 *
 * Query: `?vehicle=crate-tank&slot=ss&speed=0.25&auto=1` fires on load; with `&charge=1` the auto shot
 * is a 1 s charge and a release. `?stress=1` plays the Stress sequence once on load instead (`auto` is
 * then ignored). `window.fxLab` is the scripts' handle (e2e/fx-capture.ts, e2e/fx-perf.ts).
 */
import './styles.css';
import {
  E2E_MAP, GAME_NAME, Match, SS_MAX, VEHICLE_IDS, VEHICLES, WEAPONS, settleUnit, simulateShot,
  type AckResult, type Look, type UnitState, type MatchConfig, type MatchShotMessage, type ShotSlot, type TurnInfo,
  type VehicleId,
} from '@game/shared';
import { SoundBoard } from './audio/sfx';
import { powerAt } from './battle/charge';
import type { BattleControls } from './battle/controls';
import { findImpacts, planBends } from './battle/impact-plan';
import { loadMotion, type MotionLevel } from './battle/motion';
import { BattleScene } from './battle/scene';
import { TimeWarp } from './battle/time-warp';
import { h } from './dom';
import { buildSheets } from './fx-lab-sheets';
import type { GameSocket } from './net';
import type { AppContext, Router } from './router';

document.title = `${GAME_NAME} FX lab`;

/** Frames are at most this long when time is stepped by hand. */
const FRAME_MS = 1000 / 60;
/** Lab time for the camera to settle on the shooter before an auto shot. */
const SETTLE_MS = 1500;
/** "Charge 1 s". */
const CHARGE_HOLD_MS = 1000;
/** Between the held charge and the auto release. */
const RELEASE_BEAT_MS = 300;
const SPEEDS = [0.25, 0.5, 1] as const;
const MOTIONS: readonly MotionLevel[] = ['full', 'reduced', 'off'];
const SLOTS: readonly ShotSlot[] = ['s1', 's2', 'ss'];

const SEED = 7;
const ME = 'unit-0';
const TARGET = 'target';
const SHOOTER_X = 900;
const TARGET_DISTANCE = 600;
/** Stress shooters stand in a row behind the first. */
const ROW_GAP = 120;
/** The stress stage's target outlasts three Special Shots. */
const STRESS_TARGET_HP = 10_000;
/** Popcorn Storm, Seed Rain, Giant Pea: the many-impact Special Shots, back to back. */
const STRESS: readonly VehicleId[] = ['popcorn-mortar', 'salad-slinger', 'pod-launcher'];
const LOOKS: readonly Look[] = [{ character: 'tomato' }, { character: 'corn' }, { character: 'mushroom' }];
const TARGET_LOOK: Look = { character: 'avocado' };
const NO_MODS = { double: false, teleport: false, powerSpice: false };

/**
 * A shot as the scene got it: its start (lab ms), its length, and when its launch and first impact
 * show (lab ms after the start: the presentation clock's hit-stops and slow-motion included).
 */
export interface ShotInfo { start: number; durationMs: number; launchMs: number; firstImpactMs: number | null; power: number; weapon: string }

// ---- the lab clock ------------------------------------------------------------------------------

class LabClock {
  speed = 1;
  held = false;
  private base = 0;
  private anchor = performance.now();
  private readonly pending = new Map<number, FrameRequestCallback>();
  private nextId = 1;

  readonly now = (): number => (this.held ? this.base : this.base + (performance.now() - this.anchor) * this.speed);

  setSpeed(speed: number): void {
    this.rebase();
    this.speed = speed;
  }

  /** Stops time: frames are drawn only by `step`. */
  hold(): void {
    this.rebase();
    this.held = true;
  }

  run(): void {
    this.anchor = performance.now();
    this.held = false;
  }

  /** Holds, then moves time on by `ms` in frames of at most 1/60 s (at least one frame, even for 0). */
  step(ms: number): void {
    if (!this.held) this.hold();
    const n = Math.max(1, Math.ceil(ms / FRAME_MS - 1e-9));
    for (let i = 0; i < n; i++) {
      this.base += Math.max(0, ms) / n;
      this.deliver();
    }
  }

  /** The page's animation frames run on this clock: stamped with lab time, and only from `step` while held. */
  install(win: Window): void {
    const raf = win.requestAnimationFrame.bind(win);
    win.requestAnimationFrame = (cb) => {
      const id = this.nextId++;
      this.pending.set(id, cb);
      return id;
    };
    win.cancelAnimationFrame = (id) => {
      this.pending.delete(id);
    };
    const pump = (): void => {
      raf(pump);
      if (!this.held) this.deliver();
    };
    raf(pump);
  }

  private rebase(): void {
    this.base = this.now();
    this.anchor = performance.now();
  }

  private deliver(): void {
    const t = this.now();
    const due = [...this.pending.values()];
    this.pending.clear();
    for (const cb of due) cb(t);
  }
}

const clock = new LabClock();
clock.install(window);
const wallStart = Date.now();
/** The lab's wall clock: the match's and the scene's server time. */
const wallNow = (): number => wallStart + clock.now();

/** Lab-time timers, run on the lab's frames (so a held clock runs them as it is stepped). */
const timers: { at: number; fn: () => void }[] = [];
const at = (t: number, fn: () => void): void => {
  timers.push({ at: t, fn });
};
const until = (t: number): Promise<void> => new Promise((done) => at(t, done));
const labFrame = (t: number): void => {
  requestAnimationFrame(labFrame);
  for (let i = 0; i < timers.length;) {
    const timer = timers[i]!;
    if (t < timer.at) i++;
    else {
      timers.splice(i, 1);
      timer.fn();
    }
  }
  updatePanel();
};
requestAnimationFrame(labFrame);

// ---- the stage: a local match and the scene that shows it --------------------------------------

interface Stage {
  vehicles: readonly VehicleId[];
  match: Match;
  scene: BattleScene;
  over: boolean;
}

const params = new URLSearchParams(location.search);
const app = document.getElementById('app')!;
const sound = new SoundBoard();
sound.installUnlock(window);
let stage: Stage | null = null;
let lastShot: ShotInfo | null = null;
/** Lab time until which the last shot plays (fire buttons wait for it). */
let playingUntil = -Infinity;
let busy = false;
let shotWaiters: ((s: ShotInfo) => void)[] = [];

/** A fresh match: the shooters on team A in a row from SHOOTER_X, the target TARGET_DISTANCE ahead on flat ground, my turn. */
function makeStage(vehicles: readonly VehicleId[]): Stage {
  stage?.scene.dispose();
  const now = wallNow();
  const config: MatchConfig = {
    mapId: E2E_MAP.id, seed: SEED, mode: 'teamDeathmatch',
    players: [
      ...vehicles.map((vehicle, i) => ({
        playerId: `unit-${i}`, nickname: VEHICLES[vehicle].name, team: 'A' as const, vehicle, look: LOOKS[i % LOOKS.length]!, items: [],
      })),
      { playerId: TARGET, nickname: 'Target', team: 'B', vehicle: 'crate-tank', look: TARGET_LOOK, items: [] },
    ],
  };
  const match = new Match(config, now);
  // The lab places the units itself (the battle-scene tests reach in the same way).
  const units: UnitState[] = match['units'];
  units.forEach((unit, i) => {
    const target = unit.id === TARGET;
    unit.x = target ? SHOOTER_X + TARGET_DISTANCE : SHOOTER_X - i * ROW_GAP;
    unit.facing = target ? -1 : 1;
    if (target && vehicles.length > 1) unit.hp = unit.maxHp = STRESS_TARGET_HP;
    settleUnit(unit, match.terrain);
  });
  skipTo(match, ME);
  const socket = new LabSocket((event, payload) => serve(event, payload));
  const ctx: AppContext = {
    socket: socket.asSocket(), me: { id: ME, nickname: config.players[0]!.nickname, look: LOOKS[0]! }, account: null,
    router: {} as Router, room: null, lobby: null, match: null, sound,
  };
  const scene = new BattleScene(app, ctx, match.snapshot(), now, { now: wallNow, perfNow: clock.now });
  stage = { vehicles, match, scene, over: false };
  playingUntil = -Infinity;
  return stage;
}

/** The stage for these shooters: the current one while it fits and the match goes on, else a fresh one. */
function stageFor(vehicles: readonly VehicleId[]): { stage: Stage; fresh: boolean } {
  const s = stage;
  if (s && !s.over && s.vehicles.join() === vehicles.join()) return { stage: s, fresh: false };
  return { stage: makeStage(vehicles), fresh: true };
}

/** Lets the turns run out until it is `unitId`'s; returns the turn reached if it moved on. */
function skipTo(match: Match, unitId: string): TurnInfo | null {
  let turn = match.snapshot().turn;
  let moved = false;
  for (let i = 0; i < 20 && turn && turn.unitId !== unitId; i++) {
    turn = match.timeout(turn.startsAt)?.next ?? null;
    moved = true;
  }
  return moved ? turn : null;
}

/** The whole power (0–100) whose first impact lands nearest the target, flown on copies of the match. */
function aimPower(match: Match, unitId: string, slot: ShotSlot): { power: number; miss: number } {
  const snap = match.snapshot();
  const turn = snap.turn;
  const shooter = snap.units.find((c) => c.id === unitId);
  const target = snap.units.find((c) => c.id === TARGET);
  let best = { power: 50, miss: Infinity };
  if (!turn || !shooter || !target) return best;
  for (let power = 0; power <= 100; power++) {
    const out = simulateShot(
      { terrain: match.terrain.clone(), units: structuredClone(snap.units), wind: turn.wind, suddenDeath: turn.suddenDeath },
      { shooterId: unitId, slot, angle: shooter.angle, power, mods: NO_MODS },
    );
    const hit = findImpacts(out.events)[0];
    const miss = hit ? Math.abs(hit.x - target.x) : Infinity;
    if (miss < best.miss) best = { power, miss };
  }
  return best;
}

// ---- the server side ----------------------------------------------------------------------------

/** Just enough of a Socket.IO socket: emits go to `handle`, acks come back a microtask later. */
class LabSocket {
  constructor(private readonly handle: (event: string, payload: unknown) => AckResult) {}
  on(): this {
    return this;
  }
  off(): this {
    return this;
  }
  timeout(): this {
    return this;
  }
  emit(event: string, payload: unknown, ack?: (err: Error | null, res?: AckResult) => void): this {
    const res = this.handle(event, payload);
    queueMicrotask(() => ack?.(null, res));
    return this;
  }
  asSocket(): GameSocket {
    return this as unknown as GameSocket;
  }
}

/** Server pushes reach the scene a microtask later, as over a network. */
function broadcast(fn: (scene: BattleScene) => void): void {
  const s = stage;
  if (s) queueMicrotask(() => s.scene === stage?.scene && fn(s.scene));
}

/** The scene's intents, answered as the game server would. */
function serve(event: string, payload: unknown): AckResult {
  const s = stage;
  if (!s) return { ok: false, error: 'bad-request' };
  switch (event) {
    case 'match.selectShot':
      return select(s, ME, (payload as { slot: ShotSlot }).slot);
    case 'match.angle': {
      const r = s.match.setAngle(ME, (payload as { deg: number }).deg, wallNow());
      if (r.ok) broadcast((scene) => scene.onAngle({ unitId: ME, deg: r.value }));
      return r;
    }
    case 'match.fire':
      return fire(s, ME, (payload as { power: number }).power, ME);
    case 'room.leave':
      // The HUD's ✕: a fresh stage.
      queueMicrotask(() => makeStage(s.vehicles));
      return { ok: true };
    default:
      return { ok: false, error: 'bad-request' };
  }
}

/** Picks the slot; the lab always has the Special Shot gauge full. */
function select(s: Stage, unitId: string, slot: ShotSlot): AckResult {
  if (slot === 'ss') {
    const units: UnitState[] = s.match['units'];
    const unit = units.find((c) => c.id === unitId);
    if (unit) unit.ss = SS_MAX;
  }
  const r = s.match.selectShot(unitId, slot, wallNow());
  if (r.ok) broadcast((scene) => scene.onSelectShot({ unitId, slot }));
  return r;
}

/** Fires `unitId`'s selected slot, broadcasts the shot, then runs the turns on to `nextId`'s. */
function fire(s: Stage, unitId: string, power: number, nextId: string): AckResult {
  const now = wallNow();
  const before = s.match.snapshot();
  const r = s.match.fire(unitId, power, now);
  if (!r.ok) return r;
  const end = r.value;
  const msg: MatchShotMessage = {
    unitId, slot: before.selectedSlot, angle: before.units.find((c) => c.id === unitId)!.angle, power,
    events: end.events, durationMs: end.durationMs, next: end.next, serverNow: now,
  };
  const impacts = findImpacts(end.events);
  const launch = end.events.find((e) => e.type === 'projectile');
  const shown = shownAt(before.units, unitId, impacts, end.durationMs);
  broadcast((scene) => {
    scene.onShot(msg);
    const info: ShotInfo = {
      start: clock.now(), durationMs: end.durationMs, launchMs: shown(launch?.t ?? 0),
      firstImpactMs: impacts[0] ? shown(impacts[0].t) : null, power,
      weapon: launch?.type === 'projectile' ? WEAPONS[launch.weapon].name : '',
    };
    lastShot = info;
    playingUntil = info.start + info.durationMs;
    for (const w of shotWaiters.splice(0)) w(info);
  });
  if (end.result) {
    s.over = true;
    const result = end.result;
    broadcast((scene) => scene.onEnd(result));
  } else {
    const turn = skipTo(s.match, nextId);
    if (turn) broadcast((scene) => scene.onTurn({ ...turn, serverNow: now }));
    if (s.match.snapshot().turn?.unitId !== nextId) s.over = true;
  }
  return { ok: true };
}

/**
 * When (real ms after the shot starts) the scene shows presentation time `t`: the shot's own time
 * bends, planned by the scene's planner from the same inputs (the events, the enemies at shot start).
 */
function shownAt(units: readonly UnitState[], unitId: string, impacts: ReturnType<typeof findImpacts>, durationMs: number) {
  const team = units.find((c) => c.id === unitId)?.team;
  const warp = new TimeWarp(planBends(impacts, units.filter((c) => c.alive && c.team !== team)), durationMs);
  // The first whole ms at which presentation has reached `t` (it never runs backwards).
  return (t: number): number => {
    let lo = 0;
    let hi = Math.ceil(durationMs);
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (warp.at(mid) >= t) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };
}

const nextShot = (): Promise<ShotInfo> => new Promise((done) => shotWaiters.push(done));
const controls = (s: Stage): BattleControls => s.scene['controls'];

// ---- what the panel and the capture script do -----------------------------------------------------

let vehicle: VehicleId = VEHICLE_IDS.includes(params.get('vehicle') as VehicleId) ? params.get('vehicle') as VehicleId : 'crate-tank';
let status = '';
/** `?stress=1`: the Stress sequence plays once on load. */
const stressOnLoad = params.get('stress') === '1';
/** Turns true when the `?stress=1` sequence has played out. */
let stressDone = false;

/** A settled stage for these shooters: a fresh one gets SETTLE_MS for the camera to find the shooter. */
async function ready(vehicles: readonly VehicleId[]): Promise<Stage> {
  const { stage: s, fresh } = stageFor(vehicles);
  if (fresh) await until(clock.now() + SETTLE_MS);
  return s;
}

/** Fires my vehicle's `slot` at the target (the power that lands nearest). */
async function fireSlot(slot: ShotSlot): Promise<ShotInfo> {
  const s = await ready([vehicle]);
  return fireAt(s, ME, slot, ME);
}

/** Fires `unitId`'s `slot` at the target (the power that lands nearest), then runs the turns on to `nextId`'s. */
function fireAt(s: Stage, unitId: string, slot: ShotSlot, nextId: string): Promise<ShotInfo> {
  const aim = aimPower(s.match, unitId, slot);
  const shot = nextShot();
  select(s, unitId, slot);
  const weapon = WEAPONS[VEHICLES[s.match.snapshot().units.find((c) => c.id === unitId)!.vehicle].shots[slot]].name;
  status = `${weapon}: power ${aim.power}, lands ${Number.isFinite(aim.miss) ? `${Math.round(aim.miss)} units` : 'nowhere'} from the target`;
  const r = fire(s, unitId, aim.power, nextId);
  if (!r.ok) status = `${weapon}: ${r.error}`;
  return shot;
}

/** "Charge 1 s": my unit charges as with the Space bar, and the power is held where 1 s took it. */
async function charge(): Promise<void> {
  const s = await ready([vehicle]);
  const c = controls(s);
  c.chargeStart();
  const t = clock.now() + CHARGE_HOLD_MS;
  at(t, () => {
    if (c.charging) c.powerHold(powerAt(CHARGE_HOLD_MS));
  });
}

/** "Release": my unit fires the selected slot through its controls, at the power that reaches the target. */
async function release(): Promise<ShotInfo> {
  const s = await ready([vehicle]);
  const slot = s.match.snapshot().selectedSlot;
  const aim = aimPower(s.match, ME, slot);
  const shot = nextShot();
  controls(s).fireAt(aim.power);
  status = `Released ${WEAPONS[VEHICLES[vehicle].shots[slot]].name} at power ${aim.power}`;
  return shot;
}

/**
 * Popcorn Storm, Seed Rain and Giant Pea, each sent when the one before has played out. Each is
 * aimed then, between playbacks (it needs the craters and wind the one before left): the aiming's
 * long frame never falls inside a shot (e2e/fx-perf.ts times the shots' frames).
 */
async function stress(): Promise<void> {
  const s = await ready(STRESS);
  for (let i = 0; i < STRESS.length; i++) {
    const last = i + 1 === STRESS.length;
    const shot = await fireAt(s, `unit-${i}`, 'ss', last ? ME : `unit-${i + 1}`);
    await until(shot.start + shot.durationMs);
  }
  status = 'Stress: done';
}

/** Runs `job` with the fire buttons off. */
async function run(job: () => Promise<unknown>): Promise<void> {
  if (busy) return;
  busy = true;
  updatePanel();
  try {
    await job();
  } finally {
    busy = false;
  }
}

// ---- the panel ----------------------------------------------------------------------------------

const fireButtons: HTMLButtonElement[] = [];
const slotButtons = new Map<ShotSlot, HTMLButtonElement>();
const speedButtons = new Map<number, HTMLButtonElement>();
const statusEl = h('div', { class: 'fx-lab-status', 'aria-live': 'polite' });

const button = (label: string, click: () => void, isFire = true): HTMLButtonElement => {
  const b = h('button', { type: 'button', on: { click } }, label);
  if (isFire) fireButtons.push(b);
  return b;
};

function slotLabels(): void {
  for (const [slot, b] of slotButtons) b.textContent = `${slot.toUpperCase()} ${WEAPONS[VEHICLES[vehicle].shots[slot]].name}`;
}

function setSpeed(speed: number): void {
  clock.setSpeed(speed);
  for (const [x, b] of speedButtons) b.setAttribute('aria-pressed', String(x === speed));
}

let shownBusy: boolean | null = null;
let shownStatus = '';
function updatePanel(): void {
  const off = busy || clock.now() < playingUntil;
  if (off !== shownBusy) {
    shownBusy = off;
    for (const b of fireButtons) b.disabled = off;
  }
  if (status !== shownStatus) statusEl.textContent = shownStatus = status;
}

function buildPanel(): HTMLElement {
  const vehicleSelect = h('select', {
    'aria-label': 'Vehicle',
    on: {
      change: () => {
        vehicle = vehicleSelect.value as VehicleId;
        slotLabels();
        makeStage([vehicle]);
      },
    },
  }, VEHICLE_IDS.map((id) => h('option', { value: id, selected: id === vehicle }, VEHICLES[id].name)));
  for (const slot of SLOTS) slotButtons.set(slot, button('', () => void run(() => fireSlot(slot))));
  slotLabels();
  for (const x of SPEEDS) speedButtons.set(x, button(`${x}×`, () => setSpeed(x), false));
  const motionSelect = h('select', {
    'aria-label': 'Screen shake',
    on: { change: () => stage?.scene.setMotion(motionSelect.value as MotionLevel) },
  }, MOTIONS.map((m) => h('option', { value: m, selected: m === loadMotion() }, `Shake: ${m[0]!.toUpperCase()}${m.slice(1)}`)));
  // On a phone the panel starts folded: it would cover half the battlefield.
  const panel = h('aside', { class: `fx-lab${window.matchMedia('(max-height: 520px)').matches ? ' collapsed' : ''}`, 'aria-label': 'FX lab' });
  const head = h('div', { class: 'fx-lab-head' }, h('strong', null, 'FX lab'),
    button('–', () => panel.classList.toggle('collapsed'), false));
  panel.append(
    head,
    vehicleSelect,
    h('div', { class: 'fx-lab-row' }, [...slotButtons.values()]),
    h('div', { class: 'fx-lab-row' },
      button('Charge 1 s', () => void run(charge)),
      button('Release', () => void run(release))),
    h('div', { class: 'fx-lab-row', role: 'group', 'aria-label': 'Playback speed' }, [...speedButtons.values()]),
    h('div', { class: 'fx-lab-row' }, button('Stress', () => void run(stress)), button('Sheets', () => sheets.toggle(), false)),
    motionSelect,
    statusEl,
  );
  return panel;
}

const sheets = buildSheets();
document.body.append(sheets.el, buildPanel());
if (params.get('sheets') === '1') sheets.toggle();
const speedParam = Number(params.get('speed'));
setSpeed((SPEEDS as readonly number[]).includes(speedParam) ? speedParam : 1);
// A stress load starts on the stress stage, so its camera settles once.
makeStage(stressOnLoad ? STRESS : [vehicle]);

/** For the capture and performance scripts. */
const handle = {
  ready: true,
  now: clock.now,
  hold: () => clock.hold(),
  run: () => clock.run(),
  step: (ms: number) => clock.step(ms),
  stepTo: (t: number) => clock.step(t - clock.now()),
  fire: (slot: ShotSlot) => fireSlot(slot),
  charge: () => charge(),
  release: () => release(),
  get lastShot() {
    return lastShot;
  },
  get stressDone() {
    return stressDone;
  },
};
(window as unknown as { fxLab: typeof handle }).fxLab = handle;

if (stressOnLoad) {
  void run(async () => {
    await until(clock.now() + SETTLE_MS);
    await stress();
    stressDone = true;
  });
} else if (params.get('auto') === '1') {
  const slot = SLOTS.includes(params.get('slot') as ShotSlot) ? params.get('slot') as ShotSlot : 's1';
  void run(async () => {
    // The page's first stage is fresh too: the camera finds the shooter first.
    await until(clock.now() + SETTLE_MS);
    if (params.get('charge') !== '1') return fireSlot(slot);
    const s = await ready([vehicle]);
    controls(s).selectShot(slot);
    await charge();
    await until(clock.now() + CHARGE_HOLD_MS + RELEASE_BEAT_MS);
    return release();
  });
}
