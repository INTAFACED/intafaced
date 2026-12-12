import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { ASSET_PRECISION_UNSET } from '@intafaced/contracts/asset-registry';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import {
  createHttpLedgerClient,
  createLedgerTransport,
  LedgerError,
  type HttpLedgerOptions,
  type LedgerClient,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';
import { createHttpRecipePoster, recipePosterOver } from '@intafaced/ledger-client/post-recipe';
import type { ReceiptAssetPlaces } from './merchant-ops/receipt-branding.js';

const POST_BUDGET = { timeoutMs: 10_000, retries: 2, deadlineMs: 25_000 } as const;
const READ_BUDGET = { timeoutMs: 3_000, retries: 1, deadlineMs: 5_000 } as const;

export type PayLedger = LedgerClient;

export type RampLedger = PayLedger;

export function payLedgerOver(book: MemoryLedgerBook): PayLedger {
  return {
    ...recipePosterOver(book),
    balance: (ref) => book.balance(ref),
    balances: (ownerType, ownerId) => book.balances(ownerType, ownerId),
    getTx: (txId) => book.getTx(txId),
    getTxByKey: (idempotencyKey) => book.getTxByKey(idempotencyKey),
  };
}

export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): PayLedger {
  const shared: Pick<HttpLedgerOptions, 'baseUrl' | 'sign' | 'fetch'> = {
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-pay', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    fetch: (input, init) => globalThis.fetch(input, init),
  };
  const door = createHttpRecipePoster({ ...shared, ...POST_BUDGET });
  const reader = createHttpLedgerClient({ ...shared, ...READ_BUDGET });

  return {
    postRecipe: (call) => door.postRecipe(call),
    balance: (ref) => reader.balance(ref),
    balances: (ownerType, ownerId) => reader.balances(ownerType, ownerId),
    getTx: (txId) => reader.getTx(txId),
    getTxByKey: (idempotencyKey) => reader.getTxByKey(idempotencyKey),
  };
}

export function createReceiptAssetPlaces(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): ReceiptAssetPlaces {
  const call = createLedgerTransport({
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-pay', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    fetch: (input, init) => globalThis.fetch(input, init),
    ...READ_BUDGET,
  });
  return async (assetId) => {
    try {
      const row = await call<{ precision?: unknown }>('/trpc/assetsGet', { assetId });
      return publishedPlaces(row?.precision);
    } catch (error) {
      if (error instanceof LedgerError && error.code === ASSET_PRECISION_UNSET) return null;
      throw error;
    }
  };
}

function publishedPlaces(precision: unknown): number | null {
  if (precision === null || precision === undefined) return null;
  if (typeof precision === 'string' && precision.trim() === '') return null;
  if (typeof precision !== 'number' || !Number.isFinite(precision)) {
    throw new Error('published asset precision is not a number');
  }
  return precision;
}
