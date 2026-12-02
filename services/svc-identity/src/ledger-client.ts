import { createHttpRecipePoster, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

/**
 * Budget for svc-ledger's `postRecipe` door.
 *
 * The affiliate payout (`postAffiliatePayout`) posts a sweep then a payout for each leg of the plan, one after another.
 * The plan is at most `MAX_PAYOUT_TIER_DEPTH` (5) legs, so at most 10 posts. NO database transaction is open around any
 * of them: the plan is read first, the single-use approval is consumed, then the posts run. So the budget protects the
 * caller (an operator's `affiliates.payout` call, or a producer service's best-effort `/internal/affiliate/payout`
 * waiting on identity) and the connection pool, not an idle-in-transaction timer (the shared `createDb` default is 60s;
 * svc-identity's own pool in `index.ts` sets none, so there is no tighter config to anchor to).
 *
 *   - postRecipe: 10s per attempt, 2 retries, 25s for the whole call including backoffs. Retrying is safe because the
 *     same body is the same recipe key, which the ledger answers with the original transaction (every key is derived from
 *     the fee event and the beneficiary row, never from a clock), or refuses a different body (`ledger.idempotency_conflict`).
 *
 * Worst case for a full plan is 10 x 25s, which only a ledger that is down for the whole fan-out reaches; the first post
 * that exhausts its budget throws and stops the fan-out, so a dead ledger costs one 25s budget, not ten. A crash or throw
 * mid-fan-out leaves the tree partially paid, and re-running the same plan completes it paying nobody twice (the keys).
 */
const POST_BUDGET = { timeoutMs: 10_000, retries: 2, deadlineMs: 25_000 } as const;

/**
 * svc-identity's client for svc-ledger: the shared `postRecipe` client, signed as `svc-identity`.
 *
 * §0.6 / §2: svc-identity stores no balances and owns none of the balance graph. The one money path it has is the
 * affiliate / IB fan-out: it names a recipe (`sweepFeesToRewards`, `rewardPay`) and its inputs, and the ledger builds the
 * post. svc-identity never assembles entries, and holds no raw `post`.
 *
 * NARROWER THAN EVERY SIBLING, DELIBERATELY. This returns a `RecipePoster` and nothing else: handing identity `balance` /
 * `balances` would let a service that must never hold a balance start reading the book, and the narrow type makes that a
 * compile error rather than a code-review question.
 *
 * Service credentials (§2, L2-6): the shared transport signs the exact bytes it sends, once per attempt, so a captured
 * header stops working after the skew window and a service-only signature cannot be replayed against another body.
 *
 * The receipt must name the key, module and reason the recipe builds and carry the entries the ledger actually booked;
 * anything else is "outcome unknown" (`svc-ledger invalid post acknowledgement; outcome unknown`), never a success.
 */
export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s?: { signer: ServiceSigner; mode: ServiceAuthMode },
): RecipePoster {
  const poster = createHttpRecipePoster({
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-identity', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    // Resolved per call, not captured at construction: whatever instruments or replaces the global `fetch` after this
    // client is built (telemetry, a test door) still sees every ledger call.
    fetch: (input, init) => globalThis.fetch(input, init),
    ...POST_BUDGET,
  });

  return { postRecipe: (call) => poster.postRecipe(call) };
}
