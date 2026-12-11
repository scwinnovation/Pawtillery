/**
 * The in-match chat: a 💬 toggle with an unread badge, and a compact collapsible panel with All
 * and Team tabs (the shared chat box). On a keyboard, Enter opens it and focuses the input, Enter
 * sends (or, on an empty line, just leaves), and Esc leaves; leaving gives the keys back to the
 * game. Buttons clicked with a pointer never keep focus (Enter would go to them): a clicked tab
 * hands it to the input (with a mouse) or lets it go (touch, so no keyboard pops up unasked),
 * and Send lets it go. While the input has focus the battle keyboard controller ignores every key, so Space and
 * the arrows typed here never move the unit.
 */
import type { ChatMessage, ErrorCode } from '@game/shared';
import { h } from '../dom';
import { errorText, request, type GameSocket } from '../net';
import type { Scope } from '../scope';
import { createChatBox } from '../screens/chat-box';

const CHAT_ERROR: Partial<Record<ErrorCode | 'timeout', string>> = {
  'rate-limited': 'Whoa, slow down a little! One message a second.',
  'bad-request': "That message couldn't be sent. Try saying it another way.",
};

/** Where Enter belongs to the element itself (typing, pressing a button or a link). */
const OWNS_ENTER = 'input, textarea, select, button, a[href], [contenteditable]:not([contenteditable="false"])';

export interface MatchChat {
  el: HTMLElement;
  /** A `chat.message`; only the match channels (all, team) show. */
  add(msg: ChatMessage): void;
}

export function createMatchChat(socket: GameSocket, s: Scope, win: Window = window): MatchChat {
  let open = false;

  const badge = h('span', { class: 'chat-unread', hidden: true });
  const chat = createChatBox({
    channels: ['all', 'team'],
    tabs: true,
    title: 'Match chat',
    onSend: async (channel, text) => {
      chat.input.blur();
      const res = await request(socket, 'match.chat', { channel: channel as 'all' | 'team', text });
      if (!res.ok && s.alive) chat.notice(CHAT_ERROR[res.error] ?? errorText(res.error));
    },
    onUnread: (n) => {
      badge.textContent = n > 99 ? '99+' : String(n);
      badge.hidden = n === 0 || open;
    },
  });
  const panel = chat.el;
  panel.classList.add('match-chat-panel');
  panel.id = 'match-chat-panel';
  panel.hidden = true;
  chat.setVisible(false);

  const toggle = h('button', {
    type: 'button',
    class: 'match-chat-toggle',
    'aria-controls': panel.id,
    'aria-expanded': 'false',
    'aria-label': 'Chat',
    title: 'Chat (Enter)',
    on: {
      click: (e) => {
        setOpen(!open);
        // Clicked or tapped: no focus left behind, so Space and Enter stay game keys.
        if ((e as MouseEvent).detail > 0) toggle.blur();
      },
    },
  }, h('span', { class: 'match-chat-icon', 'aria-hidden': 'true' }, '💬'), h('kbd', { class: 'hud-kbd', 'aria-hidden': 'true' }, 'Enter'), badge);

  const setOpen = (v: boolean) => {
    open = v;
    panel.hidden = !v;
    toggle.setAttribute('aria-expanded', String(v));
    toggle.classList.toggle('on', v);
    chat.setVisible(v);
    if (v) badge.hidden = true;
  };

  s.on(win, 'keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof Element && e.target.closest(OWNS_ENTER)) return;
    e.preventDefault();
    setOpen(true);
    chat.input.focus();
  });
  s.on(panel, 'click', (ev) => {
    const e = ev as MouseEvent;
    const btn = e.target instanceof Element ? e.target.closest('button') : null;
    if (!btn || e.detail === 0) return; // keyboard activation: focus stays where the user put it
    if (btn.getAttribute('role') === 'tab' && !win.matchMedia?.('(pointer: coarse)').matches) chat.input.focus();
    else btn.blur();
  });
  s.on(chat.input, 'keydown', (ev) => {
    const e = ev as KeyboardEvent;
    if (e.key === 'Escape' || (e.key === 'Enter' && !e.isComposing && !chat.input.value.trim())) {
      e.preventDefault();
      chat.input.blur();
    }
  });

  const el = h('div', { class: 'match-chat' }, toggle, panel);
  return {
    el,
    add(msg) {
      if (msg.channel === 'all' || msg.channel === 'team') chat.add(msg);
    },
  };
}
