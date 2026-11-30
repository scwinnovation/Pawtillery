import {
  ITEMS,
  ITEM_IDS,
  ITEM_SLOT_CAPACITY,
  VEHICLES,
  VEHICLE_IDS,
  loadoutSlots,
  type ItemId,
  type RoomMember,
  type RoomState,
  type RoomUpdatePayload,
  type TeamId,
  type TeamSize,
  type VehicleId,
} from '@game/shared';
import { enabledProviders } from '../account';
import { muteButton } from '../audio/mute-button';
import { characterPortrait } from '../portrait';
import { h, openModal, replaceChildren, toast } from '../dom';
import { ITEM_ICON } from '../items-ui';
import { errorText, listen, request, type RequestResult } from '../net';
import { rankBadgeEl } from '../rank-badge';
import type { AppContext, Screen } from '../router';
import { saveProgress } from '../save-progress';
import { scope } from '../scope';
import { createChatBox } from './chat-box';
import { nameLink } from './profile';
import {
  RANKED_NEEDS_ACCOUNT, RANKED_NEEDS_EVERYONE, TEAM_SIZES, mapName, roomForm, settingsPayload, sizeLabel,
} from './room-form';

/** One-line pitch per vehicle (spec 5.6). */
export const VEHICLE_BLURB: Record<VehicleId, string> = {
  'crate-tank': 'Balanced — the beginner pick',
  'pod-launcher': 'Shots bounce and roll',
  'salad-slinger': 'High arcs, big hits, heavy delay',
  'chili-blaster': 'Straight shots that ignore wind',
  'popcorn-mortar': 'Splits into a cluster',
  'root-drill': 'Tunnels through ground',
};

const TEAMS: TeamId[] = ['A', 'B'];
const KICK_CONFIRM_MS = 3000;

/** Can `items` take one more `id` without overflowing the slot meter? */
export function canAddItem(items: ItemId[], id: ItemId): boolean {
  return loadoutSlots(items) + ITEMS[id].slots <= ITEM_SLOT_CAPACITY;
}

/** Removes the last occurrence of `id`. */
export function removeItem(items: ItemId[], id: ItemId): ItemId[] {
  const i = items.lastIndexOf(id);
  return i < 0 ? items : [...items.slice(0, i), ...items.slice(i + 1)];
}

export function roomScreen(): Screen {
  const s = scope();

  return {
    mount(root, ctx: AppContext) {
      const meId = ctx.me!.id;
      /** Optimistic loadout: clicks build on it; every room.state overwrites it. */
      let myItems: ItemId[] | null = null;
      let kickArmed: string | null = null;

      const act = async (p: Promise<RequestResult>) => {
        const res = await p;
        if (!res.ok && s.alive) toast(errorText(res.error), 'error');
        return res.ok;
      };
      const update = (patch: RoomUpdatePayload) => act(request(ctx.socket, 'room.update', patch));

      const title = h('h1', { class: 'room-title' });
      const meta = h('span', { class: 'room-meta' });
      const settingsBtn = h('button', {
        type: 'button', class: 'btn btn-blue btn-small', hidden: true, on: { click: () => openSettings() },
      }, '⚙ Settings');
      // Spec 5.2: a guest can save progress here too, while the room waits (never mid-match).
      // The account takes this seat in place.
      const saveBtn: HTMLButtonElement = h('button', {
        type: 'button', class: 'btn btn-blue btn-small save-progress-btn', hidden: true,
        on: { click: () => saveProgress(saveBtn, s) },
      }, 'Save progress ⭐');
      const leaveBtn = h('button', {
        type: 'button', class: 'btn btn-red btn-small',
        on: { click: () => void act(request(ctx.socket, 'room.leave', {})) },
      }, 'Leave');

      const teamCols = h('div', { class: 'teams' });
      const vehicleGrid = h('div', { class: 'vehicle-grid', role: 'radiogroup', 'aria-label': 'Vehicle' });
      const meter = h('div', { class: 'slot-meter', role: 'meter', 'aria-label': 'Item slots used' });
      const itemList = h('ul', { class: 'item-list' });
      const loadoutNote = h('p', { class: 'loadout-note' });
      const switchBtn = h('button', { type: 'button', class: 'btn btn-plain' });
      const mainBtn = h('button', { type: 'button', class: 'btn btn-big' });
      const hint = h('p', { class: 'action-hint', 'aria-live': 'polite' });

      const chat = createChatBox({
        channels: ['room'],
        title: 'Room chat',
        onSend: async (_ch, text) => {
          const res = await request(ctx.socket, 'room.chat', { text });
          if (!res.ok && s.alive) chat.notice(errorText(res.error));
        },
      });

      const memberCard = (room: RoomState, m: RoomMember) => {
        const isHost = m.playerId === room.hostId;
        const isMe = m.playerId === meId;
        const canKick = room.hostId === meId && !isMe;
        const armed = kickArmed === m.playerId;
        return h('li', { class: `member team-${m.team}${isMe ? ' me' : ''}${m.connected ? '' : ' offline'}` },
          // A signed-in unit's rank badge sits on its portrait's corner.
          h('span', { class: 'member-portrait' },
            h('span', { class: 'portrait-frame small' }, characterPortrait(m.look.character)),
            m.rank ? rankBadgeEl(m.rank) : null),
          h('div', { class: 'member-info' },
            h('span', { class: 'member-name' },
              isHost ? h('span', { class: 'crown', title: 'Host', 'aria-label': 'Host' }, '👑') : null,
              nameLink(ctx, s, m.nickname, m.accountId, 'member-nick'),
              isMe ? h('span', { class: 'you' }, ' (you)') : null),
            h('span', { class: 'member-vehicle' }, VEHICLES[m.vehicle].name, m.connected ? '' : ' · away')),
          isHost
            ? h('span', { class: 'ready-badge host' }, 'Host')
            : h('span', { class: `ready-badge${m.ready ? ' on' : ''}`, 'aria-label': m.ready ? 'Ready' : 'Not ready' }, m.ready ? '✓' : '…'),
          canKick
            ? h('button', {
                type: 'button',
                class: `btn btn-small kick${armed ? ' btn-red armed' : ' btn-plain'}`,
                'aria-label': armed ? `Confirm kick ${m.nickname}` : `Kick ${m.nickname}`,
                on: { click: () => kick(m.playerId) },
              }, armed ? 'Kick?' : '✕')
            : null);
      };

      const kick = (playerId: string) => {
        if (kickArmed !== playerId) {
          kickArmed = playerId;
          render();
          s.timeout(() => {
            if (kickArmed === playerId) { kickArmed = null; render(); }
          }, KICK_CONFIRM_MS);
          return;
        }
        kickArmed = null;
        void act(request(ctx.socket, 'room.kick', { playerId }));
      };

      const openSettings = () => {
        const room = ctx.room;
        if (!room) return;
        const largest = Math.max(...TEAMS.map((t) => room.members.filter((m) => m.team === t).length));
        const remove = h('input', { id: 'remove-password', type: 'checkbox' });
        const rankedBlock = !ctx.account
          ? RANKED_NEEDS_ACCOUNT
          : room.members.some((m) => !m.accountId) ? RANKED_NEEDS_EVERYONE : null;
        const close = openModal('Room settings', roomForm({
          initial: { name: room.name, teamSize: room.teamSize, mapId: room.mapId, password: '', ranked: room.ranked },
          ranked: { disabledReason: rankedBlock },
          submitLabel: 'Save',
          passwordHint: 'Leave empty to keep the current one',
          disabledSizes: TEAM_SIZES.filter((n: TeamSize) => n < largest),
          extra: h('label', { class: 'check' }, remove, ' Open room (remove the password)'),
          onSubmit: async (v) => {
            const res = await request(ctx.socket, 'room.settings', settingsPayload(v, remove.checked, room.ranked));
            if (res.ok) close();
            return res.ok ? null : errorText(res.error);
          },
          onCancel: () => close(),
        }));
        s.add(close);
      };

      const renderLoadout = (me: RoomMember) => {
        const locked = me.ready;
        const items = myItems ?? me.items;
        replaceChildren(vehicleGrid, VEHICLE_IDS.map((id) => {
          const v = VEHICLES[id];
          const on = me.vehicle === id;
          return h('button', {
            type: 'button',
            class: `vehicle-card${on ? ' on' : ''}`,
            role: 'radio',
            'aria-checked': String(on),
            disabled: locked,
            dataset: { vehicle: id },
            on: { click: () => { if (!on) void update({ vehicle: id }); } },
          },
          h('span', { class: 'vehicle-name' }, v.name),
          h('span', { class: 'vehicle-blurb' }, VEHICLE_BLURB[id]),
          h('span', { class: 'vehicle-hp' }, `❤ ${v.hp} HP`));
        }));

        const used = loadoutSlots(items);
        meter.setAttribute('aria-valuemin', '0');
        meter.setAttribute('aria-valuemax', String(ITEM_SLOT_CAPACITY));
        meter.setAttribute('aria-valuenow', String(used));
        const cells: HTMLElement[] = [];
        for (const id of items) {
          cells.push(h('span', {
            class: `slot filled item-${id}`,
            style: { flexGrow: String(ITEMS[id].slots) },
            title: ITEMS[id].name,
          }, ITEM_ICON[id]));
        }
        for (let i = used; i < ITEM_SLOT_CAPACITY; i++) cells.push(h('span', { class: 'slot' }));
        replaceChildren(meter, cells, h('span', { class: 'slot-count' }, `${used}/${ITEM_SLOT_CAPACITY}`));

        const setItems = (next: ItemId[]) => {
          myItems = next;
          renderLoadout(me);
          void update({ items: next }).then((ok) => {
            // Rejected (rate-limited, timeout, match started): no room.state follows, so fall back
            // to the server's loadout. A newer click owns `myItems` and settles itself.
            if (!ok && s.alive && myItems === next) {
              myItems = null;
              render();
            }
          });
        };
        replaceChildren(itemList, ITEM_IDS.map((id) => {
          const def = ITEMS[id];
          const count = items.filter((x) => x === id).length;
          return h('li', { class: `item-row item-${id}` },
            h('span', { class: 'item-icon', 'aria-hidden': 'true' }, ITEM_ICON[id]),
            h('span', { class: 'item-name' }, def.name),
            h('span', { class: 'item-cost', title: `${def.slots} slot${def.slots > 1 ? 's' : ''}` },
              '◆'.repeat(def.slots)),
            h('button', {
              type: 'button', class: 'btn btn-plain btn-icon', 'aria-label': `Remove ${def.name}`,
              disabled: locked || count === 0,
              on: { click: () => setItems(removeItem(items, id)) },
            }, '−'),
            h('span', { class: 'item-count' }, `×${count}`),
            h('button', {
              type: 'button', class: 'btn btn-green btn-icon', 'aria-label': `Add ${def.name}`,
              disabled: locked || !canAddItem(items, id),
              on: { click: () => setItems([...items, id]) },
            }, '+'));
        }));
        loadoutNote.textContent = locked ? 'You are ready. Unready to change your loadout.' : '';
      };

      const renderActions = (room: RoomState, me: RoomMember) => {
        const amHost = room.hostId === meId;
        const other: TeamId = me.team === 'A' ? 'B' : 'A';
        const count = (t: TeamId) => room.members.filter((m) => m.team === t).length;
        const otherFull = count(other) >= room.teamSize;
        switchBtn.textContent = `⇄ Team ${other}`;
        switchBtn.disabled = otherFull || me.ready;
        switchBtn.title = otherFull ? `Team ${other} is full` : `Move to team ${other}`;
        switchBtn.onclick = () => void update({ team: other });

        if (amHost) {
          const waiting = room.members.filter((m) => m.playerId !== room.hostId && !m.ready).length;
          const teamsOk = count('A') >= 1 && count('B') >= 1;
          // Ranked matches start only with every seat signed in and even teams. The server checks
          // both (and whether each session is still signed in); this just says why up front.
          const signedInOk = !room.ranked || room.members.every((m) => m.accountId !== undefined && m.rank !== undefined);
          const evenOk = !room.ranked || count('A') === count('B');
          mainBtn.textContent = 'Start!';
          mainBtn.className = 'btn btn-big btn-yellow';
          mainBtn.disabled = !teamsOk || !signedInOk || !evenOk || waiting > 0;
          mainBtn.onclick = () => void act(request(ctx.socket, 'room.start', {}));
          hint.textContent = !teamsOk
            ? 'Each team needs at least one player.'
            : !signedInOk
              ? 'Ranked matches need every player signed in.'
              : !evenOk
              ? 'Ranked matches need even teams.'
              : waiting > 0
              ? `Waiting for ${waiting} player${waiting > 1 ? 's' : ''} to get ready…`
              : 'Everyone is ready. Start the battle!';
        } else {
          mainBtn.textContent = me.ready ? 'Ready ✓' : 'Ready?';
          mainBtn.className = `btn btn-big ${me.ready ? 'btn-green' : 'btn-yellow'}`;
          mainBtn.setAttribute('aria-pressed', String(me.ready));
          mainBtn.disabled = false;
          mainBtn.onclick = () => void update({ ready: !me.ready });
          hint.textContent = me.ready ? 'Waiting for the host to start…' : 'Pick your ride and items, then get ready!';
        }
      };

      const render = () => {
        const room = ctx.room;
        const me = room?.members.find((m) => m.playerId === meId);
        if (!room || !me) {
          title.textContent = 'Loading room…';
          return;
        }
        if (kickArmed && !room.members.some((m) => m.playerId === kickArmed)) kickArmed = null;
        title.textContent = room.name;
        replaceChildren(meta,
          room.ranked ? h('span', { class: 'ranked-tag' }, '🏆 Ranked') : null,
          `${sizeLabel(room.teamSize)} · ${mapName(room.mapId)} · ${room.members.length}/${room.teamSize * 2} players`);
        settingsBtn.hidden = room.hostId !== meId;
        saveBtn.hidden = ctx.account !== null || enabledProviders().length === 0 || room.status !== 'waiting';

        replaceChildren(teamCols, TEAMS.map((t) => {
          const members = room.members.filter((m) => m.team === t);
          const open = Math.max(0, room.teamSize - members.length);
          return h('section', { class: `team-col team-${t}` },
            h('h2', { class: 'team-title' }, `Team ${t}`, h('span', { class: 'team-count' }, ` ${members.length}/${room.teamSize}`)),
            h('ul', { class: 'members' },
              members.map((m) => memberCard(room, m)),
              Array.from({ length: open }, () => h('li', { class: 'member open-seat' }, 'Open seat'))));
        }));
        renderLoadout(me);
        renderActions(room, me);
      };

      // Handlers run only while mounted (the scope removes them on unmount).
      s.add(listen(ctx.socket, 'room.state', s.guard((state) => {
        if (!state) return; // app.ts routes away
        myItems = null;
        render();
      })));
      // app.ts has already taken the new account (its listener comes first).
      s.add(listen(ctx.socket, 'account.state', s.guard(() => render())));
      s.add(listen(ctx.socket, 'chat.message', s.guard((m) => { if (m.channel === 'room') chat.add(m); })));

      root.appendChild(h('main', { class: 'screen room-screen' },
        h('header', { class: 'topbar' },
          h('div', { class: 'room-heading' }, title, meta),
          h('div', { class: 'topbar-actions' }, saveBtn, settingsBtn, ctx.sound ? muteButton(ctx.sound) : null, leaveBtn)),
        h('div', { class: 'room-body' },
          teamCols,
          chat.el,
          h('section', { class: 'panel loadout' },
            h('h2', { class: 'panel-title' }, 'Your ride'),
            vehicleGrid,
            h('h2', { class: 'panel-title' }, 'Items'),
            meter,
            itemList,
            loadoutNote)),
        h('footer', { class: 'action-bar' }, hint, h('div', { class: 'action-buttons' }, switchBtn, mainBtn))));

      render();
    },
    unmount() {
      s.dispose();
    },
  };
}
