import {
  E2E_MAP,
  MAPS,
  MAP_IDS,
  type MapId,
  type RoomCreatePayload,
  type RoomSettingsPayload,
  type TeamSize,
} from '@paw/shared';
import { h, replaceChildren } from '../dom';

export const TEAM_SIZES: TeamSize[] = [1, 2, 3, 4];
export const mapName = (id: MapId | 'random'): string => (id === 'random' ? 'Random' : MAPS[id].name);
export const sizeLabel = (n: TeamSize): string => `${n}v${n}`;

/**
 * The maps the form offers: Random and the real maps, plus the e2e test's flat map when the page
 * was opened with `?e2e` (the server accepts that one only when it runs with PAW_E2E=1).
 */
export function mapChoices(search: string = globalThis.location?.search ?? ''): Array<MapId | 'random'> {
  return ['random', ...MAP_IDS, ...(new URLSearchParams(search).has('e2e') ? [E2E_MAP.id] : [])];
}

export interface RoomFormValues { name: string; teamSize: TeamSize; mapId: MapId | 'random'; password: string }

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
  return p;
}

export function settingsPayload(v: RoomFormValues, removePassword: boolean): RoomSettingsPayload {
  const p: RoomSettingsPayload = { name: v.name, teamSize: v.teamSize, mapId: v.mapId };
  if (removePassword) p.password = null;
  else if (v.password) p.password = v.password;
  return p;
}
