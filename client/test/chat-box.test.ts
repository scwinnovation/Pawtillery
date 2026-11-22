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
});
