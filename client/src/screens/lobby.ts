import type { RoomSummary } from '@paw/shared';
import { muteButton } from '../audio/mute-button';
import { catPortrait } from '../cat-portrait';
import { h, openModal, replaceChildren, toast } from '../dom';
import { errorText, listen, request } from '../net';
import type { AppContext, Screen } from '../router';
import { scope } from '../scope';
import { createChatBox } from './chat-box';
import { createPayload, mapName, roomForm, sizeLabel } from './room-form';

export interface LobbyData {
  /** Shown as a toast on arrival (e.g. "You were removed from the room"). */
  notice?: string;
}

export function lobbyScreen(): Screen {
  const s = scope();

  return {
    mount(root, ctx: AppContext, data?: unknown) {
      const me = ctx.me!;
      const notice = (data as LobbyData | undefined)?.notice;
      let busy = false;

      const online = h('span', { class: 'online-count' });
      const tbody = h('tbody');
      const empty = h('p', { class: 'empty-note' }, 'No rooms yet. Create one, or Quick Join to start one instantly!');

      /** Runs a room request; app.ts routes to the room screen when room.state arrives. */
      const enter = async (run: () => ReturnType<typeof request>): Promise<string | null> => {
        if (busy) return 'Hang on, still working on the last one…';
        busy = true;
        const res = await run();
        busy = false;
        if (!s.alive) return null;
        return res.ok ? null : errorText(res.error);
      };

      const join = async (room: RoomSummary) => {
        if (room.locked) {
          openPasswordPrompt(room);
          return;
        }
        const err = await enter(() => request(ctx.socket, 'room.join', { id: room.id }));
        if (err) toast(err, 'error');
      };

      const openPasswordPrompt = (room: RoomSummary) => {
        const pw = h('input', { id: 'join-password', class: 'text-input', type: 'password', maxlength: 32, autocomplete: 'off' });
        const error = h('p', { class: 'form-error', role: 'alert' });
        const close = openModal(`Join “${room.name}”`, h('form', {
          class: 'room-form',
          on: {
            submit: async (e) => {
              e.preventDefault();
              const err = await enter(() => request(ctx.socket, 'room.join', { id: room.id, password: pw.value }));
              if (err) error.textContent = err;
              else close();
            },
          },
        },
        h('label', { class: 'field-label', for: 'join-password' }, 'This room has a password'),
        pw,
        error,
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', class: 'btn btn-plain', on: { click: () => close() } }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn btn-yellow' }, 'Join'))));
        s.add(close);
      };

      const openCreate = () => {
        const close = openModal('Create a room', roomForm({
          initial: { name: `${me.nickname}'s room`, teamSize: 1, mapId: 'random', password: '' },
          submitLabel: 'Create',
          passwordHint: 'Leave empty for an open room',
          onSubmit: async (v) => {
            const err = await enter(() => request(ctx.socket, 'room.create', createPayload(v)));
            if (!err) close();
            return err;
          },
          onCancel: () => close(),
        }));
        s.add(close);
      };

      const changeCat = async () => {
        if (busy) return;
        busy = true;
        // On success app.ts shows the nickname screen and this one unmounts.
        const res = await ctx.endSession!();
        busy = false;
        if (!res.ok && s.alive) toast(errorText(res.error), 'error');
      };

      const quickJoin = async () => {
        const err = await enter(() => request(ctx.socket, 'room.quickJoin', {}));
        if (err) toast(err, 'error');
      };

      const render = () => {
        const state = ctx.lobby;
        online.textContent = state ? `${state.online} online` : '…';
        const rooms = state?.rooms ?? [];
        empty.hidden = rooms.length > 0;
        replaceChildren(tbody, rooms.map((r) => {
          const full = r.players >= r.max;
          const canJoin = r.status === 'waiting' && !full;
          return h('tr', { class: canJoin ? '' : 'unavailable' },
            h('td', { class: 'col-name' }, r.name),
            h('td', null, sizeLabel(r.teamSize)),
            h('td', { class: 'col-map' }, mapName(r.mapId)),
            h('td', null, `${r.players}/${r.max}`),
            h('td', null, h('span', { class: `badge ${r.status}` }, r.status === 'waiting' ? 'Waiting' : 'Playing')),
            h('td', { class: 'col-lock' }, r.locked ? h('span', { 'aria-label': 'Password' }, '🔒') : ''),
            h('td', { class: 'col-join' },
              h('button', {
                type: 'button',
                class: 'btn btn-blue btn-small',
                disabled: !canJoin,
                'aria-label': `Join ${r.name}`,
                on: { click: () => void join(r) },
              }, full && r.status === 'waiting' ? 'Full' : 'Join')));
        }));
      };

      const chat = createChatBox({
        channels: ['lobby'],
        title: 'Lobby chat',
        onSend: async (_ch, text) => {
          const res = await request(ctx.socket, 'lobby.chat', { text });
          if (!res.ok && s.alive) chat.notice(errorText(res.error));
        },
      });

      // Handlers run only while mounted (the scope removes them on unmount).
      s.add(listen(ctx.socket, 'lobby.state', s.guard(() => render())));
      s.add(listen(ctx.socket, 'chat.message', s.guard((m) => { if (m.channel === 'lobby') chat.add(m); })));

      root.appendChild(h('main', { class: 'screen lobby-screen' },
        h('header', { class: 'topbar' },
          h('h1', { class: 'logo small' }, 'Pawtillery'),
          online,
          h('div', { class: 'me-badge' }, h('span', { class: 'portrait-frame tiny' }, catPortrait(me.look)), me.nickname),
          ctx.endSession
            ? h('button', { type: 'button', class: 'btn btn-plain btn-small', on: { click: () => void changeCat() } }, 'Change cat')
            : null,
          ctx.sound ? muteButton(ctx.sound) : null),
        h('div', { class: 'lobby-body' },
          h('section', { class: 'panel rooms' },
            h('div', { class: 'panel-head' },
              h('h2', { class: 'panel-title' }, 'Rooms'),
              h('div', { class: 'panel-actions' },
                h('button', { type: 'button', class: 'btn btn-yellow', on: { click: () => void quickJoin() } }, 'Quick Join'),
                h('button', { type: 'button', class: 'btn btn-pink', on: { click: openCreate } }, '＋ Create Room'))),
            h('div', { class: 'table-wrap' },
              h('table', { class: 'room-table' },
                h('thead', null, h('tr', null,
                  h('th', null, 'Name'), h('th', null, 'Size'), h('th', { class: 'col-map' }, 'Map'),
                  h('th', null, 'Cats'), h('th', null, 'Status'),
                  h('th', { class: 'col-lock' }, h('span', { 'aria-label': 'Password' }, '🔒')), h('th', null, ''))),
                tbody),
              empty)),
          chat.el)));

      render();
      if (notice) toast(notice);
    },
    unmount() {
      s.dispose();
    },
  };
}
