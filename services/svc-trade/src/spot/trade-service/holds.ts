import { claimRow, transaction, type Queryable } from '@intafaced/db';
import { z } from 'zod';
import { formatAmount, parseAmount, sub, type Amount, classifyPostOutcome, POST_IN_FLIGHT_BOUND_SECONDS } from '@intafaced/ledger-client';
import { appendOrderEvent, parentIdFromClientOrder } from '../../orders/order-events.js';
import { FeeScheduleError, REGULAR_FEE_TIER, fundedMakerRebateBps, makerRebateBpsFor, type OwnerFeeSchedule } from '../fee-schedule.js';
import { fillPayAmounts, fillReceivablesSurviveFees, ratesForFill as feeRatesForFill } from '../fees.js';
import { ocoLegParent, settlementOrderId } from '../oco-legs.js';
import { assertMarketOpen, assertSettlementRails, assertTradable } from '../risk.js';
import { type HoldRead, type HoldUnknownAlert, type HoldUnknownSweepResult } from '../hold-outcome.js';
import { toOrder, type OrderRow } from '../rows.js';
import { holdLeft } from '../order-holds.js';
import { type EngineSubmitRequest, type EngineSubmitResult } from '../matching-client.js';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { attributionFromOrder, withCallAttribution } from '../auth-attribution.js';
import {
  BUYBACK_CONFLICT,
  BUYBACK_HOUSE_MAKER,
  BUYBACK_MATCHING_ACCOUNT_ID,
  HOUSE_BUYBACK_USER_UUID,
  buybackReleaseCall,
  holdAccountOf,
  holdIdempotencyKeyOf,
  isBuybackUser,
} from '../buyback-order.js';
import { MM_MATCHING_ACCOUNT_ID } from '../../mm/fill-account.js';
import { TradeError, type Market, type OrderRecord, type OrderStatus, type RecoveryReason } from '../types.js';
import { CLOSE_EVENT, decideSpotOrder, spotOrderMove } from '../order-status.js';
import type { TradeServiceInternal } from '../trade-service.js';
import { fillsProveNoFill } from './internal.js';
import { assertFillsPaid, isCloseWait } from './fill-booking.js';

export async function assertOwnerFeeSchedulePublished(
  svc: TradeServiceInternal,
  market: Pick<Market, 'kind' | 'symbol'>,
  at: Date = svc.now(),
  tierId: string = REGULAR_FEE_TIER,
): Promise<void> {
  const schedule = await svc.feeScheduleAt(at);
  if (schedule.published !== true) {
    throw new TradeError('published fee schedule is unavailable', 'trade.fee_schedule_blank');
  }
  if (market.kind !== 'spot') return;
  try {
    svc.ratesForSchedule(schedule, 0, 0, 'spot', market.symbol, tierId);
  } catch (err) {
    if (err instanceof TradeError) throw new TradeError('published fee schedule has no rate for this market', err.code);
    throw err;
  }
}

export async function ratesForFill(
  svc: TradeServiceInternal,
  makerDiscountBps: number,
  takerDiscountBps: number,
  kind: 'spot' | 'futures' | 'options',
  symbol: string | undefined,
  placedAt: { readonly maker: Date; readonly taker: Date },
  tiers: { readonly maker: string; readonly taker: string } = { maker: REGULAR_FEE_TIER, taker: REGULAR_FEE_TIER },
): Promise<{ makerFeeBps: number; takerFeeBps: number; makerRebateBps: number }> {
  const makerSchedule = await svc.feeScheduleAt(placedAt.maker);
  const takerSchedule = placedAt.maker.getTime() === placedAt.taker.getTime() ? makerSchedule : await svc.feeScheduleAt(placedAt.taker);
  const makerFeeBps = svc.ratesForSchedule(makerSchedule, makerDiscountBps, takerDiscountBps, kind, symbol, tiers.maker).makerFeeBps;
  const takerFeeBps = svc.ratesForSchedule(takerSchedule, makerDiscountBps, takerDiscountBps, kind, symbol, tiers.taker).takerFeeBps;
  const makerRebateBps =
    kind === 'spot' && symbol !== undefined
      ? fundedMakerRebateBps(makerRebateBpsFor(makerSchedule, { symbol, tierId: tiers.maker }), makerFeeBps, takerFeeBps)
      : 0;
  return { makerFeeBps, takerFeeBps, makerRebateBps };
}

export function ratesForSchedule(
  svc: TradeServiceInternal,
  schedule: OwnerFeeSchedule,
  makerDiscountBps: number,
  takerDiscountBps: number,
  kind: 'spot' | 'futures' | 'options',
  symbol?: string,
  tierId: string = REGULAR_FEE_TIER,
) {
  if (kind === 'options') {
    throw new TradeError('options fee schedule is unpublished', 'trade.fee_product_unpublished');
  }
  try {
    return feeRatesForFill(
      schedule,
      makerDiscountBps,
      takerDiscountBps,
      kind === 'futures' ? 'perpetual' : 'spot',
      symbol === undefined ? undefined : { symbol, tierId },
    );
  } catch (err) {
    if (err instanceof FeeScheduleError) {
      const code =
        err.code === 'trade.fee_product_unpublished' ||
        err.code === 'trade.rebate_recipe_unavailable' ||
        err.code === 'trade.min_fee_recipe_unavailable'
          ? err.code
          : 'trade.fee_schedule_blank';
      throw new TradeError(err.message, code);
    }
    throw err;
  }
}

export function assertFillFeesPostable(
  svc: TradeServiceInternal,
  sequence: number,
  symbol: string,
  takerSide: 'buy' | 'sell',
  qty: Amount,
  quoteAmount: Amount,
  rates: { makerFeeBps: number; takerFeeBps: number },
): void {
  const pays = fillPayAmounts({ takerSide, qty, quoteAmount });
  if (
    fillReceivablesSurviveFees({
      ...pays,
      makerFeeBps: rates.makerFeeBps,
      takerFeeBps: rates.takerFeeBps,
    })
  ) {
    return;
  }
  throw new TradeError(
    `fill ${sequence} on ${symbol} would leave a side with nothing after fees ` +
      `(maker ${rates.makerFeeBps} bps / taker ${rates.takerFeeBps} bps) — refuse before recording the fill`,
    'trade.fee_exceeds_fill',
  );
}

export async function fillEvidence(svc: TradeServiceInternal, orderId: string): Promise<{ count: number; qty: Amount }> {
  const rows = await svc.sql<Array<{ count: string; qty: string }>>`
    SELECT COUNT(*)::text AS count, COALESCE(SUM(qty), 0)::text AS qty
      FROM trade.fills
     WHERE order_id = ${orderId}
  `;
  const countRaw = rows[0]?.count ?? '0';
  if (!/^[0-9]+$/.test(countRaw)) {
    throw new TradeError(`trade.fills count for ${orderId} is not an integer`, 'trade.reconcile_unknown_engine_miss');
  }
  return { count: Number(countRaw), qty: parseAmount(rows[0]?.qty ?? '0') };
}

export async function remainingHold(svc: TradeServiceInternal, sql: Queryable, order: OrderRecord): Promise<Amount> {
  const rows = await sql<Array<{ consumed: string }>>`
    SELECT COALESCE(SUM(CASE WHEN ${order.side === 'buy'} THEN quote_amount ELSE qty END), 0) AS consumed
      FROM trade.fills WHERE order_id = ${order.id}
  `;
  const consumed = parseAmount(rows[0]?.consumed ?? '0');
  const remaining = holdLeft(order, consumed);

  if (remaining < 0n) {
    throw new TradeError(
      `order ${order.id} consumed ${formatAmount(consumed)} against a ${formatAmount(order.holdAmount)} hold`,
      'trade.hold_uncovered',
    );
  }

  return remaining;
}

export type CancelEvidence =
  | { readonly engineLeftQty: Amount }
  | { readonly engineMissSighted: { readonly floorSeconds: number } }
  | { readonly noEngineFill: 'never_on_engine' | 'paper_market' | 'no_hold' | 'oco_legs_settled' };

interface FinalizeOrderParams {
  readonly svc: TradeServiceInternal;
  readonly orderId: string;
  readonly event: (typeof CLOSE_EVENT)[keyof typeof CLOSE_EVENT] | 'booked_hold_refused';
  readonly reason?: string | null;
  readonly evidence?: CancelEvidence;
}

export async function finalize(
  svc: TradeServiceInternal,
  orderId: string,
  status: Extract<OrderStatus, 'filled' | 'rejected'>,
  reason?: string | null,
): Promise<void>;
export async function finalize(
  svc: TradeServiceInternal,
  orderId: string,
  status: Extract<OrderStatus, 'cancelled' | 'expired'>,
  reason: string | null | undefined,
  evidence: CancelEvidence,
): Promise<void>;
export async function finalize(
  svc: TradeServiceInternal,
  orderId: string,
  status: Extract<OrderStatus, 'cancelled' | 'filled' | 'expired' | 'rejected'>,
  reason?: string | null,
  evidence?: CancelEvidence,
): Promise<void> {
  await finalizeOrder({ svc, orderId, event: CLOSE_EVENT[status], reason, evidence });
}

async function finalizeOrder(params: FinalizeOrderParams): Promise<boolean> {
  const { svc, orderId, event, reason, evidence } = params;
  if ((event === 'cancel' || event === 'expire') && evidence === undefined) {
    const closing = event === 'expire' ? 'expired' : 'cancelled';
    throw new TradeError(`order ${orderId}: a ${closing} close names no engine evidence`, 'trade.cancel_ahead_of_fill');
  }
  if (ocoLegParent(orderId) !== null) {
    const parent = await svc.findOrder(settlementOrderId(orderId));
    if (parent) {
      await svc.finalizeOcoWhenNoLegLive(parent.marketId, orderId, reason, event === 'expire' ? 'expired' : 'cancelled');
    }
    return false;
  }
  const outcome = await transaction(
    svc.sql,
    (tx): Promise<{ order: OrderRecord; status: OrderStatus } | null> =>
      claimRow(tx, {
        lock: (lockedTx) => lockedTx<OrderRow[]>`SELECT * FROM trade.orders WHERE id = ${orderId} FOR UPDATE`,
        decide: async (rows, lockedTx) => {
          const row = rows[0];
          if (!row) return null;

          const order = toOrder(row);
          const decided = decideSpotOrder(order.status, event);
          if (decided === null) return null;

          if (evidence && 'engineLeftQty' in evidence) {
            const engineFilled = sub(order.qty, evidence.engineLeftQty);
            if (engineFilled > 0n) {
              const [written] = await lockedTx<Array<{ qty: string }>>`
                SELECT COALESCE(SUM(qty), 0)::text AS qty FROM trade.fills WHERE order_id = ${orderId}
              `;
              const recorded = parseAmount(written?.qty ?? '0');
              if (recorded < engineFilled) {
                throw new TradeError(
                  `order ${orderId}: the engine filled ${formatAmount(engineFilled)} but ${formatAmount(recorded)} is settled; the cancel waits for the fill`,
                  'trade.cancel_ahead_of_fill',
                  { engineFilled: formatAmount(engineFilled), settled: formatAmount(recorded) },
                );
              }
            }
          }

          if (evidence && 'engineMissSighted' in evidence) {
            const floor = evidence.engineMissSighted.floorSeconds;
            if (!Number.isInteger(floor) || floor <= 0) {
              throw new TradeError(
                `order ${orderId}: an engine miss is released only after the owner's floor, and none is set`,
                'trade.engine_miss_unproven',
              );
            }
            const [proof] = await lockedTx<
              Array<{ count: string; qty: string; first_seen_at: Date | null; due: boolean | null; stale: boolean | null }>
            >`
              SELECT (SELECT COUNT(*)::text FROM trade.fills WHERE order_id = ${orderId}) AS count,
                     (SELECT COALESCE(SUM(qty), 0)::text FROM trade.fills WHERE order_id = ${orderId}) AS qty,
                     s.first_seen_at,
                     (s.first_seen_at <= now() - make_interval(secs => ${floor})) AS due,
                     (s.first_seen_at < o.updated_at) AS stale
                FROM trade.orders o
                LEFT JOIN trade.operator_sweep_sightings s ON s.order_id = o.id
               WHERE o.id = ${orderId}
                 FOR UPDATE OF o
            `;
            const fills = { count: Number(proof?.count ?? '0'), qty: parseAmount(proof?.qty ?? '0') };
            if (!fillsProveNoFill(order.filledQty, fills)) {
              throw new TradeError(
                `order ${orderId}: the engine no longer lists it but trade.fills show ${formatAmount(fills.qty)}; the hold stays`,
                'trade.engine_miss_unproven',
              );
            }
            if (proof?.stale === true) {
              throw new TradeError(
                `order ${orderId}: its engine miss was seen at ${proof.first_seen_at?.toISOString()}, before the order last changed; the engine may have listed it since`,
                'trade.engine_miss_unproven',
              );
            }
            if (proof?.due !== true) {
              throw new TradeError(
                proof?.first_seen_at
                  ? `order ${orderId}: its engine miss was first seen at ${proof.first_seen_at.toISOString()}, less than ${floor}s ago; a full fill may still be settling`
                  : `order ${orderId}: its engine miss has not been sighted before; a full fill may still be settling`,
                'trade.engine_miss_unproven',
              );
            }
          }

          await assertFillsPaid(svc, lockedTx, orderId);

          const remaining = await svc.remainingHold(lockedTx, order);
          const buyback = isBuybackUser(order.userId);
          const terminalKey = buyback
            ? postRecipeRequest(buybackReleaseCall(order, 1n)).request.idempotencyKey
            : `order.release:${orderId}:0`;
          const booked = await svc.ledger.getTxByKey(terminalKey);
          let releasable: Amount;
          if (booked) {
            const credit = booked.entries.find((entry) => entry.direction === 'credit');
            releasable = credit ? credit.amount : 0n;
          } else {
            const bookHold = (await svc.ledger.balance(holdAccountOf(order))).amount;
            releasable = bookHold < remaining ? bookHold : remaining;
          }
          if (releasable > 0n) {
            const release: PostRecipeCall = buyback
              ? buybackReleaseCall(order, releasable)
              : {
                  recipe: 'orderHoldRelease',
                  input: { orderId, userId: order.userId, assetId: order.holdAsset, amount: formatAmount(releasable), sequence: 0 },
                };
            await svc.ledger.postRecipe(withCallAttribution(release, attributionFromOrder(order)));
          }

          const finalStatus: OrderStatus =
            order.filledQty > 0n && order.filledQty >= order.qty ? spotOrderMove('close_fully_filled', [order.status]) : decided;
          const reasonCode = reason && reason.length > 0 ? reason : null;
          await lockedTx`
            UPDATE trade.orders
               SET status = ${finalStatus},
                   reject_code = COALESCE(${reasonCode}, reject_code),
                   updated_at = now()
             WHERE id = ${orderId}
          `;
          const kind =
            finalStatus === 'cancelled' ? 'cancel' : finalStatus === 'filled' ? 'fill' : finalStatus === 'expired' ? 'expire' : 'reject';
          await appendOrderEvent(lockedTx, {
            orderId,
            parentId: parentIdFromClientOrder(order.clientOrderId),
            kind,
            quantity: formatAmount(order.qty),
            price: order.price === null ? null : formatAmount(order.price),
            code: kind === 'reject' ? (reasonCode ?? 'reject') : kind,
          });

          return { order, status: finalStatus };
        },
      }),
    { isolation: 'read committed', maxAttempts: 5 },
  );

  if (outcome) {
    const latest = (await svc.findOrder(orderId)) ?? { ...outcome.order, status: outcome.status };
    await svc.publishOrderUpdated({ ...latest, status: outcome.status });
    if (outcome.order.filledQty > 0n && !isBuybackUser(outcome.order.userId)) await svc.publishXp(outcome.order, outcome.status);
    return true;
  }
  return false;
}

const DbClockRow = z.object({ at: z.string() });
const WaitRow = z.object({ wait: z.string() });

export async function dbNowText(sql: Queryable): Promise<string | null> {
  const rows = DbClockRow.array().parse(await sql`SELECT now()::text AS at`);
  return rows[0]?.at ?? null;
}

export async function holdUnknownWaitSeconds(svc: TradeServiceInternal, orderId: string, asOf?: string): Promise<number> {
  const rows = WaitRow.array().parse(
    asOf
      ? await svc.sql`
          SELECT GREATEST(
            0,
            CEIL(${POST_IN_FLIGHT_BOUND_SECONDS}::numeric - EXTRACT(EPOCH FROM (${asOf}::timestamptz - updated_at)))
          )::text AS wait
            FROM trade.orders WHERE id = ${orderId} AND status = 'hold_unknown'
        `
      : await svc.sql`
          SELECT GREATEST(0, CEIL(${POST_IN_FLIGHT_BOUND_SECONDS}::numeric - EXTRACT(EPOCH FROM (now() - updated_at))))::text AS wait
            FROM trade.orders WHERE id = ${orderId} AND status = 'hold_unknown'
        `,
  );
  return Number(rows[0]?.wait ?? 0);
}

export async function deleteAbsentHoldUnknownPastBound(svc: TradeServiceInternal, orderId: string, readStartedAt: string): Promise<number> {
  const deleted = await svc.sql<Array<{ id: string }>>`
    DELETE FROM trade.orders
     WHERE id = ${orderId}
       AND status = 'hold_unknown'
       AND updated_at <= ${readStartedAt}::timestamptz - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})
    RETURNING id
  `;
  return deleted.length;
}

export async function cancelAbsentHoldUnknownPastBound(svc: TradeServiceInternal, orderId: string, readStartedAt: string): Promise<number> {
  const cancelled = await svc.sql<Array<{ id: string }>>`
    UPDATE trade.orders SET status = ${spotOrderMove('hold_absent_past_bound', ['hold_unknown'])}, updated_at = now()
     WHERE id = ${orderId}
       AND status = 'hold_unknown'
       AND updated_at <= ${readStartedAt}::timestamptz - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})
    RETURNING id
  `;
  return cancelled.length;
}

export async function takerOlderThanCap(svc: TradeServiceInternal, orderId: string): Promise<boolean> {
  const rows = await svc.sql<Array<{ age_ms: string }>>`
    SELECT (EXTRACT(EPOCH FROM (now() - created_at)) * 1000)::text AS age_ms
      FROM trade.orders WHERE id = ${orderId}
  `;
  return Number(rows[0]?.age_ms ?? '0') > svc.holdUnknownTakerMaxAgeMs;
}

export async function holdUnknownSubmitRefusal(svc: TradeServiceInternal, order: OrderRecord, market: Market): Promise<string | null> {
  if (market.kind === 'spot' && !svc.spotEnabled) return 'spot trading is disabled';
  try {
    await svc.assertLifecycleAction(market, order.tif === 'PO' ? 'PLACE_POST_ONLY' : 'PLACE', order.type);
  } catch (err) {
    return err instanceof Error ? err.message : 'lifecycle gate refused';
  }
  if (market.status !== 'active') return `market status is ${market.status}`;
  if (svc.orderIsTaker(order) && (await svc.takerOlderThanCap(order.id))) {
    return `taker order is older than ${svc.holdUnknownTakerMaxAgeMs}ms`;
  }
  try {
    assertTradable(market, {
      futuresEnabled: svc.futuresEnabled,
      optionsSettlementLawStamped: svc.optionsSettlementAssetLaw.trim().length > 0,
      now: svc.now(),
    });
  } catch (err) {
    return err instanceof Error ? err.message : 'market is not tradable';
  }
  try {
    assertSettlementRails(market);
  } catch (err) {
    return err instanceof Error ? err.message : 'settlement rails refused';
  }
  try {
    assertMarketOpen(market, svc.now());
  } catch (err) {
    return err instanceof Error ? err.message : 'market is closed';
  }
  if (isBuybackUser(order.userId)) {
    const limitPrice = order.price;
    if (limitPrice === null) return 'buyback order has no limit price';
    try {
      await svc.refuseRestartedEngineSequence(market);
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
    try {
      const live = await svc.matching.listOrders(market.id);
      const houseAsk = live.orders.find(
        (o) => o.accountId === MM_MATCHING_ACCOUNT_ID && o.side === 'sell' && parseAmount(o.price) <= limitPrice,
      );
      if (houseAsk) {
        return `buyback would cross house market-maker ask ${houseAsk.orderId} at ${houseAsk.price}`;
      }
    } catch (err) {
      return `book could not be read for house asks: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  return null;
}

export async function rejectBookedHoldUnknown(svc: TradeServiceInternal, order: OrderRecord, detail: string): Promise<OrderRecord> {
  const transitioned = await finalizeOrder({
    svc,
    orderId: order.id,
    event: 'booked_hold_refused',
  });
  if (transitioned) {
    svc.noteHoldUnknown({ orderId: order.id, resolution: 'booked', detail });
  }
  const settled = await svc.findOrder(order.id);
  if (!settled) throw new TradeError(`order ${order.id} vanished during hold resolution`, 'trade.order_not_found');
  return settled;
}

function storedEngineRequestFor(order: OrderRecord): EngineSubmitRequest | null {
  const stored = order.engineRequest;
  if (!stored) return null;
  const expectedAccount = isBuybackUser(order.userId) ? BUYBACK_MATCHING_ACCOUNT_ID : order.userId;
  if (
    stored.orderId !== order.id ||
    stored.accountId !== expectedAccount ||
    stored.side !== order.side ||
    stored.qty !== formatAmount(order.qty)
  ) {
    return null;
  }
  return stored;
}

export async function submitBookedHoldUnknown(svc: TradeServiceInternal, order: OrderRecord): Promise<OrderRecord> {
  if (!order.lifecycleProof) {
    svc.noteHoldUnknown({
      orderId: order.id,
      resolution: 'still_unknown',
      detail: 'hold is booked but the stored lifecycle proof is missing; not submitting',
    });
    throw new TradeError(`order ${order.id} hold is booked but cannot be submitted`, 'trade.hold_unknown');
  }
  const market = await svc.marketById(order.marketId);
  if (!market) throw new TradeError(`market ${order.marketId} not found`, 'trade.market_not_found');
  const refusal = await svc.holdUnknownSubmitRefusal(order, market);
  if (refusal) return svc.rejectBookedHoldUnknown(order, `booked hold was not submitted: ${refusal}`);
  const stored = storedEngineRequestFor(order);
  if (!stored) {
    return svc.rejectBookedHoldUnknown(
      order,
      'booked hold was not submitted: stored engine request is missing or does not match the order',
    );
  }
  const buyback = isBuybackUser(order.userId);
  if (buyback) {
    const heldNow = (await svc.ledger.balance(holdAccountOf(order))).amount;
    if (heldNow !== order.holdAmount) {
      const marked = await svc.sql`
        UPDATE trade.orders
           SET status = ${spotOrderMove('hold_mismatch', ['hold_unknown'])},
               recovery_reason = 'RECONCILIATION_REQUIRED',
               reconciliation_key = ${`trade.order.reconcile:${order.id}:RECONCILIATION_REQUIRED`},
               updated_at = now()
         WHERE id = ${order.id}
           AND status = 'hold_unknown'
        RETURNING id
      `;
      if (marked.length === 0) {
        const current = await svc.findOrder(order.id);
        if (current && current.status !== 'hold_unknown') return current;
      }
      throw new TradeError(
        `buyback order ${order.id} holds ${formatAmount(heldNow)} ${order.holdAsset}, not the ${formatAmount(order.holdAmount)} its row names`,
        BUYBACK_CONFLICT,
      );
    }
  }
  const request: EngineSubmitRequest = {
    ...stored,
    lifecycleProof: order.lifecycleProof,
  };
  try {
    return await svc.openAndSubmit(market, order.id, request);
  } catch (err) {
    if (buyback && err instanceof TradeError && err.code === BUYBACK_HOUSE_MAKER) {
      await svc.markRecoveryRequired(order.id, 'RECONCILIATION_REQUIRED');
    }
    throw err;
  }
}

export async function repostAbsentHold(svc: TradeServiceInternal, order: OrderRecord): Promise<OrderRecord> {
  const market = await svc.marketById(order.marketId);
  if (!market) throw new TradeError(`market ${order.marketId} not found`, 'trade.market_not_found');
  const refusal = await svc.holdUnknownSubmitRefusal(order, market);
  const stored = storedEngineRequestFor(order);
  if (refusal || !order.lifecycleProof || !stored) {
    const why =
      refusal ??
      (!order.lifecycleProof
        ? 'the stored lifecycle proof is missing'
        : 'the stored engine request is missing or does not match the order');
    svc.noteHoldUnknown({
      orderId: order.id,
      resolution: 'still_unknown',
      detail: `same-key retry refused to re-post order.hold: ${why}`,
    });
    throw new TradeError(`order ${order.id} hold outcome is unknown; ${why}`, 'trade.hold_unknown');
  }
  const touched = await svc.sql<Array<{ id: string }>>`
    UPDATE trade.orders SET updated_at = now()
     WHERE id = ${order.id} AND status = 'hold_unknown'
     RETURNING id
  `;
  if (touched.length === 0) {
    const current = await svc.findOrder(order.id);
    if (current) return current;
    throw new TradeError(`order ${order.id} vanished during hold resolution`, 'trade.order_not_found');
  }
  try {
    await svc.ledger.postRecipe(
      withCallAttribution(
        {
          recipe: 'orderHold',
          input: { orderId: order.id, userId: order.userId, assetId: order.holdAsset, amount: formatAmount(order.holdAmount) },
        },
        attributionFromOrder(order),
      ),
    );
  } catch (err) {
    const outcome = classifyPostOutcome(err);
    const wait = await svc.holdUnknownWaitSeconds(order.id);
    svc.noteHoldUnknown({
      orderId: order.id,
      resolution: 'still_unknown',
      detail:
        outcome === 'unknown'
          ? `same-key retry re-post of order.hold did not answer; row kept; wait ${wait}s`
          : `same-key retry re-post of order.hold failed (${outcome} on its last attempt), which proves nothing for an earlier post; row kept; wait ${wait}s`,
    });
    throw new TradeError(
      `order ${order.id} hold outcome is unknown; wait ${wait} seconds before treating an absent hold as dead`,
      'trade.hold_unknown',
    );
  }
  return svc.submitBookedHoldUnknown(order);
}

export function noteHoldUnknown(svc: TradeServiceInternal, alert: HoldUnknownAlert): void {
  try {
    svc.onHoldUnknownAlert?.(alert);
  } catch {
  }
}

export async function readHoldByKey(svc: TradeServiceInternal, order: { readonly id: string; readonly userId: string }): Promise<HoldRead> {
  try {
    const readStartedAt = await dbNowText(svc.sql);
    if (!readStartedAt) return { status: 'unknown' };
    const tx = await svc.ledger.getTxByKey(holdIdempotencyKeyOf(order));
    return tx ? { status: 'present' } : { status: 'absent', readStartedAt };
  } catch {
    return { status: 'unknown' };
  }
}

export async function openAndSubmit(
  svc: TradeServiceInternal,
  market: Market,
  orderId: string,
  request: EngineSubmitRequest,
): Promise<OrderRecord> {
  const opened = await svc.sql<Array<{ id: string }>>`
    UPDATE trade.orders SET status = ${spotOrderMove('hold_booked', ['pending', 'hold_unknown'])}, updated_at = now()
     WHERE id = ${orderId} AND status IN ('pending', 'hold_unknown')
     RETURNING id
  `;
  if (opened.length === 0) {
    const current = await svc.findOrder(orderId);
    if (current && current.status !== 'pending' && current.status !== 'hold_unknown') return current;
    throw new TradeError(`order ${orderId} vanished during hold resolution`, 'trade.order_not_found');
  }

  let result: EngineSubmitResult;
  try {
    result = await svc.matching.submit(market.id, request);
  } catch (err) {
    await svc.markRecoveryRequired(orderId, 'SUBMIT_UNKNOWN');
    throw err;
  }

  await svc.applySubmitResult(market, orderId, result);
  const settled = await svc.findOrder(orderId);
  if (!settled) throw new TradeError(`order ${orderId} vanished during settlement`, 'trade.order_not_found');
  return settled;
}

export async function resumeHoldUnknown(svc: TradeServiceInternal, order: OrderRecord, source: 'retry' | 'sweep'): Promise<OrderRecord> {
  const read = await svc.readHoldByKey(order);
  if (read.status === 'unknown') {
    svc.noteHoldUnknown({
      orderId: order.id,
      resolution: 'still_unknown',
      detail: 'retry read of order.hold did not answer; row kept',
    });
    throw new TradeError(`order ${order.id} hold outcome is still unknown`, 'trade.hold_unknown');
  }
  if (read.status === 'absent') {
    const wait = await svc.holdUnknownWaitSeconds(order.id, read.readStartedAt);
    if (wait > 0) {
      if (source === 'retry') return svc.repostAbsentHold(order);
      svc.noteHoldUnknown({
        orderId: order.id,
        resolution: 'still_unknown',
        detail: `order.hold read absent with ${wait}s of in-flight wait left; row kept`,
      });
      throw new TradeError(
        `order ${order.id} hold outcome is unknown; wait ${wait} seconds before treating an absent hold as dead`,
        'trade.hold_unknown',
      );
    }
    const deleted = await svc.deleteAbsentHoldUnknownPastBound(order.id, read.readStartedAt);
    if (deleted === 0) {
      const current = await svc.findOrder(order.id);
      if (current?.status === 'hold_unknown') {
        const wait = await svc.holdUnknownWaitSeconds(order.id);
        svc.noteHoldUnknown({
          orderId: order.id,
          resolution: 'still_unknown',
          detail: `absent delete matched no row; ${wait}s of in-flight wait left`,
        });
        throw new TradeError(
          `order ${order.id} hold outcome is unknown; wait ${wait} seconds before treating an absent hold as dead`,
          'trade.hold_unknown',
        );
      }
      if (current) return current;
    }
    throw new TradeError(`order ${order.id} hold was not booked`, 'trade.hold_not_booked');
  }
  return svc.submitBookedHoldUnknown(order);
}

export async function sweepHoldUnknown(svc: TradeServiceInternal, limit: number): Promise<HoldUnknownSweepResult> {
  const capped = Math.min(Math.max(Math.floor(limit), 1), 100);
  await svc.sql`
    UPDATE trade.orders
       SET status = ${spotOrderMove('hold_reply_lost', ['pending'])}
     WHERE id IN (
       SELECT id FROM trade.orders
        WHERE user_id = ${HOUSE_BUYBACK_USER_UUID}
          AND status = 'pending'
          AND updated_at <= now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})
        ORDER BY created_at ASC
        LIMIT ${capped}
     )
       AND status = 'pending'
       AND updated_at <= now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})
  `;
  const rows = await svc.sql<Array<{ id: string }>>`
    SELECT id FROM trade.orders
     WHERE status = 'hold_unknown'
     ORDER BY created_at ASC
     LIMIT ${capped}
  `;
  const booked: string[] = [];
  const absent: string[] = [];
  const stillUnknown: string[] = [];
  const alerts: HoldUnknownAlert[] = [];
  const alert = (item: HoldUnknownAlert) => {
    alerts.push(item);
    svc.noteHoldUnknown(item);
  };

  for (const row of rows) {
    const order = await svc.findOrder(row.id);
    if (!order || order.status !== 'hold_unknown') continue;
    const read = await svc.readHoldByKey(order);
    if (read.status === 'unknown') {
      stillUnknown.push(order.id);
      alert({
        orderId: order.id,
        resolution: 'still_unknown',
        detail: 'sweep could not read order.hold; row kept',
      });
      continue;
    }
    if (read.status === 'absent') {
      const wait = await svc.holdUnknownWaitSeconds(order.id, read.readStartedAt);
      if (wait > 0) {
        stillUnknown.push(order.id);
        alert({
          orderId: order.id,
          resolution: 'still_unknown',
          detail: `sweep read order.hold as absent with ${wait}s of in-flight wait left; row kept`,
        });
        continue;
      }
      const deleted = await svc.deleteAbsentHoldUnknownPastBound(order.id, read.readStartedAt);
      if (deleted > 0) {
        absent.push(order.id);
        alert({
          orderId: order.id,
          resolution: 'absent',
          detail: 'sweep read order.hold as absent past the in-flight bound; unfunded intent deleted, no release posted',
        });
      } else {
        const current = await svc.findOrder(order.id);
        if (current?.status === 'hold_unknown') {
          stillUnknown.push(order.id);
          alert({
            orderId: order.id,
            resolution: 'still_unknown',
            detail: 'sweep delete matched no row; a re-post touched the row inside the in-flight bound',
          });
        }
      }
      continue;
    }
    try {
      const settled = await svc.resumeHoldUnknown(order, 'sweep');
      booked.push(order.id);
      alert({
        orderId: order.id,
        resolution: 'booked',
        detail:
          settled.status === 'rejected'
            ? `sweep found the hold and refused to submit; status=${settled.status}`
            : 'sweep found the hold and submitted the order',
      });
    } catch (err) {
      const current = await svc.findOrder(order.id);
      if (!current) {
        absent.push(order.id);
        alert({
          orderId: order.id,
          resolution: 'absent',
          detail: 'sweep removed the unfunded intent while resolving the hold',
        });
        continue;
      }
      if (current.status !== 'hold_unknown') {
        booked.push(order.id);
        alert({
          orderId: order.id,
          resolution: 'booked',
          detail: `sweep found the hold; submit ended status=${current.status}`,
        });
      } else {
        stillUnknown.push(order.id);
        alert({
          orderId: order.id,
          resolution: 'still_unknown',
          detail: err instanceof Error ? err.message : 'sweep could not open the booked hold',
        });
      }
    }
  }

  return { examined: rows.length, booked, absent, stillUnknown, alerts };
}

export async function markRecoveryRequired(svc: TradeServiceInternal, orderId: string, reason: RecoveryReason): Promise<void> {
  const reconciliationKey = `trade.order.reconcile:${orderId}:${reason}`;
  await svc.sql`
    UPDATE trade.orders
       SET status = ${spotOrderMove('recovery_needed', ['pending', 'open', 'recovery_required'])},
           recovery_reason = ${reason},
           reconciliation_key = ${reconciliationKey},
           updated_at = now()
     WHERE id = ${orderId}
       AND status IN ('pending', 'open', 'recovery_required')
  `;
}

export async function finalizeIfComplete(svc: TradeServiceInternal, orderId: string): Promise<void> {
  const order = await svc.findOrder(orderId);
  if (!order) return;
  if (order.status !== 'open' && order.status !== 'pending' && order.status !== 'recovery_required') return;
  if (order.filledQty < order.qty) return;
  try {
    await svc.finalize(orderId, 'filled');
  } catch (err) {
    if (!isCloseWait(err)) throw err;
  }
}
