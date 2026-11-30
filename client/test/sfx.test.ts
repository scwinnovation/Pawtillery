import { beforeEach, describe, expect, test, vi } from 'vitest';
import { VEHICLE_IDS } from '@game/shared';
import { BOOM_FOR, MAX_VOICES, MUTED_KEY, SS_DUCK_DB, SS_DUCK_MS, SoundBoard, installClickSounds, type Sfx } from '../src/audio/sfx';

/** Just enough of an AudioContext to count the nodes a sound builds. */
function fakeAudio(state: AudioContextState = 'running') {
  const created: string[] = [];
  const gains: Array<{ gain: ReturnType<typeof param>; connect: ReturnType<typeof vi.fn> }> = [];
  const oscillators: Array<{ frequency: ReturnType<typeof param> }> = [];
  const started: unknown[] = [];
  const stopped: unknown[] = [];
  const param = () => ({
    value: 0,
    setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
  });
  const node = (kind: string, extra: Record<string, unknown> = {}) => {
    created.push(kind);
    const n: Record<string, unknown> = { connect: vi.fn(), disconnect: vi.fn(), ...extra };
    n.start = vi.fn(() => started.push(n));
    n.stop = vi.fn(() => stopped.push(n));
    return n;
  };
  const ctx = {
    state,
    currentTime: 0,
    sampleRate: 8000,
    destination: {},
    resume: vi.fn(async () => { ctx.state = 'running'; }),
    createGain: () => {
      const n = node('gain', { gain: param() }) as unknown as (typeof gains)[number];
      gains.push(n);
      return n;
    },
    createOscillator: () => {
      const n = node('oscillator', { frequency: param(), detune: param(), type: 'sine' }) as unknown as { frequency: ReturnType<typeof param> };
      oscillators.push(n);
      return n;
    },
    createBufferSource: () => node('buffer-source', { buffer: null, playbackRate: param() }),
    createBiquadFilter: () => node('filter', { frequency: param(), Q: param(), gain: param(), type: 'lowpass' }),
    createDynamicsCompressor: () => node('compressor', {
      threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    }),
    createBuffer: (_ch: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
  };
  const factory = vi.fn(() => ctx as unknown as AudioContext);
  return { ctx, factory, created, started, stopped, gains, oscillators };
}

const ALL: Sfx[] = [
  'fire', 'explosion', 'bounce', 'hit', 'turn', 'click', 'squish', 'heal', 'teleport',
  'boom-pod', 'boom-salad', 'boom-chili', 'boom-popcorn', 'boom-root', 'ss-sting', 'sweep',
];

beforeEach(() => {
  localStorage.clear();
});

describe('SoundBoard', () => {
  test('play while muted creates no nodes', () => {
    const a = fakeAudio();
    const sb = new SoundBoard(a.factory);
    sb.setMuted(true);
    sb.unlock();
    const before = a.created.length;
    for (const s of ALL) sb.play(s, 1);
    expect(a.created.length).toBe(before);
    expect(a.started).toHaveLength(0);
  });

  test('squish plays and stops', () => {
    const a = fakeAudio();
    const sb = new SoundBoard(a.factory);
    sb.unlock();
    sb.play('squish', 1);
    expect(a.started.length).toBeGreaterThan(0);
    expect(a.stopped.length).toBeGreaterThan(0);
  });

  test('no sound is named meow', () => {
    expect(ALL as string[]).not.toContain('meow');
    expect(() => new SoundBoard(fakeAudio().factory).play('meow' as Sfx, 1)).not.toThrow();
  });

  test('the muted state persists to localStorage', () => {
    const sb = new SoundBoard(fakeAudio().factory);
    expect(sb.muted).toBe(false);
    sb.setMuted(true);
    expect(sb.muted).toBe(true);
    expect(localStorage.getItem(MUTED_KEY)).toBe('1');
    expect(new SoundBoard(fakeAudio().factory).muted).toBe(true);
    sb.setMuted(false);
    expect(localStorage.getItem(MUTED_KEY)).toBe('0');
    expect(new SoundBoard(fakeAudio().factory).muted).toBe(false);
  });

  test('no AudioContext before the first user gesture; the gesture creates and resumes it', () => {
    const a = fakeAudio('suspended');
    const sb = new SoundBoard(a.factory);
    const off = sb.installUnlock(window);
    sb.play('click');
    expect(a.factory).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pointerdown'));
    expect(a.factory).toHaveBeenCalledTimes(1);
    expect(a.ctx.resume).toHaveBeenCalled();
    window.dispatchEvent(new Event('keydown'));
    expect(a.factory).toHaveBeenCalledTimes(1);
    off();
  });

  test('a context that is still suspended plays nothing (no burst on resume)', () => {
    const a = fakeAudio('suspended');
    a.ctx.resume = vi.fn(async () => {}); // the browser refused
    const sb = new SoundBoard(a.factory);
    sb.unlock();
    sb.play('explosion');
    expect(a.started).toHaveLength(0);
  });

  test(`at most ${MAX_VOICES} sounds play at once: the oldest are cut`, () => {
    const a = fakeAudio();
    const sb = new SoundBoard(a.factory);
    sb.unlock();
    for (let i = 0; i < 30; i++) sb.play('explosion', 1.2);
    expect(sb.voices).toBe(MAX_VOICES);
    expect(a.stopped.length).toBeGreaterThan(0);
    // Once they have finished, they no longer count.
    a.ctx.currentTime = 10;
    sb.play('click');
    expect(sb.voices).toBe(1);
  });

  test('without Web Audio it stays silent', () => {
    const sb = new SoundBoard(() => { throw new Error('no audio'); });
    sb.unlock();
    expect(() => sb.play('fire')).not.toThrow();
  });

  test('a Web Audio exception while building a sound never escapes, and silences the board', () => {
    const a = fakeAudio();
    const sb = new SoundBoard(a.factory);
    sb.unlock();
    a.ctx.createOscillator = () => { throw new Error('InvalidStateError'); };
    expect(() => sb.play('click')).not.toThrow();
    const before = a.created.length;
    expect(() => sb.play('explosion')).not.toThrow();
    expect(a.created.length).toBe(before);
  });

  test('muting fades the master out; unmuting brings it back', () => {
    const a = fakeAudio();
    const sb = new SoundBoard(a.factory);
    sb.unlock();
    sb.setMuted(true);
    sb.setMuted(false);
    sb.play('hit');
    expect(a.started.length).toBeGreaterThan(0);
  });

  test('every sound, the new ones included, builds nodes and schedules their stop', () => {
    for (const s of ALL) {
      const a = fakeAudio();
      const sb = new SoundBoard(a.factory);
      sb.unlock();
      const before = a.created.length;
      sb.play(s, 1);
      expect(a.created.length, s).toBeGreaterThan(before);
      expect(a.started.length, s).toBeGreaterThan(0);
      expect(a.stopped.length, s).toBe(a.started.length);
    }
  });

  test('each family has its explosion: the crate the plain one, the others their own', () => {
    expect(Object.keys(BOOM_FOR).sort()).toEqual([...VEHICLE_IDS].sort());
    expect(BOOM_FOR).toEqual({
      'crate-tank': 'explosion', 'pod-launcher': 'boom-pod', 'salad-slinger': 'boom-salad',
      'chili-blaster': 'boom-chili', 'popcorn-mortar': 'boom-popcorn', 'root-drill': 'boom-root',
    });
  });

  test('fire opens with a short high-passed transient above 2 kHz', () => {
    const a = fakeAudio();
    const filters: Array<{ type: string; frequency: { setValueAtTime: ReturnType<typeof vi.fn> } }> = [];
    const make = a.ctx.createBiquadFilter;
    a.ctx.createBiquadFilter = () => {
      const f = make() as unknown as (typeof filters)[number];
      filters.push(f);
      return f as never;
    };
    const sb = new SoundBoard(a.factory);
    sb.unlock();
    sb.play('fire');
    const hp = filters.filter((f) => f.type === 'highpass');
    expect(hp).toHaveLength(1);
    expect(hp[0]!.frequency.setValueAtTime.mock.calls[0]![0]).toBeGreaterThan(2000);
  });

  test('the SS sting ducks the master by 4 dB for 300 ms, and an overlapping sting still restores it', () => {
    const a = fakeAudio();
    const sb = new SoundBoard(a.factory);
    sb.unlock();
    const duckGain = 10 ** (-SS_DUCK_DB / 20);
    sb.play('ss-sting');
    const duck = a.gains.find((g) => g.gain.setTargetAtTime.mock.calls.some((c) => Math.abs(c[0] - duckGain) < 1e-9));
    expect(duck).toBeDefined();
    // The sting itself goes around the duck, straight into the master the duck feeds.
    const master = duck!.connect.mock.calls[0]![0];
    const stingOut = a.gains.filter((g) => g !== duck && g.connect.mock.calls.some((c) => c[0] === master));
    expect(stingOut).toHaveLength(1);
    const calls = () => duck!.gain.setTargetAtTime.mock.calls;
    expect(calls().at(-1)![0]).toBe(1);
    expect(calls().at(-1)![1]).toBeCloseTo(SS_DUCK_MS / 1000);
    // A second sting 100 ms in: the first one's restore is cancelled, and the dip runs 300 ms from the new one.
    a.ctx.currentTime = 0.1;
    sb.play('ss-sting');
    expect(duck!.gain.cancelScheduledValues).toHaveBeenLastCalledWith(0.1);
    expect(calls().at(-2)![0]).toBeCloseTo(duckGain);
    expect(calls().at(-1)![0]).toBe(1);
    expect(calls().at(-1)![1]).toBeCloseTo(0.1 + SS_DUCK_MS / 1000);
    // Other sounds never touch the duck.
    const n = calls().length;
    for (const s of ALL) if (s !== 'ss-sting') sb.play(s);
    expect(calls()).toHaveLength(n);
  });

  test('pitch scales a sound’s frequencies', () => {
    const firstHz = (pitch: number) => {
      const a = fakeAudio();
      const sb = new SoundBoard(a.factory);
      sb.unlock();
      sb.play('boom-popcorn', 1, pitch);
      return a.oscillators[0]!.frequency.setValueAtTime.mock.calls[0]![0] as number;
    };
    expect(firstHz(1.15)).toBeCloseTo(firstHz(1) * 1.15);
    expect(firstHz(0.85)).toBeCloseTo(firstHz(1) * 0.85);
  });

  test('startLoop: the charge whine runs until stopped, then fades and stops cleanly (stop twice is harmless)', () => {
    const a = fakeAudio();
    const sb = new SoundBoard(a.factory);
    sb.unlock();
    const stop = sb.startLoop('charge');
    expect(a.started.length).toBeGreaterThan(0);
    expect(a.stopped).toHaveLength(0);
    a.ctx.currentTime = 30; // it holds however long the charge is held
    expect(sb.voices).toBe(1);
    stop();
    expect(a.stopped.length).toBe(a.started.length);
    expect(() => stop()).not.toThrow();
    expect(a.stopped.length).toBe(a.started.length);
    a.ctx.currentTime = 31;
    expect(sb.voices).toBe(0);
  });

  test('startLoop is quiet: its peak stays well under the other sounds', () => {
    const a = fakeAudio();
    const sb = new SoundBoard(a.factory);
    sb.unlock();
    sb.startLoop('charge');
    const peaks = a.gains.flatMap((g) => g.gain.exponentialRampToValueAtTime.mock.calls.map((c) => c[0] as number));
    expect(Math.max(...peaks)).toBeLessThanOrEqual(0.08);
  });

  test('startLoop while muted, before unlock or without Web Audio makes nothing and returns a harmless stop', () => {
    const a = fakeAudio();
    const sb = new SoundBoard(a.factory);
    const early = sb.startLoop('charge'); // no context yet
    expect(a.factory).not.toHaveBeenCalled();
    sb.setMuted(true);
    sb.unlock();
    const before = a.created.length;
    const muted = sb.startLoop('charge');
    expect(a.created.length).toBe(before);
    expect(() => { early(); muted(); }).not.toThrow();
    const none = new SoundBoard(() => { throw new Error('no audio'); });
    none.unlock();
    expect(() => none.startLoop('charge')()).not.toThrow();
  });

  test('loops count against the voice cap: the oldest is cut, and its stop is then a no-op', () => {
    const a = fakeAudio();
    const sb = new SoundBoard(a.factory);
    sb.unlock();
    const stops = Array.from({ length: MAX_VOICES + 3 }, () => sb.startLoop('charge'));
    expect(sb.voices).toBe(MAX_VOICES);
    for (let i = 0; i < 6; i++) sb.play('boom-root', 1.5);
    expect(sb.voices).toBe(MAX_VOICES);
    const stopped = a.stopped.length;
    stops[0]!(); // cut long ago
    expect(a.stopped.length).toBe(stopped);
    for (const s of stops) s();
    a.ctx.currentTime = 10;
    expect(sb.voices).toBe(0);
  });
});

describe('installClickSounds', () => {
  test('one delegated listener clicks for UI buttons, not for FIRE or the walk buttons', () => {
    const play = vi.spyOn(SoundBoard.prototype, 'play').mockImplementation(() => {});
    const sb = new SoundBoard(fakeAudio().factory);
    const root = document.createElement('div');
    root.innerHTML = `
      <button id="ok"><span id="inner">Play!</span></button>
      <button id="fire" data-fire>FIRE</button>
      <button id="walk" data-walk="1">▶</button>
      <button id="off" disabled>Nope</button>
      <p id="text">hello</p>`;
    document.body.appendChild(root);
    const off = installClickSounds(document, sb);
    const click = (id: string) => document.getElementById(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    click('inner');
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith('click');
    for (const id of ['fire', 'walk', 'text']) click(id);
    expect(play).toHaveBeenCalledTimes(1);
    off();
    click('ok');
    expect(play).toHaveBeenCalledTimes(1);
    root.remove();
  });
});
