import { createHttpLedgerClient, type HttpLedgerOptions, type LedgerClient, type MemoryLedger } from '@intafaced/ledger-client';
import { createHttpRecipePoster, recipePosterOver, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

const POST_BUDGET = { timeoutMs: 10_000, retries: 2, deadlineMs: 25_000 } as const;
const READ_BUDGET = { timeoutMs: 3_000, retries: 1, deadlineMs: 5_000 } as const;

export interface MarketLedger extends RecipePoster {
  balance: LedgerClient['balance'];
  getTxByKey: LedgerClient['getTxByKey'];
}

export function marketLedgerOver(ledger: Pick<MemoryLedger, 'post' | 'balance' | 'getTxByKey'>): MarketLedger {
  return {
    ...recipePosterOver(ledger),
    balance: (ref) => ledger.balance(ref),
    getTxByKey: (key) => ledger.getTxByKey(key),
  };
}

export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): MarketLedger {
  const shared: Pick<HttpLedgerOptions, 'baseUrl' | 'sign' | 'fetch'> = {
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-market', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    fetch: (input, init) => globalThis.fetch(input, init),
  };
  const writer = createHttpRecipePoster({ ...shared, ...POST_BUDGET });
  const reader = createHttpLedgerClient({ ...shared, ...READ_BUDGET });

  return {
    postRecipe: (call) => writer.postRecipe(call),
    balance: (ref) => reader.balance(ref),
    getTxByKey: (key) => reader.getTxByKey(key),
  };
}
