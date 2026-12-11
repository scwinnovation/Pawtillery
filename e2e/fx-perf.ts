/**
 * The combat-feel performance run (one-off, by hand): the FX lab's Stress sequence (Popcorn Storm,
 * Seed Rain and Giant Pea back to back, `/fx-lab.html?stress=1`) on a phone view, 844×390 at
 * deviceScaleFactor 2, with the CPU throttled 4× (CDP). It records the page's real
 * requestAnimationFrame deltas through the sequence, until it has played out (`fxLab.stressDone`),
 * and prints the shots' average and 95th percentile against the target (average < 16.7 ms, p95 <
 * 25 ms). It starts its own Vite dev server on a free port.
 *
 * Headless Chromium runs without a GPU by default: its 2D canvas rasterizes on the page's main thread, which the
 * throttle slows too (a phone rasterizes on its GPU). `--gpu` moves canvas to Chromium's GPU
 * process on SwiftShader (still the CPU, but not throttled); SwiftShader's first use of each new
 * drawing state then costs a long frame of its own.
 *
 * Usage: npx tsx e2e/fx-perf.ts [--gpu]
 */
import { tmpdir } from 'node:os';
import { createServer as createNetServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const TARGET_AVG_MS = 16.7;
const TARGET_P95_MS = 25;
const CPU_THROTTLE = 4;
const GPU = process.argv.includes('--gpu');
const GPU_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
/** Real time the whole sequence may take under throttling. */
const TIMEOUT_MS = 180_000;

interface FxLab { ready: boolean; stressDone: boolean }
interface Deltas { shots: number[]; all: number[] }
type PerfWindow = Window & { fxLab?: FxLab; __frameDeltas?: Deltas };

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const srv = createNetServer();
    srv.once('error', fail);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => done(port));
    });
  });
}

/**
 * Runs before the lab's own script, so it holds the browser's real requestAnimationFrame (the lab
 * swaps in its own clock's). Each real frame's delta goes to `shots` when this frame and the one
 * before both fall inside the same shot's playback (lab time from its start to its end), and to
 * `all` when both fall between the first shot and the end of the sequence. The lab aims and the
 * local match simulates each shot (the server's work in a game) between playbacks: only `all`
 * holds those frames.
 */
const RECORDER = `(() => {
  const raf = window.requestAnimationFrame.bind(window);
  const shots = [];
  const all = [];
  window.__frameDeltas = { shots, all };
  let last = null;
  let lastShot = null;
  const tick = (t) => {
    const lab = window.fxLab;
    const shot = lab ? lab.lastShot : null;
    const going = !!shot && !lab.stressDone;
    const now = going ? lab.now() : 0;
    const inShot = going && now >= shot.start && now < shot.start + shot.durationMs ? shot : null;
    if (going && last !== null) all.push(t - last);
    if (inShot && inShot === lastShot) shots.push(t - last);
    last = going ? t : null;
    lastShot = inShot;
    if (!lab || !lab.stressDone) raf(tick);
  };
  raf(tick);
})();`;

function percentile(sorted: readonly number[], p: number): number {
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i]!;
}

const port = await freePort();
const server = await createServer({
  root: join(repo, 'client'),
  configFile: join(repo, 'client/vite.config.ts'),
  // Its own dependency cache, clear of any dev server running on this checkout.
  cacheDir: join(tmpdir(), 'game-fx-perf-vite'),
  logLevel: 'warn',
  server: { port, strictPort: true, host: '127.0.0.1', hmr: false },
});
await server.listen();
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({ args: GPU ? GPU_ARGS : [] });
let deltas: Deltas;
try {
  const context = await browser.newContext({
    viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  });
  await context.addInitScript('window.__name = (f) => f');
  await context.addInitScript(RECORDER);
  const page = await context.newPage();
  // Warm Vite's transforms first, so the throttled load is not mostly module compiling.
  await page.goto(`${base}/fx-lab.html`);
  await page.waitForFunction(() => (window as PerfWindow).fxLab?.ready === true);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE });
  await page.goto(`${base}/fx-lab.html?stress=1`);
  await page.waitForFunction(() => (window as PerfWindow).fxLab?.stressDone === true, null, { timeout: TIMEOUT_MS });
  deltas = await page.evaluate(() => (window as PerfWindow).__frameDeltas ?? { shots: [], all: [] });
  await context.close();
} finally {
  await browser.close();
  await server.close();
}

function stats(d: readonly number[]): { avg: number; p95: number; max: number; over: number } {
  const sorted = [...d].sort((a, b) => a - b);
  return {
    avg: d.reduce((a, b) => a + b, 0) / d.length, p95: percentile(sorted, 95), max: sorted[sorted.length - 1]!,
    over: d.filter((x) => x > TARGET_P95_MS).length,
  };
}

if (deltas.shots.length === 0) {
  console.error('no frames recorded');
  process.exit(1);
}
const shots = stats(deltas.shots);
const all = stats(deltas.all);
const ms = (n: number): string => `${n.toFixed(1)} ms`;
console.log(`FX stress (Popcorn Storm, Seed Rain, Giant Pea), 844×390 @2x, CPU ${CPU_THROTTLE}× throttled, canvas ${GPU ? 'in the GPU process (SwiftShader)' : 'on the main thread'}`);
console.log(`shots: ${deltas.shots.length} frames, average ${ms(shots.avg)} (target < ${TARGET_AVG_MS}), p95 ${ms(shots.p95)} (target < ${TARGET_P95_MS}), max ${ms(shots.max)}, ${shots.over} over ${TARGET_P95_MS} ms`);
console.log(`with the lab's aiming between shots: ${deltas.all.length} frames, average ${ms(all.avg)}, p95 ${ms(all.p95)}, max ${ms(all.max)}`);
console.log(shots.avg < TARGET_AVG_MS && shots.p95 < TARGET_P95_MS ? 'PASS' : 'MISS');
