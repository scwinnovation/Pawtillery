/**
 * Sound effects, all synthesized with Web Audio (oscillators and a noise buffer, no audio files).
 *
 * Browsers only let an AudioContext start from a user gesture, so none is created until the
 * first one (`installUnlock`); until then, and whenever the context is suspended, `play` does
 * nothing (no queue that would burst out later). Every sound is one short "voice": a gain node
 * into a modest master gain and a gentle compressor; at most `MAX_VOICES` play at once, the
 * oldest cut first, so a popcorn storm can't clip. The mute flag lives in `game.muted`.
 */

export type Sfx = 'fire' | 'explosion' | 'bounce' | 'hit' | 'turn' | 'click' | 'squish' | 'heal' | 'teleport';

export const MUTED_KEY = 'game.muted';
export const MAX_VOICES = 12;
const MASTER_GAIN = 0.3;
/** A cut voice fades out over about this long (s), so it doesn't click. */
const CUT_S = 0.03;
const NOISE_S = 1;
const SILENT = 0.0001;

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

  /** `intensity` scales the sounds that have a size (explosions: radius / 75). */
  play(s: Sfx, intensity = 1): void {
    if (this.isMuted || this.unavailable) return;
    const ctx = this.ctx;
    if (!ctx || !this.master || ctx.state !== 'running') return;
    this.prune();
    while (this.active.length >= MAX_VOICES) this.cut(this.active.shift()!);
    // Sound must never break the game: a Web Audio exception (a closed context, an odd browser)
    // switches the board off instead of reaching the caller (the battle loop).
    try {
      const out = ctx.createGain();
      out.connect(this.master);
      const voice: Voice = { out, sources: [], end: ctx.currentTime };
      this.active.push(voice);
      RECIPES[s](new Synth(ctx, voice, this.noiseBuffer(ctx)), ctx.currentTime + 0.005, Math.min(2, Math.max(0.2, intensity)));
    } catch {
      this.unavailable = true;
    }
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
      master.connect(comp);
      comp.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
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
  dur: number;
  peak: number;
  attack?: number;
}

interface FilterSpec {
  type: BiquadFilterType;
  freq: Glide;
  q?: number;
}

/** Builds one voice's nodes. */
class Synth {
  constructor(
    private readonly ctx: AudioContext,
    private readonly voice: Voice,
    private readonly noiseBuf: AudioBuffer,
  ) {}

  tone(type: OscillatorType, freq: Glide, shape: Shape, filter?: FilterSpec, vibrato?: { rate: number; depth: number }): void {
    const osc = this.ctx.createOscillator();
    osc.type = type;
    glide(osc.frequency, freq, shape.at);
    if (vibrato) {
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = vibrato.rate;
      const depth = this.ctx.createGain();
      depth.gain.value = vibrato.depth;
      lfo.connect(depth);
      depth.connect(osc.frequency);
      this.run(lfo, shape);
    }
    this.out(osc, shape, filter);
  }

  noise(shape: Shape, filter: FilterSpec): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    this.out(src, shape, filter, Math.random() * Math.max(0, NOISE_S - shape.dur));
  }

  private out(src: AudioScheduledSourceNode, shape: Shape, filter?: FilterSpec, offset?: number): void {
    const env = this.ctx.createGain();
    envelope(env.gain, shape);
    if (filter) {
      const f = this.ctx.createBiquadFilter();
      f.type = filter.type;
      if (filter.q !== undefined) f.Q.value = filter.q;
      glide(f.frequency, filter.freq, shape.at);
      src.connect(f);
      f.connect(env);
    } else {
      src.connect(env);
    }
    env.connect(this.voice.out);
    this.run(src, shape, offset);
  }

  private run(src: AudioScheduledSourceNode, shape: Shape, offset?: number): void {
    const stop = shape.at + shape.dur + 0.02;
    if (offset === undefined) src.start(shape.at);
    else (src as AudioBufferSourceNode).start(shape.at, offset);
    src.stop(stop);
    this.voice.sources.push(src);
    this.voice.end = Math.max(this.voice.end, stop);
  }
}

function glide(p: AudioParam, f: Glide, at: number): void {
  if (typeof f === 'number') {
    p.setValueAtTime(f, at);
    return;
  }
  f.forEach(([dt, hz], i) => {
    if (i === 0) p.setValueAtTime(hz, at + dt);
    else p.exponentialRampToValueAtTime(hz, at + dt);
  });
}

/** A quick attack to `peak`, then an exponential fade to silence by the end. */
function envelope(p: AudioParam, { at, dur, peak, attack = 0.005 }: Shape): void {
  p.setValueAtTime(SILENT, at);
  p.exponentialRampToValueAtTime(peak, at + attack);
  p.exponentialRampToValueAtTime(SILENT, at + dur);
}

const RECIPES: Record<Sfx, (s: Synth, t: number, k: number) => void> = {
  click(s, t) {
    s.tone('triangle', [[0, 1100], [0.05, 720]], { at: t, dur: 0.06, peak: 0.22, attack: 0.003 });
  },
  fire(s, t) {
    // A soft "thoomp": a falling thump plus a puff of filtered noise.
    s.tone('sine', [[0, 170], [0.2, 55]], { at: t, dur: 0.24, peak: 0.6 });
    s.noise({ at: t, dur: 0.2, peak: 0.35 }, { type: 'lowpass', freq: [[0, 1600], [0.2, 250]] });
  },
  explosion(s, t, k) {
    const dur = 0.4 + 0.4 * k;
    s.noise({ at: t, dur, peak: Math.min(0.9, 0.45 + 0.25 * k), attack: 0.008 },
      { type: 'lowpass', freq: [[0, 700 + 700 * k], [dur, 110]], q: 0.8 });
    s.tone('sine', [[0, 120], [dur * 0.8, 34]], { at: t, dur: dur * 0.9, peak: Math.min(0.75, 0.35 + 0.25 * k), attack: 0.01 });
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
