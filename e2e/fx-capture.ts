/**
 * The combat-feel checkpoint captures, from the FX lab (/fx-lab.html) on its own Vite dev server.
 * For a desktop (1280×720) and a phone (844×390) view it writes:
 * - strip-<shot>-<size>.png: 12 frames, one every 60 ms of shot time, from 60 ms before the first
 *   impact shows (a release strip: from the launch). Shot time is what a viewer sees at 1×, with the
 *   slow-motion and hit-stops in it: the lab's clock is held and stepped by hand at 60 fps;
 * - frames/<shot>-<size>-NN.png: those frames at full size;
 * - video-<shot>-<size>.webm: the same shot recorded live at 1×.
 * The shots: Cabbage (Crate Tank S1), Mega Melon (Crate Tank SS) and a release (Crate Tank S1 after a
 * 1 s charge).
 *
 * Usage: npx tsx e2e/fx-capture.ts <outDir>
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { createServer } from 'vite';

/** The lab's capture handle (client/src/fx-lab.ts); its times are lab ms. */
interface ShotInfo { start: number; durationMs: number; launchMs: number; firstImpactMs: number | null; power: number; weapon: string }
interface FxLab {
  ready: boolean;
  now(): number;
  hold(): void;
  step(ms: number): void;
  stepTo(t: number): void;
  fire(slot: 's1' | 's2' | 'ss'): Promise<ShotInfo>;
  charge(): Promise<void>;
  release(): Promise<ShotInfo>;
  readonly lastShot: ShotInfo | null;
}
type LabWindow = Window & { fxLab?: FxLab };

const FRAMES = 12;
const STEP_MS = 60;
/** Lab time for the camera to settle on the shooter (the lab's SETTLE_MS). */
const SETTLE_MS = 1500;
/** Real time for the HUD's own CSS animations (the turn banner) to finish while the lab is held. */
const HUD_SETTLE_REAL_MS = 3000;
const CHARGE_MS = 1000;
const RELEASE_BEAT_MS = 300;
/** Recorded after the shot has played out. */
const VIDEO_TAIL_MS = 800;
const CELL_W = 640;

const SIZES: Record<'desktop' | 'phone', BrowserContextOptions> = {
  desktop: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
};

interface Shot { name: string; title: string; query: string; slot: 's1' | 'ss'; charge: boolean }
const SHOTS: Shot[] = [
  { name: 'cabbage-s1', title: 'Cabbage (Crate Tank S1)', query: 'vehicle=crate-tank&slot=s1', slot: 's1', charge: false },
  { name: 'megamelon-ss', title: 'Mega Melon (Crate Tank SS)', query: 'vehicle=crate-tank&slot=ss', slot: 'ss', charge: false },
  ...(['pod-launcher', 'salad-slinger', 'chili-blaster', 'popcorn-mortar', 'root-drill'] as const).flatMap((v): Shot[] => (['s1', 'ss'] as const).map((slot) => ({
    name: `${v}-${slot}`, title: `${v} ${slot.toUpperCase()}`, query: `vehicle=${v}&slot=${slot}`, slot, charge: false,
  }))),
  { name: 'release-cratetank-s1', title: 'Release: Crate Tank S1 after a 1 s charge', query: 'vehicle=crate-tank&slot=s1&charge=1', slot: 's1', charge: true },
];

const outDir = process.argv[2];
if (!outDir) {
  console.error('usage: npx tsx e2e/fx-capture.ts <outDir>');
  process.exit(1);
}
const out = resolve(outDir);
mkdirSync(join(out, 'frames'), { recursive: true });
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

async function openLab(page: Page, base: string, query: string): Promise<void> {
  await page.goto(`${base}/fx-lab.html?${query}`);
  await page.waitForFunction(() => (window as LabWindow).fxLab?.ready === true);
  // The frames are of the game, not the lab's panel.
  await page.addStyleTag({ content: '.fx-lab { display: none !important; }' });
}

/** 12 frames on the held lab clock, 60 ms apart, from 60 ms before the first impact (or the launch). */
async function strip(browser: Browser, base: string, size: keyof typeof SIZES, shot: Shot): Promise<void> {
  const context = await browser.newContext(SIZES[size]);
  await context.addInitScript('window.__name = (f) => f');
  const page = await context.newPage();
  await openLab(page, base, shot.query);
  await page.evaluate((ms) => {
    const l = (window as LabWindow).fxLab!;
    l.hold();
    l.step(ms);
  }, SETTLE_MS);
  await page.waitForTimeout(HUD_SETTLE_REAL_MS);
  let info: ShotInfo;
  if (shot.charge) {
    await page.evaluate(() => (window as LabWindow).fxLab!.charge());
    await page.evaluate((ms) => (window as LabWindow).fxLab!.step(ms), CHARGE_MS + RELEASE_BEAT_MS);
    info = await page.evaluate(() => (window as LabWindow).fxLab!.release());
  } else {
    info = await page.evaluate((slot) => (window as LabWindow).fxLab!.fire(slot), shot.slot);
  }
  const from = shot.charge ? info.launchMs : (info.firstImpactMs ?? info.launchMs) - STEP_MS;
  await page.evaluate((t) => (window as LabWindow).fxLab!.stepTo(t), info.start + from);
  const frames: { png: string; label: string }[] = [];
  for (let i = 0; i < FRAMES; i++) {
    const ms = from + i * STEP_MS;
    const png = await page.screenshot({ scale: 'css' });
    writeFileSync(join(out, 'frames', `${shot.name}-${size}-${String(i).padStart(2, '0')}.png`), png);
    const ref = shot.charge ? `launch +${ms - info.launchMs}` : `impact ${signed(ms - (info.firstImpactMs ?? 0))}`;
    frames.push({ png: png.toString('base64'), label: `${ms} ms (${ref})` });
    if (i < FRAMES - 1) await page.evaluate((step) => (window as LabWindow).fxLab!.step(step), STEP_MS);
  }
  await context.close();
  const vp = SIZES[size].viewport!;
  const what = shot.charge ? 'from the launch' : `from 60 ms before the first impact (${info.firstImpactMs} ms)`;
  const title = `${shot.title} · ${size} ${vp.width}×${vp.height} · power ${info.power} · ${FRAMES} frames, ${STEP_MS} ms of shot time apart, ${what}`;
  await compose(browser, join(out, `strip-${shot.name}-${size}.png`), title, frames, vp.width, vp.height);
  console.log(`strip-${shot.name}-${size}.png`);
}

const signed = (n: number): string => (n < 0 ? `−${-n}` : `+${n}`);

/** One row of cells (the art-review strip format: white gutters, a label under each cell), plus a title. */
async function compose(
  browser: Browser, file: string, title: string, frames: { png: string; label: string }[], w: number, h: number,
): Promise<void> {
  const page = await browser.newPage();
  const data = await page.evaluate(async ({ title, frames, cellW, cellH }) => {
    const GAP = 8;
    const TITLE = 30;
    const LABEL = 24;
    const c = document.createElement('canvas');
    c.width = frames.length * (cellW + GAP) - GAP;
    c.height = TITLE + cellH + LABEL;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#2a1a10';
    g.font = '700 16px system-ui, sans-serif';
    g.fillText(title, 6, 20);
    g.font = '700 14px system-ui, sans-serif';
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i]!;
      const img = new Image();
      img.src = `data:image/png;base64,${f.png}`;
      await img.decode();
      const x = i * (cellW + GAP);
      g.drawImage(img, x, TITLE, cellW, cellH);
      g.fillStyle = '#2a1a10';
      g.fillText(f.label, x + 6, TITLE + cellH + 18);
    }
    return c.toDataURL('image/png').slice('data:image/png;base64,'.length);
  }, { title, frames, cellW: CELL_W, cellH: Math.round((CELL_W * h) / w) });
  writeFileSync(file, Buffer.from(data, 'base64'));
  await page.close();
}

/** The shot played live at 1× (the lab's auto shot), recorded with Playwright. */
async function video(browser: Browser, base: string, size: keyof typeof SIZES, shot: Shot): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'game-fx-video-'));
  try {
    const context = await browser.newContext({ ...SIZES[size], recordVideo: { dir, size: SIZES[size].viewport! } });
    await context.addInitScript('window.__name = (f) => f');
    const page = await context.newPage();
    await openLab(page, base, `${shot.query}&speed=1&auto=1`);
    await page.waitForFunction((tail) => {
      const l = (window as LabWindow).fxLab;
      return !!l?.lastShot && l.now() >= l.lastShot.start + l.lastShot.durationMs + tail;
    }, VIDEO_TAIL_MS, { timeout: 60_000 });
    await page.close();
    const name = `video-${shot.name}-${size}.webm`;
    await page.video()!.saveAs(join(out, name));
    await context.close();
    console.log(name);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const port = await freePort();
const server = await createServer({
  root: join(repo, 'client'),
  configFile: join(repo, 'client/vite.config.ts'),
  // Its own dependency cache, clear of any dev server running on this checkout.
  cacheDir: join(tmpdir(), 'game-fx-capture-vite'),
  logLevel: 'warn',
  server: { port, strictPort: true, host: '127.0.0.1', hmr: false },
});
await server.listen();
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch();
try {
  for (const size of ['desktop', 'phone'] as const) {
    for (const shot of SHOTS) {
      await strip(browser, base, size, shot);
      await video(browser, base, size, shot);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(`captures written to ${out}`);
