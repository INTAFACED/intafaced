import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { ASSET_PRECISION_UNSET } from '@intafaced/contracts/asset-registry';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import {
  createHttpLedgerClient,
  createLedgerTransport,
  LedgerError,
  type HttpLedgerOptions,
  type LedgerClient,
} from '@intafaced/ledger-client';
import { createHttpRecipePoster, recipePosterOver, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import type { ReceiptAssetPlaces } from './merchant-ops/receipt-branding.js';

/**
 * Budgets for svc-ledger calls.
 *
 * `post` is called while a pay transaction is open (capture, the first phase of a refund, payout holds), and Postgres
 * sees that connection as idle-in-transaction while pay waits on HTTP (the shared `createDb` default limit is 60s;
 * svc-pay's own pool sets none, so there is no tighter config to anchor to). An unbounded retry loop would also hold
 * the transaction's row locks for as long as the ledger is unwell. So every call is bounded, and the budgets are sized
 * for the WHOLE `postPayLedger` call, not for one request: a post, then one `balance` lookup per leg, sequentially.
 *
 *   - post: 10s per attempt, 2 retries, 25s for the whole call including backoffs. Retrying a post is safe because the
 *     ledger answers a reused idempotency key with the original transaction.
 *   - reads (`balance`, `balances`, `getTx`, `getTxByKey`): 3s per attempt, 1 retry, 5s for the whole call. A read
 *     is quick when the ledger is well, so a slow one is not worth holding a transaction for.
 *
 * Worst case for `postPayLedger` is 25s + 5s per leg; svc-pay's recipes carry at most 3 legs, so 40s. The refund
 * recovery (a failed post, then `getTxByKey`, which is two reads, then three `balance` lookups) is at most
 * 25s + 2 x 5s + 3 x 5s = 50s. Both stay under 60s with room for the rest of the transaction.
 */
const POST_BUDGET = { timeoutMs: 10_000, retries: 2, deadlineMs: 25_000 } as const;
const READ_BUDGET = { timeoutMs: 3_000, retries: 1, deadlineMs: 5_000 } as const;

/**
 * svc-pay's client for svc-ledger: the shared HTTP client, signed as `svc-pay`.
 *
 * §2: services never touch another service's tables. Every value movement in svc-pay (capture, refund, settlement,
 * payout) goes over this client into svc-ledger, which owns the balance graph. It implements the same `LedgerClient`
 * interface the in-memory reference and the Postgres engine implement, so the money paths in `payment-service.ts` are
 * written once and tested against the reference without a network.
 *
 * Service credentials (§2): svc-ledger's `post` is a `serviceProcedure`, so this client must prove which service it is.
 * The signature covers a timestamp and the body (L2-6): the shared transport signs the exact bytes it sends, once per
 * attempt, so a captured header stops working after the skew window and cannot be replayed against another body.
 *
 * Because it is the shared client, a post returns the entries the ledger actually booked, which is what makes
 * `postPayLedger`'s receipt check compare real legs instead of an empty list.
 */
/** svc-pay's ledger: the reads, the `postRecipe` door, and the raw `post` its payment paths still build. */
export type PayLedger = LedgerClient & RecipePoster;

/**
 * What svc-pay's ramps (`UserMoneyService`, `DepositBlockReorg`) hold: the reads and the `postRecipe` door, never a raw
 * `post`, so a ramp names its recipe and the ledger builds the entries.
 */
export type RampLedger = Omit<LedgerClient, 'post'> & RecipePoster;

/** The same door in process, over any ledger (the in-memory one in tests): it books what the door books. */
export function payLedgerOver(book: LedgerClient): PayLedger {
  return {
    ...recipePosterOver(book),
    post: (request) => book.post(request),
    balance: (ref) => book.balance(ref),
    balances: (ownerType, ownerId) => book.balances(ownerType, ownerId),
    getTx: (txId) => book.getTx(txId),
    getTxByKey: (idempotencyKey) => book.getTxByKey(idempotencyKey),
  };
}

export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s?: { signer: ServiceSigner; mode: ServiceAuthMode },
): PayLedger {
  const shared: Pick<HttpLedgerOptions, 'baseUrl' | 'sign' | 'fetch'> = {
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-pay', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    // Resolved per call, not captured at construction: whatever instruments or replaces the global `fetch` after this
    // client is built (telemetry, a test door) still sees every ledger call.
    fetch: (input, init) => globalThis.fetch(input, init),
  };
  const writer = createHttpLedgerClient({ ...shared, ...POST_BUDGET });
  const door = createHttpRecipePoster({ ...shared, ...POST_BUDGET });
  const reader = createHttpLedgerClient({ ...shared, ...READ_BUDGET });

  return {
    post: (request) => writer.post(request),
    postRecipe: (call) => door.postRecipe(call),
    balance: (ref) => reader.balance(ref),
    balances: (ownerType, ownerId) => reader.balances(ownerType, ownerId),
    getTx: (txId) => reader.getTx(txId),
    getTxByKey: (idempotencyKey) => reader.getTxByKey(idempotencyKey),
  };
}

/**
 * Decimal places for one asset, as the ledger registry has published them (`/trpc/assetsGet`).
 * Same signing and read budget as a balance read. A null or blank precision, or the registry's
 * `ledger.asset_precision_unset`, is null: the caller refuses that code and does not invent a count.
 * Any other failure is thrown, so a down ledger is not read as zero places.
 */
export function createReceiptAssetPlaces(
  baseUrl: string,
  internalSecret: string,
  s2s?: { signer: ServiceSigner; mode: ServiceAuthMode },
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

/** The registry's own precision field. Blank is unset. A number is returned as published, even out of range. */
function publishedPlaces(precision: unknown): number | null {
  if (precision === null || precision === undefined) return null;
  if (typeof precision === 'string' && precision.trim() === '') return null;
  if (typeof precision !== 'number' || !Number.isFinite(precision)) {
    throw new Error('published asset precision is not a number');
  }
  return precision;
}
