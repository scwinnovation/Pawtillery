/** Tiny DOM helpers: no framework, just typed element construction. */

export type Child = Node | string | number | null | undefined | false | Child[];

type Handler = (ev: Event) => void;
export interface Props {
  class?: string;
  style?: Partial<Record<string, string>>;
  dataset?: Record<string, string>;
  /** Event listeners: `{ on: { click: fn } }`. */
  on?: Record<string, Handler>;
  [attr: string]: unknown;
}

function append(parent: Node, child: Child): void {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) {
    for (const c of child) append(parent, c);
    return;
  }
  parent.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
}

/**
 * `h('button', { class: 'btn', on: { click } }, 'Play')`.
 * Boolean attributes: true sets, false/undefined/null omits. `value`/`checked` are set as properties.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, val] of Object.entries(props)) {
      if (val === undefined || val === null || val === false) continue;
      if (key === 'class') el.className = String(val);
      else if (key === 'style') {
        for (const [prop, v] of Object.entries(val as Record<string, string | undefined>)) {
          if (v === undefined) continue;
          // Custom properties (`--x`) only work through setProperty.
          if (prop.startsWith('--')) el.style.setProperty(prop, v);
          else (el.style as unknown as Record<string, string>)[prop] = v;
        }
      }
      else if (key === 'dataset') Object.assign(el.dataset, val);
      else if (key === 'on') {
        for (const [ev, fn] of Object.entries(val as Record<string, Handler>)) el.addEventListener(ev, fn);
      } else if (key === 'value' || key === 'checked') (el as unknown as Record<string, unknown>)[key] = val;
      else el.setAttribute(key, val === true ? '' : String(val));
    }
  }
  append(el, children);
  return el;
}

/** Replaces all children of `el`. */
export function replaceChildren(el: Element, ...children: Child[]): void {
  el.textContent = '';
  append(el, children);
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

/** A short message at the top of the screen. One at a time; the newest wins. */
export function toast(message: string, kind: 'info' | 'error' = 'info'): void {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

export interface ModalOptions {
  /** Extra class for the panel. */
  panelClass?: string;
  /** While this says false, Escape and a backdrop tap leave the modal open (`close()` still works). */
  canDismiss?: () => boolean;
}

/**
 * A modal panel over the current screen. Returns a `close` function.
 * Escape (the topmost modal only) and a backdrop tap close it too, unless `canDismiss` says no.
 */
export function openModal(title: string, body: Child, onClose?: () => void, opts: ModalOptions = {}): () => void {
  const dismiss = () => {
    if (opts.canDismiss?.() ?? true) close();
  };
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    // Stacked modals (a confirm over a profile): Escape closes the one on top.
    const open = document.querySelectorAll('.modal-backdrop');
    if (open[open.length - 1] === backdrop) dismiss();
  };
  const panel = h(
    'div',
    { class: `modal panel${opts.panelClass ? ` ${opts.panelClass}` : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('h2', { class: 'modal-title' }, title),
    body,
  );
  const backdrop = h('div', {
    class: 'modal-backdrop',
    on: { click: (e) => e.target === backdrop && dismiss() },
  }, panel);
  document.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);
  panel.querySelector<HTMLElement>('input, button')?.focus();
  return close;
}
