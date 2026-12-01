import { createHttpLedgerClient, type LedgerClient } from '@intafaced/ledger-client';
import { createHttpRecipePoster, recipePosterOver, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { installPreTradeCredit } from './futures/pretrade-credit.js';

/** CARD F5 — index.ts loads this client at boot; mill wraps place/open before hold/lock. */
installPreTradeCredit();
/** CARD F6 — explicit one_way / hedge before futuresMarginLock. */
/** CARD F8 — owner haircuts; yield/staked refuse; posted margin is not a loan. */

/**
 * HTTP client for svc-ledger: the one shared client (`createHttpLedgerClient`), signed per attempt over the exact
 * bytes sent (L2-6), with the booked entries on every receipt and a parsed, never cast, acknowledgement.
 *
 * §2: services never touch another service's tables. Every hold, every fill and every release this service performs
 * goes over this client into svc-ledger, which owns the balance graph. It implements the same `LedgerClient`
 * interface the in-memory reference implements, so the money paths in `spot/trade-service.ts` are written once.
 *
 * 25s is the caller deadline inside HOLD_UNKNOWN_IN_FLIGHT_BOUND_SECONDS (hold-outcome.ts), so one call, retries
 * included, never outlasts it. A timeout has no cause.code, so classifyHoldPostError returns unknown and the order
 * stays. A timeout is never a refusal. A retried post is safe: the ledger answers a reused key with the original.
 */
export const LEDGER_CALL_DEADLINE_MS = 25_000;

/**
 * svc-trade's ledger: the shared client, and the ledger's `postRecipe` door on the same signed transport and budget.
 * The builder fees and the own-funds sweep name their recipe there (`builderFeeEarn`, `builderFeeReceive`,
 * `ownFundsMove`), and so does the copy fee share (`sweepFeesToRewards`, `rewardPay`, `feeShareBudgetFund`, `feeShareOwe`),
 * and so do OTC settle and the seed book (`orderHold`, `marketMakerOrderHold`, `marketMakerOrderHoldRelease`,
 * `marketMakerMakerFill`); the ledger builds the post. Their deps take a `RecipePoster`, so a raw post does not compile in them.
 */
export type TradeLedger = LedgerClient & RecipePoster;

/**
 * A ledger given the `postRecipe` door in process (the in-memory ledger in tests): the door builds each call with the
 * same builder the server runs, then hands it to this ledger's `post`, so a test books what the door books. The ledger
 * keeps every method it had.
 */
export function tradeLedgerOver<L extends Pick<LedgerClient, 'post'>>(ledger: L): L & RecipePoster {
  return Object.assign(ledger, recipePosterOver(ledger));
}

export function createLedgerClient(
  baseUrl: string,
  internalSecret: string,
  s2s?: { signer: ServiceSigner; mode: ServiceAuthMode },
): TradeLedger {
  const options = {
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-trade', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    timeoutMs: LEDGER_CALL_DEADLINE_MS,
    deadlineMs: LEDGER_CALL_DEADLINE_MS,
  };
  return Object.assign(createHttpLedgerClient(options), createHttpRecipePoster(options));
}
