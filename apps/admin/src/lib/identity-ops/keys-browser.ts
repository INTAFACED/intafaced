/** Browser hop for the identity keys desk. Same-origin BFF only; no credential is held here. */
import type { KeysView } from './keys-server';
import { isRecord } from '@intafaced/contracts/guards';

export type KeysDeskView = Pick<KeysView, 'asOf' | 'state'>;

export async function fetchKeys(signal?: AbortSignal): Promise<KeysDeskView | null> {
  try {
    const res = await fetch('/api/identity-ops/keys', { cache: 'no-store', credentials: 'same-origin', ...(signal ? { signal } : {}) });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    return isRecord(body) && typeof body.asOf === 'string' && isRecord(body.state) ? (body as unknown as KeysDeskView) : null;
  } catch {
    return null;
  }
}
