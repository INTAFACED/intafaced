import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { isActiveMerchant, type MerchantStatus } from './merchant-programme.js';

export type OfferLimitMode = 'unset' | 'unlimited' | 'capped';

export type OfferLimitsPosture = 'unset' | 'unlimited' | 'configured';

export interface OfferLimitPolicy {
  readonly standardMaxAmount: Amount | null;
  readonly merchantMaxAmount: Amount | null;
  readonly standardMode?: OfferLimitMode;
  readonly merchantMode?: OfferLimitMode;
}

export const NO_OFFER_LIMITS: OfferLimitPolicy = Object.freeze({
  standardMaxAmount: null,
  merchantMaxAmount: null,
  standardMode: 'unset',
  merchantMode: 'unset',
});

function bandMode(amount: Amount | null, mode?: OfferLimitMode): OfferLimitMode {
  if (mode) return mode;
  return amount === null ? 'unset' : 'capped';
}

export function offerLimitsPosture(policy: OfferLimitPolicy): OfferLimitsPosture {
  const standard = bandMode(policy.standardMaxAmount, policy.standardMode);
  const merchant = bandMode(policy.merchantMaxAmount, policy.merchantMode);
  if (standard === 'capped' || merchant === 'capped') return 'configured';
  if (standard === 'unlimited' || merchant === 'unlimited') return 'unlimited';
  return 'unset';
}

export function offerLimitsFromEnv(env: {
  P2P_OFFER_MAX_STANDARD?: string | undefined;
  P2P_OFFER_MAX_MERCHANT?: string | undefined;
}): OfferLimitPolicy {
  const standard = bandFromEnv(env.P2P_OFFER_MAX_STANDARD);
  const merchant = bandFromEnv(env.P2P_OFFER_MAX_MERCHANT);
  return {
    standardMaxAmount: standard.maxAmount,
    merchantMaxAmount: merchant.maxAmount,
    standardMode: standard.mode,
    merchantMode: merchant.mode,
  };
}

function bandFromEnv(raw: string | undefined): { mode: OfferLimitMode; maxAmount: Amount | null } {
  if (raw === undefined) return { mode: 'unset', maxAmount: null };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { mode: 'unset', maxAmount: null };
  if (trimmed.toLowerCase() === 'unlimited') return { mode: 'unlimited', maxAmount: null };
  return { mode: 'capped', maxAmount: parseAmount(trimmed) };
}

function limitFor(status: MerchantStatus | null, policy: OfferLimitPolicy): Amount | null {
  if (status !== null && isActiveMerchant(status)) return policy.merchantMaxAmount;
  return policy.standardMaxAmount;
}

export type LimitVerdict = { readonly withinLimit: true } | { readonly withinLimit: false; readonly reason: string };

export function checkOfferLimit(input: {
  status: MerchantStatus | null;
  maxAmt: Amount;
  asset: string;
  policy: OfferLimitPolicy;
}): LimitVerdict {
  const ceiling = limitFor(input.status, input.policy);
  if (ceiling === null) return { withinLimit: true };
  if (input.maxAmt <= ceiling) return { withinLimit: true };

  const over = `${formatAmount(input.maxAmt)} ${input.asset} exceeds the ${formatAmount(ceiling)} ${input.asset} ceiling`;
  if (input.status !== null && isActiveMerchant(input.status)) {
    return { withinLimit: false, reason: `${over} for merchant offers.` };
  }
  const route =
    input.policy.merchantMaxAmount === null || input.policy.merchantMaxAmount > ceiling
      ? ' Approved merchants may offer more — see the merchant programme.'
      : '';
  return { withinLimit: false, reason: `${over} for this account.${route}` };
}

export function limitsConfigured(policy: OfferLimitPolicy): boolean {
  return offerLimitsPosture(policy) === 'configured';
}

function bandLabel(amount: Amount | null, mode?: OfferLimitMode): string {
  const resolved = bandMode(amount, mode);
  if (resolved === 'capped' && amount !== null) return formatAmount(amount);
  return resolved;
}

export function limitsOnWire(policy: OfferLimitPolicy): {
  standardMax: string | null;
  merchantMax: string | null;
  configured: boolean;
  posture: OfferLimitsPosture;
  standardMode: OfferLimitMode;
  merchantMode: OfferLimitMode;
  summary: string;
} {
  const described = describeLimits(policy);
  return {
    standardMax: policy.standardMaxAmount === null ? null : formatAmount(policy.standardMaxAmount),
    merchantMax: policy.merchantMaxAmount === null ? null : formatAmount(policy.merchantMaxAmount),
    configured: limitsConfigured(policy),
    posture: offerLimitsPosture(policy),
    standardMode: bandMode(policy.standardMaxAmount, policy.standardMode),
    merchantMode: bandMode(policy.merchantMaxAmount, policy.merchantMode),
    summary: described.summary,
  };
}

export function ceilingOnWire(
  status: MerchantStatus | null,
  policy: OfferLimitPolicy,
): {
  maxAmount: string | null;
  band: 'standard' | 'merchant';
  limitMode: OfferLimitMode;
  merchantStatus: MerchantStatus | null;
} {
  const band: 'standard' | 'merchant' = status !== null && isActiveMerchant(status) ? 'merchant' : 'standard';
  const ceiling = limitFor(status, policy);
  const limitMode =
    band === 'merchant' ? bandMode(policy.merchantMaxAmount, policy.merchantMode) : bandMode(policy.standardMaxAmount, policy.standardMode);
  return {
    maxAmount: ceiling === null ? null : formatAmount(ceiling),
    band,
    limitMode,
    merchantStatus: status,
  };
}

export function describeLimits(policy: OfferLimitPolicy): { level: 'info' | 'warn'; summary: string } {
  const posture = offerLimitsPosture(policy);
  if (posture === 'unset') {
    return {
      level: 'warn',
      summary:
        'p2p offer limits: NONE CONFIGURED (unset) — any account may offer any size, and the merchant badge buys nothing. ' +
        'Set P2P_OFFER_MAX_STANDARD / P2P_OFFER_MAX_MERCHANT to a decimal string to arm, or the literal unlimited to confirm no ceiling.',
    };
  }
  if (posture === 'unlimited') {
    return {
      level: 'info',
      summary:
        'p2p offer limits: UNLIMITED (owner-confirmed) — any account may offer any size. ' +
        'The merchant badge buys no extra ceiling until a numeric P2P_OFFER_MAX_* is set.',
    };
  }
  const standard = bandLabel(policy.standardMaxAmount, policy.standardMode);
  const merchant = bandLabel(policy.merchantMaxAmount, policy.merchantMode);
  return { level: 'info', summary: `p2p offer limits: standard ${standard} · approved merchant ${merchant}` };
}
