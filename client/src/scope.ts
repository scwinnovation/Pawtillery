/**
 * A screen's lifetime: collects socket offs, modal closers, timers, animation frames and DOM
 * listeners, and disposes them all at once on unmount. Async callbacks check `alive` before
 * touching the DOM.
 */
export interface Scope {
  /** False once disposed. */
  readonly alive: boolean;
  /** Runs `dispose` on dispose (at once if already disposed). */
  add(dispose: () => void): void;
  /** setTimeout, cleared on dispose. */
  timeout(fn: () => void, ms: number): void;
  /** One requestAnimationFrame, cancelled on dispose. Call again from `fn` to loop. */
  frame(fn: (time: number) => void): void;
  /** addEventListener, removed on dispose. */
  on<K extends keyof WindowEventMap>(target: Window, type: K, fn: (ev: WindowEventMap[K]) => void): void;
  on(target: EventTarget, type: string, fn: (ev: Event) => void): void;
  /** Wraps a handler (a socket listener) so it does nothing once the scope is disposed. */
  guard<A extends unknown[]>(fn: (...args: A) => void): (...args: A) => void;
  dispose(): void;
}

export function scope(): Scope {
  let alive = true;
  const disposers = new Set<() => void>();

  /** Tracks a disposer until it runs (or the scope ends); returns the untrack function. */
  const track = (dispose: () => void): (() => void) => {
    if (!alive) {
      dispose();
      return () => {};
    }
    disposers.add(dispose);
    return () => disposers.delete(dispose);
  };

  return {
    get alive() {
      return alive;
    },
    add(dispose) {
      track(dispose);
    },
    timeout(fn, ms) {
      if (!alive) return;
      const id = setTimeout(() => {
        untrack();
        fn();
      }, ms);
      const untrack = track(() => clearTimeout(id));
    },
    frame(fn) {
      if (!alive) return;
      const id = requestAnimationFrame((time) => {
        untrack();
        fn(time);
      });
      const untrack = track(() => cancelAnimationFrame(id));
    },
    on(target: EventTarget, type: string, fn: (ev: Event) => void) {
      if (!alive) return;
      target.addEventListener(type, fn);
      track(() => target.removeEventListener(type, fn));
    },
    guard(fn) {
      return (...args) => {
        if (alive) fn(...args);
      };
    },
    dispose() {
      if (!alive) return;
      alive = false;
      for (const d of [...disposers]) d();
      disposers.clear();
    },
  };
}
