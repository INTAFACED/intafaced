import { createHttpLedgerClient, type LedgerClient } from '@intafaced/ledger-client';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

const POST_BUDGET = { timeoutMs: 10_000, retries: 2, deadlineMs: 25_000 } as const;

/**
 * The pool writes only through svc-ledger; it never owns a balance. The shared HTTP client, signed as `svc-mining-pool`.
 *
 * Narrow on purpose: payouts post, and a payout read looks up the transaction the
 * payout job booked (`getTxByKey` on `reward:mining:pplns:<window>:<miner>`).
 * `balance` and `balances` stay unexposed. The pool does not hold a book.
 *
 * Service credentials (§2, L2-6): the shared transport signs the exact bytes it sends, once per attempt, so a captured
 * header stops working after the skew window and cannot be replayed against another post body.
 *
 * ERRORS ARE TYPED NOW. A failed post used to throw `Error('mining.ledger_post_failed:<status>')`, which dropped the
 * ledger's own reason. It now throws what the shared client throws: a `LedgerError` carrying the ledger's code
 * (`ledger.insufficient_funds` as `InsufficientFundsError`, `ledger.frozen`, `ledger.idempotency_conflict`, ...), or
 * `svc-ledger /trpc/post failed (<status>): <detail>` when the answer had no code, or `svc-ledger invalid post
 * acknowledgement; outcome unknown` for a malformed success. Nothing in the repo reads the old string: `runEpochPayoutTick`
 * keys only on `mining.epoch_unset` and `mining.emission_unpublished` and rethrows everything else to the job host's
 * `onError`, as before.
 */
export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s?: { signer: ServiceSigner; mode: ServiceAuthMode },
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
