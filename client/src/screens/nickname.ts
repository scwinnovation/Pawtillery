import { COATS, SCARVES, validateNickname, type CatLook } from '@paw/shared';
import { COAT_LABELS, SCARF_COLORS, catPortrait } from '../cat-portrait';
import { h, replaceChildren } from '../dom';
import { errorText, loadProfile, loadToken, request, saveToken } from '../net';
import type { AppContext, Screen } from '../router';

export interface NicknameData {
  /** Show this message on arrival (e.g. a failed session resume). */
  error?: string;
  /** Skip the automatic token resume (we just came back from a failed one). */
  noResume?: boolean;
}

const DEFAULT_LOOK: CatLook = { coat: 'orange', scarf: 'red' };

/**
 * Nickname, coat and scarf, prefilled from the saved profile. On boot with a saved token it
 * resumes the session automatically; if the server no longer knows the token it forgets it and
 * leaves the form to the player. Routing happens in app.ts on `welcome`; this screen only shows errors.
 */
export function nicknameScreen(): Screen {
  let alive = true;
  return {
    mount(root, ctx: AppContext, data?: unknown) {
      const opts = (data ?? {}) as NicknameData;
      const saved = loadProfile();
      const look: CatLook = { ...(saved?.look ?? DEFAULT_LOOK) };

      const preview = h('div', { class: 'portrait-frame big' });
      const renderPreview = () => replaceChildren(preview, catPortrait(look));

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

      const setError = (msg: string) => { error.textContent = msg; };
      const setBusy = (busy: boolean, label = 'Play!') => {
        play.disabled = busy;
        play.textContent = label;
      };

      const coatRow = h('div', { class: 'swatches coats', role: 'radiogroup', 'aria-label': 'Coat' });
      const scarfRow = h('div', { class: 'swatches scarves', role: 'radiogroup', 'aria-label': 'Scarf' });

      const renderPickers = () => {
        replaceChildren(coatRow, COATS.map((coat) =>
          h('button', {
            type: 'button',
            class: `swatch coat${look.coat === coat ? ' on' : ''}`,
            role: 'radio',
            'aria-checked': String(look.coat === coat),
            title: COAT_LABELS[coat],
            on: { click: () => { look.coat = coat; renderPickers(); renderPreview(); } },
          }, catPortrait({ coat, scarf: look.scarf }, COAT_LABELS[coat]))));
        replaceChildren(scarfRow, SCARVES.map((scarf) =>
          h('button', {
            type: 'button',
            class: `swatch scarf${look.scarf === scarf ? ' on' : ''}`,
            role: 'radio',
            'aria-checked': String(look.scarf === scarf),
            'aria-label': `${scarf} scarf`,
            title: `${scarf[0]!.toUpperCase()}${scarf.slice(1)} scarf`,
            style: { '--swatch': SCARF_COLORS[scarf] },
            on: { click: () => { look.scarf = scarf; renderPickers(); renderPreview(); } },
          })));
      };

      const hello = async (nickname: string, token?: string) => {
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
          if (res.error === 'session-expired') input.focus();
        }
      };

      const submit = (e: Event) => {
        e.preventDefault();
        const nickname = validateNickname(input.value);
        if (!nickname) {
          setError(errorText('nickname-invalid'));
          input.focus();
          return;
        }
        void hello(nickname, loadToken() ?? undefined);
      };

      renderPreview();
      renderPickers();
      setError(opts.error ?? '');

      root.appendChild(h('main', { class: 'screen nickname-screen' },
        h('form', { class: 'panel nickname-card', novalidate: true, on: { submit } },
          h('div', { class: 'nickname-hero' },
            h('h1', { class: 'logo' }, 'Pawtillery'),
            preview,
            h('p', { class: 'tagline' }, 'Cats. Cardboard tanks. Big booms.')),
          h('div', { class: 'nickname-form' },
            h('label', { class: 'field-label', for: 'nickname' }, 'Your name'),
            input,
            h('span', { class: 'field-label' }, 'Coat'),
            coatRow,
            h('span', { class: 'field-label' }, 'Scarf'),
            scarfRow,
            error,
            play))));

      const token = loadToken();
      if (token && saved && !opts.noResume) void hello(saved.nickname, token);
      else input.focus();
    },
    unmount() {
      alive = false;
    },
  };
}
