import type { JsonValue } from '@intafaced/contracts/procedure-strict-schema';
import { useCallback, useRef, useState } from 'react';
import type { ZodType } from 'zod';
import { useSession } from '../session';
import type { ApiClient, ApiResult } from '../../shared/api';
import { CONFLICT, rebaseAndWrite, type RecordIo } from '../watchlists';
import { callAs } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';

type Failure = Extract<ApiResult<unknown>, { ok: false }>;

export type AccountRecord<T> =
  { status: 'signed-out' } | { status: 'loading' } | { status: 'failed'; reload: () => void } | { status: 'ready'; value: T };

export type RecordWrite = { ok: true } | { ok: false; code: string };

export const REPLY_UNKNOWN = 'reply.unknown';
const isConflict = (result: Failure) => result.status === 409 || result.code === 'CONFLICT' || result.message.includes(CONFLICT);
const isUncertain = (result: Failure) => result.reason === 'uncertain' || result.reason === 'unreachable';

export interface AccountRecordKind<T> {
  namespace: string;
  schema: ZodType<{ version: number; value: T | null }>;
  stored: ZodType<{ version: number; value: T | null }>;
  empty: T;
  requestId: (userId: string, ifVersion: number, value: T) => string;
}

export function accountRecordIo<T extends JsonValue>(
  { namespace, schema, stored, requestId }: AccountRecordKind<T>,
  userId: string,
  client: () => Pick<ApiClient, 'call'>,
): RecordIo<T> {
  return {
    read: async () => {
      const result = await callAs(client(), IDENTITY_PREFERENCES_GET, { namespace }, schema);
      return result.ok ? { version: result.data.version, value: result.data.value } : null;
    },
    write: async (value, ifVersion) => {
      const result = await callAs(
        client(),
        IDENTITY_PREFERENCES_SET,
        { namespace, value, ifVersion, clientRequestId: requestId(userId, ifVersion, value) },
        stored,
      );
      if (result.ok) return { ok: true, version: result.data.version, value: result.data.value };
      return { ok: false, code: isConflict(result) ? CONFLICT : isUncertain(result) ? REPLY_UNKNOWN : (result.code ?? result.message) };
    },
  };
}

export function useAccountRecord<T extends JsonValue>(options: AccountRecordKind<T>) {
  const { namespace, schema, stored, empty, requestId } = options;
  const { api, userId } = useSession();
  const [record, setRecord] = useState<AccountRecord<T>>(userId ? { status: 'loading' } : { status: 'signed-out' });
  const held = useRef<{ version: number; value: T } | null>(null);

  const client = useRef(api);
  client.current = api;
  const read = useCallback(
    async (signal?: AbortSignal) => callAs(client.current, IDENTITY_PREFERENCES_GET, { namespace }, schema, { signal }),
    [namespace, schema],
  );
  const adopt = useCallback(
    (version: number, value: T | null) => {
      held.current = { version, value: value ?? empty };
      setRecord({ status: 'ready', value: value ?? empty });
    },
    [empty],
  );

  const { resource, reload } = useResource(
    (signal) => (userId ? read(signal) : Promise.resolve({ ok: true as const, data: null })),
    `account-record:${namespace}:${userId}`,
  );
  const phase = resource.status === 'loading' ? 'loading' : resource;
  const [seen, setSeen] = useState<typeof phase | null>(null);
  if (phase !== seen) {
    setSeen(phase);
    if (phase === 'loading') {
      held.current = null;
      setRecord(userId ? { status: 'loading' } : { status: 'signed-out' });
    } else if (phase.status === 'failed') setRecord({ status: 'failed', reload });
    else if (phase.data) adopt(phase.data.version, phase.data.value);
    else setRecord({ status: 'signed-out' });
  }

  const change = useCallback(
    async (update: (value: T) => T): Promise<RecordWrite> => {
      const start = held.current;
      if (!userId || !start) return { ok: false, code: 'auth.required' };
      const io = accountRecordIo({ namespace, schema, stored, empty, requestId }, userId, () => api);
      const written = await rebaseAndWrite(start, io, update, empty);
      if (written.record) adopt(written.record.version, written.record.value);
      if (written.outcome.ok) return { ok: true };
      if (written.outcome.code === REPLY_UNKNOWN) {
        const latest = await io.read();
        if (latest) adopt(latest.version, latest.value);
      }
      return { ok: false, code: written.outcome.code };
    },
    [api, userId, namespace, schema, stored, adopt, empty, requestId],
  );

  const person = useRef(userId);
  person.current = userId;
  const refresh = useCallback(async () => {
    const asked = userId;
    if (!asked || !held.current) return;
    const result = await read();
    if (person.current !== asked || !result.ok || !result.data) return;
    if (!held.current || result.data.version > held.current.version) adopt(result.data.version, result.data.value);
  }, [userId, read, adopt]);

  return { record, change, refresh };
}
