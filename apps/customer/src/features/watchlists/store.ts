/**
 * A record a person keeps on the account through the identity preferences door (`trade.watchlists`, `trade.screens`). The account
 * record is the source of truth: every change is a compare-and-set on the version read. A write is an updater, applied to the
 * record as it stands when the write is sent (never to a copy taken at render time), so a write queued behind another can not
 * undo it. A version conflict rebases once: the newer record is read, the updater runs again on it, and the write is retried.
 * Writes run one after another, and none is sent until the record has been read: a failed read shows an error with a retry,
 * never an empty record that a write would then overwrite from version 0.
 * A refusal from the owner's caps (or a blank cap) comes back with its identity code, so the screen can say why nothing was saved.
 */
import type { JsonValue } from '@intafaced/contracts/procedure-strict-schema';
import { useCallback, useRef, useState } from 'react';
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
import { rebaseAndWrite, type CommitOutcome, type RecordIo, type RecordUpdate } from './rebase';
import { callAs } from '../../shared/api';
import { held, useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';

type RecordStatus = 'loading' | 'ready' | 'signed-out' | 'error';
export type { RecordUpdate } from './rebase';

export interface RecordStore<T> {
  status: RecordStatus;
  value: T;
  /** A write is on its way: controls that change the record stay disabled until it answers. */
  busy: boolean;
  /** Store the updater's result on the account. Refused until the record has been read. A refusal puts the last saved value back. */
  commit: (update: RecordUpdate<T>) => Promise<CommitOutcome>;
  reload: () => void;
}

/** The stored reply of a set: the record as the account now holds it, with the outcome. */
const watchlistsStoredSchema = watchlistsPreferenceSchema.extend({ outcome: z.literal('stored') });
/** The stored reply of a saved-screens set (`trade.screens`). */
const savedScreensStoredSchema = savedScreensPreferenceSchema.extend({ outcome: z.literal('stored') });

/** The code inside a refusal: the identity code the service sent (`identity.watchlist_cap_exceeded`), else 'not-saved'. */
function refusalCode(message: string | undefined): string {
  const match = /identity\.[a-z_]+|preferences\.version_conflict/.exec(message ?? '');
  return match ? match[0] : 'not-saved';
}

/** One account record (a namespace), read and written with compare-and-set. `read` checks a get; `stored` checks a set's reply. */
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
  /** The record as the account last stored it (or read it). Updaters run on this, at send time. */
  const saved = useRef<T>(empty);
  /** Writes go only from a record that was read. Cleared on any read start or sign-out. */
  const ready = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);

  const adopt = useCallback((nextVersion: number, next: T | null) => {
    version.current = nextVersion;
    saved.current = next ?? empty;
    ready.current = true;
    setValue(next ?? empty);
    setStatus('ready');
    // `empty` is a constant per caller; the record is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The record is read when the room opens and again for a new session (a renewed sign-in included, which also gives a new
  // api client) or namespace; signed out, it is empty.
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
      // A read started (a new session, or `reload`): no write goes until it lands.
      ready.current = false;
      if (userId) setStatus('loading');
      else if (seen.key !== key) {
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

  const send = async (update: RecordUpdate<T>): Promise<CommitOutcome> => {
    if (!userId) return { ok: false, code: 'auth.required' };
    if (!ready.current) return { ok: false, code: 'not-loaded' };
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
    // Shown at once; the stored record replaces it when the reply lands.
    setValue(update(saved.current));
    const { outcome, record, readFailed } = await rebaseAndWrite({ version: version.current, value: saved.current }, io, update, empty);
    if (readFailed) {
      ready.current = false;
      setStatus('error');
      return outcome;
    }
    if (record) {
      // A stored record, or the newer one a conflict read: either way it is what the account holds now.
      adopt(record.version, record.value);
      return outcome;
    }
    setValue(saved.current);
    return outcome;
  };

  const commit = useCallback(
    (update: RecordUpdate<T>): Promise<CommitOutcome> => {
      // Each write waits for the one before it, so every write runs on the record the last one stored.
      pending.current += 1;
      setBusy(true);
      const run = queue.current.then(() => send(update));
      queue.current = run.catch(() => undefined);
      return run.finally(() => {
        pending.current -= 1;
        if (pending.current === 0) setBusy(false);
      }) as Promise<CommitOutcome>;
    },
    // `send` closes over the current session and version refs; the refs are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, userId, namespace, adopt, reload],
  );

  return { status, value, busy, commit, reload };
}

/** The account's watchlists (`trade.watchlists`). */
export function useWatchlists(): RecordStore<WatchlistsValue> {
  return useAccountRecord<WatchlistsValue>(
    WATCHLISTS_NAMESPACE,
    { read: watchlistsPreferenceSchema, stored: watchlistsStoredSchema },
    watchlistsRequestId,
    [],
  );
}

/** The account's saved screens (`trade.screens`, C-alerts-scan-07). */
export function useSavedScreens(): RecordStore<SavedScreensValue> {
  return useAccountRecord<SavedScreensValue>(
    SAVED_SCREENS_NAMESPACE,
    { read: savedScreensPreferenceSchema, stored: savedScreensStoredSchema },
    savedScreensRequestId,
    [],
  );
}
