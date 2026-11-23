import { validateNickname, type CatLook } from '@paw/shared';
import { h } from '../dom';
import { lookPicker } from '../look-picker';
import { errorText, loadProfile } from '../net';
import type { AppContext, Screen } from '../router';
import { DEFAULT_LOOK } from './nickname';

export interface SignupData {
  /** The provider that vouched for this browser (`google`, `dev`), when known. */
  provider?: string;
}

const PROVIDER_NAMES: Record<string, string> = { google: 'Google', dev: 'the dev provider' };

/**
 * The last step of a first sign-in: the new account's nickname and look, prefilled from the saved
 * guest profile. app.ts does the work (`ctx.finishSignup`) and routes to the lobby when it's done;
 * "Not now" (`ctx.cancelSignup`) drops the pending sign-in and goes on as a guest.
 */
export function signupScreen(): Screen {
  let alive = true;
  return {
    mount(root, ctx: AppContext, data?: unknown) {
      const { provider } = (data ?? {}) as SignupData;
      const saved = loadProfile();
      const look: CatLook = { ...(saved?.look ?? DEFAULT_LOOK) };
      const { preview, coatRow, scarfRow } = lookPicker(look);

      const input = h('input', {
        id: 'signup-nickname',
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
        'aria-describedby': 'signup-error',
      });
      const error = h('p', { id: 'signup-error', class: 'form-error', role: 'alert' });
      const save = h('button', { type: 'submit', class: 'btn btn-yellow btn-big' }, 'Save my cat!');
      const notNow = h('button', { type: 'button', class: 'btn btn-plain btn-small', on: { click: () => void cancel() } }, 'Not now');

      const setBusy = (busy: boolean) => {
        save.disabled = busy;
        notNow.disabled = busy;
        save.textContent = busy ? 'Saving…' : 'Save my cat!';
      };

      const submit = async (e: Event) => {
        e.preventDefault();
        if (save.disabled) return;
        const nickname = validateNickname(input.value);
        if (!nickname) {
          error.textContent = errorText('nickname-invalid');
          input.focus();
          return;
        }
        error.textContent = '';
        setBusy(true);
        const res = await ctx.finishSignup!(nickname, { coat: look.coat, scarf: look.scarf });
        if (!alive) return; // done: app.ts went to the lobby
        setBusy(false);
        if (!res.ok) {
          error.textContent = res.error === 'not-signed-in'
            ? 'That sign-in has expired. Press “Not now”, then sign in again.'
            : errorText(res.error);
          input.focus();
        }
      };

      const cancel = async () => {
        setBusy(true);
        await ctx.cancelSignup!();
        if (alive) setBusy(false);
      };

      const via = provider && PROVIDER_NAMES[provider] ? ` with ${PROVIDER_NAMES[provider]}` : '';
      root.appendChild(h('main', { class: 'screen nickname-screen signup-screen' },
        h('form', { class: 'panel nickname-card signup-card', novalidate: true, on: { submit: (e) => void submit(e) } },
          h('div', { class: 'nickname-hero' },
            h('h1', { class: 'logo' }, 'Pawtillery'),
            preview,
            h('p', { class: 'tagline' }, `Signed in${via}. One last step!`)),
          h('div', { class: 'nickname-form' },
            h('h2', { class: 'signup-title' }, 'Name your saved cat'),
            h('p', { class: 'signup-note' }, 'This name is yours for good: no one else can use it.'),
            h('label', { class: 'field-label', for: 'signup-nickname' }, 'Your name'),
            input,
            h('span', { class: 'field-label' }, 'Coat'),
            coatRow,
            h('span', { class: 'field-label' }, 'Scarf'),
            scarfRow,
            error,
            h('div', { class: 'nickname-actions signup-actions' }, save, notNow)))));
      input.focus();
    },
    unmount() {
      alive = false;
    },
  };
}
