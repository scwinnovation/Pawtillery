import { CHAT_MAX_LENGTH, type ChatMessage } from '@game/shared';
import { h } from '../dom';

type Channel = ChatMessage['channel'];

const CHANNEL_LABEL: Record<Channel, string> = { lobby: 'Lobby', room: 'Room', all: 'All', team: 'Team' };
const MAX_LINES = 100;

export interface ChatBox {
  el: HTMLElement;
  input: HTMLInputElement;
  add(msg: ChatMessage): void;
  /** A local, non-chat line (e.g. "You were too fast"). */
  notice(text: string): void;
  /** Tabs: whether the log is on screen. While it isn't, new lines count as unread. */
  setVisible(visible: boolean): void;
}

/**
 * A chat panel: scrolling log, input, Send. With more than one channel it shows a channel toggle
 * and `onSend` receives the selected one. With `tabs`, the channels are tabs instead: each shows
 * only its own lines (notices show on all), with an unread count on the tabs not on screen;
 * `onUnread` hears the total. Text is always inserted as text, never HTML.
 */
export function createChatBox(opts: {
  channels: Channel[];
  onSend(channel: Channel, text: string): void;
  title?: string;
  tabs?: boolean;
  onUnread?(total: number): void;
}): ChatBox {
  let channel: Channel = opts.channels[0] ?? 'lobby';
  const tabs = !!opts.tabs;
  let visible = true;
  const unread = new Map<Channel, number>(opts.channels.map((c) => [c, 0]));
  const badges = new Map<Channel, HTMLElement>();

  const log = h('ol', { class: 'chat-log', 'aria-live': 'polite' });
  const input = h('input', {
    class: 'chat-input',
    type: 'text',
    maxlength: CHAT_MAX_LENGTH,
    placeholder: 'Say something nice…',
    'aria-label': 'Chat message',
    enterkeyhint: 'send',
    autocomplete: 'off',
  });

  const atBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 24;

  const renderUnread = () => {
    let total = 0;
    for (const [c, n] of unread) {
      total += n;
      const b = badges.get(c);
      if (!b) continue;
      b.textContent = String(n);
      b.hidden = n === 0;
    }
    opts.onUnread?.(total);
  };

  /** The selected tab's lines have been seen (when the box is on screen). */
  const markRead = () => {
    if (!visible || !unread.get(channel)) return;
    unread.set(channel, 0);
    renderUnread();
  };

  const select = (c: Channel) => {
    channel = c;
    for (const b of channelButtons) {
      const on = b.dataset.channel === c;
      b.classList.toggle('on', on);
      b.setAttribute(tabs ? 'aria-selected' : 'aria-pressed', String(on));
    }
    if (!tabs) return;
    for (const line of log.children) {
      const ch = (line as HTMLElement).dataset.channel;
      (line as HTMLElement).hidden = ch !== undefined && ch !== c;
    }
    log.scrollTop = log.scrollHeight;
    markRead();
  };

  const channelButtons = opts.channels.length > 1
    ? opts.channels.map((c) => {
        const badge = h('span', { class: 'chat-unread', hidden: true });
        if (tabs) badges.set(c, badge);
        return h('button', {
          type: 'button',
          class: `chip${c === channel ? ' on' : ''}`,
          ...(tabs ? { role: 'tab', 'aria-selected': String(c === channel) } : { 'aria-pressed': String(c === channel) }),
          dataset: { channel: c },
          on: { click: () => select(c) },
        }, CHANNEL_LABEL[c], tabs ? badge : null);
      })
    : [];

  const send = () => {
    const text = input.value.trim();
    if (!text) return;
    opts.onSend(channel, text);
    input.value = '';
  };

  const form = h('form', {
    class: 'chat-form',
    on: { submit: (e) => { e.preventDefault(); send(); } },
  },
  !tabs && channelButtons.length ? h('div', { class: 'chat-channels' }, channelButtons) : null,
  input,
  h('button', { type: 'submit', class: 'btn btn-blue chat-send' }, 'Send'));

  const el = h('section', { class: `chat panel${tabs ? ' chat-tabbed' : ''}` },
    tabs
      ? h('div', { class: 'chat-tabs', role: 'tablist', 'aria-label': opts.title ?? 'Chat' }, channelButtons)
      : h('h2', { class: 'panel-title' }, opts.title ?? 'Chat'),
    log,
    form);

  const push = (line: HTMLElement) => {
    const follow = atBottom();
    log.appendChild(line);
    while (log.children.length > MAX_LINES) log.firstElementChild?.remove();
    if (follow) log.scrollTop = log.scrollHeight;
  };

  return {
    el,
    input,
    add(msg) {
      const tabbed = tabs && unread.has(msg.channel);
      push(h('li', {
        class: `chat-line ch-${msg.channel}`,
        dataset: tabbed ? { channel: msg.channel } : undefined,
        hidden: tabbed && msg.channel !== channel,
      },
      opts.channels.length > 1 && !tabs ? h('span', { class: 'chat-ch' }, `[${CHANNEL_LABEL[msg.channel]}] `) : null,
      h('b', { class: 'chat-from' }, msg.from),
      ' ',
      h('span', { class: 'chat-text' }, msg.text)));
      if (tabbed && (!visible || msg.channel !== channel)) {
        unread.set(msg.channel, unread.get(msg.channel)! + 1);
        renderUnread();
      }
    },
    notice(text) {
      push(h('li', { class: 'chat-line chat-notice' }, text));
    },
    setVisible(v) {
      visible = v;
      if (v) {
        log.scrollTop = log.scrollHeight;
        markRead();
      }
    },
  };
}
