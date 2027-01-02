import {
  decodeFreezeRead,
  freezeUnavailable,
  type FreezeResult,
  type FreezeIntent,
  type FreezeCommandResult,
} from './ledger-freeze-contract';
export type { FreezeResult, FreezeIntent, FreezeCommandResult } from './ledger-freeze-contract';

export async function fetchFreeze(signal?: AbortSignal): Promise<FreezeResult> {
  try {
    const res = await fetch('/api/ledger-freeze', {
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5_000)]) : AbortSignal.timeout(5_000),
    });
    return decodeFreezeRead(await res.json().catch(() => null), res.status, true);
  } catch {
    return freezeUnavailable(
      'unreachable',
      'The connection ended before the ledger posting read completed.',
      'admin.ledger_read_unreachable',
      502,
    );
  }
}
