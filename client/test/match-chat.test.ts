import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createMatchChat } from '../src/battle/match-chat';
import { scope } from '../src/scope';
import { FakeSocket } from './fake-socket';

beforeEach(() => {
  document.body.textContent = '';
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setup() {
  const sock = new FakeSocket();
  const s = scope();
  const chat = createMatchChat(sock.asSocket(), s);
  document.body.appendChild(chat.el);
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => chat.el.querySelector<T>(sel)!;
  const panel = () => q('.match-chat-panel');
  const input = () => q<HTMLInputElement>('.chat-input');
  const toggle = () => q<HTMLButtonElement>('.match-chat-toggle');
  return { sock, s, chat, q, panel, input, toggle };
}

const press = (target: EventTarget, key: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

describe('match chat', () => {
  test('starts collapsed; the 💬 toggle opens and closes it', () => {
    const { panel, toggle } = setup();
    expect(panel().hidden).toBe(true);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    toggle().click();
    expect(panel().hidden).toBe(false);
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    toggle().click();
    expect(panel().hidden).toBe(true);
  });

  test('Enter opens it and focuses the input; Esc blurs', () => {
    const { panel, input } = setup();
    press(document.body, 'Enter');
    expect(panel().hidden).toBe(false);
    expect(document.activeElement).toBe(input());
    press(input(), 'Escape');
    expect(document.activeElement).not.toBe(input());
    expect(panel().hidden).toBe(false);
  });

  test('Enter on a focused button is left to the button', () => {
    const { panel } = setup();
    const btn = document.createElement('button');
    document.body.appendChild(btn);
    btn.focus();
    press(btn, 'Enter');
    expect(panel().hidden).toBe(true);
  });

  test('Enter sends on the selected tab and gives the keys back to the game', () => {
    const { sock, input, q } = setup();
    press(document.body, 'Enter');
    q<HTMLButtonElement>('[role="tab"][data-channel="team"]').click();
    input().focus();
    input().value = 'flank left';
    q('form').dispatchEvent(new Event('submit', { cancelable: true }));
    expect(sock.sent[0]).toMatchObject({ event: 'match.chat', payload: { channel: 'team', text: 'flank left' } });
    expect(document.activeElement).not.toBe(input());
    // Enter on an empty input just leaves it.
    input().focus();
    press(input(), 'Enter');
    expect(document.activeElement).not.toBe(input());
  });

  test('errors come back as friendly notices', async () => {
    const { sock, input, q, chat } = setup();
    for (const error of ['rate-limited', 'bad-request'] as const) {
      input().value = 'hi';
      q('form').dispatchEvent(new Event('submit', { cancelable: true }));
      sock.sent.at(-1)!.ack(null, { ok: false, error });
      await Promise.resolve();
    }
    const notices = [...chat.el.querySelectorAll('.chat-notice')].map((n) => n.textContent);
    expect(notices).toHaveLength(2);
    expect(notices[0]).toMatch(/slow down/i);
    expect(notices[1]).toMatch(/couldn't be sent/i);
  });

  test('unread messages badge the toggle while collapsed; opening clears the visible tab', () => {
    const { chat, toggle, q } = setup();
    const badge = () => q('.match-chat-toggle .chat-unread');
    expect(badge().hidden).toBe(true);
    chat.add({ channel: 'all', from: 'Tofu', text: 'gg', at: 1 });
    chat.add({ channel: 'team', from: 'Pudding', text: 'go', at: 2 });
    chat.add({ channel: 'lobby', from: 'X', text: 'not here', at: 3 }); // not a match channel
    expect(badge().textContent).toBe('2');
    expect(badge().hidden).toBe(false);
    toggle().click();
    expect(badge().hidden).toBe(true);
    expect(q('[role="tab"][data-channel="team"] .chat-unread').textContent).toBe('1');
    expect(chat.el.textContent).not.toMatch(/not here/);
  });

  test('messages render as text only', () => {
    const { chat } = setup();
    chat.add({ channel: 'all', from: '<i>x</i>', text: '<img src=x onerror=alert(1)>', at: 1 });
    expect(chat.el.querySelector('img, i')).toBeNull();
  });

  test('dispose removes the Enter listener', () => {
    const { s, panel } = setup();
    s.dispose();
    press(document.body, 'Enter');
    expect(panel().hidden).toBe(true);
  });
});
