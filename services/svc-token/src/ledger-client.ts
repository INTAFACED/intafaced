import { createHttpLedgerClient, type HttpLedgerOptions, type LedgerClient, type MemoryLedgerBook } from '@intafaced/ledger-client';
import { createHttpRecipePoster, recipePosterOver } from '@intafaced/ledger-client/post-recipe';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

const POST_BUDGET = { timeoutMs: 10_000, retries: 2, deadlineMs: 25_000 } as const;
const READ_BUDGET = { timeoutMs: 3_000, retries: 1, deadlineMs: 5_000 } as const;

export type TokenLedger = LedgerClient;

export function tokenLedgerOver(ledger: MemoryLedgerBook): TokenLedger {
  const door = recipePosterOver(ledger);
  return {
    postRecipe: (call) => door.postRecipe(call),
    balance: (ref) => ledger.balance(ref),
    balances: (ownerType, ownerId) => ledger.balances(ownerType, ownerId),
    getTx: (txId) => ledger.getTx(txId),
    getTxByKey: (idempotencyKey) => ledger.getTxByKey(idempotencyKey),
  };
}

export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): TokenLedger {
  const shared: Pick<HttpLedgerOptions, 'baseUrl' | 'sign' | 'fetch'> = {
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-token', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    fetch: (input, init) => globalThis.fetch(input, init),
  };
  const writer = createHttpRecipePoster({ ...shared, ...POST_BUDGET });
  const reader = createHttpLedgerClient({ ...shared, ...READ_BUDGET });

  return {
    postRecipe: (call) => writer.postRecipe(call),
    balance: (ref) => reader.balance(ref),
    balances: (ownerType, ownerId) => reader.balances(ownerType, ownerId),
    getTx: (txId) => reader.getTx(txId),
    getTxByKey: (idempotencyKey) => reader.getTxByKey(idempotencyKey),
  };
}
