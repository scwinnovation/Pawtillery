import type { TeamId } from '@game/shared';

/**
 * Team colours live in styles.css (`--team-a`, `--team-b` on :root): the room screen and the
 * battle HUD use them directly. These copies are only for when the stylesheet isn't loaded
 * (tests); a test keeps them equal to the CSS.
 */
export const TEAM_COLOR_FALLBACK: Readonly<Record<TeamId, string>> = { A: '#ff9a2a', B: '#3ea8ff' };

/** The team colours as the stylesheet defines them, for drawing on canvas. */
export function teamColors(): Record<TeamId, string> {
  const css = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return { A: read('--team-a', TEAM_COLOR_FALLBACK.A), B: read('--team-b', TEAM_COLOR_FALLBACK.B) };
}
