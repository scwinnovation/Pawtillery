import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CHARACTERS, type CharacterId } from '@game/shared';
import { createApp } from '../src/app';
import { lookPicker } from '../src/look-picker';
import { signedOut, stubAuthFetch } from './auth-fetch';
import { FakeSocket } from './fake-socket';

const pressed = (root: ParentNode) =>
  [...root.querySelectorAll('button[aria-pressed="true"]')].map((b) => b.getAttribute('data-character'));
const card = (root: ParentNode, id: CharacterId) => root.querySelector<HTMLButtonElement>(`button[data-character="${id}"]`)!;

beforeEach(() => {
  stubAuthFetch([signedOut([])]);
  localStorage.clear();
  document.body.textContent = '';
});

afterEach(() => {
  document.body.textContent = '';
});

describe('lookPicker', () => {
  test('four named portrait buttons, nothing pressed when nothing is selected', () => {
    const el = lookPicker({ selected: null, onPick: () => {} });
    const buttons = [...el.querySelectorAll('button')];
    expect(buttons.map((b) => b.getAttribute('data-character'))).toEqual([...CHARACTERS]);
    expect(buttons.map((b) => b.textContent)).toEqual(['Avocado', 'Tomato', 'Corn', 'Mushroom']);
    for (const b of buttons) {
      expect(b.type).toBe('button');
      expect(b.getAttribute('aria-pressed')).toBe('false');
      expect(b.querySelector('canvas.portrait')).not.toBeNull();
    }
    expect(pressed(el)).toEqual([]);
  });

  test('a click calls onPick and moves aria-pressed', () => {
    const onPick = vi.fn();
    const el = lookPicker({ selected: 'tomato', onPick });
    expect(pressed(el)).toEqual(['tomato']);
    card(el, 'corn').click();
    expect(onPick).toHaveBeenCalledWith('corn');
    expect(pressed(el)).toEqual(['corn']);
    card(el, 'mushroom').click();
    expect(onPick).toHaveBeenLastCalledWith('mushroom');
    expect(pressed(el)).toEqual(['mushroom']);
  });
});

async function setup() {
  const sock = new FakeSocket();
  const root = document.createElement('div');
  document.body.append(root);
  await createApp(root, sock.asSocket());
  return { sock };
}

const playButton = () => document.querySelector<HTMLButtonElement>('.nickname-screen button[type="submit"]')!;
const nicknameInput = () => document.querySelector<HTMLInputElement>('#nickname')!;
const hint = () => document.querySelector('.pick-hint');
const hellos = (sock: FakeSocket) => sock.sent.filter((s) => s.event === 'hello');

/** What pressing Enter in the name field does: the form's submit event, if the browser lets it through. */
const pressEnter = () => {
  nicknameInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  document.querySelector('form.nickname-card')!.dispatchEvent(new Event('submit', { cancelable: true }));
};

describe('the nickname screen (first time)', () => {
  test('Play stays disabled, with "Pick your character", until a character is picked', async () => {
    const { sock } = await setup();
    nicknameInput().value = 'Mochi';
    expect(pressed(document)).toEqual([]);
    expect(playButton().disabled).toBe(true);
    expect(hint()!.textContent).toBe('Pick your character');
    expect((hint() as HTMLElement).hidden).toBe(false);
    expect(document.querySelector('.tagline')!.textContent).toBe('Veggies. Garden tanks. Big booms.');
    // The disabled Play and the name field say why: both are described by the hint.
    expect(playButton().getAttribute('aria-describedby')).toBe(hint()!.id);
    expect(nicknameInput().getAttribute('aria-describedby')!.split(' ')).toEqual(['nickname-error', hint()!.id]);

    pressEnter();
    expect(hellos(sock)).toHaveLength(0);

    card(document, 'tomato').click();
    expect(playButton().disabled).toBe(false);
    expect((hint() as HTMLElement).hidden).toBe(true);
    expect(playButton().hasAttribute('aria-describedby')).toBe(false);
    expect(nicknameInput().getAttribute('aria-describedby')).toBe('nickname-error');
    pressEnter();
    expect(hellos(sock)).toHaveLength(1);
    expect(hellos(sock)[0]!.payload).toEqual({ nickname: 'Mochi', look: { character: 'tomato' } });
  });

  test('a saved character is pre-selected', async () => {
    localStorage.setItem('game.profile', JSON.stringify({ nickname: 'Mochi', look: { character: 'corn' } }));
    await setup();
    expect(pressed(document)).toEqual(['corn']);
    expect(playButton().disabled).toBe(false);
  });

  test.each([
    ['an old build look', { coat: 'orange', scarf: 'red' }],
    ['an unknown character', { character: 'cat' }],
    ['no look at all', undefined],
  ])('a stored profile with %s gives no pre-selection and no throw', async (_, look) => {
    localStorage.setItem('game.profile', JSON.stringify({ nickname: 'Mochi', look }));
    const { sock } = await setup();
    expect(document.querySelector('.nickname-screen')).not.toBeNull();
    expect(pressed(document)).toEqual([]);
    expect(playButton().disabled).toBe(true);
    pressEnter();
    expect(hellos(sock)).toHaveLength(0);
  });
});
