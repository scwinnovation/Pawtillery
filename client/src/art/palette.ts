import type { CoatId, ScarfId } from '@game/shared';

/** The one outline colour used for every inked edge. */
export const OUTLINE = '#2a1a10';

export interface CatColors {
  fur: string;
  shade: string;
  light: string;
  stripe: string;
  iris: string;
  muzzle: string;
  paw: string;
}

export const COAT_COLORS: Record<CoatId, CatColors> = {
  orange: { fur: '#ff9a2a', shade: '#e0741a', light: '#ffc777', stripe: '#d96a10', iris: '#29b8a3', muzzle: '#fff4e6', paw: '#fff4e6' },
  grey: { fur: '#9aa3b5', shade: '#717a8e', light: '#cdd4e2', stripe: '#626a7e', iris: '#ffc93a', muzzle: '#f2f4fa', paw: '#f2f4fa' },
  tuxedo: { fur: '#3b3546', shade: '#26212f', light: '#5e576c', stripe: '#3b3546', iris: '#b6f03a', muzzle: '#ffffff', paw: '#ffffff' },
  cream: { fur: '#f7ead2', shade: '#dcc6a2', light: '#fffaf0', stripe: '#e8d3b0', iris: '#4a8dff', muzzle: '#ffffff', paw: '#ffffff' },
};

export const SCARF_COLORS: Record<ScarfId, string> = {
  red: '#ff4d5e',
  blue: '#3ea8ff',
  yellow: '#ffcf3a',
  purple: '#b05cff',
  green: '#4fbf3c',
  pink: '#ff7ab0',
};

/** Shared material swatches: each is base, shade, highlight. */
export const C = {
  eye: '#1d1a2e',
  earPink: '#ffb3c6',
  blush: '#ff8fb4',
  nose: '#ff6f8e',
  strap: '#3a2a20',
  lens: '#8fe3ff',
  gold: '#ffcf3a',
  goldShade: '#d99a12',
  goggleRim: '#e0a412',
  steel: '#5a5f6e',
  steelDark: '#4a4f5e',
  steelDeep: '#33363f',
  card: '#e9ad6c',
  cardShade: '#cf8f4c',
  cardLight: '#f4d59c',
  cardDark: '#c48543',
  cardFlap: '#d99a58',
  cardInk: '#a8682f',
  wood: '#c48543',
  woodShade: '#9a6430',
  woodLight: '#e2b273',
  wicker: '#e2b273',
  wickerLine: '#b57d3e',
  wickerCross: '#c89150',
  blue: '#5ab8ff',
  blueShade: '#2f83cc',
  blueLight: '#a8dcff',
  pink: '#ff7ab0',
  pinkShade: '#d84a88',
  pinkLight: '#ffb3d1',
  yarn: '#9b7bff',
  yarnLine: '#6a4ad0',
  red: '#ff4d5e',
  redDeep: '#c8283a',
  white: '#ffffff',
  /** Open mouth (hurt, shout) and tongue. */
  mouth: '#8a2f3e',
  tongue: '#ff7a90',
  /** Charge glow at the muzzle, around a white core. */
  muzzleGlow: '#ffe27a',
} as const;
