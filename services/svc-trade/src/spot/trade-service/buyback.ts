import { buybackOrderHoldAccount, formatAmount, parseAmount, type Amount, provesPostNotCommitted } from '@intafaced/ledger-client';
import { orderIdFor } from '../ids.js';
import { REGULAR_FEE_TIER } from '../fee-schedule.js';
import { assertMarketOpen, assertNotional, assertPrice, assertQty, assertSettlementRails, assertTradable, holdFor } from '../risk.js';
import { type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { withCallAttribution } from '../auth-attribution.js';
import {
  BUYBACK_BOOK_UNREADABLE,
  BUYBACK_CONFLICT,
  BUYBACK_HOUSE_MAKER,
  BUYBACK_IN_FLIGHT,
  BUYBACK_INVALID,
  BUYBACK_MATCHING_ACCOUNT_ID,
  HOUSE_BUYBACK_USER_UUID,
  buybackAttribution,
} from '../buyback-order.js';
import { MM_MATCHING_ACCOUNT_ID } from '../../mm/fill-account.js';
import { type EngineSubmitRequest } from '../matching-client.js';
import { TradeError, type OrderRecord } from '../types.js';
import { ORDER_FINAL, spotOrderMove, startSpotOrder } from '../order-status.js';
import type { TradeServiceInternal } from '../trade-service.js';

export interface BuybackIocBuyInput {
  readonly symbol: string;
  readonly qty: Amount;
  readonly price: Amount;
  readonly clientOrderId: string;
}

export interface BuybackIocBuyResult {
  readonly orderId: string;
  readonly status: OrderRecord['status'];
  readonly filledQty: Amount;
  readonly held: Amount;
  readonly spent: Amount;
}

async function resultOf(svc: TradeServiceInternal, order: OrderRecord): Promise<BuybackIocBuyResult> {
  const rows = await svc.sql<Array<{ spent: string }>>`
    SELECT COALESCE(SUM(quote_amount), 0)::text AS spent FROM trade.fills WHERE order_id = ${order.id}
  `;
  return {
    orderId: order.id,
    status: order.status,
    filledQty: order.filledQty,
    held: order.holdAmount,
    spent: parseAmount(rows[0]?.spent ?? '0'),
  };
}

export async function placeBuybackIocBuy(svc: TradeServiceInternal, input: BuybackIocBuyInput): Promise<BuybackIocBuyResult> {
  const clientOrderId = input.clientOrderId;
  if (
    typeof clientOrderId !== 'string' ||
    clientOrderId.length < 1 ||
    clientOrderId.length > 64 ||
    clientOrderId.trim() !== clientOrderId
  ) {
    throw new TradeError('the buyback run id is required (1–64 chars, no surrounding spaces)', BUYBACK_INVALID);
  }
  const market = await svc.marketBySymbol(input.symbol);
  if (!market) throw new TradeError(`market ${input.symbol} not found`, 'trade.market_not_found');
  if (market.kind !== 'spot' || market.paper) {
    throw new TradeError(`the token buyback buys on a live spot book; ${market.symbol} is not one`, BUYBACK_INVALID);
  }

  const orderId = orderIdFor(HOUSE_BUYBACK_USER_UUID, market.id, clientOrderId);
  const existing = await svc.findOrder(orderId);
  if (existing) {
    if (existing.side !== 'buy' || existing.tif !== 'IOC' || existing.qty !== input.qty || existing.price !== input.price) {
      throw new TradeError(`buyback run ${clientOrderId} was already placed with another command`, BUYBACK_CONFLICT);
    }
    if (!ORDER_FINAL[existing.status]) {
      throw new TradeError(`buyback run ${clientOrderId} is still settling (${existing.status})`, BUYBACK_IN_FLIGHT);
    }
    return resultOf(svc, existing);
  }

  if (!svc.spotEnabled) throw new TradeError('spot trading is disabled by the operator kill-switch', 'trade.spot_disabled');
  const lifecycleProof = await svc.assertLifecycleAction(market, 'PLACE', 'limit');
  assertTradable(market, { futuresEnabled: svc.futuresEnabled, now: svc.now() });
  assertSettlementRails(market);
  assertMarketOpen(market, svc.now());
  assertQty(market, input.qty);
  assertPrice(market, input.price);
  assertNotional(market, input.price, input.qty);
  await svc.refuseRestartedEngineSequence(market);
  await svc.assertOwnerFeeSchedulePublished(market, undefined, REGULAR_FEE_TIER);

  let live: Awaited<ReturnType<TradeServiceInternal['matching']['listOrders']>>;
  try {
    live = await svc.matching.listOrders(market.id);
  } catch (err) {
    throw new TradeError(`the ${market.symbol} book could not be read for house asks: ${(err as Error).message}`, BUYBACK_BOOK_UNREADABLE);
  }
  const houseAsk = live.orders.find(
    (o) => o.accountId === MM_MATCHING_ACCOUNT_ID && o.side === 'sell' && parseAmount(o.price) <= input.price,
  );
  if (houseAsk) {
    throw new TradeError(
      `the buyback would cross the house market maker's ask ${houseAsk.orderId} at ${houseAsk.price} on ${market.symbol}; house against house is refused`,
      BUYBACK_HOUSE_MAKER,
    );
  }

  const hold = holdFor(market, 'buy', input.price, input.qty);
  const attribution = buybackAttribution();
  const request: EngineSubmitRequest = {
    orderId,
    accountId: BUYBACK_MATCHING_ACCOUNT_ID,
    type: 'limit',
    side: 'buy',
    qty: formatAmount(input.qty),
    price: formatAmount(input.price),
    tif: 'IOC',
    lifecycleProof,
  };

  const inserted = await svc.sql<Array<{ id: string }>>`
    INSERT INTO trade.orders (
      id, user_id, market_id, client_order_id, side, type, price, qty, status, tif,
      hold_asset, hold_amount, fee_discount_bps, fee_tier, tier_volume, seeded, lifecycle_proof, engine_request, session_id, api_key_id
    ) VALUES (
      ${orderId}, ${HOUSE_BUYBACK_USER_UUID}, ${market.id}, ${clientOrderId}, 'buy', 'limit',
      ${formatAmount(input.price)}::numeric, ${formatAmount(input.qty)}::numeric, ${startSpotOrder('live')}, 'IOC',
      ${hold.assetId}, ${formatAmount(hold.amount)}::numeric, ${0}, ${REGULAR_FEE_TIER}, ${false}, ${false},
      ${JSON.stringify(lifecycleProof)}::text::jsonb, ${JSON.stringify(request)}::text::jsonb, ${attribution.sessionId}, ${attribution.apiKeyId}
    )
    ON CONFLICT DO NOTHING
    RETURNING id
  `;
  if (inserted.length === 0) {
    throw new TradeError(`buyback run ${clientOrderId} is being placed by another call`, BUYBACK_IN_FLIGHT);
  }

  const holdCall = {
    recipe: 'buybackOrderHold',
    input: { orderId, quoteAsset: hold.assetId, amount: formatAmount(hold.amount) },
  } as const satisfies PostRecipeCall;
  try {
    await svc.ledger.postRecipe(withCallAttribution(holdCall, attribution));
  } catch (err) {
    if (provesPostNotCommitted(err)) {
      await svc.sql`DELETE FROM trade.orders WHERE id = ${orderId} AND status = 'pending'`;
      throw err;
    }
    await svc.sql`
      UPDATE trade.orders SET status = ${spotOrderMove('hold_reply_lost', ['pending'])}, updated_at = now()
       WHERE id = ${orderId} AND status = 'pending'
    `;
    const read = await svc.readHoldByKey({ id: orderId, userId: HOUSE_BUYBACK_USER_UUID });
    if (read.status !== 'present') {
      const wait = read.status === 'absent' ? await svc.holdUnknownWaitSeconds(orderId, read.readStartedAt) : null;
      svc.noteHoldUnknown({
        orderId,
        resolution: 'still_unknown',
        detail:
          read.status === 'absent'
            ? `order.hold.buyback read absent with ${wait}s of in-flight wait left; row kept`
            : 'order.hold.buyback post outcome unknown and getTxByKey did not answer; row kept',
      });
      throw new TradeError(
        read.status === 'absent'
          ? `buyback run ${clientOrderId} hold outcome is unknown; wait ${wait} seconds before treating an absent hold as dead`
          : `buyback run ${clientOrderId} hold outcome is unknown; the order is kept for recovery`,
        'trade.hold_unknown',
      );
    }
  }
  const heldNow = (await svc.ledger.balance(buybackOrderHoldAccount(hold.assetId, orderId))).amount;
  if (heldNow !== hold.amount) {
    const marked = await svc.sql`
      UPDATE trade.orders
         SET status = ${spotOrderMove('hold_mismatch', ['pending', 'hold_unknown'])},
             recovery_reason = 'RECONCILIATION_REQUIRED',
             reconciliation_key = ${`trade.order.reconcile:${orderId}:RECONCILIATION_REQUIRED`},
             updated_at = now()
       WHERE id = ${orderId}
         AND status IN ('pending', 'hold_unknown')
      RETURNING id
    `;
    if (marked.length === 0) {
      const current = await svc.findOrder(orderId);
      if (current && ORDER_FINAL[current.status]) return resultOf(svc, current);
      throw new TradeError(`buyback run ${clientOrderId} is still settling (${current?.status ?? 'gone'})`, BUYBACK_IN_FLIGHT);
    }
    throw new TradeError(
      `buyback run ${clientOrderId} holds ${formatAmount(heldNow)} ${hold.assetId}, not the ${formatAmount(hold.amount)} its row names`,
      BUYBACK_CONFLICT,
    );
  }

  let settled: OrderRecord;
  try {
    settled = await svc.openAndSubmit(market, orderId, request);
  } catch (err) {
    if (err instanceof TradeError && err.code === BUYBACK_HOUSE_MAKER) await svc.markRecoveryRequired(orderId, 'RECONCILIATION_REQUIRED');
    throw err;
  }
  return resultOf(svc, settled);
}
