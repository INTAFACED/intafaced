/**
 * OTC settle plan — named recipes on the ledger's `postRecipe` door (Doctrine §0.6); the ledger builds each post.
 *
 * Platform principal uses marketMakerMakerFill at the **bound** quoted notional.
 * Spread is disclosed on the quote; fee bps stay 0 (no silent second markup).
 * Desk law blank → refuse before any call is built.
 */

import { formatAmount } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { requirePublishedOtcDeskLaw, type OtcDeskLaw } from './desk-law.js';
import { OtcError } from './errors.js';
import { OTC_MAKER_ROUTING_RESIDUAL, OTC_MAKER_ROUTING_SOCKET } from './maker-routing.js';
import type { BoundOtcFill } from './rfq.js';

export interface OtcSettlePlan {
  readonly hold: PostRecipeCall;
  readonly mmHold: PostRecipeCall;
  readonly fill: PostRecipeCall;
}

/** The ledger key a door call books under: the recipe's own business key, built by the door's own builder. */
export function otcSettleKey(call: PostRecipeCall): string {
  return postRecipeRequest(call).request.idempotencyKey;
}

/**
 * Build the three-call settle path for a bound fill, each checked by the door's own builder, so inputs the ledger would
 * refuse are refused before anything is held. Caller posts on the `postRecipe` door — this module never holds balances.
 */
export function planOtcSettle(input: {
  law: OtcDeskLaw;
  bound: BoundOtcFill;
  /** Taker order id (user hold key). */
  takerOrderId: string;
  /** House MM order id (inventory hold key). */
  makerOrderId: string;
  fillId: string;
}): OtcSettlePlan {
  requirePublishedOtcDeskLaw(input.law);

  if (input.bound.counterparty !== 'platform') {
    throw new OtcError(
      `Maker-routed OTC settle is refuse-closed (${OTC_MAKER_ROUTING_SOCKET}) — never invent a maker ledger path`,
      'trade.otc_settle_refused',
      OTC_MAKER_ROUTING_RESIDUAL,
    );
  }

  const takerPaysAsset = input.bound.side === 'buy' ? input.bound.quoteAsset : input.bound.baseAsset;
  const takerPaysAmount = input.bound.side === 'buy' ? input.bound.fillNotional : input.bound.qty;
  const makerPaysAsset = input.bound.side === 'buy' ? input.bound.baseAsset : input.bound.quoteAsset;
  const makerPaysAmount = input.bound.side === 'buy' ? input.bound.qty : input.bound.fillNotional;

  const plan: OtcSettlePlan = {
    hold: {
      recipe: 'orderHold',
      input: {
        orderId: input.takerOrderId,
        userId: input.bound.userId,
        assetId: takerPaysAsset,
        amount: formatAmount(takerPaysAmount),
      },
    },
    mmHold: {
      recipe: 'marketMakerOrderHold',
      input: { orderId: input.makerOrderId, assetId: makerPaysAsset, amount: formatAmount(makerPaysAmount) },
    },
    fill: {
      recipe: 'marketMakerMakerFill',
      input: {
        fillId: input.fillId,
        takerId: input.bound.userId,
        makerOrderId: input.makerOrderId,
        takerOrderId: input.takerOrderId,
        baseAsset: input.bound.baseAsset,
        quoteAsset: input.bound.quoteAsset,
        qty: formatAmount(input.bound.qty),
        quoteAmount: formatAmount(input.bound.fillNotional),
        takerSide: input.bound.side,
        makerFeeBps: 0,
        takerFeeBps: 0,
      },
    },
  };
  postRecipeRequest(plan.hold);
  postRecipeRequest(plan.mmHold);
  postRecipeRequest(plan.fill);
  return plan;
}

/**
 * Post settle plan in order. Idempotent via recipe keys (see `otcSettleIdsFor`).
 *
 * HOUSE MONEY MOVES FIRST, and the order is the point. If the desk is short the
 * asset it is selling, the failure has to land on the house, not the customer:
 * posting the taker hold first takes the customer's funds into a hold pot that
 * this module has no path to release — there is no OTC cancel and no
 * `orderHoldRelease` call anywhere in `otc/` — so a house inventory shortfall
 * stranded a customer's balance behind a refusal they did not cause.
 *
 * With `mmHold` first, an inventory shortfall refuses before anything of the
 * customer's has moved. A shortfall on the taker side instead leaves house
 * funds in a house hold pot, which ops can see and recover.
 */
export async function postOtcSettle(ledger: RecipePoster, plan: OtcSettlePlan): Promise<void> {
  await ledger.postRecipe(plan.mmHold);
  await ledger.postRecipe(plan.hold);
  await ledger.postRecipe(plan.fill);
}
