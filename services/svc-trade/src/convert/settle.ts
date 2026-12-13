import { formatAmount, refusedWith, type LedgerClient } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { TradeError } from '../spot/types.js';
import { offEngineHouseReleaseCall, offEngineReleaseCall } from '../spot/trade-service/hold-release.js';
import { assertFirmConvertQuote, legsForConvert, type BoundConvertFill } from './quote.js';

export interface ConvertSettlePlan {
  readonly hold: PostRecipeCall;
  readonly holdRelease: PostRecipeCall;
  readonly mmHold: PostRecipeCall;
  readonly mmHoldRelease: PostRecipeCall;
  readonly fill: PostRecipeCall;
  readonly expiresAt: string;
}

export type ConvertLedger = Pick<LedgerClient, 'getTxByKey'> & RecipePoster;

export function convertSettleKey(call: PostRecipeCall): string {
  return postRecipeRequest(call).request.idempotencyKey;
}

export function planConvertSettle(input: {
  bound: BoundConvertFill;
  takerOrderId: string;
  makerOrderId: string;
  fillId: string;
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
    holdRelease: offEngineReleaseCall(takerHold),
    mmHold: { recipe: 'marketMakerOrderHold', input: makerHold },
    mmHoldRelease: offEngineHouseReleaseCall(makerHold),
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
    if (refusedWith(err, ['ledger.insufficient_funds'])) await releaseStrandedHouseHold(ledger, plan);
    throw err;
  }
  try {
    await ledger.postRecipe(plan.mmHold);
  } catch (err) {
    if (!refusedWith(err, ['ledger.insufficient_funds'])) throw err;
    await ledger.postRecipe(plan.holdRelease);
    throw liquidityUnavailable();
  }
  await ledger.postRecipe(plan.fill);
}

export async function releaseStrandedHouseHold(ledger: ConvertLedger, plan: ConvertSettlePlan): Promise<void> {
  if ((await ledger.getTxByKey(convertSettleKey(plan.mmHold))) == null) return;
  if ((await ledger.getTxByKey(convertSettleKey(plan.fill))) != null) return;
  if ((await ledger.getTxByKey(convertSettleKey(plan.mmHoldRelease))) != null) return;
  await ledger.postRecipe(plan.mmHoldRelease);
}

export function convertCustomerHoldKey(takerOrderId: string): string {
  return `order.hold:${takerOrderId}`;
}

function liquidityUnavailable(): TradeError {
  return new TradeError(
    'convert liquidity is unavailable right now — nothing was charged, request a new quote',
    'trade.convert_liquidity_unavailable',
  );
}
