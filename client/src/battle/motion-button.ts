import { h, toast } from '../dom';
import { nextMotion, type MotionLevel } from './motion';

const LABEL: Record<MotionLevel, string> = { full: 'Shake: Full', reduced: 'Shake: Reduced', off: 'Shake: Off' };

/** A HUD button that cycles the screen-shake setting (Full / Reduced / Off) and says what it is now. */
export function motionButton(
  get: () => MotionLevel,
  set: (l: MotionLevel) => void,
  className: string,
): HTMLButtonElement {
  const render = () => {
    btn.textContent = LABEL[get()];
    btn.title = 'Screen shake: click to change';
  };
  const btn = h('button', {
    type: 'button',
    class: `${className} motion-toggle`,
    'aria-label': 'Screen shake setting',
    on: {
      click: (e) => {
        set(nextMotion(get()));
        render();
        toast(LABEL[get()]);
        // Clicked or tapped: no focus left behind (in battle, Space and Enter are game keys).
        if ((e as MouseEvent).detail > 0) btn.blur();
      },
    },
  });
  render();
  return btn;
}
