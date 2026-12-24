import { UI_VIEW_NAMESPACE, uiViewPreferenceSchema, uiViewRequestId, type UiViewValue } from '@intafaced/contracts/ui-view-preferences';
import { z } from 'zod';
import type { ApiClient, ApiResult } from './api';
import type { Preferences } from './preferences';
import { callAs } from './api';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';

const storedSchema = uiViewPreferenceSchema.extend({ outcome: z.literal('stored') });

export type ViewSyncStatus = 'idle' | 'synced' | 'not-saved';

export type SyncedField =
  'hideBalances' | 'displayCurrency' | 'theme' | 'activeProfile' | 'accessibleColours' | 'soundLoading' | 'soundTrading' | 'deskKeys';
const SYNCED: readonly SyncedField[] = [
  'hideBalances',
  'displayCurrency',
  'theme',
  'activeProfile',
  'accessibleColours',
  'soundLoading',
  'soundTrading',
  'deskKeys',
];
type Fields = Pick<Preferences, SyncedField>;

export function accountFields(preferences: Preferences): Fields {
  return {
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

function heldOnAccount(record: UiViewValue, field: SyncedField): unknown {
  return field === 'soundLoading' || field === 'soundTrading' ? record.sounds?.[SOUND[field]] : record[field];
}

function setField(target: Partial<Fields>, field: SyncedField, value: unknown): void {
  (target as Record<string, unknown>)[field] = value;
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
  editedSeq?: (field: SyncedField) => number;
  clearEdited?: (field: SyncedField, seq: number) => void;
}): ViewSync {
  const { userId, local, applyRemote, editedSeq = () => 0, clearEdited = () => undefined } = options;
  let loaded = false;
  let version = 0;
  let record: UiViewValue = {};
  let agreed: Partial<Fields> = {};
  const initial = accountFields(local());
  for (const field of SYNCED) {
    if (editedSeq(field) === 0) setField(agreed, field, initial[field]);
  }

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
    const keptLocal = new Set<SyncedField>();
    for (const field of SYNCED) {
      if (during[field] !== asked[field] || editedSeq(field) > 0) {
        keptLocal.add(field);
        continue;
      }
      const value = heldOnAccount(record, field);
      if (value !== undefined) setField(patch, field, value);
    }
    if (Object.keys(patch).length) applyRemote(patch);
    const after = accountFields(local());
    const nextAgreed: Partial<Fields> = {};
    for (const field of SYNCED) {
      if (keptLocal.has(field)) {
        const remote = heldOnAccount(record, field);
        if (remote !== undefined) setField(nextAgreed, field, remote);
        else if (during[field] !== asked[field]) setField(nextAgreed, field, asked[field]);
      } else {
        setField(nextAgreed, field, after[field]);
      }
    }
    agreed = nextAgreed;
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
    for (const field of SYNCED) if (now[field] !== agreed[field]) setField(patch, field, now[field]);
    return patch;
  }

  async function push(signal?: AbortSignal): Promise<ViewSyncStatus> {
    if (!loaded && !(await read(signal))) return 'not-saved';
    for (let attempt = 0; attempt < 2; attempt++) {
      const seqs = new Map<SyncedField, number>();
      for (const field of SYNCED) seqs.set(field, editedSeq(field));
      const patch = changed();
      if (Object.keys(patch).length === 0) {
        for (const [field, seq] of seqs) if (seq > 0) clearEdited(field, seq);
        return 'synced';
      }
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
        for (const field of SYNCED) {
          if (field in patch) {
            const seq = seqs.get(field) ?? 0;
            if (seq > 0) clearEdited(field, seq);
          }
        }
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
