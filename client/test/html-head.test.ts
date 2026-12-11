import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GAME_NAME } from '@game/shared';
import { FAVICON_SVG, htmlHead, transformHead } from '../html-head';

const page = (name: string) => {
  const filename = resolve(__dirname, '..', name);
  return transformHead(readFileSync(filename, 'utf8'), filename);
};

describe('the pages’ <head> (title and tab icon before any script runs)', () => {
  test.each([
    ['index.html', GAME_NAME],
    ['art.html', `${GAME_NAME} art kit`],
    ['fx-lab.html', `${GAME_NAME} FX lab`],
  ])('%s gets the title "%s" and the tab icon', (name, title) => {
    const doc = new DOMParser().parseFromString(page(name), 'text/html');
    expect([...doc.querySelectorAll('title')].map((t) => t.textContent)).toEqual([title]);
    const icons = doc.querySelectorAll<HTMLLinkElement>('link[rel="icon"]');
    expect(icons).toHaveLength(1);
    expect(decodeURIComponent(icons[0]!.getAttribute('href')!)).toBe(`data:image/svg+xml,${FAVICON_SVG}`);
  });

  test('the source pages hold no icon of their own (the paw print is gone)', () => {
    for (const name of ['index.html', 'art.html', 'fx-lab.html']) {
      expect(readFileSync(resolve(__dirname, '..', name), 'utf8')).not.toMatch(/rel="icon"/);
    }
  });

  test('the icon is an avocado half: skin, flesh and pit in the ink outline', () => {
    const svg = new DOMParser().parseFromString(FAVICON_SVG, 'image/svg+xml').documentElement;
    expect(svg.getAttribute('viewBox')).toBe('0 0 32 32');
    const fills = [...svg.querySelectorAll('[fill]')].map((e) => e.getAttribute('fill'));
    expect(fills).toEqual(expect.arrayContaining(['#3d6a28', '#d8eb8e', '#a5643a']));
    expect(svg.querySelector('[stroke="#2a1a10"]')).not.toBeNull();
  });

  test('a page without an empty <title> fails loudly rather than shipping untitled', () => {
    expect(() => transformHead('<html><head></head></html>', '/x/index.html')).toThrow(/title/);
  });

  test('the Vite plugin runs the same transform', () => {
    const plugin = htmlHead();
    expect(plugin.name).toBe('game-html-head');
    const hook = plugin.transformIndexHtml as { order: string; handler: (html: string, ctx: { filename: string }) => string };
    expect(hook.order).toBe('pre');
    expect(hook.handler('<head><title></title></head>', { filename: '/c/art.html' }))
      .toBe(transformHead('<head><title></title></head>', '/c/art.html'));
  });
});
