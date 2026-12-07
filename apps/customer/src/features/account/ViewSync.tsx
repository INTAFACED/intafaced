import { useRef, useSyncExternalStore } from 'react';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { useTimeout } from '../../shared/outside';
import { useSession } from '../session';
import { accountFields, createViewSync, type ViewSync, type ViewSyncStatus } from '../../shared/view-sync';
import { createLanguageSync, type LanguageSync } from '../../shared/language-sync';
import { currentPreferences, savePreferences, usePreferences } from '../../shared/preferences';

let status: ViewSyncStatus = 'idle';
const listeners = new Set<() => void>();
function setStatus(next: ViewSyncStatus) {
  if (next === status) return;
  status = next;
  for (const notify of [...listeners]) notify();
}
/** `not-saved` when the last write to the account was refused or could not be sent. */
export function useAccountViewStatus(): ViewSyncStatus {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    () => status,
    () => 'idle',
  );
}

/** Both records must be in step: one refused or unsent write is `not-saved`. */
function together(results: ViewSyncStatus[]): ViewSyncStatus {
  return results.includes('not-saved') ? 'not-saved' : 'synced';
}

/** How long a run of changes (a slider, a quick toggle) waits before one write goes out. */
const SETTLE_MS = 500;

type Sync = { view: ViewSync; language: LanguageSync; signal: AbortSignal };

/**
 * Renders nothing. While someone is signed in it reads the account's view record and interface language (they win over this
 * device's copy) and writes later changes back. Signed out, the device copy is the only copy.
 */
export function AccountViewSync() {
  const { api, userId } = useSession();
  const preferences = usePreferences();
  const apiRef = useRef(api);
  apiRef.current = api;
  const pulled = useResource(async (signal): Promise<ApiResult<Sync | null>> => {
    if (!userId) {
      setStatus('idle');
      return { ok: true, data: null };
    }
    const view = createViewSync({
      api: () => apiRef.current,
      userId,
      local: currentPreferences,
      applyRemote: (patch) => savePreferences(patch),
    });
    const language = createLanguageSync({
      api: () => apiRef.current,
      userId,
      local: () => currentPreferences().language,
      applyRemote: (value) => savePreferences({ language: value }),
    });
    const result = together(await Promise.all([view.pull(signal), language.pull(signal)]));
    if (!signal.aborted) setStatus(result);
    return { ok: true, data: { view, language, signal } };
  }, `account-view-sync:${userId}`);
  const ready = pulled.resource.status === 'ready' ? pulled.resource.data : null;
  const sync = useRef<Sync | null>(null);
  sync.current = ready;
  const fields = JSON.stringify({ ...accountFields(preferences), language: preferences.language });
  useTimeout(
    () => {
      // Tied to the sign-in that made it: a result that lands after sign-out or an account switch is dropped.
      const current = sync.current;
      if (current)
        void Promise.all([current.view.push(current.signal), current.language.push(current.signal)]).then(
          (results) => sync.current === current && !current.signal.aborted && setStatus(together(results)),
        );
    },
    ready ? SETTLE_MS : null,
    fields,
  );
  return null;
}
