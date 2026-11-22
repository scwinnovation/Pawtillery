/**
 * The battle HUD: a DOM overlay over the canvas. `update` takes the whole state and only touches
 * the DOM where something changed, so the scene can call it often.
 *
 * Touch controls (Task 18) mount into `moveSlot` (◀ ▶, bottom left) and `fireSlot` (FIRE, bottom
 * right) and wire the existing `slotButtons` and the item bar's `button[data-item]`s.
 */
import { ITEMS, MOVE_GAUGE, SS_MAX, type ItemId, type ShotSlot, type TeamId, type Wind } from '@paw/shared';
import { h } from '../dom';
import { ITEM_ICON } from '../items-ui';

export interface HudOrderEntry { catId: string; nickname: string; team: TeamId; delay: number }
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
  /** Cats in turn order, the current one first. */
  order: HudOrderEntry[];
  minimap: HudMinimapEntry[];
  /** My vehicle's weapon names (shown next to S1/S2/SS where there is room). */
  shotNames?: Record<ShotSlot, string>;
}

export type CalloutKind = 'turn' | 'mine' | 'end';

const SLOTS: ShotSlot[] = ['s1', 's2', 'ss'];
const SLOT_LABEL: Record<ShotSlot, string> = { s1: 'S1', s2: 'S2', ss: 'SS' };
/** At most this many chips in the turn-order strip. */
const ORDER_CHIPS = 6;

/** Sets a property only when it changes (cheap, and keeps style recalcs down). */
function set<T extends object, K extends keyof T>(obj: T, key: K, value: T[K]): void {
  if (obj[key] !== value) obj[key] = value;
}

export class Hud {
  readonly el: HTMLElement;
  /** Empty: Task 18's ◀ ▶ buttons go here. */
  readonly moveSlot: HTMLElement;
  /** Empty: Task 18's FIRE button goes here. */
  readonly fireSlot: HTMLElement;
  /** Top right, next to the timer (the Leave button). */
  readonly menuSlot: HTMLElement;
  readonly slotButtons: Record<ShotSlot, HTMLButtonElement>;
  readonly itemBar: HTMLElement;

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

  private dots: HTMLElement[] = [];
  private itemsKey = '';
  private orderKey = '';
  private suddenDeath: boolean | null = null;

  constructor(root: HTMLElement, private readonly worldWidth = 2400) {
    this.windArrow = h('span', { class: 'hud-wind-arrow', 'aria-hidden': 'true' });
    this.windValue = h('span', { class: 'hud-wind-value' });
    this.windBadge = h('div', { class: 'hud-wind', role: 'img', 'aria-label': 'Wind' },
      h('span', { class: 'hud-wind-label' }, 'Wind'), h('span', { class: 'hud-wind-dial' }, this.windArrow), this.windValue);
    this.timer = h('div', { class: 'hud-timer', role: 'timer', 'aria-label': 'Seconds left' });
    this.sdBadge = h('div', { class: 'hud-sd-badge', hidden: true }, '⚡ Sudden death');
    this.menuSlot = h('div', { class: 'hud-menu-slot' });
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
    }, h('span', { class: 'hud-slot-key' }, SLOT_LABEL[slot]), this.slotNames[slot])])) as Record<ShotSlot, HTMLButtonElement>;

    this.moveSlot = h('div', { class: 'hud-move-slot' });
    this.fireSlot = h('div', { class: 'hud-fire-slot' });
    this.sdBanner = h('div', { class: 'hud-sd-banner', hidden: true, role: 'status' },
      h('strong', null, 'Sudden death!'), h('span', null, 'Every shot fires twice'));
    this.sdBanner.addEventListener('animationend', () => { this.sdBanner.hidden = true; });
    this.calloutEl = h('div', { class: 'hud-callout', role: 'status', 'aria-live': 'polite' });

    this.el = h('div', { class: 'hud' },
      h('div', { class: 'hud-top' },
        h('div', { class: 'hud-top-left' }, this.windBadge, this.sdBadge),
        h('div', { class: 'hud-top-center' }, this.minimap, this.order),
        h('div', { class: 'hud-top-right' }, this.timer, this.menuSlot)),
      this.sdBanner,
      this.calloutEl,
      h('div', { class: 'hud-bottom' },
        this.moveSlot,
        h('div', { class: 'hud-center' },
          h('div', { class: 'hud-items-row' }, this.itemBar, this.itemUsedEl),
          h('div', { class: 'hud-dash' },
            h('div', { class: 'hud-angle', 'aria-label': 'Angle' }, h('span', { class: 'hud-angle-icon', 'aria-hidden': 'true' }, '∠'), this.angleValue),
            h('div', { class: 'hud-meters' },
              h('div', { class: 'hud-power', role: 'meter', 'aria-label': 'Power' },
                h('span', { class: 'hud-power-track' }, this.powerFill, this.powerLast)),
              h('div', { class: 'hud-gauges' },
                h('div', { class: 'hud-gauge hud-move' },
                  h('span', { class: 'hud-gauge-label' }, 'Move'), h('span', { class: 'hud-gauge-track' }, this.moveFill)),
                this.ssGauge)))),
        h('div', { class: 'hud-shots' },
          h('div', { class: 'hud-slots', role: 'group', 'aria-label': 'Shot' }, SLOTS.map((s) => this.slotButtons[s])),
          this.fireSlot)));
    root.appendChild(this.el);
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

    this.renderItems(s);
    this.renderOrder(s.order);
    this.renderMinimap(s.minimap);

    if (s.suddenDeath && this.suddenDeath === false) this.sdBanner.hidden = false;
    set(this.sdBadge, 'hidden', !s.suddenDeath);
    this.suddenDeath = s.suddenDeath;
  }

  /** A big short message mid-screen ("Your turn!"); `sticky` keeps it up. */
  callout(text: string, kind: CalloutKind = 'turn', sticky = false): void {
    const el = this.calloutEl;
    el.textContent = text;
    el.className = `hud-callout ${kind}${sticky ? ' sticky' : ''}`;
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
        title: ITEMS[id].name,
        'aria-label': ITEMS[id].name,
      }, h('span', { 'aria-hidden': 'true' }, ITEM_ICON[id]))));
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
    const key = shown.map((o) => `${o.catId}:${o.delay}`).join('|');
    if (key === this.orderKey) return;
    this.orderKey = key;
    const base = shown[0]?.delay ?? 0;
    this.order.replaceChildren(...shown.map((o, i) => h('li', { class: `hud-order-chip team-${o.team}${i === 0 ? ' current' : ''}` },
      h('span', { class: 'hud-order-name' }, o.nickname),
      i === 0 ? null : h('span', { class: 'hud-order-delay' }, `+${Math.max(0, o.delay - base)}`))));
  }

  private renderMinimap(cats: HudMinimapEntry[]): void {
    while (this.dots.length < cats.length) {
      const dot = h('span', { class: 'hud-minimap-dot' });
      this.dots.push(dot);
      this.minimap.appendChild(dot);
    }
    while (this.dots.length > cats.length) this.dots.pop()!.remove();
    cats.forEach((c, i) => {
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
