import type { JsonValue } from '@intafaced/contracts/procedure-strict-schema';
import { useCallback, useMemo, useRef, useState } from 'react';
import { z, type ZodType } from 'zod';
import {
  SAVED_SCREENS_NAMESPACE,
  savedScreensPreferenceSchema,
  savedScreensRequestId,
  watchlistsRequestId,
  watchlistsPreferenceSchema,
  WATCHLISTS_NAMESPACE,
  type SavedScreensValue,
  type WatchlistsValue,
} from '@intafaced/contracts/watchlists-preferences';
import { useSession } from '../session';
import { useEventListener } from '../../shared/outside';
import { useRunning } from '../../shared/running';
import { rebaseAndWrite, type CommitOutcome, type RecordIo, type RecordUpdate } from './rebase';
import { joinSharedRecord, type SharedRecordSeat } from './shared-record';
import { callAs } from '../../shared/api';
import { held, useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';

type RecordStatus = 'loading' | 'ready' | 'signed-out' | 'error';
export type { RecordUpdate } from './rebase';

export interface RecordStore<T> {
  status: RecordStatus;
  value: T;
  busy: boolean;
  commit: (update: RecordUpdate<T>) => Promise<CommitOutcome>;
  reload: () => void;
}

const watchlistsStoredSchema = watchlistsPreferenceSchema.extend({ outcome: z.literal('stored') });
const savedScreensStoredSchema = savedScreensPreferenceSchema.extend({ outcome: z.literal('stored') });

function refusalCode(message: string | undefined): string {
  const match = /identity\.[a-z_]+|preferences\.version_conflict/.exec(message ?? '');
  return match ? match[0] : 'not-saved';
}

const READ_AGAIN_AFTER_MS = 5_000;

function useAccountRecord<T extends JsonValue>(
  namespace: string,
  schemas: { read: ZodType<{ version: number; value: T | null }>; stored: ZodType<{ version: number; value: T | null }> },
  requestId: (userId: string, ifVersion: number, value: T) => string,
  empty: T,
): RecordStore<T> {
  const { api, session, userId } = useSession();
  const [status, setStatus] = useState<RecordStatus>(userId ? 'loading' : 'signed-out');
  const [value, setValue] = useState<T>(empty);
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const saved = useRef<T>(empty);
  const ready = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);
  const unsaved = useRef<{ update: RecordUpdate<T> }[]>([]);
  const readAt = useRef(0);
  const seat = useRef<SharedRecordSeat<T | null> | null>(null);

  const blank = useRef(empty);
  const showSavedWithUnsaved = useCallback(() => setValue(unsaved.current.reduce((value, { update }) => update(value), saved.current)), []);
  const adopt = useCallback(
    (nextVersion: number, next: T | null) => {
      version.current = nextVersion;
      saved.current = next ?? blank.current;
      ready.current = true;
      readAt.current = Date.now();
      showSavedWithUnsaved();
      setStatus('ready');
    },
    [showSavedWithUnsaved],
  );

  const key = `account-record:${keyOf(session, userId, namespace)}`;
  const read = useResource<{ version: number; value: T | null }>(
    userId ? (signal) => callAs(api, IDENTITY_PREFERENCES_GET, { namespace }, schemas.read, { signal }) : held,
    key,
  );
  const answer = read.resource.status === 'loading' ? null : read.resource;
  const [seen, setSeen] = useState({ key, answer });
  if (seen.key !== key || seen.answer !== answer) {
    setSeen({ key, answer });
    if (answer && answer !== seen.answer) {
      if (answer.status === 'ready') adopt(answer.data.version, answer.data.value);
      else {
        ready.current = false;
        setStatus('error');
      }
    } else if (!answer) {
      ready.current = false;
      if (userId) setStatus('loading');
      else if (seen.key !== key) {
        unsaved.current = [];
        version.current = 0;
        saved.current = empty;
        setValue(empty);
        setStatus('signed-out');
      }
    }
  }

  const readAgain = read.reload;
  const reload = useCallback(() => {
    ready.current = false;
    readAgain();
  }, [readAgain]);

  const adoptNewer = useCallback(
    (nextVersion: number, next: T | null) => {
      if (ready.current && nextVersion > version.current) adopt(nextVersion, next);
    },
    [adopt],
  );
  const lookForNewer = async () => {
    if (!userId || !ready.current || pending.current > 0) return;
    readAt.current = Date.now();
    const result = await callAs(api, IDENTITY_PREFERENCES_GET, { namespace }, schemas.read);
    if (!result.ok || pending.current > 0) return;
    adoptNewer(result.data.version, result.data.value);
    seat.current?.tellThisTab(result.data.version, result.data.value);
  };
  const lookLatest = useRef(lookForNewer);
  lookLatest.current = lookForNewer;
  useRunning(
    useMemo(
      () => ({
        start: () => {
          seat.current = userId ? joinSharedRecord<T | null>(`${userId}:${namespace}`, adoptNewer, () => void lookLatest.current()) : null;
        },
        stop: () => {
          seat.current?.leave();
          seat.current = null;
        },
      }),
      [userId, namespace, adoptNewer],
    ),
  );
  const onReturn = () => {
    if (document.visibilityState === 'hidden' || Date.now() - readAt.current < READ_AGAIN_AFTER_MS) return;
    if (seat.current?.readsForAll()) void lookLatest.current();
  };
  useEventListener(typeof document === 'undefined' ? null : document, 'visibilitychange', onReturn);
  useEventListener(typeof window === 'undefined' ? null : window, 'focus', onReturn);

  const send = async (entry: { update: RecordUpdate<T> }): Promise<CommitOutcome> => {
    const { update } = entry;
    const settled = () => {
      unsaved.current = unsaved.current.filter((one) => one !== entry);
    };
    if (!userId || !ready.current) {
      settled();
      return { ok: false, code: userId ? 'not-loaded' : 'auth.required' };
    }
    const io: RecordIo<T> = {
      read: async () => {
        const result = await callAs(api, IDENTITY_PREFERENCES_GET, { namespace }, schemas.read);
        return result.ok ? { version: result.data.version, value: result.data.value } : null;
      },
      write: async (next, ifVersion) => {
        const result = await callAs(
          api,
          IDENTITY_PREFERENCES_SET,
          { namespace, value: next, ifVersion, clientRequestId: requestId(userId, ifVersion, next) },
          schemas.stored,
        );
        if (result.ok) return { ok: true, version: result.data.version, value: result.data.value as T | null };
        return { ok: false, code: refusalCode(result.message) };
      },
    };
    const { outcome, record, readFailed } = await rebaseAndWrite({ version: version.current, value: saved.current }, io, update, empty);
    settled();
    if (readFailed) {
      ready.current = false;
      setStatus('error');
      return outcome;
    }
    if (record) {
      adopt(record.version, record.value);
      seat.current?.tellThisTab(record.version, record.value);
      if (outcome.ok) seat.current?.tellOtherTabs(record.version);
      return outcome;
    }
    showSavedWithUnsaved();
    return outcome;
  };

  const sendLatest = useRef(send);
  sendLatest.current = send;
  const commit = useCallback(
    (update: RecordUpdate<T>): Promise<CommitOutcome> => {
      pending.current += 1;
      setBusy(true);
      const entry = { update };
      if (ready.current) {
        unsaved.current = [...unsaved.current, entry];
        showSavedWithUnsaved();
      }
      const run = queue.current.then(() => sendLatest.current(entry));
      queue.current = run.catch(() => undefined);
      return run.finally(() => {
        pending.current -= 1;
        if (pending.current === 0) setBusy(false);
      }) as Promise<CommitOutcome>;
    },
    [showSavedWithUnsaved],
  );

  return { status, value, busy, commit, reload };
}

export function useWatchlists(): RecordStore<WatchlistsValue> {
  return useAccountRecord<WatchlistsValue>(
    WATCHLISTS_NAMESPACE,
    { read: watchlistsPreferenceSchema, stored: watchlistsStoredSchema },
    watchlistsRequestId,
    [],
  );
}

export function useSavedScreens(): RecordStore<SavedScreensValue> {
  return useAccountRecord<SavedScreensValue>(
    SAVED_SCREENS_NAMESPACE,
    { read: savedScreensPreferenceSchema, stored: savedScreensStoredSchema },
    savedScreensRequestId,
    [],
  );
}
