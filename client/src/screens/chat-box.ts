import { CHAT_MAX_LENGTH, type ChatMessage } from '@paw/shared';
import { h } from '../dom';

type Channel = ChatMessage['channel'];

const CHANNEL_LABEL: Record<Channel, string> = { lobby: 'Lobby', room: 'Room', all: 'All', team: 'Team' };
const MAX_LINES = 100;

export interface ChatBox {
  el: HTMLElement;
  add(msg: ChatMessage): void;
  /** A local, non-chat line (e.g. "You were too fast"). */
  notice(text: string): void;
}

/**
 * A chat panel: scrolling log, input, Send. With more than one channel it shows a channel toggle
 * and `onSend` receives the selected one. Text is always inserted as text, never HTML.
 */
export function createChatBox(opts: {
  channels: Channel[];
  onSend(channel: Channel, text: string): void;
  title?: string;
}): ChatBox {
  let channel: Channel = opts.channels[0] ?? 'lobby';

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

  const channelButtons = opts.channels.length > 1
    ? opts.channels.map((c) =>
        h('button', {
          type: 'button',
          class: `chip${c === channel ? ' on' : ''}`,
          'aria-pressed': String(c === channel),
          dataset: { channel: c },
          on: {
            click: () => {
              channel = c;
              for (const b of channelButtons) {
                const on = b.dataset.channel === c;
                b.classList.toggle('on', on);
                b.setAttribute('aria-pressed', String(on));
              }
            },
          },
        }, CHANNEL_LABEL[c]))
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
  channelButtons.length ? h('div', { class: 'chat-channels' }, channelButtons) : null,
  input,
  h('button', { type: 'submit', class: 'btn btn-blue chat-send' }, 'Send'));

  const el = h('section', { class: 'chat panel' },
    h('h2', { class: 'panel-title' }, opts.title ?? 'Chat'),
    log,
    form);

  const push = (line: HTMLElement) => {
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
    log.appendChild(line);
    while (log.children.length > MAX_LINES) log.firstElementChild?.remove();
    if (atBottom) log.scrollTop = log.scrollHeight;
  };

  return {
    el,
    add(msg) {
      push(h('li', { class: `chat-line ch-${msg.channel}` },
        opts.channels.length > 1 ? h('span', { class: 'chat-ch' }, `[${CHANNEL_LABEL[msg.channel]}] `) : null,
        h('b', { class: 'chat-from' }, msg.from),
        ' ',
        h('span', { class: 'chat-text' }, msg.text)));
    },
    notice(text) {
      push(h('li', { class: 'chat-line chat-notice' }, text));
    },
  };
}
