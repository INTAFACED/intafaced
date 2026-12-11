import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import type { RiskVersion } from '../admin/risk.js';
import type { Market } from './types.js';

export const PAIR_RULE_NOT_SET = 'not set' as const;
export type PairRuleValue = string | typeof PAIR_RULE_NOT_SET;

export interface PairRules {
  readonly tick: string;
  readonly lot: string;
  readonly minQty: string;
  readonly minNotional: string;
  readonly maxQty: PairRuleValue;
  readonly protection: {
    readonly collar: PairRuleValue;
    readonly fatFinger: PairRuleValue;
    readonly slippageCapBps: PairRuleValue;
    readonly openOrdersPerMarket: PairRuleValue;
  };
  readonly riskVersion: string;
}

function orNotSet(value: string | null): PairRuleValue {
  return value == null ? PAIR_RULE_NOT_SET : value;
}

const SLIPPAGE_CAP_MIN_BPS = 1;
const SLIPPAGE_CAP_MAX_BPS = 5000;

function honouredCapBps(bps: number): boolean {
  return Number.isInteger(bps) && bps >= SLIPPAGE_CAP_MIN_BPS && bps <= SLIPPAGE_CAP_MAX_BPS;
}

function effectiveSlippageCapBps(risk: RiskVersion | null, envCapBps: number | null): PairRuleValue {
  if (risk?.slippageCap != null) {
    const bps = Number(risk.slippageCap);
    if (Number.isInteger(bps)) return honouredCapBps(bps) ? String(bps) : PAIR_RULE_NOT_SET;
  }
  return envCapBps == null || !honouredCapBps(envCapBps) ? PAIR_RULE_NOT_SET : String(envCapBps);
}

function effectiveMinNotional(market: Market, risk: RiskVersion | null): PairRuleValue {
  if (risk === null) return formatAmount(market.minNotional);
  if (risk.minNotional == null) return PAIR_RULE_NOT_SET;
  const published = parseAmount(risk.minNotional);
  return formatAmount(published > market.minNotional ? published : market.minNotional);
}

function presentPairRules(market: Market, risk: RiskVersion | null, envSlippageCapBps: number | null = null): PairRules {
  return {
    tick: formatAmount(market.tickSize),
    lot: formatAmount(market.lotSize),
    minQty: formatAmount(market.minQty),
    minNotional: effectiveMinNotional(market, risk),
    maxQty: market.maxQty === null ? PAIR_RULE_NOT_SET : formatAmount(market.maxQty),
    protection: {
      collar: orNotSet(risk?.collar ?? null),
      fatFinger: orNotSet(risk?.fatFinger ?? null),
      slippageCapBps: effectiveSlippageCapBps(risk, envSlippageCapBps),
      openOrdersPerMarket: orNotSet(risk?.throttle ?? null),
    },
    riskVersion: risk?.version ?? '0',
  };
}

const PAIR_HALT_CIRCUIT_BREAKER_CODE = 'trade.circuit_breaker_reference_unset' as const;

export interface PairHalt {
  readonly circuitBreaker: PairRuleValue;
  readonly refusesAllOrders: boolean;
  readonly refusalCode: typeof PAIR_HALT_CIRCUIT_BREAKER_CODE | null;
  readonly riskVersion: string;
}

function presentPairHalt(risk: RiskVersion | null): PairHalt {
  const set = risk?.circuitBreaker != null;
  return {
    circuitBreaker: set ? (risk!.circuitBreaker as string) : PAIR_RULE_NOT_SET,
    refusesAllOrders: set,
    refusalCode: set ? PAIR_HALT_CIRCUIT_BREAKER_CODE : null,
    riskVersion: risk?.version ?? '0',
  };
}

export interface PairRisk {
  readonly rules: PairRules;
  readonly halt: PairHalt;
}

export function presentPairRisk(market: Market, risk: RiskVersion | null, envSlippageCapBps: number | null = null): PairRisk {
  return { rules: presentPairRules(market, risk, envSlippageCapBps), halt: presentPairHalt(risk) };
}
