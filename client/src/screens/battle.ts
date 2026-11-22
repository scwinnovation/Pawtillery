import { h, toast } from '../dom';
import { errorText, request } from '../net';
import type { AppContext, Screen } from '../router';

/**
 * Placeholder until the battle scene lands: says a match is running and offers Leave
 * (which forfeits). app.ts routes back when the room goes away or returns to waiting.
 */
export function battleScreen(): Screen {
  let alive = true;
  return {
    mount(root, ctx: AppContext) {
      const leave = h('button', {
        type: 'button',
        class: 'btn btn-red',
        on: {
          click: async () => {
            leave.disabled = true;
            const res = await request(ctx.socket, 'room.leave', {});
            if (!alive) return;
            leave.disabled = false;
            if (!res.ok) toast(errorText(res.error), 'error');
          },
        },
      }, 'Leave match');

      root.appendChild(h('main', { class: 'screen battle-screen' },
        h('section', { class: 'panel battle-placeholder' },
          h('h1', { class: 'logo small' }, 'Battle in progress…'),
          h('p', null, ctx.room ? `Room “${ctx.room.name}”` : ''),
          h('p', { class: 'muted' }, 'Leaving now forfeits your cat.'),
          leave)));
    },
    unmount() {
      alive = false;
    },
  };
}
