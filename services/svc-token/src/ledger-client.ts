import { createHttpLedgerClient, type LedgerClient } from '@intafaced/ledger-client';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

const READ_BUDGET = { timeoutMs: 3_000, retries: 1, deadlineMs: 5_000 } as const;

export type TokenLedger = Pick<LedgerClient, 'balance'>;

export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): TokenLedger {
  const reader = createHttpLedgerClient({
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-token', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    fetch: (input, init) => globalThis.fetch(input, init),
    ...READ_BUDGET,
  });
  return { balance: (ref) => reader.balance(ref) };
}
