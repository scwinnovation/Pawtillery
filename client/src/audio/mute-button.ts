import { h } from '../dom';
import type { SoundBoard } from './sfx';

/** A 🔊 / 🔇 toggle for the sound effects; the choice is remembered (`pawtillery.muted`). */
export function muteButton(sound: SoundBoard, className = 'btn btn-small btn-plain'): HTMLButtonElement {
  const render = () => {
    btn.textContent = sound.muted ? '🔇' : '🔊';
    btn.setAttribute('aria-pressed', String(sound.muted));
    btn.title = sound.muted ? 'Sound is off' : 'Sound is on';
  };
  const btn = h('button', {
    type: 'button',
    class: `${className} mute-toggle`,
    'aria-label': 'Mute sound',
    on: {
      click: (e) => {
        sound.setMuted(!sound.muted);
        render();
        // Clicked or tapped: no focus left behind (in battle, Space and Enter are game keys).
        if ((e as MouseEvent).detail > 0) btn.blur();
      },
    },
  });
  render();
  return btn;
}
