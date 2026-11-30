import { GAME_NAME, validateNickname, type CharacterId, type Look } from '@game/shared';
import { enabledProviders } from '../account';
import { h } from '../dom';
import { describeByHint, lookPicker } from '../look-picker';
import { errorText, loadProfile, loadToken, request, saveToken } from '../net';
import type { AppContext, Screen } from '../router';
import { signInButtons } from '../sign-in-buttons';

export interface NicknameData {
  /** Show this message on arrival (e.g. a failed session resume). */
  error?: string;
  /** Skip the automatic token resume (we just came back from a failed one). */
  noResume?: boolean;
}

/**
 * Nickname and character, prefilled from the saved profile, with the enabled providers' sign-in
 * buttons below Play. A first-time player has no character picked: Play stays disabled, with the
 * hint "Pick your character", until they pick one. On boot with a saved token it resumes the session automatically; if the
 * server no longer knows the token it forgets it and leaves the form to the player. Routing
 * happens in app.ts on `welcome`; this screen only shows errors.
 */
export function nicknameScreen(): Screen {
  let alive = true;
  return {
    mount(root, ctx: AppContext, data?: unknown) {
      const opts = (data ?? {}) as NicknameData;
      const saved = loadProfile();
      let character: CharacterId | null = saved?.look.character ?? null;

      const input = h('input', {
        id: 'nickname',
        class: 'text-input',
        type: 'text',
        value: saved?.nickname ?? '',
        minlength: 3,
        maxlength: 16,
        pattern: '[A-Za-z0-9_\\-]{3,16}',
        placeholder: 'e.g. Mochi',
        autocomplete: 'nickname',
        autocapitalize: 'off',
        spellcheck: 'false',
        enterkeyhint: 'go',
        'aria-describedby': 'nickname-error',
      });
      const error = h('p', { id: 'nickname-error', class: 'form-error', role: 'alert' });
      const play = h('button', { type: 'submit', class: 'btn btn-yellow btn-big' }, 'Play!');
      const hint = h('p', { id: 'nickname-pick-hint', class: 'pick-hint' }, 'Pick your character');

      let busy = false;
      const sync = () => {
        play.disabled = busy || character === null;
        hint.hidden = character !== null;
        describeByHint([play, input], hint);
      };
      const setError = (msg: string) => { error.textContent = msg; };
      const setBusy = (on: boolean, label = 'Play!') => {
        busy = on;
        play.textContent = label;
        sync();
      };

      const picker = lookPicker({ selected: character, onPick: (id) => { character = id; sync(); } });

      const hello = async (nickname: string, look: Look, token?: string) => {
        setError('');
        setBusy(true, token ? 'Finding your seat…' : 'Joining…');
        const res = await request(ctx.socket, 'hello', token ? { nickname, look, token } : { nickname, look });
        if (!alive) return;
        // On success app.ts routes on `welcome` and this screen unmounts.
        if (!res.ok) {
          // The server forgot us: the token is dead. The form is already filled in from the
          // saved profile, so the player can change it, or just press Play.
          if (res.error === 'session-expired') saveToken(null);
          setBusy(false);
          setError(errorText(res.error));
          if (res.error === 'session-expired' || res.error === 'nickname-reserved') input.focus();
        }
      };

      const submit = (e: Event) => {
        e.preventDefault();
        // Enter in the name field submits too: nothing goes out until a character is picked.
        if (play.disabled || character === null) return;
        const nickname = validateNickname(input.value);
        if (!nickname) {
          setError(errorText('nickname-invalid'));
          input.focus();
          return;
        }
        void hello(nickname, { character }, loadToken() ?? undefined);
      };

      // Below Play (the primary action): sign in to a saved account, carrying this browser's guest.
      const signIn = signInButtons(enabledProviders(), loadToken);

      setError(opts.error ?? '');
      sync();

      root.appendChild(h('main', { class: 'screen nickname-screen' },
        h('form', { class: 'panel nickname-card', novalidate: true, on: { submit } },
          h('div', { class: 'nickname-hero' },
            h('h1', { class: 'logo' }, GAME_NAME),
            picker,
            h('p', { class: 'tagline' }, 'Veggies. Garden tanks. Big booms.')),
          h('div', { class: 'nickname-form' },
            h('label', { class: 'field-label', for: 'nickname' }, 'Your name'),
            input,
            error,
            hint,
            h('div', { class: 'nickname-actions' },
              play,
              signIn && h('div', { class: 'sign-in-block' },
                h('p', { class: 'or-divider' }, h('span', null, 'or')),
                signIn))))));

      const token = loadToken();
      if (token && saved && !opts.noResume) void hello(saved.nickname, saved.look, token);
      else input.focus();
    },
    unmount() {
      alive = false;
    },
  };
}
