import { useState } from 'react';
import { keyOf } from '../../../shared/object-key';
import { useReadFor } from '../../../shared/read-for';
import { useWrittenOver } from '../../../shared/written-over';
import { fetchMe, fetchMyPayQr, type ApiClient, type PayQrOutcome } from './deps';

export type IdentityState =
  | { status: 'loading' }
  | { status: 'handles'; handle: string; renamed?: (handle: string) => void }
  | { status: 'accountId' }
  | { status: 'error'; retry: () => void };

export function useIdentity(api: ApiClient, userId: string | null): IdentityState {
  const [revision, setRevision] = useState(0);
  const key = `${userId}:${revision}`;
  const answer = useReadFor(userId ? key : null, keyOf(api), async (signal) => {
    const outcome = await fetchMe(api, signal);
    if (outcome.kind === 'ok')
      return outcome.userId === userId ? ({ status: 'handles', handle: outcome.handle } as const) : ('error' as const);
    return outcome.kind === 'unavailable' ? ({ status: 'accountId' } as const) : ('error' as const);
  });
  const [value, setValue] = useWrittenOver(answer, answer?.value ?? null);
  if (!userId || !answer || value === null) return { status: 'loading' };
  if (value === 'error') return { status: 'error', retry: () => setRevision((n) => n + 1) };
  if (value.status === 'handles') return { ...value, renamed: (handle: string) => setValue({ status: 'handles', handle }) };
  return value;
}

export type PayQrState = { kind: 'loading' } | Exclude<PayQrOutcome, { kind: 'failed' }> | { kind: 'failed'; retry: () => void };

export function usePayQr(api: ApiClient, userId: string | null, handle = ''): PayQrState {
  const [revision, setRevision] = useState(0);
  const key = `${userId}:${handle}:${revision}`;
  const answer = useReadFor(userId ? key : null, keyOf(api), (signal) => fetchMyPayQr(api, signal));
  if (!userId || !answer) return { kind: 'loading' };
  if (answer.value.kind === 'failed') return { kind: 'failed', retry: () => setRevision((n) => n + 1) };
  return answer.value;
}
