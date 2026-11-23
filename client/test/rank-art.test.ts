import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { RANK_TIERS, type RankBadge } from '@paw/shared';
import { mockContext } from './mock-canvas';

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

let drawRankBadge: typeof import('../src/art/rank').drawRankBadge;
let rankBadgeCanvas: typeof import('../src/art/rank').rankBadgeCanvas;

beforeAll(async () => {
  (globalThis as { Path2D?: unknown }).Path2D = CountingPath2D;
  ({ drawRankBadge, rankBadgeCanvas } = await import('../src/art/rank'));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const BADGES: [string, RankBadge][] = [
  ...RANK_TIERS.map((t): [string, RankBadge] => [t.name, { tier: t.id, unranked: false }]),
  ['Unranked', { tier: 'tomcat', unranked: true }],
];

describe('drawRankBadge', () => {
  test.each(BADGES)('%s draws a full badge and leaves the canvas state as it found it', (_name, badge) => {
    for (const size of [16, 20, 64, 128]) {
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

  test('every tier draws something different', () => {
    const traces = BADGES.map(([, badge]) => {
      const c = stateContext();
      drawRankBadge(c.ctx, badge, 0, 0, 64);
      return c.calls.join(',');
    });
    expect(new Set(traces).size).toBe(BADGES.length);
  });

  test('paths are built once, at first use, and reused afterwards', () => {
    for (const [, badge] of BADGES) for (const size of [20, 64]) drawRankBadge(stateContext().ctx, badge, 0, 0, size);
    const warm = pathsBuilt;
    expect(warm).toBeGreaterThan(0);
    for (const [, badge] of BADGES) for (const size of [20, 64, 128]) drawRankBadge(stateContext().ctx, badge, 0, 0, size);
    expect(pathsBuilt).toBe(warm);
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
    const el = rankBadgeCanvas({ tier: 'night-hunter', unranked: false }, 20);
    expect(el.tagName).toBe('CANVAS');
    expect(el.width).toBe(40);
    expect(el.height).toBe(40);
    expect(el.style.width).toBe('20px');
    expect(el.style.height).toBe('20px');
    expect(el.getAttribute('role')).toBe('img');
    expect(el.getAttribute('aria-label')).toBe('Night Hunter');
    expect(rankBadgeCanvas({ tier: 'night-hunter', unranked: true }, 20).getAttribute('aria-label')).toBe('Unranked');
  });

  test('renders each bitmap once and hands out fresh copies of it', () => {
    const made = stubCanvases();
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(1);
    const badge: RankBadge = { tier: 'big-cat', unranked: false };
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

describe('rankBadgeEl', () => {
  test('wraps the 20 px badge canvas in a span with the tier name as its tooltip', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => mockContext().ctx as never);
    const { rankBadgeEl } = await import('../src/rank-badge');
    const el = rankBadgeEl({ tier: 'prowler', unranked: false });
    expect(el.tagName).toBe('SPAN');
    expect(el.classList.contains('rank-badge')).toBe(true);
    expect(el.title).toBe('Prowler');
    const canvas = el.querySelector('canvas')!;
    expect(canvas.style.width).toBe('20px');
    expect(canvas.getAttribute('aria-label')).toBe('Prowler');

    const unranked = rankBadgeEl({ tier: 'prowler', unranked: true });
    expect(unranked.classList.contains('unranked')).toBe(true);
    expect(unranked.title).toMatch(/^Unranked/);
    expect(unranked.querySelector('canvas')!.getAttribute('aria-label')).toBe('Unranked');
  });
});
