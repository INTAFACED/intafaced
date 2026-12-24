import type { Sql } from 'postgres';
import { parseAmount, type Amount } from '@intafaced/ledger-client';
import { exactDecimal, exactInteger, TradeOpsError } from './common.js';

export interface RiskLimits {
  readonly collar: string | null;
  readonly fatFinger: string | null;
  readonly slippageCap: string | null;
  readonly throttle: string | null;
  readonly circuitBreaker: string | null;
  readonly minNotional: string | null;
  readonly oiLimit: string | null;
  readonly oiShareBps: string | null;
  readonly priceRangeMax: string | null;
  readonly priceRangeTrigger: string | null;
  readonly priceRangeCadenceSeconds: string | null;
}

const CARRIED_RISK_FIELDS = [
  'minNotional',
  'oiLimit',
  'oiShareBps',
  'priceRangeMax',
  'priceRangeTrigger',
  'priceRangeCadenceSeconds',
] as const satisfies readonly (keyof RiskLimits)[];
type CarriedRiskField = (typeof CARRIED_RISK_FIELDS)[number];

export type RiskLimitsInput = Omit<RiskLimits, CarriedRiskField> & { readonly [K in CarriedRiskField]?: string | null };

export interface RiskVersion extends RiskLimits {
  readonly marketId: string;
  readonly version: string;
  readonly operatorId: string;
  readonly approverId: string;
  readonly reason: string;
  readonly approvalId: string;
  readonly createdAt: string;
}

interface RiskRow {
  market_id: string;
  version: string;
  collar: string | null;
  fat_finger: string | null;
  slippage_cap: string | null;
  throttle: string | null;
  circuit_breaker: string | null;
  min_notional: string | null;
  oi_limit: string | null;
  oi_share_bps: string | null;
  price_range_max: string | null;
  price_range_trigger: string | null;
  price_range_cadence_seconds: string | null;
  operator_id: string;
  approver_id: string;
  reason: string;
  approval_id: string;
  created_at: Date;
}

const EMPTY: RiskLimits = {
  collar: null,
  fatFinger: null,
  slippageCap: null,
  throttle: null,
  circuitBreaker: null,
  minNotional: null,
  oiLimit: null,
  oiShareBps: null,
  priceRangeMax: null,
  priceRangeTrigger: null,
  priceRangeCadenceSeconds: null,
};

function present(row: RiskRow): RiskVersion {
  return {
    marketId: row.market_id,
    version: row.version,
    collar: row.collar,
    fatFinger: row.fat_finger,
    slippageCap: row.slippage_cap,
    throttle: row.throttle,
    circuitBreaker: row.circuit_breaker,
    minNotional: row.min_notional,
    oiLimit: row.oi_limit,
    oiShareBps: row.oi_share_bps,
    priceRangeMax: row.price_range_max,
    priceRangeTrigger: row.price_range_trigger,
    priceRangeCadenceSeconds: row.price_range_cadence_seconds,
    operatorId: row.operator_id,
    approverId: row.approver_id,
    reason: row.reason,
    approvalId: row.approval_id,
    createdAt: row.created_at.toISOString(),
  };
}

export function validateLimits(input: RiskLimitsInput): RiskLimitsInput {
  const collar = input.collar == null ? null : exactDecimal(input.collar, 'collar');
  const fatFinger = input.fatFinger == null ? null : exactDecimal(input.fatFinger, 'fatFinger');
  const slippageCap = input.slippageCap == null ? null : exactInteger(input.slippageCap, 'slippageCap');
  const throttle = input.throttle == null ? null : exactInteger(input.throttle, 'throttle');
  const circuitBreaker = input.circuitBreaker == null ? null : exactInteger(input.circuitBreaker, 'circuitBreaker');
  if (collar != null && (parseAmount(collar) <= 0n || parseAmount(collar) >= parseAmount('1'))) {
    throw new TradeOpsError('risk_limit_not_exact', 'collar must be a fraction above 0 and below 1 (0.1 is 10%)');
  }
  if (slippageCap != null) {
    const bps = Number(slippageCap);
    if (!Number.isInteger(bps) || bps < 1 || bps > 5000) {
      throw new TradeOpsError('risk_limit_not_exact', 'slippageCap must be an integer basis-point string from 1 to 5000');
    }
  }
  const minNotional = input.minNotional == null ? input.minNotional : exactDecimal(input.minNotional, 'minNotional');
  if (minNotional != null) {
    let parsed: Amount;
    try {
      parsed = parseAmount(minNotional);
    } catch (cause) {
      throw new TradeOpsError('risk_limit_not_exact', 'minNotional must be a decimal amount the ledger can hold', { cause });
    }
    if (parsed <= 0n) {
      throw new TradeOpsError('risk_limit_not_exact', 'minNotional must be above 0');
    }
  }
  const oiLimit = input.oiLimit == null ? input.oiLimit : exactDecimal(input.oiLimit, 'oiLimit');
  const oiShareBps = input.oiShareBps == null ? input.oiShareBps : exactInteger(input.oiShareBps, 'oiShareBps');
  if (oiLimit != null) {
    try {
      parseAmount(oiLimit);
    } catch (cause) {
      throw new TradeOpsError('risk_limit_not_exact', 'oiLimit must be a decimal amount the ledger can hold', { cause });
    }
  }
  if (oiShareBps != null) {
    const bps = Number(oiShareBps);
    if (!Number.isInteger(bps) || bps < 1 || bps > 10_000) {
      throw new TradeOpsError('risk_limit_not_exact', 'oiShareBps must be an integer basis-point string from 1 to 10000');
    }
  }
  const priceRangeMax = input.priceRangeMax == null ? input.priceRangeMax : exactDecimal(input.priceRangeMax, 'priceRangeMax');
  const priceRangeTrigger =
    input.priceRangeTrigger == null ? input.priceRangeTrigger : exactDecimal(input.priceRangeTrigger, 'priceRangeTrigger');
  const priceRangeCadenceSeconds =
    input.priceRangeCadenceSeconds == null
      ? input.priceRangeCadenceSeconds
      : exactInteger(input.priceRangeCadenceSeconds, 'priceRangeCadenceSeconds');
  if (priceRangeMax != null && !fractionBelowOne(priceRangeMax, false)) {
    throw new TradeOpsError('risk_limit_not_exact', 'priceRangeMax must be a fraction above 0 and below 1 (0.1 is 10%)');
  }
  if (priceRangeTrigger != null && !fractionBelowOne(priceRangeTrigger, true)) {
    throw new TradeOpsError('risk_limit_not_exact', 'priceRangeTrigger must be a fraction from 0 to below 1 (0.01 is 1%)');
  }
  if (priceRangeCadenceSeconds != null) {
    const seconds = Number(priceRangeCadenceSeconds);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86_400) {
      throw new TradeOpsError('risk_limit_not_exact', 'priceRangeCadenceSeconds must be a whole number of seconds from 1 to 86400');
    }
  }
  return {
    collar,
    fatFinger,
    slippageCap,
    throttle,
    circuitBreaker,
    ...(minNotional !== undefined ? { minNotional } : {}),
    ...(oiLimit !== undefined ? { oiLimit } : {}),
    ...(oiShareBps !== undefined ? { oiShareBps } : {}),
    ...(priceRangeMax !== undefined ? { priceRangeMax } : {}),
    ...(priceRangeTrigger !== undefined ? { priceRangeTrigger } : {}),
    ...(priceRangeCadenceSeconds !== undefined ? { priceRangeCadenceSeconds } : {}),
  };
}

function fractionBelowOne(text: string, zeroAllowed: boolean): boolean {
  let value: Amount;
  try {
    value = parseAmount(text);
  } catch {
    return false;
  }
  return (zeroAllowed ? value >= 0n : value > 0n) && value < parseAmount('1');
}

export function assertPriceRangeWhole(limits: Pick<RiskLimits, 'priceRangeMax' | 'priceRangeTrigger' | 'priceRangeCadenceSeconds'>): void {
  const set = [limits.priceRangeMax, limits.priceRangeTrigger, limits.priceRangeCadenceSeconds].filter((v) => v != null).length;
  if (set !== 0 && set !== 3) {
    throw new TradeOpsError(
      'risk_limit_not_exact',
      'the price range is priceRangeMax, priceRangeTrigger and priceRangeCadenceSeconds together: set all three, or clear all three',
    );
  }
}

export function carriedLimits(limits: RiskLimitsInput, current: RiskLimits | null): Pick<RiskLimits, CarriedRiskField> {
  const out = {} as Record<CarriedRiskField, string | null>;
  for (const field of CARRIED_RISK_FIELDS) out[field] = limits[field] !== undefined ? limits[field]! : (current?.[field] ?? null);
  return out;
}

export async function currentRisk(sql: Sql, marketId: string): Promise<RiskVersion | null> {
  const [row] = await sql<RiskRow[]>`
    SELECT market_id, version::text, collar, fat_finger, slippage_cap, throttle, circuit_breaker, min_notional, oi_limit, oi_share_bps,
           price_range_max, price_range_trigger, price_range_cadence_seconds,
           operator_id, approver_id, reason, approval_id, created_at
      FROM trade.operator_risk_limits
     WHERE market_id = ${marketId}
     ORDER BY operator_risk_limits.version DESC
     LIMIT 1`;
  return row ? present(row) : null;
}

export async function currentRiskForMarkets(sql: Sql, marketIds: readonly string[]): Promise<Map<string, RiskVersion>> {
  const out = new Map<string, RiskVersion>();
  if (marketIds.length === 0) return out;
  const rows = await sql<RiskRow[]>`
    SELECT DISTINCT ON (market_id)
           market_id, version::text, collar, fat_finger, slippage_cap, throttle, circuit_breaker, min_notional, oi_limit, oi_share_bps,
           price_range_max, price_range_trigger, price_range_cadence_seconds,
           operator_id, approver_id, reason, approval_id, created_at
      FROM trade.operator_risk_limits
     WHERE market_id = ANY(${[...marketIds]}::uuid[])
     ORDER BY market_id, operator_risk_limits.version DESC`;
  for (const row of rows) out.set(row.market_id, present(row));
  return out;
}

export async function riskHistory(sql: Sql, marketId: string): Promise<RiskVersion[]> {
  const rows = await sql<RiskRow[]>`
    SELECT market_id, version::text, collar, fat_finger, slippage_cap, throttle, circuit_breaker, min_notional, oi_limit, oi_share_bps,
           price_range_max, price_range_trigger, price_range_cadence_seconds,
           operator_id, approver_id, reason, approval_id, created_at
      FROM trade.operator_risk_limits
     WHERE market_id = ${marketId}
     ORDER BY operator_risk_limits.version ASC`;
  return rows.map(present);
}

export function riskView(marketId: string, row: RiskVersion | null): RiskLimits & { marketId: string; version: string } {
  return { marketId, version: row?.version ?? '0', ...(row ?? EMPTY) };
}
