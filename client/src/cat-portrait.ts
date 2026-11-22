/**
 * Small cat-head portrait for menus (coat swatches, member cards).
 * Adapted from the art-direction mockup's head rig. Task 16's art kit replaces this module;
 * keep its exports (`catPortrait`, `COAT_LABELS`, `SCARF_COLORS`) stable.
 */
import type { CatLook, CoatId, ScarfId } from '@paw/shared';

interface CoatColors { fur: string; shade: string; light: string; stripe: string; iris: string; muzzle: string }

const COAT_COLORS: Record<CoatId, CoatColors> = {
  orange: { fur: '#ff9a2a', shade: '#e0741a', light: '#ffc777', stripe: '#d96a10', iris: '#29b8a3', muzzle: '#fff4e6' },
  grey: { fur: '#9aa3b5', shade: '#717a8e', light: '#cdd4e2', stripe: '#626a7e', iris: '#ffc93a', muzzle: '#f2f4fa' },
  tuxedo: { fur: '#3b3546', shade: '#26212f', light: '#5e576c', stripe: '#3b3546', iris: '#b6f03a', muzzle: '#ffffff' },
  cream: { fur: '#f7ead2', shade: '#dcc6a2', light: '#fffaf0', stripe: '#e8d3b0', iris: '#4a8dff', muzzle: '#ffffff' },
};

export const COAT_LABELS: Record<CoatId, string> = {
  orange: 'Orange tabby',
  grey: 'Grey tabby',
  tuxedo: 'Tuxedo',
  cream: 'Cream',
};

export const SCARF_COLORS: Record<ScarfId, string> = {
  red: '#ff4d5e',
  blue: '#3ea8ff',
  yellow: '#ffcf3a',
  purple: '#b05cff',
  green: '#4fbf3c',
  pink: '#ff7ab0',
};

const INK = '#2a1a10';
const HEAD =
  'M-34 -96 C-36 -122 -18 -134 0 -134 C18 -134 36 -122 34 -96 C36 -90 40 -86 34 -82 C30 -72 14 -66 0 -66 C-14 -66 -30 -72 -34 -82 C-40 -86 -36 -90 -34 -96Z';

function headSvg(c: CoatColors, scarf: string): string {
  return `
  <g stroke="${INK}" stroke-linejoin="round" stroke-linecap="round">
    <path d="M-30 -110 L-38 -148 L-6 -128Z" fill="${c.fur}" stroke-width="3"/>
    <path d="M-27 -115 L-32 -139 L-13 -127Z" fill="#ffb3c6" stroke="none"/>
    <path d="M30 -110 L38 -148 L6 -128Z" fill="${c.fur}" stroke-width="3"/>
    <path d="M27 -115 L32 -139 L13 -127Z" fill="#ffb3c6" stroke="none"/>
    <path d="${HEAD}" fill="${c.fur}" stroke="none"/>
    <path d="M34 -96 C36 -90 40 -86 34 -82 C30 -72 14 -66 0 -66 C16 -72 27 -82 27 -98 C28 -110 24 -120 18 -128 C30 -122 36 -110 34 -96Z" fill="${c.shade}" stroke="none"/>
    <ellipse cx="-17" cy="-121" rx="9" ry="4" transform="rotate(-25 -17 -121)" fill="${c.light}" stroke="none"/>
    <path d="M-6 -134 L-3 -121 L0 -134Z M6 -134 L5 -123 L11 -132Z M-14 -132 L-10 -122 L-8 -133Z" fill="${c.stripe}" stroke="none"/>
    <path d="M-36 -92 L-26 -90 M-37 -86 L-27 -86 M38 -90 L30 -89" stroke="${c.stripe}" stroke-width="2.5"/>
    <path d="${HEAD}" fill="none" stroke-width="3"/>
    <path d="M-33 -110 C-15 -120 15 -120 33 -110" fill="none" stroke="#3a2a20" stroke-width="5"/>
    <circle cx="-11" cy="-117" r="8.5" fill="#8fe3ff" stroke="#e0a412" stroke-width="3.5"/>
    <circle cx="11" cy="-117" r="8.5" fill="#8fe3ff" stroke="#e0a412" stroke-width="3.5"/>
    <path d="M-15 -121 a5 5 0 0 1 5 -2 M7 -121 a5 5 0 0 1 5 -2" fill="none" stroke="#fff" stroke-width="2"/>
    <ellipse cx="5" cy="-80" rx="13" ry="8" fill="${c.muzzle}" stroke="none"/>
    <ellipse cx="-9" cy="-95" rx="7.5" ry="10.5" fill="#1d1a2e" stroke-width="1.5"/>
    <ellipse cx="16" cy="-95" rx="7.5" ry="10.5" fill="#1d1a2e" stroke-width="1.5"/>
    <ellipse cx="-8" cy="-91" rx="5.5" ry="6" fill="${c.iris}" stroke="none"/>
    <ellipse cx="17" cy="-91" rx="5.5" ry="6" fill="${c.iris}" stroke="none"/>
    <circle cx="-10" cy="-99" r="3.4" fill="#fff" stroke="none"/><circle cx="15" cy="-99" r="3.4" fill="#fff" stroke="none"/>
    <circle cx="-6" cy="-89" r="1.5" fill="#fff" stroke="none"/><circle cx="19" cy="-89" r="1.5" fill="#fff" stroke="none"/>
    <ellipse cx="-20" cy="-82" rx="5.5" ry="2.8" fill="#ff8fb4" opacity=".65" stroke="none"/>
    <ellipse cx="28" cy="-82" rx="5.5" ry="2.8" fill="#ff8fb4" opacity=".65" stroke="none"/>
    <path d="M2 -85 L9 -85 L5.5 -81Z" fill="#ff6f8e" stroke-width="1.3"/>
    <path d="M-1 -78 q3.2 4 6.5 0 q3.2 4 6.5 0" fill="none" stroke-width="1.7"/>
    <path d="M-26 -80 l-14 -3 M-26 -76 l-13 2 M32 -80 l12 -3 M32 -76 l11 2" stroke-width="1.3"/>
    <path d="M-22 -66 C-40 -64 -52 -76 -70 -70 L-64 -58 C-50 -64 -40 -56 -22 -58Z" fill="${scarf}" stroke-width="2.5"/>
    <path d="M-28 -72 C-10 -62 10 -62 28 -72 L26 -62 C10 -54 -10 -54 -26 -62Z" fill="${scarf}" stroke-width="2.5"/>
    <path d="M8 -60 C16 -61 22 -63 26 -66 L26 -62 C18 -57 12 -56 6 -56Z" fill="#000" opacity=".18" stroke="none"/>
  </g>`;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** An inline SVG cat head wearing `look`. Size it with CSS (`width`/`height`). */
export function catPortrait(look: CatLook, label = `${COAT_LABELS[look.coat]} cat`): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '-56 -156 112 104');
  svg.setAttribute('class', 'cat-portrait');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  svg.innerHTML = headSvg(COAT_COLORS[look.coat], SCARF_COLORS[look.scarf]);
  return svg;
}
