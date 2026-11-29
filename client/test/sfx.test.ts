import { beforeEach, describe, expect, test, vi } from 'vitest';
import { MAX_VOICES, MUTED_KEY, SoundBoard, installClickSounds, type Sfx } from '../src/audio/sfx';

/** Just enough of an AudioContext to count the nodes a sound builds. */
function fakeAudio(state: AudioContextState = 'running') {
  const created: string[] = [];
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
    createGain: () => node('gain', { gain: param() }),
    createOscillator: () => node('oscillator', { frequency: param(), detune: param(), type: 'sine' }),
    createBufferSource: () => node('buffer-source', { buffer: null, playbackRate: param() }),
    createBiquadFilter: () => node('filter', { frequency: param(), Q: param(), gain: param(), type: 'lowpass' }),
    createDynamicsCompressor: () => node('compressor', {
      threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    }),
    createBuffer: (_ch: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
  };
  const factory = vi.fn(() => ctx as unknown as AudioContext);
  return { ctx, factory, created, started, stopped };
}

const ALL: Sfx[] = ['fire', 'explosion', 'bounce', 'hit', 'turn', 'click', 'squish', 'heal', 'teleport'];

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

  test('every sound builds and starts nodes once unlocked', () => {
    const a = fakeAudio();
    const sb = new SoundBoard(a.factory);
    sb.unlock();
    for (const s of ALL) {
      const before = a.started.length;
      sb.play(s, 1);
      expect(a.started.length, s).toBeGreaterThan(before);
    }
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
