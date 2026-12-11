import { UI_VIEW_NAMESPACE, uiViewPreferenceSchema, uiViewRequestId, type UiViewValue } from '@intafaced/contracts/ui-view-preferences';
import { z } from 'zod';
import type { ApiClient, ApiResult } from './api';
import type { Preferences } from './preferences';
import { callAs } from './api';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';

const storedSchema = uiViewPreferenceSchema.extend({ outcome: z.literal('stored') });

export type ViewSyncStatus = 'idle' | 'synced' | 'not-saved';

type SyncedFields =
  | 'layoutMode'
  | 'hideBalances'
  | 'displayCurrency'
  | 'theme'
  | 'activeProfile'
  | 'accessibleColours'
  | 'soundLoading'
  | 'soundTrading'
  | 'deskKeys';
const SYNCED: readonly SyncedFields[] = [
  'layoutMode',
  'hideBalances',
  'displayCurrency',
  'theme',
  'activeProfile',
  'accessibleColours',
  'soundLoading',
  'soundTrading',
  'deskKeys',
];
type Fields = Pick<Preferences, SyncedFields>;

export function accountFields(preferences: Preferences): Fields {
  return {
    layoutMode: preferences.layoutMode,
    hideBalances: preferences.hideBalances,
    displayCurrency: preferences.displayCurrency,
    theme: preferences.theme,
    activeProfile: preferences.activeProfile,
    accessibleColours: preferences.accessibleColours,
    soundLoading: preferences.soundLoading,
    soundTrading: preferences.soundTrading,
    deskKeys: preferences.deskKeys,
  };
}

const SOUND = { soundLoading: 'loading', soundTrading: 'trading' } as const;

function heldOnAccount(record: UiViewValue, field: SyncedFields): unknown {
  return field === 'soundLoading' || field === 'soundTrading' ? record.sounds?.[SOUND[field]] : record[field];
}

function withChanges(record: UiViewValue, patch: Partial<Fields>): UiViewValue {
  const { soundLoading, soundTrading, ...flat } = patch;
  const next: UiViewValue = { ...record, ...flat };
  if (soundLoading !== undefined || soundTrading !== undefined) {
    next.sounds = {
      ...record.sounds,
      ...(soundLoading !== undefined ? { loading: soundLoading } : {}),
      ...(soundTrading !== undefined ? { trading: soundTrading } : {}),
    };
  }
  return next;
}

const CONFLICTS = ['preferences.version_conflict', 'identity.preferences_idempotency_conflict'] as const;
function isConflict(result: Extract<ApiResult<unknown>, { ok: false }>): boolean {
  return (
    result.status === 409 || result.code === 'CONFLICT' || CONFLICTS.some((code) => result.code === code || result.message.includes(code))
  );
}

export type ViewSync = {
  pull: (signal?: AbortSignal) => Promise<ViewSyncStatus>;
  push: (signal?: AbortSignal) => Promise<ViewSyncStatus>;
};

export function createViewSync(options: {
  api: () => ApiClient;
  userId: string;
  local: () => Preferences;
  applyRemote: (patch: Partial<Fields>) => void;
}): ViewSync {
  const { userId, local, applyRemote } = options;
  let loaded = false;
  let version = 0;
  let record: UiViewValue = {};
  let agreed: Fields = accountFields(local());

  async function read(signal?: AbortSignal): Promise<boolean> {
    const result = await callAs(options.api(), IDENTITY_PREFERENCES_GET, { namespace: UI_VIEW_NAMESPACE }, uiViewPreferenceSchema, {
      signal,
    });
    if (!result.ok) return false;
    version = result.data.version;
    record = result.data.value ?? {};
    loaded = true;
    return true;
  }

  function adopt(asked: Fields): void {
    const during = accountFields(local());
    const patch: Partial<Fields> = {};
    for (const field of SYNCED) {
      const value = heldOnAccount(record, field);
      if (value !== undefined) (patch as Record<string, unknown>)[field] = value;
    }
    if (Object.keys(patch).length) applyRemote(patch);
    agreed = accountFields(local());
    for (const field of SYNCED) {
      if (heldOnAccount(record, field) === undefined && during[field] !== asked[field])
        (agreed as Record<string, unknown>)[field] = asked[field];
    }
  }

  async function pull(signal?: AbortSignal): Promise<ViewSyncStatus> {
    const asked = accountFields(local());
    if (!(await read(signal))) return 'not-saved';
    adopt(asked);
    return 'synced';
  }

  function changed(): Partial<Fields> {
    const now = accountFields(local());
    const patch: Partial<Fields> = {};
    for (const field of SYNCED) if (now[field] !== agreed[field]) (patch as Record<string, unknown>)[field] = now[field];
    return patch;
  }

  async function push(signal?: AbortSignal): Promise<ViewSyncStatus> {
    if (!loaded && !(await read(signal))) return 'not-saved';
    for (let attempt = 0; attempt < 2; attempt++) {
      const patch = changed();
      if (Object.keys(patch).length === 0) return 'synced';
      const result = await callAs(
        options.api(),
        IDENTITY_PREFERENCES_SET,
        {
          namespace: UI_VIEW_NAMESPACE,
          value: withChanges(record, patch),
          ifVersion: version,
          clientRequestId: uiViewRequestId(userId, version),
        },
        storedSchema,
        { signal },
      );
      if (result.ok) {
        version = result.data.version;
        record = result.data.value ?? {};
        agreed = { ...agreed, ...patch };
        return 'synced';
      }
      if (!isConflict(result) || !(await read(signal))) return 'not-saved';
    }
    return 'not-saved';
  }

  let queue: Promise<unknown> = Promise.resolve();
  const serial =
    <A extends unknown[]>(run: (...args: A) => Promise<ViewSyncStatus>) =>
    (...args: A): Promise<ViewSyncStatus> => {
      const next = queue.then(() => run(...args));
      queue = next.catch(() => undefined);
      return next;
    };
  return { pull: serial(pull), push: serial(push) };
}
