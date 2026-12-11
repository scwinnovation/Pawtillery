/**
 * The battle HUD: a DOM overlay over the canvas. `update` takes the whole state and only touches
 * the DOM where something changed, so the scene can call it often.
 *
 * The controls are plain buttons with data attributes, wired by one delegated listener each in
 * `installTouch`: ◀ ▶ (`data-walk`, bottom left) and FIRE (`data-fire`, bottom right) for touch
 * screens, S1/S2/SS (`data-slot`) and the item bar (`data-item`) for everyone. On a battle root
 * marked `.touch` (coarse pointer) the touch buttons show; otherwise keyboard hints do.
 */
import { ITEMS, MOVE_GAUGE, SS_MAX, type ItemId, type ShotSlot, type TeamId, type Wind } from '@game/shared';
import { h } from '../dom';
import { ITEM_ICON } from '../items-ui';
import type { Box } from './letter-layout';

export interface HudOrderEntry { unitId: string; nickname: string; team: TeamId; delay: number }
export interface HudMinimapEntry { x: number; team: TeamId; alive: boolean }

export interface HudState {
  wind: Wind;
  secondsLeft: number;
  angle: number;
  power: number;
  lastPower: number | null;
  moveLeft: number;
  ss: number;
  slot: ShotSlot;
  items: ItemId[];
  itemUsed: ItemId | null;
  myTurn: boolean;
  suddenDeath: boolean;
  /** Units in turn order, the current one first. */
  order: HudOrderEntry[];
  minimap: HudMinimapEntry[];
  /** My vehicle's weapon names (shown next to S1/S2/SS where there is room). */
  shotNames?: Record<ShotSlot, string>;
  /** FIRE (or Space) is held. */
  charging: boolean;
  /** The player moved the camera: offer to recenter it. */
  freeLook: boolean;
}

export type CalloutKind = 'turn' | 'mine';

const SLOTS: ShotSlot[] = ['s1', 's2', 'ss'];
const SLOT_LABEL: Record<ShotSlot, string> = { s1: 'S1', s2: 'S2', ss: 'SS' };
/** The keyboard keys shown on the buttons (input-keyboard.ts reads the same positions). */
const SLOT_KEY: Record<ShotSlot, string> = { s1: '1', s2: '2', ss: '3' };
const ITEM_KEY = ['Z', 'X', 'C', 'V', 'B', 'N'];
/** At most this many chips in the turn-order strip. */
const ORDER_CHIPS = 6;

/** Sets a property only when it changes (cheap, and keeps style recalcs down). */
function set<T extends object, K extends keyof T>(obj: T, key: K, value: T[K]): void {
  if (obj[key] !== value) obj[key] = value;
}

export class Hud {
  readonly el: HTMLElement;
  /** Bottom left: ◀ ▶ on touch screens, the key hints otherwise. */
  readonly moveSlot: HTMLElement;
  /** Bottom right: FIRE on touch screens. */
  readonly fireSlot: HTMLElement;
  /** Top right, next to the timer (mute, Leave). */
  readonly menuSlot: HTMLElement;
  /** Top left, under the wind (the match chat). */
  readonly chatSlot: HTMLElement;
  readonly slotButtons: Record<ShotSlot, HTMLButtonElement>;
  readonly itemBar: HTMLElement;
  /** Bottom middle: the item bar over the dash (angle, power bar, gauges). */
  readonly center: HTMLElement;
  readonly fireButton: HTMLButtonElement;
  /** Shown while the camera is in free look; the scene wires it. */
  readonly recenterButton: HTMLButtonElement;

  private readonly windBadge: HTMLElement;
  private readonly windArrow: HTMLElement;
  private readonly windValue: HTMLElement;
  private readonly timer: HTMLElement;
  private readonly sdBadge: HTMLElement;
  private readonly sdBanner: HTMLElement;
  private readonly minimap: HTMLElement;
  private readonly order: HTMLElement;
  private readonly angleValue: HTMLElement;
  private readonly powerFill: HTMLElement;
  private readonly powerLast: HTMLElement;
  private readonly moveFill: HTMLElement;
  private readonly ssGauge: HTMLElement;
  private readonly ssFill: HTMLElement;
  private readonly itemUsedEl: HTMLElement;
  private readonly calloutEl: HTMLElement;
  private readonly slotNames: Record<ShotSlot, HTMLElement>;

  /** The top band's centre and right (minimap and turn order; timer and menu), and the bottom right (shots). */
  private readonly topCenter: HTMLElement;
  private readonly topRight: HTMLElement;
  private readonly shots: HTMLElement;

  private dots: HTMLElement[] = [];
  private itemsKey = '';
  private orderKey = '';
  private suddenDeath: boolean | null = null;
  private fireRing = '';

  constructor(root: HTMLElement, private readonly worldWidth = 2400) {
    this.windArrow = h('span', { class: 'hud-wind-arrow', 'aria-hidden': 'true' });
    this.windValue = h('span', { class: 'hud-wind-value' });
    this.windBadge = h('div', { class: 'hud-wind', role: 'img', 'aria-label': 'Wind' },
      h('span', { class: 'hud-wind-label' }, 'Wind'), h('span', { class: 'hud-wind-dial' }, this.windArrow), this.windValue);
    this.timer = h('div', { class: 'hud-timer', role: 'timer', 'aria-label': 'Seconds left' });
    this.sdBadge = h('div', { class: 'hud-sd-badge', hidden: true }, '⚡ Sudden death');
    this.menuSlot = h('div', { class: 'hud-menu-slot' });
    this.chatSlot = h('div', { class: 'hud-chat-slot' });
    this.minimap = h('div', { class: 'hud-minimap', 'aria-hidden': 'true' });
    this.order = h('ol', { class: 'hud-order', 'aria-label': 'Turn order' });

    this.angleValue = h('span', { class: 'hud-angle-value' });
    this.powerFill = h('span', { class: 'hud-power-fill' });
    this.powerLast = h('span', { class: 'hud-power-last', title: 'Last power' });
    this.moveFill = h('span', { class: 'hud-move-fill' });
    this.ssFill = h('span', { class: 'hud-ss-fill' });
    this.ssGauge = h('div', { class: 'hud-gauge hud-ss' },
      h('span', { class: 'hud-gauge-label' }, 'SS'), h('span', { class: 'hud-gauge-track' }, this.ssFill));
    this.itemUsedEl = h('span', { class: 'hud-item-used', hidden: true });
    this.itemBar = h('div', { class: 'hud-items', role: 'toolbar', 'aria-label': 'Items' });

    this.slotNames = { s1: h('span', { class: 'hud-slot-name' }), s2: h('span', { class: 'hud-slot-name' }), ss: h('span', { class: 'hud-slot-name' }) };
    this.slotButtons = Object.fromEntries(SLOTS.map((slot) => [slot, h('button', {
      type: 'button',
      class: `hud-slot hud-slot-${slot}`,
      dataset: { slot },
      'aria-pressed': 'false',
    }, h('span', { class: 'hud-slot-key' }, SLOT_LABEL[slot]), this.slotNames[slot],
      h('kbd', { class: 'hud-kbd', 'aria-hidden': 'true' }, SLOT_KEY[slot]))])) as Record<ShotSlot, HTMLButtonElement>;

    const walk = (dir: -1 | 1) => h('button', {
      type: 'button',
      class: 'hud-walk hud-touch-only',
      dataset: { walk: String(dir) },
      'aria-label': dir < 0 ? 'Walk left' : 'Walk right',
    }, dir < 0 ? '◀' : '▶');
    const hint = (keys: string, what: string) => h('span', { class: 'hud-key-hint' }, h('kbd', null, keys), what);
    this.moveSlot = h('div', { class: 'hud-move-slot' },
      walk(-1), walk(1),
      h('div', { class: 'hud-keys hud-desk-only', 'aria-label': 'Keys' },
        hint('← →', 'walk'), hint('↑ ↓', 'aim'), hint('Space', 'hold to fire')));
    this.fireButton = h('button', {
      type: 'button',
      class: 'hud-fire hud-touch-only',
      dataset: { fire: '' },
      'aria-label': 'Fire: hold to charge, release to shoot',
    }, h('span', { class: 'hud-fire-label' }, 'FIRE'), h('span', { class: 'hud-fire-sub' }, 'hold'));
    this.fireSlot = h('div', { class: 'hud-fire-slot' }, this.fireButton);
    this.recenterButton = h('button', {
      type: 'button',
      class: 'btn btn-small btn-plain hud-recenter',
      hidden: true,
      'aria-label': 'Recenter camera',
      title: 'Recenter camera',
    }, '◎');
    this.sdBanner = h('div', { class: 'hud-sd-banner', hidden: true, role: 'status' },
      h('strong', null, 'Sudden death!'), h('span', null, 'Every shot fires twice'));
    this.sdBanner.addEventListener('animationend', () => { this.sdBanner.hidden = true; });
    this.calloutEl = h('div', { class: 'hud-callout', role: 'status', 'aria-live': 'polite' });

    this.center = h('div', { class: 'hud-center' },
      h('div', { class: 'hud-items-row' }, this.itemBar, this.itemUsedEl),
      h('div', { class: 'hud-dash' },
        h('div', { class: 'hud-angle', 'aria-label': 'Angle' }, h('span', { class: 'hud-angle-icon', 'aria-hidden': 'true' }, '∠'), this.angleValue),
        h('div', { class: 'hud-meters' },
          h('div', { class: 'hud-power', role: 'meter', 'aria-label': 'Power', dataset: { powerBar: '' } },
            h('span', { class: 'hud-power-track' }, this.powerFill, this.powerLast)),
          h('div', { class: 'hud-gauges' },
            h('div', { class: 'hud-gauge hud-move' },
              h('span', { class: 'hud-gauge-label' }, 'Move'), h('span', { class: 'hud-gauge-track' }, this.moveFill)),
            this.ssGauge))));

    this.topCenter = h('div', { class: 'hud-top-center' }, this.minimap, this.order);
    this.topRight = h('div', { class: 'hud-top-right' }, this.recenterButton, this.timer, this.menuSlot);
    this.shots = h('div', { class: 'hud-shots' },
      h('div', { class: 'hud-slots', role: 'group', 'aria-label': 'Shot' }, SLOTS.map((s) => this.slotButtons[s])),
      this.fireSlot);
    this.el = h('div', { class: 'hud' },
      h('div', { class: 'hud-top' },
        h('div', { class: 'hud-top-left' }, this.windBadge, this.sdBadge, this.chatSlot),
        this.topCenter,
        this.topRight),
      this.sdBanner,
      this.calloutEl,
      h('div', { class: 'hud-bottom' },
        this.moveSlot,
        this.center,
        this.shots));
    root.appendChild(this.el);
  }

  /**
   * Where the HUD sits over the battle, for the comic word to keep off: boxes in px from (`ox`, `oy`)
   * (the canvas's top left) in a `w` × `h` view. The top band (wind, minimap and turn order, timer
   * and menu) and the bottom band (walk, items and dash, shots) span the view; the left column under
   * the top band (the sudden-death badge, the chat) is its own box. A part not laid out takes no room.
   * Reads the layout and allocates: call it when the layout may have changed, not per frame.
   */
  keepOffBoxes(ox: number, oy: number, w: number, h: number): Box[] {
    const out: Box[] = [];
    let top = -Infinity;
    for (const el of [this.windBadge, this.topCenter, this.topRight]) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) top = Math.max(top, r.bottom - oy);
    }
    if (top > 0) out.push({ x0: 0, y0: 0, x1: w, y1: top });
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const el of [this.sdBadge, this.chatSlot]) {
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) continue;
      x0 = Math.min(x0, r.left - ox);
      y0 = Math.min(y0, r.top - oy);
      x1 = Math.max(x1, r.right - ox);
      y1 = Math.max(y1, r.bottom - oy);
    }
    if (x1 > x0) out.push({ x0, y0, x1, y1 });
    let bottom = Infinity;
    for (const el of [this.moveSlot, this.center, this.shots]) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) bottom = Math.min(bottom, r.top - oy);
    }
    if (bottom < h) out.push({ x0: 0, y0: bottom, x1: w, y1: h });
    return out;
  }

  update(s: HudState): void {
    this.el.classList.toggle('idle', !s.myTurn);

    // Wind: the arrow points right at 0° and turns counter-clockwise (90° blows up).
    set(this.windValue, 'textContent', String(s.wind.strength));
    set(this.windArrow.style, 'transform', `rotate(${-s.wind.angleDeg}deg)`);
    this.windBadge.classList.toggle('calm', s.wind.strength === 0);
    this.windBadge.setAttribute('aria-label', `Wind ${s.wind.strength}`);

    set(this.timer, 'textContent', String(Math.max(0, s.secondsLeft)));
    this.timer.classList.toggle('low', s.secondsLeft <= 5);

    set(this.angleValue, 'textContent', `${Math.round(s.angle)}°`);
    set(this.powerFill.style, 'width', `${pct(s.power, 100)}%`);
    set(this.powerLast, 'hidden', s.lastPower === null);
    if (s.lastPower !== null) set(this.powerLast.style, 'left', `${pct(s.lastPower, 100)}%`);
    set(this.moveFill.style, 'width', `${pct(s.moveLeft, MOVE_GAUGE)}%`);
    set(this.ssFill.style, 'width', `${pct(s.ss, SS_MAX)}%`);
    this.ssGauge.classList.toggle('full', s.ss >= SS_MAX);

    for (const slot of SLOTS) {
      const b = this.slotButtons[slot];
      b.setAttribute('aria-pressed', String(s.slot === slot));
      if (s.shotNames) set(this.slotNames[slot], 'textContent', s.shotNames[slot]);
    }
    this.slotButtons.ss.classList.toggle('charged', s.ss >= SS_MAX);
    this.fireButton.classList.toggle('charging', s.charging);
    // The ring around FIRE fills with the power (styles.css draws it from --power).
    const ring = `${s.charging ? pct(s.power, 100) : 0}%`;
    if (ring !== this.fireRing) {
      this.fireRing = ring;
      this.fireButton.style.setProperty('--power', ring);
    }
    set(this.recenterButton, 'hidden', !s.freeLook);

    this.renderItems(s);
    this.renderOrder(s.order);
    this.renderMinimap(s.minimap);

    if (s.suddenDeath && this.suddenDeath === false) this.sdBanner.hidden = false;
    set(this.sdBadge, 'hidden', !s.suddenDeath);
    this.suddenDeath = s.suddenDeath;
  }

  /** A big short message mid-screen ("Your turn!"). */
  callout(text: string, kind: CalloutKind = 'turn'): void {
    const el = this.calloutEl;
    el.textContent = text;
    el.className = `hud-callout ${kind}`;
    // Restart the pop-in animation.
    void el.offsetWidth;
    el.classList.add('show');
  }

  private renderItems(s: HudState): void {
    const key = s.items.join(',');
    if (key !== this.itemsKey) {
      this.itemsKey = key;
      this.itemBar.replaceChildren(...s.items.map((id, i) => h('button', {
        type: 'button',
        class: `hud-item item-${id}${ITEMS[id].slots > 1 ? ' wide' : ''}`,
        dataset: { item: id, index: String(i) },
        title: i < ITEM_KEY.length ? `${ITEMS[id].name} (${ITEM_KEY[i]})` : ITEMS[id].name,
        'aria-label': ITEMS[id].name,
      }, h('span', { 'aria-hidden': 'true' }, ITEM_ICON[id]),
      i < ITEM_KEY.length ? h('kbd', { class: 'hud-kbd', 'aria-hidden': 'true' }, ITEM_KEY[i]!) : null)));
    }
    const locked = !s.myTurn || s.itemUsed !== null;
    for (const b of this.itemBar.children) set(b as HTMLButtonElement, 'disabled', locked);
    set(this.itemUsedEl, 'hidden', s.itemUsed === null);
    if (s.itemUsed) {
      set(this.itemUsedEl, 'textContent', `${ITEM_ICON[s.itemUsed]} used`);
      set(this.itemUsedEl, 'title', `${ITEMS[s.itemUsed].name} used this turn`);
    }
  }

  private renderOrder(order: HudOrderEntry[]): void {
    const shown = order.slice(0, ORDER_CHIPS);
    const key = shown.map((o) => `${o.unitId}:${o.delay}`).join('|');
    if (key === this.orderKey) return;
    this.orderKey = key;
    const base = shown[0]?.delay ?? 0;
    this.order.replaceChildren(...shown.map((o, i) => h('li', { class: `hud-order-chip team-${o.team}${i === 0 ? ' current' : ''}` },
      h('span', { class: 'hud-order-name' }, o.nickname),
      i === 0 ? null : h('span', { class: 'hud-order-delay' }, `+${Math.max(0, o.delay - base)}`))));
  }

  private renderMinimap(units: HudMinimapEntry[]): void {
    while (this.dots.length < units.length) {
      const dot = h('span', { class: 'hud-minimap-dot' });
      this.dots.push(dot);
      this.minimap.appendChild(dot);
    }
    while (this.dots.length > units.length) this.dots.pop()!.remove();
    units.forEach((c, i) => {
      const dot = this.dots[i]!;
      set(dot.style, 'left', `${pct(c.x, this.worldWidth)}%`);
      set(dot, 'className', `hud-minimap-dot team-${c.team}${c.alive ? '' : ' down'}`);
    });
  }
}

/** 0–100, rounded to 0.1. */
function pct(v: number, max: number): number {
  return Math.round(Math.min(1, Math.max(0, v / max)) * 1000) / 10;
}
