/**
 * Convert settle — named recipes on the ledger's `postRecipe` door (Doctrine §0.6); the ledger builds each post.
 *
 * Principal house inventory at the **bound** quoted notional. Spread is
 * disclosed on the quote; fee bps stay 0 (no silent second markup). This is
 * not a book trade: matching is never called.
 *
 * Bound-but-not-settled convertExecute does not re-check expiry. Default
 * `now = new Date()` so that hitch is live without a trade-service recut.
 */

import { formatAmount, refusedWith, type LedgerClient } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { TradeError } from '../spot/types.js';
import { assertFirmConvertQuote, legsForConvert, type BoundConvertFill } from './quote.js';

export interface ConvertSettlePlan {
  readonly hold: PostRecipeCall;
  /** Compensation for `hold` when the house cannot cover its leg. Key is fixed per order — one release, ever. */
  readonly holdRelease: PostRecipeCall;
  readonly mmHold: PostRecipeCall;
  /** Compensation for `mmHold` (legacy order booked it before the customer hold). Fixed key, one release ever. */
  readonly mmHoldRelease: PostRecipeCall;
  readonly fill: PostRecipeCall;
  readonly expiresAt: string;
}

/** svc-trade's ledger as Convert settle uses it: the door, and the key reads that decide a release. A raw post does not compile here. */
export type ConvertLedger = Pick<LedgerClient, 'getTxByKey'> & RecipePoster;

/** The ledger key a door call books under: the recipe's own business key, built by the door's own builder. */
export function convertSettleKey(call: PostRecipeCall): string {
  return postRecipeRequest(call).request.idempotencyKey;
}

/**
 * The five door calls for a bound quote, each checked once with the door's own builder, so inputs the ledger would
 * refuse are refused before anything is held. This module never holds balances.
 */
export function planConvertSettle(input: {
  bound: BoundConvertFill;
  takerOrderId: string;
  makerOrderId: string;
  fillId: string;
  /** Tests inject. Default wall clock so convertExecute's bound path refuses expired quotes. */
  now?: Date;
}): ConvertSettlePlan {
  const now = input.now ?? new Date();
  const q = input.bound.quote;
  assertFirmConvertQuote(q);

  const expiresAt = Date.parse(q.expiresAt);
  if (!Number.isFinite(expiresAt)) {
    throw new TradeError('convert quote expiry is required — refuse rather than invent', 'trade.convert_expiry_missing');
  }
  if (now.getTime() > expiresAt) {
    throw new TradeError('convert quote expired — refuse rather than requote', 'trade.convert_quote_expired');
  }

  if (input.bound.fillNotional !== q.userNotional || input.bound.fillPrice !== q.avgPrice) {
    throw new TradeError(
      `convert price ${formatAmount(q.avgPrice)} is not the amount you accepted ${formatAmount(input.bound.fillPrice)}`,
      'trade.convert_price_moved',
    );
  }

  const legs = legsForConvert(q.side, q.baseAsset, q.quoteAsset, q.filledQty, q.userNotional);
  if (q.inAmount !== legs.inAmount || q.outAmount !== legs.outAmount || q.inAsset !== legs.inAsset || q.outAsset !== legs.outAsset) {
    throw new TradeError('convert quote amounts are required — refuse rather than invent', 'trade.convert_amounts_missing');
  }

  const takerPaysAsset = q.side === 'buy' ? q.quoteAsset : q.baseAsset;
  const takerPaysAmount = q.side === 'buy' ? input.bound.fillNotional : q.filledQty;
  const makerPaysAsset = q.side === 'buy' ? q.baseAsset : q.quoteAsset;
  const makerPaysAmount = q.side === 'buy' ? q.filledQty : input.bound.fillNotional;

  const takerHold = {
    orderId: input.takerOrderId,
    userId: q.userId,
    assetId: takerPaysAsset,
    amount: formatAmount(takerPaysAmount),
  };

  const makerHold = {
    orderId: input.makerOrderId,
    assetId: makerPaysAsset,
    amount: formatAmount(makerPaysAmount),
  };

  const plan: ConvertSettlePlan = {
    hold: { recipe: 'orderHold', input: takerHold },
    holdRelease: { recipe: 'orderHoldRelease', input: { ...takerHold, sequence: 0 } },
    mmHold: { recipe: 'marketMakerOrderHold', input: makerHold },
    mmHoldRelease: { recipe: 'marketMakerOrderHoldRelease', input: { ...makerHold, sequence: 0 } },
    fill: {
      recipe: 'marketMakerMakerFill',
      input: {
        fillId: input.fillId,
        takerId: q.userId,
        makerOrderId: input.makerOrderId,
        takerOrderId: input.takerOrderId,
        baseAsset: q.baseAsset,
        quoteAsset: q.quoteAsset,
        qty: formatAmount(q.filledQty),
        quoteAmount: formatAmount(input.bound.fillNotional),
        takerSide: q.side,
        makerFeeBps: 0,
        takerFeeBps: 0,
        // The bank's activity lists this fill as a conversion, not a desk trade (PF-activity-01).
        product: 'convert',
      },
    },
    expiresAt: q.expiresAt,
  };
  postRecipeRequest(plan.hold);
  postRecipeRequest(plan.holdRelease);
  postRecipeRequest(plan.mmHold);
  postRecipeRequest(plan.mmHoldRelease);
  postRecipeRequest(plan.fill);
  return plan;
}

/**
 * Customer hold first, then house inventory (#4676).
 *
 * A customer shortfall fails on the first post, before any house coins move,
 * so there is nothing to undo. A house shortfall releases the customer hold
 * (`order.release:<takerOrderId>:0`, the same release spot cancel uses) and
 * refuses `trade.convert_liquidity_unavailable`.
 *
 * The hold key `order.hold:<takerOrderId>` is booked forever, so after a
 * release a retry of the same quote would "re-hold" as a ledger no-op and
 * settle against nothing. The booked release is therefore the terminal marker:
 * the same quote is refused again, and the customer asks for a new quote.
 */
export async function postConvertSettle(ledger: ConvertLedger, plan: ConvertSettlePlan, now?: Date): Promise<void> {
  if (now != null) {
    const expiresAt = Date.parse(plan.expiresAt);
    if (!Number.isFinite(expiresAt)) {
      throw new TradeError('convert quote expiry is required — refuse rather than invent', 'trade.convert_expiry_missing');
    }
    if (now.getTime() > expiresAt) {
      throw new TradeError('convert quote expired — refuse rather than requote', 'trade.convert_quote_expired');
    }
  }
  if ((await ledger.getTxByKey(convertSettleKey(plan.holdRelease))) != null) {
    throw liquidityUnavailable();
  }
  try {
    await ledger.postRecipe(plan.hold);
  } catch (err) {
    // Only a shortfall that proves the customer hold never booked releases the legacy house hold.
    if (refusedWith(err, ['ledger.insufficient_funds'])) await releaseStrandedHouseHold(ledger, plan);
    throw err;
  }
  try {
    await ledger.postRecipe(plan.mmHold);
  } catch (err) {
    // Only a definite house shortfall compensates. Any other failure (timeout,
    // unknown outcome, a refusal of a retried call whose earlier attempt may
    // still book) may have booked the house hold: do not release then.
    if (!refusedWith(err, ['ledger.insufficient_funds'])) throw err;
    await ledger.postRecipe(plan.holdRelease);
    throw liquidityUnavailable();
  }
  await ledger.postRecipe(plan.fill);
}

/**
 * Legacy bound quotes posted the house hold BEFORE the customer hold. When such a
 * quote is refused (expired, or the customer cannot cover), the house hold is
 * released exactly once (`order.release.mm:<makerOrderId>:0`; a repeat is a ledger
 * no-op). Never once the fill is booked: the hold is consumed then. Customer-first
 * settles never book a house hold before the customer hold, so this is a no-op.
 */
export async function releaseStrandedHouseHold(ledger: ConvertLedger, plan: ConvertSettlePlan): Promise<void> {
  if ((await ledger.getTxByKey(convertSettleKey(plan.mmHold))) == null) return;
  if ((await ledger.getTxByKey(convertSettleKey(plan.fill))) != null) return;
  if ((await ledger.getTxByKey(convertSettleKey(plan.mmHoldRelease))) != null) return;
  await ledger.postRecipe(plan.mmHoldRelease);
}

/** Ledger key of the customer hold (`recipes.orderHold`); settle.test.ts pins it to the plan. */
export function convertCustomerHoldKey(takerOrderId: string): string {
  return `order.hold:${takerOrderId}`;
}

function liquidityUnavailable(): TradeError {
  return new TradeError(
    'convert liquidity is unavailable right now — nothing was charged, request a new quote',
    'trade.convert_liquidity_unavailable',
  );
}
