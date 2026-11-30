import { enabledProviders, holdUntilPageLeaves, startSignIn } from './account';
import { h, openModal } from './dom';
import { loadToken } from './net';
import type { Scope } from './scope';
import { signInButtons } from './sign-in-buttons';

/**
 * A guest's "Save progress": sign in, carrying this guest's token in the form POST so the new
 * account starts from it (same name, same seat in a waiting room). With Google alone it goes
 * straight there (`button` stays disabled until the page leaves); otherwise a modal offers every
 * enabled provider. The modal closes with `s`.
 */
export function saveProgress(button: HTMLButtonElement, s: Scope): void {
  const providers = enabledProviders();
  if (providers.length === 1 && providers[0] === 'google') {
    holdUntilPageLeaves(button);
    return startSignIn('google', loadToken());
  }
  const close = openModal('Save your progress', h('div', { class: 'save-progress' },
    h('p', { class: 'save-progress-note' }, 'Sign in to keep your character, its name, gold and rank.'),
    signInButtons(providers, loadToken),
    h('div', { class: 'form-actions' },
      h('button', { type: 'button', class: 'btn btn-plain', on: { click: () => close() } }, 'Cancel'))));
  s.add(close);
}
