import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { RANK_TIERS, type RankBadge } from '@game/shared';
import { mockContext } from './mock-canvas';
import { OUTLINE } from '../src/art/palette';

/** Counts constructions so the test can tell whether paths are rebuilt per draw. */
let pathsBuilt = 0;
class CountingPath2D {
  constructor(public readonly d?: unknown) {
    pathsBuilt++;
  }
}

/**
 * The shared mock keeps property writes but has no state stack: model `save`/`restore` for the
 * state this test cares about, and record the deepest unbalanced `restore`.
 */
function stateContext() {
  const m = mockContext();
  const props = m.ctx as unknown as Record<string, unknown>;
  props.globalAlpha = 1;
  props.globalCompositeOperation = 'source-over';
  const stack: [unknown, unknown][] = [];
  let underflow = false;
  props.save = () => {
    m.calls.push('save');
    stack.push([props.globalAlpha, props.globalCompositeOperation]);
  };
  props.restore = () => {
    m.calls.push('restore');
    const top = stack.pop();
    if (!top) underflow = true;
    else [props.globalAlpha, props.globalCompositeOperation] = top;
  };
  return { ...m, props, depth: () => stack.length, underflow: () => underflow };
}

type RankModule = typeof import('../src/art/rank');
let drawRankBadge: RankModule['drawRankBadge'];
let rankBadgeCanvas: RankModule['rankBadgeCanvas'];
let outlineWidth: RankModule['outlineWidth'];
let BADGE_CACHE_MAX: number;

beforeAll(async () => {
  (globalThis as { Path2D?: unknown }).Path2D = CountingPath2D;
  ({ drawRankBadge, rankBadgeCanvas, outlineWidth, BADGE_CACHE_MAX } = await import('../src/art/rank'));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const BADGES: [string, RankBadge][] = [
  ...RANK_TIERS.map((t): [string, RankBadge] => [t.name, { tier: t.id, unranked: false }]),
  ['Unranked', { tier: 'sapling', unranked: true }],
];

describe('drawRankBadge', () => {
  test.each(BADGES)('%s draws a full badge and leaves the canvas state as it found it', (_name, badge) => {
    for (const size of [16, 20, 28, 64, 128]) {
      const c = stateContext();
      expect(() => drawRankBadge(c.ctx, badge, 40, 50, size)).not.toThrow();
      if (size >= 64) expect(c.calls.length).toBeGreaterThan(20);
      expect(c.calls.filter((k) => k === 'save').length).toBe(c.calls.filter((k) => k === 'restore').length);
      expect(c.depth()).toBe(0);
      expect(c.underflow()).toBe(false);
      expect(c.props.globalAlpha).toBe(1);
      expect(c.props.globalCompositeOperation).toBe('source-over');
      // It paints: fills and inked outlines.
      expect(c.calls).toContain('fill');
      expect(c.calls).toContain('stroke');
    }
  });

  test.each(BADGES)('%s drops inner detail below 28 px', (_name, badge) => {
    const small = stateContext();
    const big = stateContext();
    drawRankBadge(small.ctx, badge, 0, 0, 20);
    drawRankBadge(big.ctx, badge, 0, 0, 64);
    expect(small.calls.length).toBeLessThan(big.calls.length);
  });

  test.each(BADGES)('%s switches to full detail at exactly 28 px', (_name, badge) => {
    const count = (size: number) => {
      const c = stateContext();
      drawRankBadge(c.ctx, badge, 0, 0, size);
      return c.calls.length;
    };
    // Only the detail level depends on size, so 28 px draws everything 64 px does.
    expect(count(28)).toBe(count(64));
    expect(count(27)).toBeLessThan(count(28));
    expect(count(16)).toBe(count(27));
  });

  test('every tier draws something different', () => {
    const traces = BADGES.map(([, badge]) => {
      const c = stateContext();
      drawRankBadge(c.ctx, badge, 0, 0, 64);
      return c.calls.join(',');
    });
    expect(new Set(traces).size).toBe(BADGES.length);
  });

  test('small outlines snap to whole device pixels for the current transform', () => {
    for (const size of [16, 20, 24, 27]) {
      for (const scale of [1, 1.5, 2, 3]) {
        const device = outlineWidth(size, scale) * scale;
        expect(device, `${size} px at ${scale}x`).toBeCloseTo(Math.round(device), 9);
        expect(device).toBeGreaterThanOrEqual(1);
      }
    }
    // Large badges keep their proportional outline.
    expect(outlineWidth(64, 1)).toBe(outlineWidth(64, 2));
    expect(outlineWidth(20, Number.NaN)).toBe(1);

    for (const scale of [1, 2]) {
      const c = stateContext();
      c.props.getTransform = () => ({ a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 });
      const outlines: number[] = [];
      c.props.stroke = () => {
        c.calls.push('stroke');
        if (c.props.strokeStyle === OUTLINE) outlines.push(c.props.lineWidth as number);
      };
      drawRankBadge(c.ctx, { tier: 'seed', unranked: false }, 10, 10, 20);
      // Badge units are 1/100 of the size: the outer outline is the snapped width in those units.
      expect(outlines.some((w) => Math.abs(w * 0.2 - outlineWidth(20, scale)) < 1e-9)).toBe(true);
    }
  });

  test('paths are built once, at first use, and reused afterwards', () => {
    for (const [, badge] of BADGES) for (const size of [20, 64]) drawRankBadge(stateContext().ctx, badge, 0, 0, size);
    const warm = pathsBuilt;
    expect(warm).toBeGreaterThan(0);
    for (const [, badge] of BADGES) for (const size of [20, 64, 128]) drawRankBadge(stateContext().ctx, badge, 0, 0, size);
    expect(pathsBuilt).toBe(warm);
  });
});

describe('rank art source', () => {
  test('has no paw or cat helpers left', () => {
    const src = readFileSync(resolve(__dirname, '../src/art/rank.ts'), 'utf8');
    const idents = new Set(src.match(/[A-Za-z_$][\w$]*/g) ?? []);
    // The old tier helpers and their path-constant prefixes.
    const OLD_HELPERS = ['kitten', 'alleyCat', 'houseCat', 'tomcat', 'prowler', 'nightHunter', 'bigCat', 'lionHeart', 'paw', 'earStar'];
    for (const name of OLD_HELPERS) expect(idents.has(name), name).toBe(false);
    for (const id of idents) expect(id, id).not.toMatch(/^(KITTEN|ALLEY|HOUSE|TOM|PROWL|NIGHT|BIG|LION)_/);
    // Every word, in code or comments, split at camelCase and snake_case boundaries. ("Ear" is not
    // listed: wheat has ears.)
    const words = new Set(
      (src.match(/[A-Za-z]+/g) ?? []).flatMap((w) => w.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(' ')),
    );
    const CAT_WORDS = [
      'paw', 'paws', 'pawprint', 'kitten', 'cat', 'cats', 'tomcat', 'prowler', 'lion', 'whisker', 'whiskers',
      'fang', 'fangs', 'mane', 'tiger', 'claw', 'claws', 'meow', 'collar',
    ];
    for (const w of CAT_WORDS) expect(words.has(w), w).toBe(false);
  });
});

describe('rankBadgeCanvas', () => {
  /** Each canvas gets its own mock context; returns them in creation order. */
  function stubCanvases() {
    const made: { canvas: HTMLCanvasElement; m: ReturnType<typeof mockContext> }[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      const m = mockContext();
      made.push({ canvas: this, m });
      return m.ctx as never;
    });
    return made;
  }

  test('is a labelled, DPR-sized canvas (DPR capped at 2)', () => {
    stubCanvases();
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(3);
    const el = rankBadgeCanvas({ tier: 'harvest', unranked: false }, 20);
    expect(el.tagName).toBe('CANVAS');
    expect(el.width).toBe(40);
    expect(el.height).toBe(40);
    expect(el.style.width).toBe('20px');
    expect(el.style.height).toBe('20px');
    expect(el.getAttribute('role')).toBe('img');
    expect(el.getAttribute('aria-label')).toBe('Harvest');
    expect(rankBadgeCanvas({ tier: 'harvest', unranked: true }, 20).getAttribute('aria-label')).toBe('Unranked');
  });

  test('renders each bitmap once and hands out fresh copies of it', () => {
    const made = stubCanvases();
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1);
    const badge: RankBadge = { tier: 'prize-pumpkin', unranked: false };
    const a = rankBadgeCanvas(badge, 33);
    const b = rankBadgeCanvas(badge, 33);
    expect(a).not.toBe(b);
    // One hidden source canvas rendered with paths, then each copy only blits it.
    const sources = made.filter(({ canvas }) => canvas !== a && canvas !== b);
    expect(sources).toHaveLength(1);
    expect(sources[0]!.m.calls).toContain('fill');
    for (const el of [a, b]) {
      const copy = made.find(({ canvas }) => canvas === el)!;
      expect(copy.m.calls).toEqual(['drawImage']);
      expect(copy.m.drawImages[0]![0]).toBe(sources[0]!.canvas);
    }
    // A different size or DPR is a different bitmap.
    rankBadgeCanvas(badge, 64);
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2);
    rankBadgeCanvas(badge, 33);
    expect(made.filter(({ m }) => m.calls.includes('fill'))).toHaveLength(3);
  });
});

describe('rankBadgeCanvas sizes and cache', () => {
  function stubCanvases() {
    const made: ReturnType<typeof mockContext>[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      const m = mockContext();
      made.push(m);
      return m.ctx as never;
    });
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1);
    return { made, renders: () => made.filter((m) => m.calls.includes('fill')).length };
  }

  test('rounds the size to whole CSS px, so near sizes share one bitmap', () => {
    const { renders } = stubCanvases();
    const badge: RankBadge = { tier: 'seedling', unranked: false };
    for (const size of [23.6, 24, 24.4]) {
      const el = rankBadgeCanvas(badge, size);
      expect(el.width).toBe(24);
      expect(el.style.width).toBe('24px');
    }
    expect(renders()).toBe(1);
  });

  test.each([0, -5, 0.4, Number.NaN, Number.POSITIVE_INFINITY])('size %s gives an empty labelled canvas, uncached', (size) => {
    const { made } = stubCanvases();
    const badge: RankBadge = { tier: 'sapling', unranked: false };
    let el!: HTMLCanvasElement;
    expect(() => (el = rankBadgeCanvas(badge, size))).not.toThrow();
    expect(el.width).toBe(0);
    expect(el.height).toBe(0);
    expect(el.getAttribute('role')).toBe('img');
    expect(el.getAttribute('aria-label')).toBe('Sapling');
    expect(made).toHaveLength(0);
  });

  test(`keeps at most BADGE_CACHE_MAX bitmaps, dropping the least recently used`, () => {
    const { renders } = stubCanvases();
    const badge: RankBadge = { tier: 'golden-harvest', unranked: false };
    expect(BADGE_CACHE_MAX).toBe(64);
    // Sizes no other test uses, enough to push everything older out.
    for (let size = 200; size < 200 + BADGE_CACHE_MAX; size++) rankBadgeCanvas(badge, size);
    expect(renders()).toBe(BADGE_CACHE_MAX);
    rankBadgeCanvas(badge, 200); // a hit, and now the most recently used
    expect(renders()).toBe(BADGE_CACHE_MAX);
    rankBadgeCanvas(badge, 300); // a full cache: evicts 201, the least recently used
    expect(renders()).toBe(BADGE_CACHE_MAX + 1);
    rankBadgeCanvas(badge, 200);
    expect(renders()).toBe(BADGE_CACHE_MAX + 1);
    rankBadgeCanvas(badge, 201);
    expect(renders()).toBe(BADGE_CACHE_MAX + 2);
  });
});

describe('rankBadgeEl', () => {
  test('wraps the 20 px badge canvas in a span; the canvas has the tier name as its tooltip', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => mockContext().ctx as never);
    const { rankBadgeEl } = await import('../src/rank-badge');
    const el = rankBadgeEl({ tier: 'bloom', unranked: false });
    expect(el.tagName).toBe('SPAN');
    expect(el.classList.contains('rank-badge')).toBe(true);
    // The title sits on the labelled canvas, not the wrapper, so the name isn't announced twice.
    expect(el.hasAttribute('title')).toBe(false);
    const canvas = el.querySelector('canvas')!;
    expect(canvas.title).toBe('Bloom');
    expect(canvas.style.width).toBe('20px');
    expect(canvas.getAttribute('aria-label')).toBe('Bloom');

    const unranked = rankBadgeEl({ tier: 'bloom', unranked: true });
    expect(unranked.classList.contains('unranked')).toBe(true);
    expect(unranked.querySelector('canvas')!.title).toMatch(/^Unranked: play 5 ranked matches/);
    expect(unranked.querySelector('canvas')!.getAttribute('aria-label')).toBe('Unranked');
  });
});
