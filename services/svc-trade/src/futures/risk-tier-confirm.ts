import { formatAmount, mul, type Amount } from '@intafaced/ledger-client';
import type { FuturesLadderPolicy } from './maintenance-ladder.js';
import { tierOf } from './risk-calculator.js';

const RISK_LIMIT_CONFIRM_REQUIRED = 'trade.risk_limit_confirm_required';
export const CONFIRM_TIER_INVALID = 'trade.confirm_tier_invalid';
export const RISK_TIER_UNAVAILABLE = 'trade.risk_tier_unavailable';

export interface RiskTierCrossing {
  readonly currentTier: number | null;
  readonly projectedTier: number;
  readonly maintenanceBps: number;
  readonly notional: Amount;
  readonly confirmRequired: boolean;
  readonly tiers: number;
  readonly depthNotional: Amount;
}

export function tierCrossing(input: {
  readonly policy: FuturesLadderPolicy;
  readonly depthNotional: Amount;
  readonly mark: Amount;
  readonly exposure: Amount;
  readonly qty: Amount;
}): RiskTierCrossing {
  const currentTier = input.exposure > 0n ? tierOf(mul(input.exposure, input.mark, 'ceil'), input.depthNotional, input.policy).tier : null;
  const notional = mul((input.exposure + input.qty) as Amount, input.mark, 'ceil');
  const projected = tierOf(notional, input.depthNotional, input.policy);
  return {
    currentTier,
    projectedTier: projected.tier,
    maintenanceBps: projected.maintenanceBps,
    notional,
    confirmRequired: projected.tier > (currentTier ?? 1),
    tiers: input.policy.tiers.length,
    depthNotional: input.depthNotional,
  };
}

export function readConfirmTier(value: unknown): { ok: true; tier: number | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, tier: undefined };
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) return { ok: false };
  return { ok: true, tier: value };
}

function bpsPercent(bps: number): string {
  return `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, '0')}%`;
}

export function unconfirmedTierRefusal(
  crossing: RiskTierCrossing,
  confirmTier: number | undefined,
  leverage: Amount,
  leverageCap: Amount | null,
): { code: string; message: string; status: number } | null {
  if (confirmTier !== undefined && confirmTier > crossing.tiers) {
    return {
      code: CONFIRM_TIER_INVALID,
      message: `confirmTier ${confirmTier} names no published tier; the ladder has ${crossing.tiers}`,
      status: 400,
    };
  }
  if (!crossing.confirmRequired || (confirmTier !== undefined && confirmTier >= crossing.projectedTier)) return null;
  const from = crossing.currentTier === null ? 'opens the position in' : `moves the position from tier ${crossing.currentTier} into`;
  const cap = leverageCap === null ? 'the listing cap is unset' : `every tier answers to the listing cap of ${formatAmount(leverageCap)}x`;
  return {
    code: RISK_LIMIT_CONFIRM_REQUIRED,
    status: 409,
    message:
      `this order ${from} tier ${crossing.projectedTier} (maintenance ${bpsPercent(crossing.maintenanceBps)}) at ` +
      `${formatAmount(leverage)}x leverage; ${cap}. Send confirmTier ${crossing.projectedTier} to place it`,
  };
}
