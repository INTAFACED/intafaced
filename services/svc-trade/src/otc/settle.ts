import { formatAmount } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { requirePublishedOtcDeskLaw, type OtcDeskLaw } from './desk-law.js';
import { OtcError } from './errors.js';
import { OTC_MAKER_ROUTING_RESIDUAL, OTC_MAKER_ROUTING_SOCKET } from './maker-routing.js';
import type { BoundOtcFill } from './rfq.js';

type OtcSettlePlan = Readonly<Record<'hold' | 'mmHold' | 'fill', PostRecipeCall>>;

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
  const { bound, takerOrderId, makerOrderId } = input;
  if (bound.counterparty !== 'platform') {
    throw new OtcError(
      `Maker-routed OTC settle is refuse-closed (${OTC_MAKER_ROUTING_SOCKET}) — never invent a maker ledger path`,
      'trade.otc_settle_refused',
      OTC_MAKER_ROUTING_RESIDUAL,
    );
  }
  const buy = bound.side === 'buy';
  const plan: OtcSettlePlan = {
    hold: {
      recipe: 'orderHold',
      input: {
        orderId: takerOrderId,
        userId: bound.userId,
        assetId: buy ? bound.quoteAsset : bound.baseAsset,
        amount: formatAmount(buy ? bound.fillNotional : bound.qty),
      },
    },
    mmHold: {
      recipe: 'marketMakerOrderHold',
      input: {
        orderId: makerOrderId,
        assetId: buy ? bound.baseAsset : bound.quoteAsset,
        amount: formatAmount(buy ? bound.qty : bound.fillNotional),
      },
    },
    fill: {
      recipe: 'marketMakerMakerFill',
      input: {
        fillId: input.fillId,
        takerId: bound.userId,
        makerOrderId,
        takerOrderId,
        baseAsset: bound.baseAsset,
        quoteAsset: bound.quoteAsset,
        qty: formatAmount(bound.qty),
        quoteAmount: formatAmount(bound.fillNotional),
        takerSide: bound.side,
        makerFeeBps: 0,
        takerFeeBps: 0,
      },
    },
  };
  for (const call of [plan.hold, plan.mmHold, plan.fill]) postRecipeRequest(call);
  return plan;
}

export async function postOtcSettle(ledger: RecipePoster, plan: OtcSettlePlan): Promise<void> {
  for (const call of [plan.mmHold, plan.hold, plan.fill]) await ledger.postRecipe(call);
}
