import { useState } from 'react';
import { keyOf } from '../../shared/object-key';
import { useReadFor } from '../../shared/read-for';
import { useWrittenOver } from '../../shared/written-over';
import { fetchMe, fetchMyPayQr, type ApiClient, type PayQrOutcome } from './deps';

/**
 * What this server can do about handles, read once per screen:
 *   - `handles`: `identity.me` answered; Send looks people up by @handle and Receive shows the customer's own.
 *   - `accountId`: the server has no handle procedures yet (404/501), so Send takes an Account ID and Receive shows it.
 *   - `error`: we could not tell (network or server error); the screen says so and offers a retry. It never guesses.
 *
 * `renamed` takes the handle the service answered after a change (PP-send-request-03), so every tab shows it at once.
 */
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
    // The answer must be about the signed-in person. Anything else is a bad answer, not a handle to show.
    if (outcome.kind === 'ok')
      return outcome.userId === userId ? ({ status: 'handles', handle: outcome.handle } as const) : ('error' as const);
    return outcome.kind === 'unavailable' ? ({ status: 'accountId' } as const) : ('error' as const);
  });
  // A rename the service answered shows until the next read lands.
  const [value, setValue] = useWrittenOver(answer, answer?.value ?? null);
  if (!userId || !answer || value === null) return { status: 'loading' };
  if (value === 'error') return { status: 'error', retry: () => setRevision((n) => n + 1) };
  if (value.status === 'handles') return { ...value, renamed: (handle: string) => setValue({ status: 'handles', handle }) };
  return value;
}

/**
 * The caller's own signed pay code (PP-send-request-11), read once the screen knows who they are. `unset` is the
 * owner's signing key not yet set (`identity.qr_key_unset`): the QR code is refused and the link carries no code.
 * `handle` is the handle on screen: a code is made for one handle, so a rename reads a new code.
 */
export type PayQrState = { kind: 'loading' } | Exclude<PayQrOutcome, { kind: 'failed' }> | { kind: 'failed'; retry: () => void };

export function usePayQr(api: ApiClient, userId: string | null, handle = ''): PayQrState {
  const [revision, setRevision] = useState(0);
  const key = `${userId}:${handle}:${revision}`;
  const answer = useReadFor(userId ? key : null, keyOf(api), (signal) => fetchMyPayQr(api, signal));
  if (!userId || !answer) return { kind: 'loading' };
  if (answer.value.kind === 'failed') return { kind: 'failed', retry: () => setRevision((n) => n + 1) };
  return answer.value;
}
