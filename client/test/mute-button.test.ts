import { beforeEach, describe, expect, test } from 'vitest';
import { MUTED_KEY, SoundBoard } from '../src/audio/sfx';
import { muteButton } from '../src/audio/mute-button';

beforeEach(() => {
  localStorage.clear();
});

describe('muteButton', () => {
  test('toggles and remembers the mute, showing the state', () => {
    const sound = new SoundBoard(() => { throw new Error('no audio in tests'); });
    const btn = muteButton(sound);
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(btn.textContent).toBe('🔊');
    btn.click();
    expect(sound.muted).toBe(true);
    expect(localStorage.getItem(MUTED_KEY)).toBe('1');
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(btn.textContent).toBe('🔇');
    // A new screen's button starts from the remembered state.
    expect(muteButton(new SoundBoard()).getAttribute('aria-pressed')).toBe('true');
  });
});
