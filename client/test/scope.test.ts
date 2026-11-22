import { afterEach, describe, expect, test, vi } from 'vitest';
import { scope } from '../src/scope';

afterEach(() => {
  vi.useRealTimers();
});

describe('scope', () => {
  test('dispose runs every collected disposer once and marks the scope dead', () => {
    const s = scope();
    const off = vi.fn();
    const close = vi.fn();
    s.add(off);
    s.add(close);
    expect(s.alive).toBe(true);
    s.dispose();
    s.dispose();
    expect(off).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(s.alive).toBe(false);
  });

  test('timeouts are cleared on dispose', () => {
    vi.useFakeTimers();
    const s = scope();
    const early = vi.fn();
    const late = vi.fn();
    s.timeout(early, 10);
    s.timeout(late, 100);
    vi.advanceTimersByTime(50);
    expect(early).toHaveBeenCalledTimes(1);
    s.dispose();
    vi.advanceTimersByTime(100);
    expect(late).not.toHaveBeenCalled();
  });

  test('animation frames are cancelled on dispose', () => {
    const s = scope();
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 7);
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    s.frame(() => {});
    s.dispose();
    expect(cancel).toHaveBeenCalledWith(7);
    raf.mockRestore();
    cancel.mockRestore();
  });

  test('a frame that ran is not cancelled again', () => {
    const s = scope();
    let run: FrameRequestCallback = () => {};
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { run = cb; return 3; });
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const fn = vi.fn();
    s.frame(fn);
    run(16);
    expect(fn).toHaveBeenCalledWith(16);
    s.dispose();
    expect(cancel).not.toHaveBeenCalled();
    raf.mockRestore();
    cancel.mockRestore();
  });

  test('on() removes DOM listeners on dispose', () => {
    const s = scope();
    const fn = vi.fn();
    s.on(window, 'resize', fn);
    window.dispatchEvent(new Event('resize'));
    s.dispose();
    window.dispatchEvent(new Event('resize'));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test('anything added after dispose is disposed at once', () => {
    vi.useFakeTimers();
    const s = scope();
    s.dispose();
    const off = vi.fn();
    s.add(off);
    expect(off).toHaveBeenCalledTimes(1);
    const fn = vi.fn();
    s.timeout(fn, 1);
    vi.advanceTimersByTime(5);
    expect(fn).not.toHaveBeenCalled();
  });

  test('guard wraps a handler so it only runs while the scope is alive', () => {
    const s = scope();
    const fn = vi.fn();
    const guarded = s.guard(fn);
    guarded(1, 'a');
    s.dispose();
    guarded(2, 'b');
    expect(fn.mock.calls).toEqual([[1, 'a']]);
  });
});
