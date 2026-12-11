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

export function otcSettleKey(call: PostRecipeCall): string {
  return postRecipeRequest(call).request.idempotencyKey;
}

export function planOtcSettle(input: {
  law: OtcDeskLaw;
  bound: BoundOtcFill;
  takerOrderId: string;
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

export async function postOtcSettle(ledger: RecipePoster, plan: OtcSettlePlan): Promise<void> {
  await ledger.postRecipe(plan.mmHold);
  await ledger.postRecipe(plan.hold);
  await ledger.postRecipe(plan.fill);
}
