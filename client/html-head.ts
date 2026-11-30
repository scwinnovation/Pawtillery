import { basename } from 'node:path';
import type { Plugin } from 'vite';
import { GAME_NAME } from '../shared/src/brand';

/** The tab icon: an avocado half (skin, flesh, pit) in the game's ink outline, 32×32. */
export const FAVICON_SVG =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'>" +
  "<path d='M16 1.5C10.5 1.5 8.6 7.5 7.4 12.6 5.6 19.6 5.8 30.5 16 30.5S26.4 19.6 24.6 12.6C23.4 7.5 21.5 1.5 16 1.5Z' fill='#3d6a28' stroke='#2a1a10' stroke-width='2'/>" +
  "<path d='M16 4.8C12.3 4.8 11.1 9.5 10.2 13.4 8.8 19.3 9.2 27.3 16 27.3S23.2 19.3 21.8 13.4C20.9 9.5 19.7 4.8 16 4.8Z' fill='#d8eb8e'/>" +
  "<circle cx='16' cy='19.5' r='5' fill='#a5643a' stroke='#2a1a10' stroke-width='1.6'/>" +
  "<circle cx='14.4' cy='17.8' r='1.5' fill='#d39a68'/>" +
  '</svg>';

/** Each page's title, by file name: the game's name, or a dev tool named after it. */
const TITLES: Record<string, string> = {
  'index.html': GAME_NAME,
  'art.html': `${GAME_NAME} art kit`,
  'fx-lab.html': `${GAME_NAME} FX lab`,
};

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Fills the page's empty `<title></title>` with its title and adds the tab icon before `</head>`,
 * so the tab reads right before any script runs. `filename` is the page's path (only its base name
 * counts). Throws if the page has no empty title to fill.
 */
export function transformHead(html: string, filename: string): string {
  const title = TITLES[basename(filename)] ?? GAME_NAME;
  if (!html.includes('<title></title>')) throw new Error(`${filename}: no empty <title></title> to fill`);
  const icon = `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(FAVICON_SVG)}" />`;
  return html.replace('<title></title>', `<title>${escapeHtml(title)}</title>`).replace('</head>', `  ${icon}\n  </head>`);
}

/** The Vite plugin: `transformHead` on every HTML page, in dev and in the build. */
export function htmlHead(): Plugin {
  return {
    name: 'game-html-head',
    transformIndexHtml: { order: 'pre', handler: (html, ctx) => transformHead(html, ctx.filename) },
  };
}
