import { useState } from 'react';
import { fetchMe } from '../../data/identity';
import type { ApiClient } from '../../shared/api';
import { keyOf } from '../../shared/object-key';
import { useReadFor } from '../../shared/read-for';

export type IdentityState =
  { status: 'loading' } | { status: 'handles'; handle: string } | { status: 'accountId' } | { status: 'error'; retry: () => void };

export function useIdentity(api: ApiClient, userId: string | null): IdentityState {
  const [revision, setRevision] = useState(0);
  const answer = useReadFor(userId ? `${userId}:${revision}` : null, keyOf(api), async (signal) => {
    const outcome = await fetchMe(api, signal);
    if (outcome.kind === 'ok')
      return outcome.userId === userId ? ({ status: 'handles', handle: outcome.handle } as const) : ('error' as const);
    return outcome.kind === 'unavailable' ? ({ status: 'accountId' } as const) : ('error' as const);
  });
  if (!userId || !answer) return { status: 'loading' };
  if (answer.value === 'error') return { status: 'error', retry: () => setRevision((n) => n + 1) };
  return answer.value;
}
