import { z } from 'zod';
import type { EventBus } from '@intafaced/events';
import { formatAmount, makerRebateFor, mul, mulBps, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { fillIdFor, fillLegIdFor } from '../ids.js';
import { ocoLegParent, settlementOrderId } from '../oco-legs.js';
import { type FillRow } from '../rows.js';
import { fireAffiliateAccrue, affiliateLegsAfterFill } from '../affiliate-accrue.js';
import { fireAffiliatePayout } from '../affiliate-payout.js';
import { type EngineCancellation, type EngineFill, type EngineSubmitResult, type MatchingClient } from '../matching-client.js';
import { isHouseMmAccount } from '../../mm/seed-market.js';
import { HOUSE_MM_USER_UUID } from '../ids.js';
import { REGULAR_FEE_TIER } from '../fee-schedule.js';
import { settleIfcLeg, type IfcLegDecision } from '../fee-ifc.js';
import {
  attributionFromOrder,
  houseMmAttribution,
  requireAuthAttribution,
  withCallAttribution,
  withFillCallAttribution,
  type AuthAttribution,
} from '../auth-attribution.js';
import { TradeError, type Market, type OrderRecord } from '../types.js';
import { startSpotOrder } from '../order-status.js';
import { BUYBACK_HOUSE_MAKER, BUYBACK_INVALID, buybackAttribution, isBuybackUser } from '../buyback-order.js';
import type { TradeServiceInternal } from '../trade-service.js';
import { isCloseWait, keepEngineLeft, stampBooked } from './fill-booking.js';

type PublishingService = TradeServiceInternal & { readonly bus: EventBus };

export async function applySubmitResult(
  svc: TradeServiceInternal,
  market: Market,
  orderId: string,
  result: EngineSubmitResult,
): Promise<void> {
  if (!result.accepted) {
    if (result.rejected?.code === 'duplicate_order_id') {
      return;
    }
    await svc.sql`
      UPDATE trade.orders SET reject_code = ${result.rejected?.code ?? 'rejected'}, updated_at = now() WHERE id = ${orderId}
    `;
    await svc.finalize(orderId, 'rejected');
    return;
  }

  const accepted = await svc.findOrder(orderId);
  if (accepted) {
    await svc.noteOrderEvent(accepted, 'ack', 'ack');
    if (result.resting?.orderId === orderId) await svc.noteOrderEvent(accepted, 'rest', 'rest');
  }

  if (result.sequence !== null || result.resting?.version != null) {
    const version = result.resting?.version ?? 1;
    await svc.sql`
      UPDATE trade.orders
         SET engine_sequence = COALESCE(${result.sequence}, engine_sequence),
             engine_version = ${version},
             updated_at = now()
       WHERE id = ${orderId}
    `;
  }

  const fills: EngineFill[] = [...result.fills];
  const cancellations: EngineCancellation[] = [...result.cancellations];
  for (const triggered of result.triggered) {
    fills.push(...triggered.fills);
    cancellations.push(...triggered.cancellations);
  }

  await svc.settleOutcome(market, fills, cancellations);

  if (result.resting === null || result.resting.orderId !== orderId) {
    await svc.finalizeIfComplete(orderId);
  }
}

export async function settleOutcome(
  svc: TradeServiceInternal,
  market: Market,
  fills: readonly EngineFill[],
  cancellations: readonly EngineCancellation[],
): Promise<void> {
  const touched = new Set<string>();

  for (const fill of [...fills].sort((a, b) => a.sequence - b.sequence)) {
    await svc.settleFill(market, fill);
    touched.add(settlementOrderId(fill.makerOrderId));
    touched.add(settlementOrderId(fill.takerOrderId));
  }

  for (const cancellation of cancellations) {
    await svc.recordOcoLegEnd(cancellation.orderId, cancellation.remainingQty, cancellation.reason);
    if (ocoLegParent(cancellation.orderId) === null) {
      await keepEngineLeft(svc.sql, cancellation);
    }
    try {
      await svc.finalize(cancellation.orderId, 'cancelled', cancellation.reason, {
        engineLeftQty: parseAmount(cancellation.remainingQty),
      });
    } catch (err) {
      if (!isCloseWait(err)) throw err;
      continue;
    }
    if (ocoLegParent(cancellation.orderId) === null) touched.delete(cancellation.orderId);
  }

  for (const id of touched) await svc.finalizeIfComplete(id);
}

export async function finalizeOcoWhenNoLegLive(
  svc: TradeServiceInternal,
  marketId: string,
  legId: string,
  reason: string | null | undefined,
  status: 'cancelled' | 'expired',
): Promise<boolean> {
  const parentId = ocoLegParent(legId);
  if (parentId === null) return false;
  let listed: Awaited<ReturnType<MatchingClient['listOrders']>>;
  try {
    listed = await svc.matching.listOrders(marketId);
  } catch {
    return false;
  }
  const live = new Set(listed.orders.map((row) => row.orderId));
  if (live.has(`${parentId}:tp`) || live.has(`${parentId}:sl`)) return false;
  if (!(await svc.ocoExecutionSettled(parentId))) return false;
  const parent = await svc.findOrder(parentId);
  if (parent && parent.filledQty >= parent.qty) {
    await svc.finalize(parentId, 'filled');
  } else {
    await svc.finalize(parentId, status, reason, { noEngineFill: 'oco_legs_settled' });
  }
  return true;
}

export async function recordOcoLegEnd(
  svc: TradeServiceInternal,
  legId: string,
  remainingQty: string,
  reason?: string | null,
): Promise<void> {
  const parentId = ocoLegParent(legId);
  if (parentId === null) return;
  const leg = legId.endsWith(':tp') ? 'tp' : 'sl';
  await svc.sql`
    INSERT INTO trade.oco_leg_end (parent_id, leg, remaining_qty, reason)
    VALUES (${parentId}, ${leg}, ${remainingQty}, ${reason ?? null})
    ON CONFLICT (parent_id, leg) DO NOTHING
  `;
}

const FillQtyRow = z.object({ qty: z.string() });

export async function ocoExecutionSettled(
  svc: TradeServiceInternal,
  parentId: string,
  opts: { requireBothLegs?: boolean },
): Promise<boolean> {
  const parent = await svc.findOrder(parentId);
  if (!parent) return false;
  const ends = await svc.sql<Array<{ leg: string; remaining_qty: string }>>`
    SELECT leg, remaining_qty::text AS remaining_qty FROM trade.oco_leg_end WHERE parent_id = ${parentId}
  `;
  const [written] = FillQtyRow.array().parse(
    await svc.sql`SELECT COALESCE(SUM(qty), 0)::text AS qty FROM trade.fills WHERE order_id = ${parentId}`,
  );
  const recorded = parseAmount(written?.qty ?? '0');
  let executed = 0n;
  for (const end of ends) {
    const remaining = parseAmount(end.remaining_qty);
    if (parent.qty > remaining) executed += parent.qty - remaining;
  }
  if (ends.length < 2 && opts.requireBothLegs !== false) {
    executed += BigInt(2 - ends.length) * parent.qty;
  }
  return recorded >= executed && parent.filledQty >= executed;
}

export async function insertFillLeg(
  svc: Pick<TradeServiceInternal, 'sql'>,
  leg: {
    id: string;
    orderId: string;
    counterOrderId: string;
    marketId: string;
    symbol: string;
    userId: string;
    side: 'buy' | 'sell';
    role: 'maker' | 'taker';
    price: bigint;
    qty: bigint;
    quoteAmount: bigint;
    feeAsset: string;
    feeAmount: bigint;
    feeBps: number;
    rebate?: { readonly bps: number; readonly amount: bigint; readonly asset: string } | null;
    feeFallback?: string | null;
    sequence: number;
    attribution: AuthAttribution;
  },
): Promise<void> {
  const rebate = leg.rebate ?? null;
  const attribution = requireAuthAttribution(leg.attribution);
  let inserted: Array<{ id: string }>;
  try {
    inserted = await svc.sql<Array<{ id: string }>>`
      INSERT INTO trade.fills (
        id, order_id, counter_order_id, market_id, user_id, side, liquidity,
        price, qty, quote_amount, fee_asset, fee_amount, fee_bps, sequence,
        session_id, api_key_id, rebate_bps, rebate_amount, rebate_asset, fee_fallback
      ) VALUES (
        ${leg.id}, ${leg.orderId}, ${leg.counterOrderId},
        ${leg.marketId}, ${leg.userId}, ${leg.side}, ${leg.role},
        ${formatAmount(leg.price)}::numeric, ${formatAmount(leg.qty)}::numeric, ${formatAmount(leg.quoteAmount)}::numeric,
        ${leg.feeAsset}, ${formatAmount(leg.feeAmount)}::numeric, ${leg.feeBps}, ${leg.sequence},
        ${attribution.sessionId}, ${attribution.apiKeyId},
        ${rebate?.bps ?? null}, ${rebate ? formatAmount(rebate.amount) : null}::numeric, ${rebate?.asset ?? null},
        ${leg.feeFallback ?? null}
      )
      ON CONFLICT (id) DO NOTHING
      RETURNING id
    `;
  } catch (err) {
    /**
     * External: `ON CONFLICT (id)` names ONE arbiter, and Postgres applies the DO
     * NOTHING to that index alone. A row that clears `fills_pkey` and then
     * collides on `fills_market_sequence_role_idx` therefore RAISES rather
     * than returning zero rows — which is the whole bug: it left the caller
     * with a 500 carrying a Postgres string.
     *
     * Catching only 23505 (unique_violation). Anything else — a foreign key
     * to a deleted order, a CHECK on a negative amount — is a different
     * failure and must not be quietly re-interpreted as an idempotency
     * question.
     */
    if ((err as { code?: string })?.code !== '23505') throw err;
    inserted = [];
  }

  if (inserted.length > 0) return;

  const [existing] = await svc.sql<Array<FillRow>>`
    SELECT * FROM trade.fills
    WHERE market_id = ${leg.marketId} AND sequence = ${leg.sequence} AND liquidity = ${leg.role}
    LIMIT 1
  `;

  if (!existing) {
    throw new TradeError(
      `fill ${leg.sequence} on ${leg.symbol} (${leg.role}) neither inserted nor found — a concurrent writer holds it uncommitted`,
      'trade.fill_sequence_conflict',
    );
  }

  const same =
    existing.id === leg.id &&
    existing.order_id === leg.orderId &&
    existing.counter_order_id === leg.counterOrderId &&
    existing.user_id === leg.userId &&
    parseAmount(existing.price) === leg.price &&
    parseAmount(existing.qty) === leg.qty &&
    parseAmount(existing.quote_amount) === leg.quoteAmount &&
    parseAmount(existing.fee_amount) === leg.feeAmount &&
    existing.fee_asset === leg.feeAsset &&
    (existing.fee_fallback ?? null) === (leg.feeFallback ?? null) &&
    (existing.session_id ?? null) === attribution.sessionId &&
    (existing.api_key_id ?? null) === attribution.apiKeyId;
  const sameRebate =
    (existing.rebate_bps === null || existing.rebate_bps === undefined ? null : Number(existing.rebate_bps)) === (rebate?.bps ?? null) &&
    (existing.rebate_amount ? parseAmount(existing.rebate_amount) : null) === (rebate?.amount ?? null) &&
    (existing.rebate_asset ?? null) === (rebate?.asset ?? null);

  if (same && sameRebate) return;
  if (same) {
    throw new TradeError(
      `fill sequence ${leg.sequence} on ${leg.symbol} (${leg.role}) is stored with another maker rebate than its ` +
        `placement's fee schedule versions now give (stored ${existing.rebate_bps ?? 'none'} bps, now ${rebate?.bps ?? 'none'} bps). ` +
        `A stored fee schedule version changed after this order was placed.`,
      'trade.fill_sequence_conflict',
    );
  }

  throw new TradeError(
    `fill sequence ${leg.sequence} on ${leg.symbol} (${leg.role}) is already held by a DIFFERENT match ` +
      `(stored fill ${existing.id} for order ${existing.order_id}; this match is ${leg.id} for order ${leg.orderId}). ` +
      `The engine's sequence counter has been reused — a book was almost certainly restored without its journal. ` +
      `Settling would alias two trades onto one ledger idempotency key.`,
    'trade.fill_sequence_conflict',
  );
}

export async function settleFill(svc: PublishingService, market: Market, fill: EngineFill): Promise<void> {
  if (market.paper) {
    throw new TradeError(
      `${market.symbol} is paper — refusing the fill before trade.fills and before any ledger post`,
      'trade.paper_fill_refused',
    );
  }

  const qty = parseAmount(fill.qty);
  const price = parseAmount(fill.price);

  const quoteAmount = mul(price, qty, 'floor');
  if (quoteAmount <= 0n) {
    throw new TradeError(
      `fill ${fill.sequence} on ${market.symbol} has a zero quote amount — check the market's tick and lot sizes`,
      'trade.dust_fill',
    );
  }

  fill = { ...fill, makerOrderId: settlementOrderId(fill.makerOrderId), takerOrderId: settlementOrderId(fill.takerOrderId) };

  const maker = await svc.findOrder(fill.makerOrderId);
  const taker = await svc.findOrder(fill.takerOrderId);
  const makerIsHouseMm = isHouseMmAccount(fill.makerAccountId);

  if (!taker) {
    throw new TradeError(
      `fill ${fill.sequence} references an order this service does not know (${fill.makerOrderId} / ${fill.takerOrderId})`,
      'trade.order_not_found',
    );
  }
  if (isBuybackUser(taker.userId) || (maker != null && isBuybackUser(maker.userId))) {
    await settleBuybackFill(svc, market, fill, { qty, price, quoteAmount, taker, maker, makerIsHouseMm });
    return;
  }
  if (!maker && !makerIsHouseMm) {
    throw new TradeError(
      `fill ${fill.sequence} references an order this service does not know (${fill.makerOrderId} / ${fill.takerOrderId})`,
      'trade.order_not_found',
    );
  }

  const makerIsHouseMmRow = maker != null && maker.userId === HOUSE_MM_USER_UUID;
  if (makerIsHouseMm || makerIsHouseMmRow) {
    const rates = await svc.ratesForFill(
      0,
      taker.feeDiscountBps,
      market.kind,
      market.symbol,
      { maker: taker.createdAt, taker: taker.createdAt },
      { maker: REGULAR_FEE_TIER, taker: taker.feeTier },
    );
    const takerBuys = fill.takerSide === 'buy';
    svc.assertFillFeesPostable(fill.sequence, market.symbol, fill.takerSide, qty, quoteAmount, rates);
    const takerFeeInReceived = mulBps(takerBuys ? qty : quoteAmount, rates.takerFeeBps);
    const makerFee = mulBps(takerBuys ? quoteAmount : qty, rates.makerFeeBps);
    const makerSide = takerBuys ? ('sell' as const) : ('buy' as const);
    const makerFeeAsset = takerBuys ? market.quoteAsset : market.baseAsset;
    const takerReceives = takerBuys ? market.baseAsset : market.quoteAsset;
    const makerHoldAsset = takerBuys ? market.baseAsset : market.quoteAsset;
    const makerHoldAmount = takerBuys ? qty : quoteAmount;
    const mmAttribution = houseMmAttribution();
    const takerAttribution = attributionFromOrder(taker);
    await svc.sql`
      INSERT INTO trade.orders (
        id, user_id, market_id, side, type, price, qty, status, tif,
        hold_asset, hold_amount, fee_discount_bps, seeded, session_id, api_key_id
      ) VALUES (
        ${fill.makerOrderId}, ${HOUSE_MM_USER_UUID}, ${market.id}, ${makerSide}, ${'limit'},
        ${formatAmount(price)}::numeric, ${formatAmount(qty)}::numeric, ${startSpotOrder('house_maker')}, ${'PO'},
        ${makerHoldAsset}, ${formatAmount(makerHoldAmount)}::numeric, ${0}, ${true},
        ${mmAttribution.sessionId}, ${mmAttribution.apiKeyId}
      )
      ON CONFLICT (id) DO NOTHING
    `;

    await svc.insertFillLeg({
      id: fillLegIdFor(market.id, fill.sequence, 'maker'),
      orderId: fill.makerOrderId,
      counterOrderId: taker.id,
      marketId: market.id,
      symbol: market.symbol,
      userId: HOUSE_MM_USER_UUID,
      side: makerSide,
      role: 'maker',
      price,
      qty,
      quoteAmount,
      feeAsset: makerFeeAsset,
      feeAmount: makerFee,
      feeBps: rates.makerFeeBps,
      sequence: fill.sequence,
      attribution: mmAttribution,
    });
    const takerRow = (ifc: IfcLegDecision) => ({
      id: fillLegIdFor(market.id, fill.sequence, 'taker'),
      orderId: taker.id,
      counterOrderId: fill.makerOrderId,
      marketId: market.id,
      symbol: market.symbol,
      userId: taker.userId,
      side: fill.takerSide,
      role: 'taker' as const,
      price,
      qty,
      quoteAmount,
      feeAsset: ifc.charged?.tokenAsset ?? takerReceives,
      feeAmount: ifc.charged?.net ?? takerFeeInReceived,
      feeBps: rates.takerFeeBps,
      feeFallback: ifc.fallback,
      sequence: fill.sequence,
      attribution: takerAttribution,
    });
    let takerWritten = false;
    const takerIfc = await settleIfcLeg(
      ifcDeps(svc, takerAttribution),
      {
        legId: fillLegIdFor(market.id, fill.sequence, 'taker'),
        marketId: market.id,
        sequence: fill.sequence,
        role: 'taker',
        order: taker,
        feeAsset: takerReceives,
        fee: takerFeeInReceived,
        rebateFill: false,
      },
      async (ifc, sql) => {
        await insertFillLeg({ sql }, takerRow(ifc));
        takerWritten = true;
      },
    );
    const takerFee = takerIfc.charged?.net ?? takerFeeInReceived;
    const takerFeeAsset = takerIfc.charged?.tokenAsset ?? takerReceives;
    const takerFillFeeBps = takerIfc.charged ? 0 : rates.takerFeeBps;
    if (!takerWritten) await svc.insertFillLeg(takerRow(takerIfc));

    await svc.refreshFilledQty(taker.id);
    await svc.notePartialIfOpen(taker.id, formatAmount(qty), formatAmount(price), `fill:${fill.sequence}:taker`);

    await svc.ledger.postRecipe(
      withFillCallAttribution(
        {
          recipe: 'marketMakerMakerFill',
          input: {
            fillId: fillIdFor(market.id, fill.sequence),
            takerId: taker.userId,
            makerOrderId: fill.makerOrderId,
            takerOrderId: taker.id,
            baseAsset: market.baseAsset,
            quoteAsset: market.quoteAsset,
            qty: formatAmount(qty),
            quoteAmount: formatAmount(quoteAmount),
            takerSide: fill.takerSide,
            makerFeeBps: rates.makerFeeBps,
            takerFeeBps: takerFillFeeBps,
          },
        },
        mmAttribution,
        takerAttribution,
      ),
    );
    await stampBooked(svc.sql, market.id, fill.sequence);

    await svc.notifyAffiliateAccrue({
      fillId: fillIdFor(market.id, fill.sequence),
      makerUserId: HOUSE_MM_USER_UUID,
      takerUserId: taker.userId,
      makerFee,
      takerFee,
      makerFeeAsset,
      takerFeeAsset,
    });
    await svc.notifyAffiliatePayout({
      fillId: fillIdFor(market.id, fill.sequence),
      makerUserId: HOUSE_MM_USER_UUID,
      takerUserId: taker.userId,
      makerFee,
      takerFee,
      makerFeeAsset,
      takerFeeAsset,
    });
    await svc.notifyCopyMirrorFill({
      orderId: taker.id,
      fillId: fillLegIdFor(market.id, fill.sequence, 'taker'),
      side: fill.takerSide,
      price,
      qty,
    });

    const takerSettledAt = new Date().toISOString();
    await svc.bus.publish(
      'fillSettled',
      {
        fillId: fillLegIdFor(market.id, fill.sequence, 'taker'),
        orderId: taker.id,
        userId: taker.userId,
        marketId: market.id,
        side: fill.takerSide,
        liquidity: 'taker',
        price: formatAmount(price),
        qty: formatAmount(qty),
        quoteAmount: formatAmount(quoteAmount),
        feeAsset: takerFeeAsset,
        feeAmount: formatAmount(takerFee),
        feeBps: rates.takerFeeBps,
        sequence: fill.sequence,
        ts: takerSettledAt,
      },
      { idempotencyKey: `trade.fill.settled:${market.id}:${fill.sequence}:taker` },
    );
    const latest = await svc.findOrder(taker.id);
    if (latest) await svc.publishOrderUpdated(latest);
    return;
  }

  if (!maker) {
    throw new TradeError(
      `fill ${fill.sequence} references an order this service does not know (${fill.makerOrderId} / ${fill.takerOrderId})`,
      'trade.order_not_found',
    );
  }

  const rates = await svc.ratesForFill(
    maker.feeDiscountBps,
    taker.feeDiscountBps,
    market.kind,
    market.symbol,
    { maker: maker.createdAt, taker: taker.createdAt },
    { maker: maker.feeTier, taker: taker.feeTier },
  );

  const takerBuys = fill.takerSide === 'buy';
  svc.assertFillFeesPostable(fill.sequence, market.symbol, fill.takerSide, qty, quoteAmount, rates);
  const takerFee = mulBps(takerBuys ? qty : quoteAmount, rates.takerFeeBps);
  const makerFee = mulBps(takerBuys ? quoteAmount : qty, rates.makerFeeBps);

  const ratedFillInput = {
    fillId: fillIdFor(market.id, fill.sequence),
    makerId: maker.userId,
    takerId: taker.userId,
    makerOrderId: maker.id,
    takerOrderId: taker.id,
    baseAsset: market.baseAsset,
    quoteAsset: market.quoteAsset,
    qty,
    quoteAmount,
    takerSide: fill.takerSide,
    makerFeeBps: rates.makerFeeBps,
    takerFeeBps: rates.takerFeeBps,
  };
  const rebate =
    rates.makerRebateBps > 0
      ? { bps: rates.makerRebateBps, ...makerRebateFor({ ...ratedFillInput, makerRebateBps: rates.makerRebateBps }) }
      : null;
  const paidRebate = rebate && rebate.amount > 0n ? { bps: rebate.bps, amount: rebate.amount, asset: rebate.assetId } : null;

  const legs = [
    {
      role: 'maker' as const,
      order: maker,
      counterOrderId: taker.id,
      side: takerBuys ? ('sell' as const) : ('buy' as const),
      feeAsset: takerBuys ? market.quoteAsset : market.baseAsset,
      feeAmount: makerFee,
      feeBps: rates.makerFeeBps,
      rebate: paidRebate,
    },
    {
      role: 'taker' as const,
      order: taker,
      counterOrderId: maker.id,
      side: fill.takerSide,
      feeAsset: takerBuys ? market.baseAsset : market.quoteAsset,
      feeAmount: takerFee,
      feeBps: rates.takerFeeBps,
      rebate: null,
    },
  ];

  const makerAttribution = attributionFromOrder(maker);
  const takerAttribution = attributionFromOrder(taker);
  const rowOf = (leg: (typeof legs)[number], ifc: IfcLegDecision) => ({
    id: fillLegIdFor(market.id, fill.sequence, leg.role),
    orderId: leg.order.id,
    counterOrderId: leg.counterOrderId,
    marketId: market.id,
    symbol: market.symbol,
    userId: leg.order.userId,
    side: leg.side,
    role: leg.role,
    price,
    qty,
    quoteAmount,
    feeAsset: ifc.charged?.tokenAsset ?? leg.feeAsset,
    feeAmount: ifc.charged?.net ?? leg.feeAmount,
    feeBps: leg.feeBps,
    feeFallback: ifc.fallback,
    rebate: leg.rebate,
    sequence: fill.sequence,
    attribution: leg.role === 'maker' ? makerAttribution : takerAttribution,
  });

  const decided: IfcLegDecision[] = [];
  const written = new Set<'maker' | 'taker'>();
  for (const leg of legs) {
    decided.push(
      await settleIfcLeg(
        ifcDeps(svc, leg.role === 'maker' ? makerAttribution : takerAttribution),
        {
          legId: fillLegIdFor(market.id, fill.sequence, leg.role),
          marketId: market.id,
          sequence: fill.sequence,
          role: leg.role,
          order: leg.order,
          feeAsset: leg.feeAsset,
          fee: leg.feeAmount,
          rebateFill: leg.role === 'taker' && paidRebate !== null,
        },
        async (ifc, sql) => {
          await insertFillLeg({ sql }, rowOf(leg, ifc));
          written.add(leg.role);
        },
      ),
    );
  }
  const [makerIfc, takerIfc] = decided as [IfcLegDecision, IfcLegDecision];
  const fillInput = {
    ...ratedFillInput,
    makerFeeBps: makerIfc.charged ? 0 : ratedFillInput.makerFeeBps,
    takerFeeBps: takerIfc.charged ? 0 : ratedFillInput.takerFeeBps,
  };
  if (paidRebate && (makerIfc.charged || takerIfc.charged)) {
    throw new TradeError(
      `fill ${fill.sequence} on ${market.symbol} pays a maker rebate and a fee in the token; refusing before the fill post`,
      'trade.rebate_recipe_unavailable',
    );
  }

  for (const [i, leg] of legs.entries()) {
    if (!written.has(leg.role)) await svc.insertFillLeg(rowOf(leg, decided[i]!));
  }

  for (const leg of legs) {
    await svc.refreshFilledQty(leg.order.id);
    await svc.notePartialIfOpen(leg.order.id, formatAmount(qty), formatAmount(price), `fill:${fill.sequence}:${leg.role}`);
  }

  const fillCall = { ...fillInput, qty: formatAmount(fillInput.qty), quoteAmount: formatAmount(fillInput.quoteAmount) };
  await svc.ledger.postRecipe(withFillCallAttribution({ recipe: 'tradeFill', input: fillCall }, makerAttribution, takerAttribution));
  await stampBooked(svc.sql, market.id, fill.sequence);

  if (paidRebate) {
    await svc.ledger.postRecipe(
      withCallAttribution({ recipe: 'tradeFillMakerRebate', input: { ...fillCall, makerRebateBps: paidRebate.bps } }, makerAttribution),
    );
  }

  const affiliateFees = {
    fillId: fillIdFor(market.id, fill.sequence),
    makerUserId: maker.userId,
    takerUserId: taker.userId,
    makerFee: makerIfc.charged?.net ?? makerFee,
    takerFee: takerIfc.charged?.net ?? (paidRebate ? takerFee - paidRebate.amount : takerFee),
    makerFeeAsset: makerIfc.charged?.tokenAsset ?? (takerBuys ? market.quoteAsset : market.baseAsset),
    takerFeeAsset: takerIfc.charged?.tokenAsset ?? (takerBuys ? market.baseAsset : market.quoteAsset),
  };
  await svc.notifyAffiliateAccrue(affiliateFees);
  await svc.notifyAffiliatePayout(affiliateFees);

  for (const [i, leg] of legs.entries()) {
    const paid = rowOf(leg, decided[i]!);
    const settledAt = new Date().toISOString();
    await svc.bus.publish(
      'fillSettled',
      {
        fillId: fillLegIdFor(market.id, fill.sequence, leg.role),
        orderId: leg.order.id,
        userId: leg.order.userId,
        marketId: market.id,
        side: leg.side,
        liquidity: leg.role,
        price: formatAmount(price),
        qty: formatAmount(qty),
        quoteAmount: formatAmount(quoteAmount),
        feeAsset: paid.feeAsset,
        feeAmount: formatAmount(paid.feeAmount),
        feeBps: leg.feeBps,
        sequence: fill.sequence,
        ts: settledAt,
      },
      { idempotencyKey: `trade.fill.settled:${market.id}:${fill.sequence}:${leg.role}` },
    );
    await svc.notifyCopyMirrorFill({
      orderId: leg.order.id,
      fillId: fillLegIdFor(market.id, fill.sequence, leg.role),
      side: leg.side,
      price,
      qty,
    });
    const latest = await svc.findOrder(leg.order.id);
    if (latest) await svc.publishOrderUpdated(latest);
  }
}

function ifcDeps(svc: TradeServiceInternal, attribution: AuthAttribution) {
  return {
    sql: svc.sql,
    ledger: {
      postRecipe: (call: PostRecipeCall) => svc.ledger.postRecipe(withCallAttribution(call, attribution)),
      getTxByKey: (key: string) => svc.ledger.getTxByKey(key),
    },
    termsAt: async (at: Date) => {
      const schedule = await svc.feeScheduleAt(at);
      return schedule.published === true ? (schedule.ifcFee ?? null) : null;
    },
  };
}

export async function notifyAffiliateAccrue(
  svc: TradeServiceInternal,
  input: {
    fillId: string;
    makerUserId: string;
    takerUserId: string;
    makerFee: Amount;
    takerFee: Amount;
    makerFeeAsset: string;
    takerFeeAsset: string;
  },
): Promise<void> {
  await fireAffiliateAccrue(svc.affiliateAccrue, affiliateLegsAfterFill({ ...input, houseMmUserId: HOUSE_MM_USER_UUID }));
}

export async function notifyCopyMirrorFill(
  svc: TradeServiceInternal,
  notice: {
    orderId: string;
    fillId: string;
    side: 'buy' | 'sell';
    price: Amount;
    qty: Amount;
  },
): Promise<void> {
  if (!svc.onCopyMirrorFill) return;
  try {
    await svc.onCopyMirrorFill(notice);
  } catch (err) {
    console.warn(
      `svc-trade: copy mirror fill event failed orderId=${notice.orderId} — fill already settled`,
      err instanceof Error ? err.message : String(err),
    );
  }
}

export async function notifyAffiliatePayout(
  svc: TradeServiceInternal,
  input: {
    fillId: string;
    makerUserId: string;
    takerUserId: string;
    makerFee: Amount;
    takerFee: Amount;
    makerFeeAsset: string;
    takerFeeAsset: string;
  },
): Promise<void> {
  await fireAffiliatePayout(svc.affiliatePayout, affiliateLegsAfterFill({ ...input, houseMmUserId: HOUSE_MM_USER_UUID }));
}

async function settleBuybackFill(
  svc: PublishingService,
  market: Market,
  fill: EngineFill,
  parts: {
    qty: Amount;
    price: Amount;
    quoteAmount: Amount;
    taker: OrderRecord;
    maker: OrderRecord | null;
    makerIsHouseMm: boolean;
  },
): Promise<void> {
  const { qty, price, quoteAmount, taker, maker } = parts;
  if (parts.makerIsHouseMm || maker?.userId === HOUSE_MM_USER_UUID || (maker != null && isBuybackUser(maker.userId))) {
    throw new TradeError(
      `fill ${fill.sequence} on ${market.symbol} matches the token buyback against a house order; house against house is refused before any row or post`,
      BUYBACK_HOUSE_MAKER,
    );
  }
  if (!isBuybackUser(taker.userId) || fill.takerSide !== 'buy' || taker.side !== 'buy') {
    throw new TradeError(`fill ${fill.sequence} on ${market.symbol}: the token buyback only ever takes a buy`, BUYBACK_INVALID);
  }
  if (!maker) {
    throw new TradeError(
      `fill ${fill.sequence} references an order this service does not know (${fill.makerOrderId} / ${fill.takerOrderId})`,
      'trade.order_not_found',
    );
  }

  const placed = await svc.ratesForFill(
    maker.feeDiscountBps,
    0,
    market.kind,
    market.symbol,
    { maker: maker.createdAt, taker: maker.createdAt },
    { maker: maker.feeTier, taker: REGULAR_FEE_TIER },
  );
  const rates = { makerFeeBps: placed.makerFeeBps, takerFeeBps: 0 };
  svc.assertFillFeesPostable(fill.sequence, market.symbol, 'buy', qty, quoteAmount, rates);
  const makerFee = mulBps(quoteAmount, rates.makerFeeBps);

  const makerAttribution = attributionFromOrder(maker);
  const houseAttribution = buybackAttribution();
  const makerRow = (ifc: IfcLegDecision) => ({
    id: fillLegIdFor(market.id, fill.sequence, 'maker'),
    orderId: maker.id,
    counterOrderId: taker.id,
    marketId: market.id,
    symbol: market.symbol,
    userId: maker.userId,
    side: 'sell' as const,
    role: 'maker' as const,
    price,
    qty,
    quoteAmount,
    feeAsset: ifc.charged?.tokenAsset ?? market.quoteAsset,
    feeAmount: ifc.charged?.net ?? makerFee,
    feeBps: rates.makerFeeBps,
    feeFallback: ifc.fallback,
    rebate: null,
    sequence: fill.sequence,
    attribution: makerAttribution,
  });

  let makerWritten = false;
  const makerIfc = await settleIfcLeg(
    ifcDeps(svc, makerAttribution),
    {
      legId: fillLegIdFor(market.id, fill.sequence, 'maker'),
      marketId: market.id,
      sequence: fill.sequence,
      role: 'maker',
      order: maker,
      feeAsset: market.quoteAsset,
      fee: makerFee,
      rebateFill: false,
    },
    async (ifc, sql) => {
      await insertFillLeg({ sql }, makerRow(ifc));
      makerWritten = true;
    },
  );
  if (!makerWritten) await svc.insertFillLeg(makerRow(makerIfc));
  await svc.insertFillLeg({
    id: fillLegIdFor(market.id, fill.sequence, 'taker'),
    orderId: taker.id,
    counterOrderId: maker.id,
    marketId: market.id,
    symbol: market.symbol,
    userId: taker.userId,
    side: 'buy',
    role: 'taker',
    price,
    qty,
    quoteAmount,
    feeAsset: market.baseAsset,
    feeAmount: 0n,
    feeBps: 0,
    sequence: fill.sequence,
    attribution: houseAttribution,
  });

  for (const [order, role] of [
    [maker, 'maker'],
    [taker, 'taker'],
  ] as const) {
    await svc.refreshFilledQty(order.id);
    await svc.notePartialIfOpen(order.id, formatAmount(qty), formatAmount(price), `fill:${fill.sequence}:${role}`);
  }

  await svc.ledger.postRecipe(
    withFillCallAttribution(
      {
        recipe: 'buybackTakerFill',
        input: {
          fillId: fillIdFor(market.id, fill.sequence),
          makerId: maker.userId,
          makerOrderId: maker.id,
          takerOrderId: taker.id,
          baseAsset: market.baseAsset,
          quoteAsset: market.quoteAsset,
          qty: formatAmount(qty),
          quoteAmount: formatAmount(quoteAmount),
          makerFeeBps: makerIfc.charged ? 0 : rates.makerFeeBps,
        },
      },
      makerAttribution,
      houseAttribution,
    ),
  );
  await stampBooked(svc.sql, market.id, fill.sequence);

  const paid = makerRow(makerIfc);
  const affiliateFees = {
    fillId: fillIdFor(market.id, fill.sequence),
    makerUserId: maker.userId,
    takerUserId: taker.userId,
    makerFee: paid.feeAmount,
    takerFee: 0n,
    makerFeeAsset: paid.feeAsset,
    takerFeeAsset: market.baseAsset,
  };
  await svc.notifyAffiliateAccrue(affiliateFees);
  await svc.notifyAffiliatePayout(affiliateFees);

  await svc.notifyCopyMirrorFill({
    orderId: maker.id,
    fillId: paid.id,
    side: 'sell',
    price,
    qty,
  });

  const settledAt = new Date().toISOString();
  await svc.bus.publish(
    'fillSettled',
    {
      fillId: paid.id,
      orderId: maker.id,
      userId: maker.userId,
      marketId: market.id,
      side: 'sell',
      liquidity: 'maker',
      price: formatAmount(price),
      qty: formatAmount(qty),
      quoteAmount: formatAmount(quoteAmount),
      feeAsset: paid.feeAsset,
      feeAmount: formatAmount(paid.feeAmount),
      feeBps: rates.makerFeeBps,
      sequence: fill.sequence,
      ts: settledAt,
    },
    { idempotencyKey: `trade.fill.settled:${market.id}:${fill.sequence}:maker` },
  );
  const latest = await svc.findOrder(maker.id);
  if (latest) await svc.publishOrderUpdated(latest);
}
