import { describe, expect, test, vi } from 'vitest';
import { createChatBox } from '../src/screens/chat-box';

const submit = (el: HTMLElement) => el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));

describe('createChatBox', () => {
  test('renders messages as text, never HTML', () => {
    const chat = createChatBox({ channels: ['lobby'], onSend: () => {} });
    chat.add({ channel: 'lobby', from: 'Mochi', text: '<img src=x onerror=alert(1)>', at: 0 });
    const line = chat.el.querySelector('.chat-line')!;
    expect(line.querySelector('img')).toBeNull();
    expect(line.textContent).toBe('Mochi <img src=x onerror=alert(1)>');
  });

  test('sends trimmed text on the only channel and clears the input', () => {
    const onSend = vi.fn();
    const chat = createChatBox({ channels: ['room'], onSend });
    const input = chat.el.querySelector('input')!;
    input.value = '  hello  ';
    submit(chat.el);
    expect(onSend).toHaveBeenCalledWith('room', 'hello');
    expect(input.value).toBe('');
    input.value = '   ';
    submit(chat.el);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  test('with several channels, sends on the selected one', () => {
    const onSend = vi.fn();
    const chat = createChatBox({ channels: ['all', 'team'], onSend });
    chat.el.querySelector<HTMLButtonElement>('[data-channel="team"]')!.click();
    chat.el.querySelector('input')!.value = 'flank left';
    submit(chat.el);
    expect(onSend).toHaveBeenCalledWith('team', 'flank left');
  });

  test('keeps at most 100 lines', () => {
    const chat = createChatBox({ channels: ['lobby'], onSend: () => {} });
    for (let i = 0; i < 120; i++) chat.add({ channel: 'lobby', from: 'a', text: String(i), at: i });
    chat.notice('slow down');
    const lines = chat.el.querySelectorAll('.chat-line');
    expect(lines.length).toBe(100);
    expect(lines[lines.length - 1]!.textContent).toBe('slow down');
  });

  describe('with tabs', () => {
    const msg = (channel: 'all' | 'team', text: string) => ({ channel, from: 'Tofu', text, at: 0 });
    const tab = (el: HTMLElement, c: string) => el.querySelector<HTMLButtonElement>(`[role="tab"][data-channel="${c}"]`)!;
    const shown = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.chat-line')].filter((l) => !l.hidden).map((l) => l.textContent);

    test('each tab shows its own channel and sends on it; notices show on both', () => {
      const onSend = vi.fn();
      const chat = createChatBox({ channels: ['all', 'team'], tabs: true, onSend });
      chat.add(msg('all', 'hi all'));
      chat.add(msg('team', 'flank left'));
      chat.notice('slow down');
      expect(tab(chat.el, 'all').getAttribute('aria-selected')).toBe('true');
      expect(shown(chat.el)).toEqual(['Tofu hi all', 'slow down']);
      tab(chat.el, 'team').click();
      expect(tab(chat.el, 'team').getAttribute('aria-selected')).toBe('true');
      expect(shown(chat.el)).toEqual(['Tofu flank left', 'slow down']);
      chat.input.value = 'on it';
      submit(chat.el);
      expect(onSend).toHaveBeenCalledWith('team', 'on it');
    });

    test('counts unread lines per tab while hidden or on the other tab', () => {
      const onUnread = vi.fn();
      const chat = createChatBox({ channels: ['all', 'team'], tabs: true, onSend: () => {}, onUnread });
      const badge = (c: string) => tab(chat.el, c).querySelector<HTMLElement>('.chat-unread')!;
      chat.setVisible(false);
      chat.add(msg('all', 'a'));
      chat.add(msg('team', 'b'));
      chat.add(msg('team', 'c'));
      expect(onUnread).toHaveBeenLastCalledWith(3);
      expect(badge('all').textContent).toBe('1');
      expect(badge('team').textContent).toBe('2');
      chat.setVisible(true); // the All tab is on screen: its line is read
      expect(onUnread).toHaveBeenLastCalledWith(2);
      expect(badge('all').hidden).toBe(true);
      expect(badge('team').hidden).toBe(false);
      chat.add(msg('all', 'seen'));
      expect(onUnread).toHaveBeenLastCalledWith(2);
      tab(chat.el, 'team').click();
      expect(onUnread).toHaveBeenLastCalledWith(0);
      expect(badge('team').hidden).toBe(true);
    });
  });
});
