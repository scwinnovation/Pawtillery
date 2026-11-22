import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { TEAM_COLOR_FALLBACK, teamColors } from '../src/team-colors';

afterEach(() => {
  document.documentElement.removeAttribute('style');
});

describe('team colours', () => {
  test('come from the stylesheet variables the room screen uses', () => {
    document.documentElement.style.setProperty('--team-a', '#123456');
    document.documentElement.style.setProperty('--team-b', ' #abcdef ');
    expect(teamColors()).toEqual({ A: '#123456', B: '#abcdef' });
  });

  test('fall back to the same values as styles.css when it is not loaded', () => {
    expect(teamColors()).toEqual(TEAM_COLOR_FALLBACK);
    const css = readFileSync(resolve(__dirname, '../src/styles.css'), 'utf8');
    const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
    expect(root).toContain(`--team-a: ${TEAM_COLOR_FALLBACK.A};`);
    expect(root).toContain(`--team-b: ${TEAM_COLOR_FALLBACK.B};`);
    // Team A orange, team B blue, everywhere (no battle-only palette).
    expect(TEAM_COLOR_FALLBACK).toEqual({ A: '#ff9a2a', B: '#3ea8ff' });
    expect(css).not.toMatch(/--team-[ab]-battle/);
  });
});
