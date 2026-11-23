import type { AccountSummary, CatLook, RoomSummary } from '@paw/shared';
import { enabledProviders, holdUntilPageLeaves, startSignIn } from '../account';
import { muteButton } from '../audio/mute-button';
import { catPortrait } from '../cat-portrait';
import { h, openModal, replaceChildren, toast } from '../dom';
import { lookPicker } from '../look-picker';
import { errorText, listen, loadToken, request } from '../net';
import { rankBadgeEl } from '../rank-badge';
import type { AppContext, Screen } from '../router';
import { scope } from '../scope';
import { signInButtons } from '../sign-in-buttons';
import { createChatBox } from './chat-box';
import { openLeaderboard } from './leaderboard';
import { RANKED_NEEDS_ACCOUNT, createPayload, mapName, roomForm, sizeLabel } from './room-form';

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
          initial: { name: `${me.nickname}'s room`, teamSize: 1, mapId: 'random', password: '', ranked: false },
          ranked: { disabledReason: ctx.account ? null : RANKED_NEEDS_ACCOUNT },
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

      /** A guest's "Change cat" ends the session; an account's picks a new look for it instead. */
      const changeCat = async () => {
        if (ctx.account) return openLookPicker(ctx.account);
        if (busy) return;
        busy = true;
        // On success app.ts shows the nickname screen and this one unmounts.
        const res = await ctx.endSession!();
        busy = false;
        if (!res.ok && s.alive) toast(errorText(res.error), 'error');
      };

      const openLookPicker = (account: AccountSummary) => {
        const look: CatLook = { coat: account.look.coat, scarf: account.look.scarf };
        const picker = lookPicker(look);
        const error = h('p', { class: 'form-error', role: 'alert' });
        const save = h('button', { type: 'submit', class: 'btn btn-yellow' }, 'Save');
        const close = openModal('Change your cat', h('form', {
          class: 'look-form',
          on: {
            submit: async (e) => {
              e.preventDefault();
              if (save.disabled) return;
              save.disabled = true;
              // The header follows the account.state that comes with the answer.
              const res = await request(ctx.socket, 'account.setLook', { look: { coat: look.coat, scarf: look.scarf } });
              save.disabled = false;
              if (res.ok) close();
              else error.textContent = errorText(res.error);
            },
          },
        },
        h('div', { class: 'look-form-body' },
          picker.preview,
          h('div', { class: 'look-form-pickers' },
            h('span', { class: 'field-label' }, 'Coat'),
            picker.coatRow,
            h('span', { class: 'field-label' }, 'Scarf'),
            picker.scarfRow)),
        error,
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', class: 'btn btn-plain', on: { click: () => close() } }, 'Cancel'),
          save)));
        s.add(close);
      };

      /** Sign in, carrying this guest so the new account starts from it (same seat, same name). */
      const saveProgress = (button: HTMLButtonElement) => {
        const providers = enabledProviders();
        if (providers.length === 1 && providers[0] === 'google') {
          holdUntilPageLeaves(button);
          return startSignIn('google', loadToken());
        }
        const close = openModal('Save your progress', h('div', { class: 'save-progress' },
          h('p', { class: 'save-progress-note' }, 'Sign in to keep your cat, its name, gold and rank.'),
          signInButtons(providers, loadToken),
          h('div', { class: 'form-actions' },
            h('button', { type: 'button', class: 'btn btn-plain', on: { click: () => close() } }, 'Cancel'))));
        s.add(close);
      };

      const signOut = async () => {
        if (busy) return;
        busy = true;
        // On success app.ts shows the nickname screen and this one unmounts.
        await ctx.signOut!();
        busy = false;
      };

      const openProfile = (id: string) => {
        if (ctx.openProfile) s.add(ctx.openProfile(id));
      };

      /**
       * The signed-in "🐱 Me" menu: on narrow screens (phones) it stands in for the Profile,
       * Change cat and Sign out buttons, which don't fit the top bar there.
       */
      let closeMenu: (() => void) | null = null;
      const toggleMenu = (anchor: HTMLButtonElement, items: Array<[string, () => void]>) => {
        if (closeMenu) return closeMenu();
        const menu = h('div', { class: 'me-menu panel', role: 'menu', 'aria-label': 'Me' },
          items.map(([label, run]) => h('button', {
            type: 'button', class: 'btn btn-plain', role: 'menuitem',
            on: { click: () => { closeMenu?.(); run(); } },
          }, label)));
        const onKey = (e: KeyboardEvent) => {
          if (e.key === 'Escape') { closeMenu?.(); anchor.focus(); }
        };
        const onPointer = (e: Event) => {
          if (!menu.contains(e.target as Node) && e.target !== anchor && !anchor.contains(e.target as Node)) closeMenu?.();
        };
        document.addEventListener('keydown', onKey);
        document.addEventListener('pointerdown', onPointer);
        anchor.after(menu);
        anchor.setAttribute('aria-expanded', 'true');
        menu.querySelector('button')?.focus();
        closeMenu = () => {
          closeMenu = null;
          document.removeEventListener('keydown', onKey);
          document.removeEventListener('pointerdown', onPointer);
          menu.remove();
          anchor.setAttribute('aria-expanded', 'false');
        };
      };
      s.add(() => closeMenu?.());

      /** Who you are, on the right of the top bar: re-rendered whenever the account changes. */
      const meArea = h('div', { class: 'topbar-me' });
      const renderMe = () => {
        closeMenu?.();
        const a = ctx.account;
        const small = (label: string, onClick: (button: HTMLButtonElement) => void, cls = 'btn-plain') => {
          const button = h('button', { type: 'button', class: `btn ${cls} btn-small`, on: { click: () => onClick(button) } }, label);
          return button;
        };
        const profile = a && ctx.openProfile ? (): void => openProfile(a.id) : null;
        const actions: Array<[string, () => void]> = [];
        if (profile) actions.push(['Profile', profile]);
        if (ctx.endSession) actions.push(['Change cat', () => void changeCat()]);
        if (a && ctx.signOut) actions.push(['Sign out', () => void signOut()]);
        const menuButton = a
          ? h('button', {
              type: 'button', class: 'btn btn-plain btn-small me-menu-btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
              on: { click: () => toggleMenu(menuButton!, actions) },
            }, '🐱 Me')
          : null;
        replaceChildren(meArea,
          // Signed in, the whole pill is a button to your profile (a big tap target).
          h(profile ? 'button' : 'div', {
            class: 'me-badge',
            ...(profile ? { type: 'button', title: 'Your profile', on: { click: profile } } : {}),
          },
          h('span', { class: 'portrait-frame tiny' }, catPortrait(a?.look ?? me.look)),
          a ? rankBadgeEl(a.rank) : null,
          h('span', { class: 'me-name' }, a?.nickname ?? me.nickname)),
          a ? h('span', { class: 'gold', title: 'Gold' }, `🪙 ${a.gold}`) : null,
          !a && enabledProviders().length > 0 ? small('Save progress ⭐', saveProgress, 'btn-blue') : null,
          // Signed in, these fold into the Me menu on narrow screens.
          h('div', { class: `me-actions${a ? ' foldable' : ''}` }, actions.map(([label, run]) => small(label, run))),
          menuButton);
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
            h('td', { class: 'col-name' },
              r.ranked ? h('span', { class: 'ranked-mark', title: 'Ranked', 'aria-label': 'Ranked' }, '🏆') : null,
              r.name),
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
      s.add(listen(ctx.socket, 'account.state', s.guard(() => renderMe())));
      s.add(listen(ctx.socket, 'chat.message', s.guard((m) => { if (m.channel === 'lobby') chat.add(m); })));

      root.appendChild(h('main', { class: 'screen lobby-screen' },
        h('header', { class: 'topbar' },
          h('h1', { class: 'logo small' }, 'Pawtillery'),
          online,
          meArea,
          ctx.sound ? muteButton(ctx.sound) : null),
        h('div', { class: 'lobby-body' },
          h('section', { class: 'panel rooms' },
            h('div', { class: 'panel-head' },
              h('h2', { class: 'panel-title' }, 'Rooms'),
              h('div', { class: 'panel-actions' },
                h('button', { type: 'button', class: 'btn btn-yellow', on: { click: () => void quickJoin() } }, 'Quick Join'),
                h('button', { type: 'button', class: 'btn btn-pink', on: { click: openCreate } }, '＋ Create Room'),
                h('button', {
                  type: 'button', class: 'btn btn-plain lb-btn', title: 'Leaderboard', 'aria-label': 'Leaderboard',
                  on: { click: () => s.add(openLeaderboard(ctx)) },
                }, h('span', { 'aria-hidden': 'true' }, '🏆'), h('span', { class: 'lb-btn-label' }, ' Leaderboard')))),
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
      renderMe();
      if (notice) toast(notice);
    },
    unmount() {
      s.dispose();
    },
  };
}
