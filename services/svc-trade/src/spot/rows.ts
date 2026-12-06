import { z } from 'zod';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { lifecycleAdmissionProofSchema } from '../lifecycle-proof.js';
import { REGULAR_FEE_TIER } from './fee-schedule.js';
import type { EngineSubmitRequest } from './matching-client.js';
import type { Market, OrderRecord, OrderSide, OrderStatus, OrderType, RecoveryReason, TimeInForce } from './types.js';

/**
 * THE PARSE BOUNDARY.
 *
 * Postgres hands `numeric(38,18)` back as a decimal string and `numeric(8,0)`
 * as a decimal string too. This file is the only place either becomes a
 * TypeScript value, so there is exactly one line to inspect when asking "could
 * a float have got in here" — and the answer is no, because `parseAmount`
 * rejects anything lossy and `Number` is applied only to basis points, which
 * are counts rather than quantities of value.
 */

export interface MarketRow {
  id: string;
  symbol: string;
  base_asset: string;
  quote_asset: string;
  kind: Market['kind'];
  tick_size: string;
  lot_size: string;
  min_qty: string;
  max_qty: string | null;
  min_notional: string;
  status: Market['status'];
  maker_bps: string;
  taker_bps: string;
  listed_at: Date | null;
  /** Absent on reads that do not select it. */
  delists_at?: Date | null;
  /** Absent on reads that do not select it. */
  opening_window_ends_at?: Date | null;
  /** Absent on reads that do not select it. */
  zone?: string | null;
  /** Absent on reads that do not select it. */
  zone_order_cap?: string | null;
  asset_class: Market['assetClass'];
  schedule: Market['schedule'];
  paper: boolean;
  display_name?: string;
  test?: boolean;
  test_fixture?: unknown;
  futures_contract_style?: 'perpetual' | 'dated' | null;
  futures_expiry_at?: Date | null;
  futures_settlement_fixing?: string | null;
  futures_family?: 'linear' | 'inverse' | null;
  futures_settle_asset?: string | null;
  contract_size?: string | null;
  /** Absent on reads that do not select them; set together on every options row (`markets_options_terms_ck`). */
  option_type?: 'call' | 'put' | null;
  option_strike?: string | null;
  option_expiry_at?: Date | null;
}

function testFixtureOf(raw: unknown): Market['testFixture'] {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return null;
  const cap = (value as { leverageCap?: unknown }).leverageCap;
  const feed = (value as { markFeed?: unknown }).markFeed;
  const policy = (value as { liquidationPolicy?: unknown }).liquidationPolicy;
  if (typeof cap !== 'string' || typeof feed !== 'string') return null;
  if (typeof policy !== 'string' && (policy == null || typeof policy !== 'object' || Array.isArray(policy))) return null;
  let leverageCap: string;
  try {
    leverageCap = formatAmount(parseAmount(cap));
  } catch {
    return null;
  }
  return {
    leverageCap,
    markFeed: feed,
    liquidationPolicy: policy as string | Record<string, unknown>,
  };
}

export function toMarket(row: MarketRow): Market {
  const style = row.kind === 'futures' ? (row.futures_contract_style === 'dated' ? 'dated' : 'perpetual') : null;
  const displayName = row.display_name && row.display_name.length > 0 ? row.display_name : undefined;
  const option =
    row.option_type && row.option_strike && row.option_expiry_at
      ? { type: row.option_type, strike: parseAmount(row.option_strike), expiryAt: row.option_expiry_at }
      : null;
  return {
    id: row.id,
    symbol: row.symbol,
    baseAsset: row.base_asset,
    quoteAsset: row.quote_asset,
    kind: row.kind,
    tickSize: parseAmount(row.tick_size),
    lotSize: parseAmount(row.lot_size),
    minQty: parseAmount(row.min_qty),
    maxQty: row.max_qty === null ? null : parseAmount(row.max_qty),
    minNotional: parseAmount(row.min_notional),
    status: row.status,
    makerBps: Number(row.maker_bps),
    takerBps: Number(row.taker_bps),
    listedAt: row.listed_at,
    delistsAt: row.delists_at ?? null,
    openingWindowEndsAt: row.opening_window_ends_at ?? null,
    zone: row.zone === 'higher_risk' ? 'higher_risk' : null,
    zoneOrderCap: row.zone_order_cap == null ? null : parseAmount(row.zone_order_cap),
    assetClass: row.asset_class,
    schedule: row.schedule,
    paper: row.paper === true,
    ...(displayName ? { displayName } : {}),
    test: row.test === true,
    testFixture: row.test === true ? testFixtureOf(row.test_fixture) : null,
    futuresContractStyle: style,
    futuresExpiryAt: row.futures_expiry_at ?? null,
    futuresSettlementFixing: row.futures_settlement_fixing ?? null,
    // Absent when the SELECT did not carry the column; present (maybe null) when it did.
    ...(row.futures_family !== undefined ? { futuresFamily: row.futures_family } : {}),
    ...(row.futures_settle_asset !== undefined ? { futuresSettleAsset: row.futures_settle_asset } : {}),
    ...(row.contract_size !== undefined ? { contractSize: row.contract_size === null ? null : parseAmount(row.contract_size) } : {}),
    ...(option ? { option } : {}),
  };
}

export interface OrderRow {
  id: string;
  user_id: string;
  sub_account_id: string | null;
  market_id: string;
  client_order_id: string | null;
  side: OrderSide;
  type: OrderType;
  price: string | null;
  qty: string;
  filled_qty: string;
  status: OrderStatus;
  tif: TimeInForce;
  hold_asset: string;
  hold_amount: string;
  amend_released: string;
  fee_discount_bps: string;
  /** Absent from a read that names its columns without it: the regular tier, as every order before tiers. */
  fee_tier?: string | null;
  /** Absent from a read that names its columns without them, and null unless the order pays its fees in the token. */
  fee_currency?: string | null;
  fee_ifc_discount_bps?: number | string | null;
  tag?: string | null;
  protection_price: string | null;
  engine_sequence: number | null;
  engine_version: number;
  seeded: boolean;
  reject_code: string | null;
  recovery_reason: RecoveryReason | null;
  reconciliation_key: string | null;
  lifecycle_proof: unknown | null;
  /** Absent on reads that name columns without it; null on pre-migration or non-placeOrder rows. */
  engine_request?: unknown | null;
  replacement_of: string | null;
  replacement_request_hash: string | null;
  session_id: string | null;
  api_key_id: string | null;
  created_at: Date;
}

function readLifecycleProof(value: unknown): OrderRecord['lifecycleProof'] {
  if (value == null) return null;
  // postgres.js can hand a jsonb string back as text. One parse, then the schema.
  const parsed = typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
  return lifecycleAdmissionProofSchema.parse(parsed);
}

const engineComboLegSchema = z.object({
  name: z.string().nullable(),
  ratio: z.string().nullable(),
  strike: z.string().nullable(),
  expiry: z.string().nullable(),
});

const engineSubmitRequestSchema: z.ZodType<EngineSubmitRequest> = z
  .object({
    orderId: z.string().min(1),
    accountId: z.string().min(1),
    type: z.enum(['market', 'limit', 'stop', 'stop_limit', 'option']),
    side: z.enum(['buy', 'sell']),
    qty: z.string().min(1),
    price: z.string().nullable().optional(),
    stopPrice: z.string().nullable().optional(),
    stopPx: z.string().nullable().optional(),
    tif: z.enum(['GTC', 'IOC', 'FOK', 'PO', 'MOC', 'GTD', 'GTT']),
    expireAt: z.string().optional(),
    reduceOnly: z.boolean().optional(),
    iceberg: z.boolean().optional(),
    displayQty: z.string().nullable().optional(),
    trail: z.string().nullable().optional(),
    mark: z.string().nullable().optional(),
    minQty: z.string().nullable().optional(),
    aon: z.boolean().optional(),
    peg: z.boolean().optional(),
    midpoint: z.boolean().optional(),
    relative: z.boolean().optional(),
    auction: z.boolean().optional(),
    benchmark: z.boolean().optional(),
    collar: z.boolean().optional(),
    min: z.string().nullable().optional(),
    max: z.string().nullable().optional(),
    strike: z.string().nullable().optional(),
    expiry: z.string().nullable().optional(),
    exercise: z.boolean().optional(),
    assign: z.boolean().optional(),
    combo: z.boolean().optional(),
    legs: z.array(engineComboLegSchema).nullable().optional(),
    lifecycleProof: lifecycleAdmissionProofSchema.optional(),
  })
  .passthrough();

function readEngineRequest(value: unknown): EngineSubmitRequest | null {
  if (value == null) return null;
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const checked = engineSubmitRequestSchema.safeParse(parsed);
  return checked.success ? checked.data : null;
}

export function toOrder(row: OrderRow): OrderRecord {
  return {
    id: row.id,
    userId: row.user_id,
    subAccountId: row.sub_account_id,
    marketId: row.market_id,
    clientOrderId: row.client_order_id,
    side: row.side,
    type: row.type,
    price: row.price === null ? null : parseAmount(row.price),
    qty: parseAmount(row.qty),
    filledQty: parseAmount(row.filled_qty),
    status: row.status,
    tif: row.tif,
    holdAsset: row.hold_asset,
    holdAmount: parseAmount(row.hold_amount),
    amendReleased: parseAmount(row.amend_released ?? '0'),
    feeDiscountBps: Number(row.fee_discount_bps),
    feeTier: row.fee_tier ?? REGULAR_FEE_TIER,
    feeCurrency: row.fee_currency ?? null,
    feeIfcDiscountBps:
      row.fee_ifc_discount_bps === null || row.fee_ifc_discount_bps === undefined ? null : Number(row.fee_ifc_discount_bps),
    tag: row.tag ?? null,
    protectionPrice: row.protection_price === null ? null : parseAmount(row.protection_price),
    engineSequence: row.engine_sequence,
    engineVersion: row.engine_version ?? 1,
    seeded: Boolean(row.seeded),
    rejectCode: row.reject_code,
    recoveryReason: row.recovery_reason,
    reconciliationKey: row.reconciliation_key,
    lifecycleProof: readLifecycleProof(row.lifecycle_proof),
    engineRequest: readEngineRequest(row.engine_request),
    replacementOf: row.replacement_of,
    replacementRequestHash: row.replacement_request_hash,
    sessionId: row.session_id ?? null,
    apiKeyId: row.api_key_id ?? null,
    createdAt: row.created_at,
  };
}

export interface FillRow {
  id: string;
  order_id: string;
  counter_order_id: string;
  market_id: string;
  user_id: string;
  side: OrderSide;
  liquidity: 'maker' | 'taker';
  price: string;
  qty: string;
  quote_amount: string;
  fee_asset: string;
  fee_amount: string;
  fee_bps: string;
  /** Absent on rows read before the rebate migration; null when the leg earned none. */
  rebate_bps?: number | string | null;
  rebate_amount?: string | null;
  rebate_asset?: string | null;
  /** Absent on rows read before the token-fee migration. */
  fee_fallback?: string | null;
  sequence: number;
  ts: Date;
  session_id: string | null;
  api_key_id: string | null;
}

export function toFill(row: FillRow) {
  return {
    id: row.id,
    orderId: row.order_id,
    counterOrderId: row.counter_order_id,
    marketId: row.market_id,
    userId: row.user_id,
    side: row.side,
    liquidity: row.liquidity,
    price: parseAmount(row.price),
    qty: parseAmount(row.qty),
    quoteAmount: parseAmount(row.quote_amount),
    feeAsset: row.fee_asset,
    feeAmount: parseAmount(row.fee_amount),
    feeBps: Number(row.fee_bps),
    rebate:
      row.rebate_bps === null || row.rebate_bps === undefined || !row.rebate_amount || !row.rebate_asset
        ? null
        : { bps: Number(row.rebate_bps), amount: parseAmount(row.rebate_amount), asset: row.rebate_asset },
    feeFallback: row.fee_fallback ?? null,
    sequence: row.sequence,
    ts: row.ts,
    sessionId: row.session_id ?? null,
    apiKeyId: row.api_key_id ?? null,
  };
}
