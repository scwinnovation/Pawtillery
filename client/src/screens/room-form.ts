import {
  E2E_MAP,
  MAPS,
  MAP_IDS,
  type MapId,
  type RoomCreatePayload,
  type RoomSettingsPayload,
  type TeamSize,
} from '@game/shared';
import { h, replaceChildren } from '../dom';

export const TEAM_SIZES: TeamSize[] = [1, 2, 3, 4];
export const mapName = (id: MapId | 'random'): string => (id === 'random' ? 'Random' : MAPS[id].name);
export const sizeLabel = (n: TeamSize): string => `${n}v${n}`;

/**
 * The maps the form offers: Random and the real maps, plus the e2e test's flat map when the page
 * was opened with `?e2e` (the server accepts that one only when it runs with GAME_E2E=1).
 */
export function mapChoices(search: string = globalThis.location?.search ?? ''): Array<MapId | 'random'> {
  return ['random', ...MAP_IDS, ...(new URLSearchParams(search).has('e2e') ? [E2E_MAP.id] : [])];
}

export interface RoomFormValues {
  name: string; teamSize: TeamSize; mapId: MapId | 'random'; password: string;
  /** Present when the form offers the Ranked toggle. */
  ranked?: boolean;
}

/** Why Ranked can't be turned on: you're a guest, or (for a host) someone in the room is. */
export const RANKED_NEEDS_ACCOUNT = 'Sign in with Google to play ranked';
export const RANKED_NEEDS_EVERYONE = 'Everyone must be signed in';

/**
 * The room form shared by Create Room (lobby) and the host's Settings (room).
 * `disabledSizes` greys out team sizes that can't fit the current members.
 */
export function roomForm(opts: {
  initial: RoomFormValues;
  submitLabel: string;
  passwordHint: string;
  disabledSizes?: TeamSize[];
  /** Default: `mapChoices()` for this page's URL. */
  mapChoices?: Array<MapId | 'random'>;
  extra?: HTMLElement;
  /**
   * Offer the Ranked toggle (starting from `initial.ranked`). With a `disabledReason` it can't be
   * turned on and says why; a room that is already ranked can always be turned back.
   */
  ranked?: { disabledReason: string | null };
  onSubmit(values: RoomFormValues): Promise<string | null>;
  onCancel(): void;
}): HTMLFormElement {
  const v: RoomFormValues = { ...opts.initial };
  const name = h('input', { id: 'room-name', class: 'text-input', type: 'text', maxlength: 24, value: v.name, autocomplete: 'off' });
  const password = h('input', {
    id: 'room-password', class: 'text-input', type: 'text', maxlength: 32, value: v.password,
    placeholder: opts.passwordHint, autocomplete: 'off',
  });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn btn-yellow' }, opts.submitLabel);
  const reason = opts.ranked?.disabledReason ?? null;
  const rankedBox = opts.ranked
    ? h('input', {
        id: 'room-ranked', type: 'checkbox', checked: !!v.ranked, disabled: !!reason && !v.ranked,
        'aria-describedby': 'room-ranked-note',
      })
    : null;
  const rankedField = rankedBox
    ? h('div', { class: 'ranked-field' },
        h('label', { class: 'check', for: 'room-ranked' }, rankedBox, ' 🏆 Ranked', h('span', { class: 'ranked-sub' }, ' · rating moves')),
        h('span', { id: 'room-ranked-note', class: 'ranked-note' }, reason && !v.ranked ? reason : ''))
    : null;

  const segmented = <T extends string | number>(
    label: string, values: T[], text: (x: T) => string, get: () => T, set: (x: T) => void, disabled: T[] = [],
  ) => {
    const row = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label });
    const render = () => replaceChildren(row, values.map((x) =>
      h('button', {
        type: 'button',
        class: `chip${get() === x ? ' on' : ''}`,
        role: 'radio',
        'aria-checked': String(get() === x),
        disabled: disabled.includes(x),
        on: { click: () => { set(x); render(); } },
      }, text(x))));
    render();
    return row;
  };

  const form = h('form', {
    class: 'room-form',
    novalidate: true,
    on: {
      submit: async (e) => {
        e.preventDefault();
        v.name = name.value.trim();
        v.password = password.value;
        if (rankedBox) v.ranked = rankedBox.checked;
        if (!v.name) {
          error.textContent = 'Give your room a name.';
          return;
        }
        submit.disabled = true;
        const err = await opts.onSubmit(v);
        submit.disabled = false;
        error.textContent = err ?? '';
      },
    },
  },
  h('label', { class: 'field-label', for: 'room-name' }, 'Room name'),
  name,
  h('span', { class: 'field-label' }, 'Team size'),
  segmented('Team size', TEAM_SIZES, sizeLabel, () => v.teamSize, (x) => { v.teamSize = x; }, opts.disabledSizes),
  h('span', { class: 'field-label' }, 'Map'),
  segmented<MapId | 'random'>('Map', opts.mapChoices ?? mapChoices(), mapName, () => v.mapId, (x) => { v.mapId = x; }),
  h('label', { class: 'field-label', for: 'room-password' }, 'Password (optional)'),
  password,
  rankedField,
  opts.extra ?? null,
  error,
  h('div', { class: 'form-actions' },
    h('button', { type: 'button', class: 'btn btn-plain', on: { click: opts.onCancel } }, 'Cancel'),
    submit));
  return form;
}

export function createPayload(v: RoomFormValues): RoomCreatePayload {
  const p: RoomCreatePayload = { name: v.name, teamSize: v.teamSize, mapId: v.mapId };
  if (v.password) p.password = v.password;
  if (v.ranked) p.ranked = true;
  return p;
}

/** `wasRanked`: the room's current setting; `ranked` is sent only when it changes. */
export function settingsPayload(v: RoomFormValues, removePassword: boolean, wasRanked?: boolean): RoomSettingsPayload {
  const p: RoomSettingsPayload = { name: v.name, teamSize: v.teamSize, mapId: v.mapId };
  if (removePassword) p.password = null;
  else if (v.password) p.password = v.password;
  if (v.ranked !== undefined && v.ranked !== !!wasRanked) p.ranked = v.ranked;
  return p;
}
