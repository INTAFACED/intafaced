import { createHttpLedgerClient, type LedgerClient } from '@intafaced/ledger-client';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

const POST_BUDGET = { timeoutMs: 10_000, retries: 2, deadlineMs: 25_000 } as const;

export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): Pick<LedgerClient, 'postRecipe' | 'getTxByKey'> {
  const writer = createHttpLedgerClient({
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-mining-pool', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    fetch: (input, init) => globalThis.fetch(input, init),
    ...POST_BUDGET,
  });

  return {
    postRecipe: (call) => writer.postRecipe(call),
    getTxByKey: (idempotencyKey) => writer.getTxByKey(idempotencyKey),
  };
}
