import { TradingControlError, canonicalPayload, type TradingOperationKind } from '../../controls/trading-controls.js';
import { businessPayload } from '../../controls/business-payload.js';
import { requireScope, type Principal } from '@intafaced/auth';
import { formatAmount, parseAmount, type Amount, provesPostNotCommitted } from '@intafaced/ledger-client';
import { withMoneySpan } from '../../tracing.js';
import { orderIdFor } from '../ids.js';
import { REGULAR_FEE_TIER } from '../fee-schedule.js';
import { isPlacedForThem } from '../fee-tier-store.js';
import { ifcFeeAtPlacement, sameFeeCurrency, type IfcPlacement } from '../fee-ifc.js';
import {
  assertMarketOpen,
  assertOutsideOpeningWindow,
  assertZoneOrder,
  assertNotional,
  assertPrice,
  assertQty,
  assertSettlementRails,
  assertTradable,
  holdFor,
  protectionPriceFor,
  sellProtectionPriceFor,
  requireSupportedType,
} from '../risk.js';
import { slippageToleranceFor } from '../slippage-tolerance.js';
import { assertMarketOpenOrders, assertOperatorRiskOnPlace, currentRisk } from '../../admin/risk.js';
import { refusedBeforeEngine } from '../../ledger-public-code.js';
import { BUYBACK_INVALID, isBuybackUser } from '../buyback-order.js';
import { assertSubAccountOwned } from '../sub-account-ownership.js';
import { assertEmailProved } from '../email-proof.js';
import { type EngineSubmitRequest } from '../matching-client.js';
import { judgeEngineSequence, probeEngineSequence } from '../sequence-guard.js';
import { attributionFromPrincipal, withCallAttribution, type AuthAttribution } from '../auth-attribution.js';
import { type LifecycleAdmissionProof } from '../../lifecycle-proof.js';
import { TradeError, type Market, type OrderRecord, type OrderType, type TimeInForce } from '../types.js';
import { spotOrderMove, startSpotOrder } from '../order-status.js';
import { transaction, type Queryable } from '@intafaced/db';
import type { PlaceOrderInput, TradeServiceInternal } from '../trade-service.js';
import { assertSamePlaceCommand } from './internal.js';
import { openOrderDoor, riskPass, type RiskChecks } from '../../futures/overload.js';

export async function placeOrder(svc: TradeServiceInternal, principal: Principal, input: PlaceOrderInput): Promise<OrderRecord> {
  return withMoneySpan(
    'trade.placeOrder',
    {
      operation: 'place_order',
      userId: principal.userId,
      symbol: input.symbol,
      side: input.side,
      qty: formatAmount(input.qty),
    },
    async (span) => {
      const order = await svc.placeOrderInner(principal, input);
      span.setAttribute('intafaced.order_id', order.id);
      span.setAttribute('intafaced.order_status', order.status);
      if (order.status !== 'recovery_required' && order.status !== 'hold_unknown') await svc.publishOrderUpdated(order);
      return order;
    },
  );
}

export async function placeOrderInner(
  svc: TradeServiceInternal,
  principal: Principal,
  input: PlaceOrderInput,
  kind: TradingOperationKind,
  parentBusinessId?: string,
): Promise<OrderRecord> {
  requireScope(principal, 'trade:write');
  const attribution = attributionFromPrincipal(principal);
  const userId = principal.userId;
  if (isBuybackUser(userId)) {
    throw new TradeError('the token buyback places only through its service door', BUYBACK_INVALID);
  }

  const door = openOrderDoor(input);

  if (!svc.spotEnabled && !svc.futuresEnabled) {
    throw new TradeError('spot trading is disabled by the operator kill-switch', 'trade.spot_disabled');
  }

  const seeded = input.seeded === true;
  if (seeded && !svc.seedPlaceEnabled) {
    throw new TradeError('seed/mm place is disabled by the operator kill-switch', 'trade.seed_disabled');
  }

  const market = await svc.requireMarket(input);

  if (input.clientOrderId == null || input.clientOrderId.length < 1 || input.clientOrderId.length > 64) {
    throw new TradeError('clientOrderId is required (1–64 chars) so a retry cannot open a second hold', 'trade.client_order_id_required');
  }
  const orderType: OrderType = requireSupportedType(input.type);
  let tif: TimeInForce = input.seeded === true ? 'PO' : (input.tif ?? 'GTC');
  if (tif === 'MOC') {
    throw new TradeError('maker-or-cancel is not yet accepted by the trade service', 'trade.invalid_tif');
  }
  const expectedSeeded = market.paper ? false : seeded;
  const orderId = orderIdFor(userId, market.id, input.clientOrderId);
  const existing = await svc.findOrder(orderId);
  if (existing) {
    assertSamePlaceCommand(existing, input, orderType, tif, expectedSeeded);
    assertSameFeeCurrency(existing, input, market);
    if (existing.status === 'hold_unknown') return svc.resumeHoldUnknown(existing, 'retry');
    return existing;
  }
  const businessId = `order:${orderId}`;
  const request = businessPayload({ ...input, symbol: market.symbol, marketId: market.id, type: orderType, tif });
  const original = await svc.accountAdmission?.original(userId, businessId);
  if (original) {
    const evidence = original.payload as Record<string, unknown>;
    if (canonicalPayload(evidence.request) !== canonicalPayload(request)) throw new TradingControlError('operation.conflict');
    await svc.admitAccountOperation(
      principal,
      riskPass(kind, 'replays_stored_admission'),
      businessId,
      evidence,
      parentBusinessId,
      input.subAccountId,
    );
    return svc.executeAdmittedOrder(evidence);
  }

  const lifecycleProof = await svc.assertLifecycleAction(
    market,
    tif === 'PO' ? 'PLACE_POST_ONLY' : 'PLACE',
    input.positionClose === true ? undefined : orderType,
  );

  if (market.kind === 'spot' && !svc.spotEnabled) {
    throw new TradeError('spot trading is disabled by the operator kill-switch', 'trade.spot_disabled');
  }
  if (seeded && orderType !== 'limit') {
    throw new TradeError('seed/mm orders must be limit post-only (liquidity provision only)', 'trade.seed_must_make');
  }
  if (tif === 'PO' && orderType !== 'limit') {
    throw new TradeError('post-only requires a limit price', 'trade.invalid_price');
  }
  assertTradable(market, {
    futuresEnabled: svc.futuresEnabled,
    optionsSettlementLawStamped: svc.optionsSettlementAssetLaw.trim().length > 0,
    now: svc.now(),
  });
  assertSettlementRails(market);

  assertMarketOpen(market, svc.now());
  assertOutsideOpeningWindow(market, orderType, svc.now());
  assertZoneOrder(market, { type: orderType, price: input.price ?? null, qty: input.qty });

  const feeTier =
    seeded || input.subAccountId != null || market.kind !== 'spot' || market.paper ? REGULAR_FEE_TIER : await svc.feeTierAt(userId);
  const tierVolume = !seeded && input.subAccountId == null && kind !== 'copy.mirror' && !isPlacedForThem(input.clientOrderId);

  await svc.assertOwnerFeeSchedulePublished(market, undefined, feeTier);

  const feeIfc = await ifcFeeAtPlacement(
    input.feeCurrency,
    input.side === 'buy' ? market.baseAsset : market.quoteAsset,
    !seeded &&
      input.subAccountId == null &&
      market.kind === 'spot' &&
      !market.paper &&
      kind !== 'copy.mirror' &&
      !isPlacedForThem(input.clientOrderId),
    async () => {
      const schedule = await svc.feeScheduleAt(svc.now());
      return schedule.published === true ? schedule.ifcFee : null;
    },
    svc.ifcDiscount,
    userId,
  );

  if (input.subAccountId != null) {
    await assertSubAccountOwned(svc.subAccounts, userId, input.subAccountId);
  }

  if (market.paper) {
    return svc.placePaperOrderIsolated(principal, input, market, orderType, tif, lifecycleProof);
  }
  await assertEmailProved(svc.emailProof, userId);
  assertQty(market, input.qty);
  const protectiveExit =
    input.side === 'sell' &&
    (await svc.isPendingBracketExit(principal.userId, input.clientOrderId, { entryDone: true, marketId: market.id }));
  await assertOperatorRiskOnPlace(
    svc.sql,
    market,
    principal.userId,
    {
      side: input.side,
      price: input.price ?? null,
      qty: input.qty,
      protective: protectiveExit,
      rests: addsRestingOrder(orderType, tif, input) && !protectiveExit,
    },
    () => svc.touch(market.id),
    !svc.allowUnpublishedPairRules,
  );

  if (seeded) {
    if (orderType !== 'limit') {
      throw new TradeError('seed/mm orders must be limit post-only (liquidity provision only)', 'trade.seed_must_make');
    }
    tif = 'PO';
  }
  if (tif === 'PO' && orderType !== 'limit') {
    throw new TradeError('post-only requires a limit price', 'trade.invalid_price');
  }

  let fundingPrice: Amount | null = null;
  let protectionPrice: Amount | null = null;
  let marketSellLimitPrice: Amount | null = null;

  if (orderType === 'limit') {
    slippageToleranceFor(input, orderType, null);
    if (input.price == null) throw new TradeError('a limit order requires a price', 'trade.invalid_price');
    assertPrice(market, input.price);
    assertNotional(market, input.price, input.qty);
    fundingPrice = input.price;
  } else if (input.side === 'buy') {
    const ask = await svc.bestAsk(market.id);
    const ownerCap = await svc.slippageCap(market.id);
    protectionPrice = protectionPriceFor(market, ask, ownerCap);
    const tolerance = slippageToleranceFor(input, orderType, ownerCap);
    if (tolerance !== null) {
      const tighter = protectionPriceFor(market, ask, tolerance);
      if (tighter < protectionPrice) protectionPrice = tighter;
    }
    if (input.maxProtectionPrice != null && input.maxProtectionPrice < protectionPrice) {
      if (input.maxProtectionPrice <= 0n) {
        throw new TradeError('maxProtectionPrice must be positive', 'trade.invalid_price');
      }
      protectionPrice = input.maxProtectionPrice;
    }
    assertNotional(market, protectionPrice, input.qty);
    fundingPrice = protectionPrice;
  } else {
    const bid = await svc.bestBid(market.id);
    const ownerCap = await svc.slippageCap(market.id);
    let floor = sellProtectionPriceFor(market, bid, ownerCap);
    const tolerance = slippageToleranceFor(input, orderType, ownerCap);
    if (tolerance !== null) {
      const tighter = sellProtectionPriceFor(market, bid, tolerance);
      if (tighter > floor) floor = tighter;
    }
    if (input.minProtectionPrice != null) {
      if (input.minProtectionPrice <= 0n) {
        throw new TradeError('minProtectionPrice must be positive', 'trade.invalid_price');
      }
      assertPrice(market, input.minProtectionPrice);
      if (input.minProtectionPrice > floor) floor = input.minProtectionPrice;
    }
    protectionPrice = floor;
    marketSellLimitPrice = bid != null && bid > floor ? bid : floor;
  }

  let checks: RiskChecks = seeded ? { door, limits: 'seeded' } : 'reduces';
  if (!seeded && (input as { reduceOnly?: boolean }).reduceOnly !== true) {
    const limits = await svc.assertOwnerOrderLimit(market, input.qty, fundingPrice ?? marketSellLimitPrice ?? protectionPrice);
    checks = { door, limits };
    if (addsRestingOrder(orderType, tif, input)) {
      const cap = await svc.openOrdersCapFor(userId, input.clientOrderId);
      if (cap !== null) await svc.assertOpenOrdersCap(svc.sql, { cap, userId });
    }
  }

  const hold = holdFor(market, input.side, fundingPrice ?? 0n, input.qty);

  const perks = await svc.perks.perksOf(userId);

  const evidence = businessPayload({
    request,
    market,
    orderId,
    userId,
    orderType,
    tif,
    hold,
    perks,
    feeTier,
    tierVolume,
    feeIfc,
    protectionPrice,
    seeded,
    attribution,
    lifecycleProof,
    engineRequest: svc.toEngineRequest(orderId, userId, input, orderType, tif, protectionPrice, lifecycleProof),
  });
  await svc.admitAccountOperation(principal, riskPass(kind, checks), businessId, evidence, parentBusinessId, input.subAccountId);
  return svc.executeAdmittedOrder(evidence);
}

function addsRestingOrder(orderType: OrderType, tif: TimeInForce, input: PlaceOrderInput): boolean {
  return orderType !== 'market' && tif !== 'IOC' && tif !== 'FOK' && input.replacementOf == null;
}

async function insertWithinOpenOrderCaps<T>(
  svc: TradeServiceInternal,
  order: { orderId: string; userId: string; marketId: string; orderType: OrderType; tif: TimeInForce; input: PlaceOrderInput },
  insert: (db: Queryable) => Promise<T[]>,
): Promise<T[]> {
  const { orderId, userId, marketId, input } = order;
  const clientOrderId = input.clientOrderId ?? '';
  if (!addsRestingOrder(order.orderType, order.tif, input)) return insert(svc.sql);
  const reduces = 'reduceOnly' in input && input.reduceOnly === true;
  const personCap = input.seeded === true || reduces ? null : await svc.openOrdersCapFor(userId, clientOrderId);
  const throttle = (await currentRisk(svc.sql, marketId))?.throttle ?? null;
  const marketCap =
    throttle !== null && input.side === 'sell' && (await svc.isPendingBracketExit(userId, clientOrderId, { entryDone: true, marketId }))
      ? null
      : throttle;
  if (personCap === null && marketCap === null) return insert(svc.sql);

  return transaction(
    svc.sql,
    async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`trade.open_orders:${userId}`}, 0))`;
      const rows = await insert(tx);
      if (rows.length === 0) return rows;
      if (personCap !== null) await svc.assertOpenOrdersCap(tx, { cap: personCap, userId, exceptOrderId: orderId });
      if (marketCap !== null) await assertMarketOpenOrders(tx, { cap: marketCap, marketId, userId, exceptOrderId: orderId });
      return rows;
    },
    { isolation: 'read committed' },
  );
}

export async function recordedFillSequence(svc: TradeServiceInternal, marketId: string): Promise<number | undefined> {
  const rows = await svc.sql<Array<{ max_sequence: string | null }>>`
    SELECT MAX(sequence)::text AS max_sequence
      FROM trade.fills
     WHERE market_id = ${marketId}
  `;
  const raw = rows[0]?.max_sequence;
  return raw == null ? undefined : Number(raw);
}

export async function refuseRestartedEngineSequence(svc: TradeServiceInternal, market: Market): Promise<void> {
  const before = await svc.recordedFillSequence(market.id);
  if (before === undefined) return;

  const engineSequence = await probeEngineSequence((marketId) => svc.matching.depth(marketId, 1), market.id);

  const after = await svc.recordedFillSequence(market.id);
  const recordedSequence = after === undefined ? before : Math.max(before, after);
  if (judgeEngineSequence(recordedSequence, engineSequence) !== 'regression') return;

  const where =
    engineSequence === null
      ? `the engine book is missing after fills through sequence ${recordedSequence}`
      : `the engine sequence ${engineSequence} is behind settled sequence ${recordedSequence}`;
  throw new TradeError(
    `${market.symbol}: ${where}. Refusing the submit so the sequence counter does not start again and reissue a sequence stored on trade.fills.`,
    'trade.engine_sequence_regressed',
  );
}

export async function executeAdmittedOrder(svc: TradeServiceInternal, evidence: Record<string, unknown>): Promise<OrderRecord> {
  const rawInput = evidence.request as Record<string, unknown>;
  const input = {
    ...rawInput,
    qty: parseAmount(String(rawInput.qty)),
    price: rawInput.price == null ? null : parseAmount(String(rawInput.price)),
  } as unknown as PlaceOrderInput;
  const rawMarket = evidence.market as Record<string, unknown>;
  const market = { ...rawMarket } as unknown as Market;
  for (const field of ['tickSize', 'lotSize', 'minQty', 'maxQty', 'minNotional'] as const) {
    (market as unknown as Record<string, unknown>)[field] = rawMarket[field] == null ? null : parseAmount(String(rawMarket[field]));
  }
  const orderId = String(evidence.orderId),
    userId = String(evidence.userId);
  const orderType = evidence.orderType as OrderType,
    tif = evidence.tif as TimeInForce;
  const rawHold = evidence.hold as { assetId: string; amount: string };
  const hold = { assetId: rawHold.assetId, amount: parseAmount(rawHold.amount) };
  const perks = evidence.perks as { feeDiscountBps: number };
  const protectionPrice = evidence.protectionPrice == null ? null : parseAmount(String(evidence.protectionPrice));
  const seeded = evidence.seeded === true;
  const attribution = evidence.attribution as AuthAttribution;
  const lifecycleProof = evidence.lifecycleProof as LifecycleAdmissionProof;
  const engineRequest = evidence.engineRequest as EngineSubmitRequest;
  if (!(await svc.findOrder(orderId))) await svc.refuseRestartedEngineSequence(market);
  const feeTier = typeof evidence.feeTier === 'string' ? evidence.feeTier : REGULAR_FEE_TIER;
  const tierVolume =
    typeof evidence.tierVolume === 'boolean'
      ? evidence.tierVolume
      : !seeded && input.subAccountId == null && !isPlacedForThem(input.clientOrderId);
  const feeIfc = readFeeIfc(evidence.feeIfc);
  const insertOrder = async (db: Queryable) => db<Array<{ id: string; created_at: Date }>>`
    INSERT INTO trade.orders (
      id, user_id, sub_account_id, market_id, client_order_id, side, type,
      price, qty, status, tif, hold_asset, hold_amount, fee_discount_bps, fee_tier, tier_volume, fee_currency, fee_ifc_discount_bps,
      protection_price, seeded, lifecycle_proof, engine_request, replacement_of, replacement_request_hash, session_id, api_key_id, tag
    ) VALUES (
      ${orderId}, ${userId}, ${input.subAccountId ?? null}, ${market.id}, ${input.clientOrderId!},
      ${input.side}, ${orderType},
      ${input.price == null ? null : formatAmount(input.price)}::numeric,
      ${formatAmount(input.qty)}::numeric, ${startSpotOrder('live')}, ${tif},
      ${hold.assetId}, ${formatAmount(hold.amount)}::numeric, ${perks.feeDiscountBps}, ${feeTier}, ${tierVolume},
      ${feeIfc?.tokenAsset ?? null}, ${feeIfc?.discountBps ?? null},
      ${protectionPrice === null ? null : formatAmount(protectionPrice)}::numeric,
      ${seeded}, ${JSON.stringify(lifecycleProof)}::text::jsonb, ${JSON.stringify(engineRequest)}::text::jsonb,
      ${input.replacementOf ?? null}, ${input.replacementRequestHash ?? null},
      ${attribution.sessionId}, ${attribution.apiKeyId}, ${input.tag ?? null}
    )
    -- No target: the id is orderIdFor(user, market, client id), so the id and orders_client_id_idx name the same row,
    -- and a racing twin must land in the branch below instead of raising 23505 on the client-id key.
    ON CONFLICT DO NOTHING
    RETURNING id, created_at
  `;
  const inserted = await insertWithinOpenOrderCaps(svc, { orderId, userId, marketId: market.id, orderType, tif, input }, insertOrder);

  if (inserted.length === 0) {
    const raced = await svc.findOrder(orderId);
    if (raced) {
      assertSameFeeCurrency(raced, input, market);
      return assertSamePlaceCommand(raced, input, orderType, tif, seeded);
    }
    throw new TradeError(`order ${orderId} vanished between insert and read`, 'trade.order_not_found');
  }

  try {
    await svc.assertOwnerFeeSchedulePublished(market, inserted[0]!.created_at, feeTier);
  } catch (err) {
    await svc.sql`DELETE FROM trade.orders WHERE id = ${orderId} AND status = 'pending'`;
    throw err;
  }

  try {
    await svc.ledger.postRecipe(
      withCallAttribution(
        { recipe: 'orderHold', input: { orderId, userId, assetId: hold.assetId, amount: formatAmount(hold.amount) } },
        attribution,
      ),
    );
  } catch (err) {
    if (provesPostNotCommitted(err)) {
      const removed = await svc.sql`DELETE FROM trade.orders WHERE id = ${orderId} AND status = 'pending' RETURNING id`;
      throw removed.length === 1 ? refusedBeforeEngine(err) : err;
    }
    await svc.sql`
      UPDATE trade.orders SET status = ${spotOrderMove('hold_reply_lost', ['pending'])}, updated_at = now()
       WHERE id = ${orderId} AND status = 'pending'
    `;
    const read = await svc.readHoldByKey({ id: orderId, userId });
    if (read.status !== 'present') {
      const wait = read.status === 'absent' ? await svc.holdUnknownWaitSeconds(orderId, read.readStartedAt) : null;
      svc.noteHoldUnknown({
        orderId,
        resolution: 'still_unknown',
        detail:
          read.status === 'absent'
            ? `order.hold read absent with ${wait}s of in-flight wait left; row kept`
            : 'order.hold post outcome unknown and getTxByKey did not answer; row kept',
      });
      throw new TradeError(
        read.status === 'absent'
          ? `order ${orderId} hold outcome is unknown; wait ${wait} seconds before treating an absent hold as dead`
          : `order ${orderId} hold outcome is unknown; the order is kept for recovery`,
        'trade.hold_unknown',
      );
    }
  }

  return svc.openAndSubmit(market, orderId, engineRequest);
}

export async function placePaperOrderIsolated(
  svc: TradeServiceInternal,
  principal: Principal,
  input: PlaceOrderInput,
  market: Market,
  orderType: OrderType,
  tif: TimeInForce,
  lifecycleProof: LifecycleAdmissionProof,
): Promise<OrderRecord> {
  requireScope(principal, 'trade:write');
  const attribution = attributionFromPrincipal(principal);
  const userId = principal.userId;
  if (input.subAccountId != null) {
    await assertSubAccountOwned(svc.subAccounts, userId, input.subAccountId);
  }
  assertQty(market, input.qty);
  if (orderType === 'limit') {
    if (input.price == null) throw new TradeError('a limit order requires a price', 'trade.invalid_price');
    assertPrice(market, input.price);
    assertNotional(market, input.price, input.qty);
  }
  const holdAsset = input.side === 'buy' ? market.quoteAsset : market.baseAsset;
  const orderId = orderIdFor(userId, market.id, input.clientOrderId as string);
  const existing = await svc.findOrder(orderId);
  if (existing) return assertSamePlaceCommand(existing, input, orderType, tif, false);

  const insertOrder = (db: Queryable) =>
    db`
    INSERT INTO trade.orders (
      id, user_id, sub_account_id, market_id, client_order_id, side, type,
      price, qty, status, tif, hold_asset, hold_amount, fee_discount_bps, protection_price, seeded, lifecycle_proof,
      replacement_of, replacement_request_hash, session_id, api_key_id, tag
    ) VALUES (
      ${orderId}, ${userId}, ${input.subAccountId ?? null}, ${market.id}, ${input.clientOrderId as string},
      ${input.side}, ${orderType},
      ${input.price == null ? null : formatAmount(input.price)}::numeric,
      ${formatAmount(input.qty)}::numeric, ${startSpotOrder('paper')}, ${tif},
      ${holdAsset}, ${formatAmount(0n)}::numeric, 0,
      null,
      false, ${JSON.stringify(lifecycleProof)}::text::jsonb,
      ${input.replacementOf ?? null}, ${input.replacementRequestHash ?? null},
      ${attribution.sessionId}, ${attribution.apiKeyId}, ${input.tag ?? null}
    )
    -- No target, for the same reason as the live insert above.
    ON CONFLICT DO NOTHING
    RETURNING id
  `;
  if (market.kind === 'options') {
    if (input.price == null) throw new TradeError('a paper option order rests as a limit and needs a price', 'trade.invalid_price');
    let wrote = false;
    await svc.paperOptions.place({
      orderId,
      userId,
      market,
      side: input.side,
      price: input.price,
      qty: input.qty,
      tif,
      now: () => svc.now(),
      insertOrder: async (tx) => (wrote = (await insertOrder(tx)).length === 1),
    });
    const placed = await svc.findOrder(orderId);
    if (!placed) throw new TradeError(`order ${orderId} vanished during paper place`, 'trade.order_not_found');
    if (!wrote) return assertSamePlaceCommand(placed, input, orderType, tif, false);
    await svc.publishOrderUpdated(placed);
    return placed;
  }
  const inserted = await insertOrder(svc.sql);
  if (inserted.length === 0) {
    const raced = await svc.findOrder(orderId);
    if (raced) return assertSamePlaceCommand(raced, input, orderType, tif, false);
    throw new TradeError(`order ${orderId} vanished between insert and read`, 'trade.order_not_found');
  }
  const settled = await svc.findOrder(orderId);
  if (!settled) throw new TradeError(`order ${orderId} vanished during paper place`, 'trade.order_not_found');
  await svc.publishOrderUpdated(settled);
  return settled;
}

function assertSameFeeCurrency(order: OrderRecord, input: PlaceOrderInput, market: Market): void {
  if (!sameFeeCurrency(order.feeCurrency, input.feeCurrency, input.side === 'buy' ? market.baseAsset : market.quoteAsset)) {
    throw new TradeError('clientOrderId was already used for a different order request', 'trade.client_order_id_conflict');
  }
}

function readFeeIfc(raw: unknown): IfcPlacement | null {
  if (raw == null || typeof raw !== 'object') return null;
  const { tokenAsset, discountBps } = raw as { tokenAsset?: unknown; discountBps?: unknown };
  if (typeof tokenAsset !== 'string' || typeof discountBps !== 'number') return null;
  return { tokenAsset, discountBps };
}
