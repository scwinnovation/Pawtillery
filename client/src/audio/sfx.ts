/**
 * Sound effects, all synthesized with Web Audio (oscillators and a noise buffer, no audio files).
 *
 * Browsers only let an AudioContext start from a user gesture, so none is created until the
 * first one (`installUnlock`); until then, and whenever the context is suspended, `play` does
 * nothing (no queue that would burst out later). Every sound is one short "voice": a gain node
 * into a modest master gain and a gentle compressor; at most `MAX_VOICES` play at once, the
 * oldest cut first, so a popcorn storm can't clip. The mute flag lives in `game.muted`.
 *
 * Each vegetable family's shots land with their own explosion (`BOOM_FOR`). A Special Shot's
 * sting briefly ducks everything else: the other voices go through a duck gain into the master,
 * the sting straight into the master (so mute still covers it). The charge whine is a loop: one
 * voice that holds until its stop is called.
 */
import type { VehicleId } from '@game/shared';
import { CHARGE_MS } from '../battle/charge';

export type Sfx = 'fire' | 'explosion' | 'bounce' | 'hit' | 'turn' | 'click' | 'squish' | 'heal' | 'teleport'
  | 'boom-pod' | 'boom-salad' | 'boom-chili' | 'boom-popcorn' | 'boom-root' | 'ss-sting' | 'sweep';

/** The loops: sounds that hold until stopped. */
export type SfxLoop = 'charge';

/** Each family's explosion: a thump, a boing-thud, a splash, a sizzle-crack, a soft pop, a grind-rumble. */
export const BOOM_FOR: Record<VehicleId, Sfx> = {
  'crate-tank': 'explosion',
  'pod-launcher': 'boom-pod',
  'salad-slinger': 'boom-salad',
  'chili-blaster': 'boom-chili',
  'popcorn-mortar': 'boom-popcorn',
  'root-drill': 'boom-root',
};

/** The SS sting ducks the mix by this much (dB), for this long (ms). */
export const SS_DUCK_DB = 4;
export const SS_DUCK_MS = 300;

export const MUTED_KEY = 'game.muted';
export const MAX_VOICES = 12;
const MASTER_GAIN = 0.3;
/** A cut voice fades out over about this long (s), so it doesn't click. */
const CUT_S = 0.03;
const NOISE_S = 1;
const SILENT = 0.0001;
const DUCK_GAIN = 10 ** (-SS_DUCK_DB / 20);
/** The duck's dip and recovery time constants (s). */
const DUCK_IN_S = 0.01;
const DUCK_OUT_S = 0.05;
const NOOP = (): void => {};

interface Voice {
  out: GainNode;
  sources: AudioScheduledSourceNode[];
  /** When its last source stops (context time, s). */
  end: number;
}

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeMuted(m: boolean): void {
  try {
    localStorage.setItem(MUTED_KEY, m ? '1' : '0');
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
}

function defaultAudioContext(): AudioContext {
  const Ctor = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new Error('Web Audio is not available');
  return new Ctor({ latencyHint: 'interactive' });
}

export class SoundBoard {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  /** Every voice but the SS sting goes through this into the master: the sting's duck (1 otherwise). */
  private duck: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  /** The factory threw (no Web Audio), or building a sound did: stay silent for good. */
  private unavailable = false;
  private active: Voice[] = [];
  private isMuted = readMuted();

  constructor(private readonly audioCtxFactory: () => AudioContext = defaultAudioContext) {}

  get muted(): boolean {
    return this.isMuted;
  }

  /** How many sounds are playing now. */
  get voices(): number {
    this.prune();
    return this.active.length;
  }

  setMuted(m: boolean): void {
    this.isMuted = m;
    writeMuted(m);
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const g = this.master.gain;
    g.cancelScheduledValues(ctx.currentTime);
    g.setTargetAtTime(m ? 0 : MASTER_GAIN, ctx.currentTime, 0.02);
  }

  /** Creates the context if need be and resumes it. Call from a user gesture. */
  unlock(): void {
    const ctx = this.context();
    if (!ctx || ctx.state === 'running') return;
    try {
      void ctx.resume().catch(() => {});
    } catch {
      // Closed: nothing to do.
    }
  }

  /**
   * Unlocks on user gestures on `target` (the first one starts the audio; later ones resume it
   * if the browser suspended it, as phones do after a call). Returns the uninstall function.
   */
  installUnlock(target: Window): () => void {
    const types = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'];
    const fn = () => {
      if (this.ctx?.state !== 'running') this.unlock();
    };
    for (const t of types) target.addEventListener(t, fn, { capture: true, passive: true });
    return () => {
      for (const t of types) target.removeEventListener(t, fn, { capture: true });
    };
  }

  /**
   * `intensity` scales the sounds that have a size (explosions: radius / 75); `pitch` multiplies
   * every frequency in the sound (1 as made; Popcorn Storm's sub-shells vary it by ±15%).
   */
  play(s: Sfx, intensity = 1, pitch = 1): void {
    const ctx = this.voiceContext();
    if (!ctx) return;
    // Sound must never break the game: a Web Audio exception (a closed context, an odd browser)
    // switches the board off instead of reaching the caller (the battle loop).
    try {
      const sting = s === 'ss-sting';
      const voice = this.newVoice(ctx, sting ? this.master! : this.duck!);
      const synth = new Synth(ctx, voice, this.noiseBuffer(ctx), Math.min(2, Math.max(0.5, pitch)));
      RECIPES[s](synth, ctx.currentTime + 0.005, Math.min(2, Math.max(0.2, intensity)));
      if (sting) this.duckMix(ctx.currentTime);
    } catch {
      this.unavailable = true;
    }
  }

  /**
   * Starts a loop (the charge whine: quiet, rising over a full charge, then holding). It is one
   * voice like any other: nothing plays while muted or locked, and the voice cap may cut it.
   * Returns its stop (a short fade); calling it again, or after a cut, does nothing.
   */
  startLoop(s: SfxLoop): () => void {
    const ctx = this.voiceContext();
    if (!ctx) return NOOP;
    try {
      const voice = this.newVoice(ctx, this.duck!);
      voice.end = Infinity;
      LOOPS[s](new Synth(ctx, voice, this.noiseBuffer(ctx), 1), ctx.currentTime + 0.005);
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        // Cut by the voice cap already: its sources are stopped.
        if (!this.active.includes(voice)) return;
        try {
          this.cut(voice);
        } catch {
          this.unavailable = true;
        }
      };
    } catch {
      this.unavailable = true;
      return NOOP;
    }
  }

  /** The running context with room made for one more voice, or null when nothing may play. */
  private voiceContext(): AudioContext | null {
    if (this.isMuted || this.unavailable) return null;
    const ctx = this.ctx;
    if (!ctx || !this.master || ctx.state !== 'running') return null;
    this.prune();
    while (this.active.length >= MAX_VOICES) this.cut(this.active.shift()!);
    return ctx;
  }

  private newVoice(ctx: AudioContext, bus: GainNode): Voice {
    const out = ctx.createGain();
    out.connect(bus);
    const voice: Voice = { out, sources: [], end: ctx.currentTime };
    this.active.push(voice);
    return voice;
  }

  /**
   * Dips the mix by SS_DUCK_DB for SS_DUCK_MS from `t`. A sting that overlaps an earlier one's dip
   * cancels that one's recovery and schedules its own, so the mix always comes back to 1.
   */
  private duckMix(t: number): void {
    const g = this.duck!.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(DUCK_GAIN, t, DUCK_IN_S);
    g.setTargetAtTime(1, t + SS_DUCK_MS / 1000, DUCK_OUT_S);
  }

  private context(): AudioContext | null {
    if (this.ctx || this.unavailable) return this.ctx;
    try {
      const ctx = this.audioCtxFactory();
      const master = ctx.createGain();
      master.gain.value = this.isMuted ? 0 : MASTER_GAIN;
      // A soft limiter: many voices together get squeezed instead of clipping.
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 12;
      comp.ratio.value = 6;
      comp.attack.value = 0.003;
      comp.release.value = 0.2;
      const duck = ctx.createGain();
      duck.gain.value = 1;
      duck.connect(master);
      master.connect(comp);
      comp.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      this.duck = duck;
    } catch {
      this.unavailable = true;
    }
    return this.ctx;
  }

  private noiseBuffer(ctx: AudioContext): AudioBuffer {
    if (!this.noise) {
      const n = Math.round(ctx.sampleRate * NOISE_S);
      const buf = ctx.createBuffer(1, n, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buf;
    }
    return this.noise;
  }

  private prune(): void {
    const now = this.ctx?.currentTime ?? 0;
    this.active = this.active.filter((v) => v.end > now);
  }

  private cut(v: Voice): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    v.out.gain.cancelScheduledValues(t);
    v.out.gain.setTargetAtTime(0, t, CUT_S / 3);
    v.end = Math.min(v.end, t + CUT_S);
    for (const src of v.sources) {
      try {
        src.stop(t + CUT_S);
      } catch {
        // Already stopped.
      }
    }
  }
}

/** Frequency over time: [seconds from the start, Hz] points, ramped between. */
type Glide = number | Array<[number, number]>;

interface Shape {
  at: number;
  /** Infinity: it holds at `peak` until the voice is cut (a loop). */
  dur: number;
  peak: number;
  attack?: number;
}

interface FilterSpec {
  type: BiquadFilterType;
  freq: Glide;
  q?: number;
}

interface Wobble {
  /** Hz. */
  rate: number;
  /** Vibrato: Hz of pitch swing. Tremolo: 0-1, how deep the level dips. */
  depth: number;
}

/** Builds one voice's nodes. `pitch` multiplies every frequency (tones and filters). */
class Synth {
  constructor(
    private readonly ctx: AudioContext,
    private readonly voice: Voice,
    private readonly noiseBuf: AudioBuffer,
    private readonly pitch: number,
  ) {}

  tone(type: OscillatorType, freq: Glide, shape: Shape, filter?: FilterSpec, vibrato?: Wobble, tremolo?: Wobble): void {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    glide(osc.frequency, freq, shape.at, this.pitch);
    if (vibrato) this.connectLfo(vibrato.rate, vibrato.depth * this.pitch, osc.frequency, shape);
    let post: GainNode | undefined;
    if (tremolo) {
      // The level swings between 1 - depth and 1.
      post = this.ctx.createGain();
      post.gain.value = 1 - tremolo.depth / 2;
      this.connectLfo(tremolo.rate, tremolo.depth / 2, post.gain, shape);
    }
    this.out(osc, shape, filter, undefined, post);
  }

  noise(shape: Shape, filter: FilterSpec): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    this.out(src, shape, filter, Math.random() * Math.max(0, NOISE_S - shape.dur));
  }

  /** A sine LFO of `rate` Hz swinging `param` by ±`depth`. */
  private connectLfo(rate: number, depth: number, param: AudioParam, shape: Shape): void {
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = rate;
    const amount = this.ctx.createGain();
    amount.gain.value = depth;
    lfo.connect(amount);
    amount.connect(param);
    this.run(lfo, shape);
  }

  private out(src: AudioScheduledSourceNode, shape: Shape, filter?: FilterSpec, offset?: number, post?: GainNode): void {
    const env = this.ctx.createGain();
    envelope(env.gain, shape);
    if (filter) {
      const f = this.ctx.createBiquadFilter();
      f.type = filter.type;
      if (filter.q !== undefined) f.Q.value = filter.q;
      glide(f.frequency, filter.freq, shape.at, this.pitch);
      src.connect(f);
      f.connect(env);
    } else {
      src.connect(env);
    }
    if (post) {
      env.connect(post);
      post.connect(this.voice.out);
    } else {
      env.connect(this.voice.out);
    }
    this.run(src, shape, offset);
  }

  private run(src: AudioScheduledSourceNode, shape: Shape, offset?: number): void {
    if (offset === undefined) src.start(shape.at);
    else (src as AudioBufferSourceNode).start(shape.at, offset);
    this.voice.sources.push(src);
    // A held source runs until the voice is cut.
    if (!Number.isFinite(shape.dur)) return;
    const stop = shape.at + shape.dur + 0.02;
    src.stop(stop);
    this.voice.end = Math.max(this.voice.end, stop);
  }
}

function glide(p: AudioParam, f: Glide, at: number, scale: number): void {
  if (typeof f === 'number') {
    p.setValueAtTime(f * scale, at);
    return;
  }
  f.forEach(([dt, hz], i) => {
    if (i === 0) p.setValueAtTime(hz * scale, at + dt);
    else p.exponentialRampToValueAtTime(hz * scale, at + dt);
  });
}

/** A quick attack to `peak`, then an exponential fade to silence by the end (or a hold, if endless). */
function envelope(p: AudioParam, { at, dur, peak, attack = 0.005 }: Shape): void {
  p.setValueAtTime(SILENT, at);
  p.exponentialRampToValueAtTime(peak, at + attack);
  if (Number.isFinite(dur)) p.exponentialRampToValueAtTime(SILENT, at + dur);
}

const RECIPES: Record<Sfx, (s: Synth, t: number, k: number) => void> = {
  click(s, t) {
    s.tone('triangle', [[0, 1100], [0.05, 720]], { at: t, dur: 0.06, peak: 0.22, attack: 0.003 });
  },
  fire(s, t) {
    // A bright 30 ms crack of high-passed noise in front, then a soft "thoomp": a falling thump
    // plus a puff of filtered noise.
    s.noise({ at: t, dur: 0.03, peak: 0.4, attack: 0.002 }, { type: 'highpass', freq: 2600, q: 0.7 });
    s.tone('sine', [[0, 170], [0.2, 55]], { at: t, dur: 0.24, peak: 0.6 });
    s.noise({ at: t, dur: 0.2, peak: 0.35 }, { type: 'lowpass', freq: [[0, 1600], [0.2, 250]] });
  },
  explosion(s, t, k) {
    const dur = 0.4 + 0.4 * k;
    s.noise({ at: t, dur, peak: Math.min(0.9, 0.45 + 0.25 * k), attack: 0.008 },
      { type: 'lowpass', freq: [[0, 700 + 700 * k], [dur, 110]], q: 0.8 });
    s.tone('sine', [[0, 120], [dur * 0.8, 34]], { at: t, dur: dur * 0.9, peak: Math.min(0.75, 0.35 + 0.25 * k), attack: 0.01 });
  },
  'boom-pod'(s, t, k) {
    // A boing-thud: a round thump, and a springy boing riding on it.
    const dur = 0.3 + 0.25 * k;
    s.tone('sine', [[0, 140], [dur * 0.8, 42]], { at: t, dur, peak: Math.min(0.75, 0.4 + 0.25 * k), attack: 0.008 });
    s.noise({ at: t, dur: 0.14, peak: 0.25 }, { type: 'lowpass', freq: [[0, 1200], [0.14, 200]] });
    s.tone('sine', [[0, 170], [0.06, 430], [0.32, 190]], { at: t + 0.02, dur: 0.36, peak: 0.24 }, undefined, { rate: 22, depth: 30 });
  },
  'boom-salad'(s, t, k) {
    // A wet splash: a falling band of noise, a sagging wet blob, and a hiss of spray.
    const dur = 0.35 + 0.3 * k;
    s.noise({ at: t, dur, peak: Math.min(0.8, 0.4 + 0.25 * k), attack: 0.006 },
      { type: 'bandpass', freq: [[0, 2800], [dur, 450]], q: 0.9 });
    s.tone('sine', [[0, 190], [0.16, 70]], { at: t, dur: 0.2, peak: 0.32 }, undefined, { rate: 30, depth: 22 });
    s.noise({ at: t + 0.05, dur: dur * 0.7, peak: 0.08, attack: 0.03 }, { type: 'highpass', freq: 5000 });
  },
  'boom-chili'(s, t, k) {
    // A sizzling crack: a short square snap, a low punch, then a hiss that fizzles out.
    const dur = 0.4 + 0.3 * k;
    s.tone('square', [[0, 1300], [0.06, 170]], { at: t, dur: 0.07, peak: 0.24, attack: 0.002 }, { type: 'lowpass', freq: 3500 });
    s.tone('sine', [[0, 115], [0.24, 40]], { at: t, dur: 0.3, peak: Math.min(0.6, 0.3 + 0.2 * k), attack: 0.006 });
    s.noise({ at: t + 0.02, dur, peak: 0.14, attack: 0.02 }, { type: 'highpass', freq: [[0, 6000], [dur, 3000]] });
  },
  'boom-popcorn'(s, t, k) {
    // A soft popping whump: a low-passed puff, a round pop and a tiny kernel crack.
    const dur = 0.25 + 0.15 * k;
    s.tone('sine', [[0, 260], [0.09, 90]], { at: t, dur: 0.13, peak: 0.36, attack: 0.003 });
    s.noise({ at: t, dur, peak: Math.min(0.6, 0.3 + 0.2 * k), attack: 0.006 }, { type: 'lowpass', freq: [[0, 900], [dur, 150]] });
    s.tone('triangle', [[0, 720], [0.03, 420]], { at: t + 0.04, dur: 0.04, peak: 0.08, attack: 0.002 });
  },
  'boom-root'(s, t, k) {
    // A grind-rumble: a low saw with tremolo, grit, and a deep thump.
    const dur = 0.6 + 0.4 * k;
    s.tone('sawtooth', [[0, 72], [dur, 32]], { at: t, dur, peak: Math.min(0.6, 0.3 + 0.2 * k), attack: 0.02 },
      { type: 'lowpass', freq: 420 }, undefined, { rate: 17, depth: 0.7 });
    s.noise({ at: t, dur: dur * 0.8, peak: 0.28, attack: 0.01 }, { type: 'lowpass', freq: [[0, 600], [dur * 0.8, 90]] });
    s.tone('sine', [[0, 95], [0.3, 35]], { at: t, dur: 0.35, peak: Math.min(0.6, 0.3 + 0.2 * k), attack: 0.008 });
  },
  'ss-sting'(s, t) {
    // A deep 40 Hz tail of 1.2 s (the mix ducks under it; see `duckMix`), with an 80 Hz body
    // small speakers can still carry.
    s.tone('sine', [[0, 70], [0.12, 40]], { at: t, dur: 1.2, peak: 0.7, attack: 0.01 });
    s.tone('sine', [[0, 140], [0.12, 80]], { at: t, dur: 0.6, peak: 0.18, attack: 0.01 });
  },
  sweep(s, t) {
    // The cut-in: a saw rising 300 to 1200 Hz over 450 ms, swelling in, with a whoosh.
    s.tone('sawtooth', [[0, 300], [0.45, 1200]], { at: t, dur: 0.45, peak: 0.12, attack: 0.3 },
      { type: 'lowpass', freq: [[0, 1500], [0.45, 5000]] });
    s.noise({ at: t, dur: 0.45, peak: 0.08, attack: 0.3 }, { type: 'bandpass', freq: [[0, 600], [0.45, 3500]], q: 1.2 });
  },
  bounce(s, t) {
    // A rubbery "boing".
    s.tone('sine', [[0, 230], [0.05, 520], [0.17, 290]], { at: t, dur: 0.19, peak: 0.32 }, undefined, { rate: 28, depth: 18 });
  },
  hit(s, t) {
    s.tone('square', [[0, 330], [0.13, 130]], { at: t, dur: 0.15, peak: 0.2 }, { type: 'lowpass', freq: 1400 });
    s.noise({ at: t, dur: 0.07, peak: 0.22 }, { type: 'bandpass', freq: 1800, q: 1.2 });
  },
  turn(s, t) {
    // A two-note chime, up a fifth.
    s.tone('triangle', 784, { at: t, dur: 0.22, peak: 0.24 });
    s.tone('triangle', 1175, { at: t + 0.11, dur: 0.34, peak: 0.22 });
  },
  squish(s, t) {
    // A wet squish-pop: a low blob that sags down, a quick rising "pip", and a puff of wet noise.
    s.tone('sine', [[0, 340], [0.1, 150]], { at: t, dur: 0.12, peak: 0.28 }, undefined, { rate: 30, depth: 25 });
    s.tone('sine', [[0, 420], [0.07, 900]], { at: t + 0.1, dur: 0.09, peak: 0.2 });
    s.noise({ at: t + 0.1, dur: 0.06, peak: 0.12 }, { type: 'bandpass', freq: 1500, q: 1.5 });
  },
  heal(s, t) {
    // A bright rising arpeggio.
    [1047, 1319, 1568].forEach((hz, i) => s.tone('sine', hz, { at: t + i * 0.075, dur: 0.24, peak: 0.16 }));
  },
  teleport(s, t) {
    s.tone('sine', [[0, 280], [0.3, 1800]], { at: t, dur: 0.34, peak: 0.16 }, undefined, { rate: 32, depth: 70 });
    s.noise({ at: t + 0.05, dur: 0.3, peak: 0.06 }, { type: 'highpass', freq: 4500 });
  },
};

const LOOPS: Record<SfxLoop, (s: Synth, t: number) => void> = {
  charge(s, t) {
    // A quiet whine that rises over a full charge, then holds.
    s.tone('triangle', [[0, 320], [CHARGE_MS / 1000, 900]], { at: t, dur: Infinity, peak: 0.05, attack: 0.12 },
      { type: 'lowpass', freq: 2200 }, { rate: 6, depth: 5 });
  },
};

/** One delegated listener: UI buttons click when pressed (not FIRE or ◀ ▶, which have their own feel). */
export function installClickSounds(doc: Document, sound: SoundBoard): () => void {
  const onClick = (e: Event) => {
    const btn = e.target instanceof Element ? e.target.closest('button') : null;
    if (!btn || btn.disabled || btn.closest('[data-fire], [data-walk]')) return;
    sound.play('click');
  };
  doc.addEventListener('click', onClick);
  return () => doc.removeEventListener('click', onClick);
}
