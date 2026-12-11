import { add, compare, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client';
import { quantiseFiat } from './pricing.js';

const VERIFICATION_TIERS = ['none', 'basic', 'full', 'institutional'] as const;
export type VerificationTier = (typeof VERIFICATION_TIERS)[number];

export interface TierCaps {
  orderMin: Amount;
  orderMax: Amount;
  dailyMax: Amount;
  lifetimeMax: Amount;
}

export interface ActiveVerificationLimits {
  status: 'active';
  currency: string;
  tiers: Record<VerificationTier, TierCaps>;
}

export type VerificationLimitConfig = { status: 'absent' } | { status: 'invalid' } | ActiveVerificationLimits;

const AMOUNT_KEY = /^(orderMin|orderMax|dailyMax|lifetimeMax)$/;

export function isVerificationTier(value: string | undefined): value is VerificationTier {
  return VERIFICATION_TIERS.some((tier) => tier === value);
}

function decimalString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,18})?$/.test(trimmed)) return null;
  return trimmed;
}

export function parseVerificationLimits(raw: unknown): VerificationLimitConfig {
  if (raw == null) return { status: 'absent' };
  if (typeof raw === 'string' && raw.trim() === '') return { status: 'absent' };
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      return { status: 'invalid' };
    }
  }
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) return { status: 'invalid' };
  const body = parsed as Record<string, unknown>;
  if (typeof body.currency !== 'string' || !/^[A-Za-z]{3}$/.test(body.currency)) return { status: 'invalid' };
  const currency = body.currency.toUpperCase();
  if (body.tiers == null || typeof body.tiers !== 'object' || Array.isArray(body.tiers)) return { status: 'invalid' };
  const tiersIn = body.tiers as Record<string, unknown>;
  const tiers = {} as Record<VerificationTier, TierCaps>;
  for (const tier of VERIFICATION_TIERS) {
    const row = tiersIn[tier];
    if (row == null || typeof row !== 'object' || Array.isArray(row)) return { status: 'invalid' };
    const cells = row as Record<string, unknown>;
    const keys = Object.keys(cells);
    if (keys.length !== 4 || keys.some((key) => !AMOUNT_KEY.test(key))) return { status: 'invalid' };
    const orderMin = decimalString(cells.orderMin);
    const orderMax = decimalString(cells.orderMax);
    const dailyMax = decimalString(cells.dailyMax);
    const lifetimeMax = decimalString(cells.lifetimeMax);
    if (!orderMin || !orderMax || !dailyMax || !lifetimeMax) return { status: 'invalid' };
    let caps: TierCaps;
    try {
      caps = {
        orderMin: parseAmount(orderMin),
        orderMax: parseAmount(orderMax),
        dailyMax: parseAmount(dailyMax),
        lifetimeMax: parseAmount(lifetimeMax),
      };
    } catch {
      return { status: 'invalid' };
    }
    if (compare(caps.orderMin, caps.orderMax) > 0) return { status: 'invalid' };
    if (compare(caps.orderMax, caps.dailyMax) > 0) return { status: 'invalid' };
    if (compare(caps.dailyMax, caps.lifetimeMax) > 0) return { status: 'invalid' };
    tiers[tier] = caps;
  }
  if (Object.keys(tiersIn).some((key) => !isVerificationTier(key))) return { status: 'invalid' };
  return { status: 'active', currency, tiers };
}

export type LimitRefusal =
  | 'p2p.verification_limits_invalid'
  | 'p2p.verification_level_unwired'
  | 'p2p.verification_limit_currency'
  | 'p2p.verification_order_min'
  | 'p2p.verification_order_max'
  | 'p2p.verification_daily_limit'
  | 'p2p.verification_lifetime_limit';

export function verificationBuyRefusal(
  config: VerificationLimitConfig,
  input: {
    tier: string | undefined;
    fiatCurrency: string;
    fiatAmount: Amount;
    dailyUsed: Amount;
    lifetimeUsed: Amount;
  },
): LimitRefusal | null {
  if (config.status === 'absent') return null;
  if (config.status === 'invalid') return 'p2p.verification_limits_invalid';
  if (!isVerificationTier(input.tier)) return 'p2p.verification_level_unwired';
  if (input.fiatCurrency.toUpperCase() !== config.currency) return 'p2p.verification_limit_currency';
  const caps = config.tiers[input.tier];
  if (compare(input.fiatAmount, caps.orderMin) < 0) return 'p2p.verification_order_min';
  if (compare(input.fiatAmount, caps.orderMax) > 0) return 'p2p.verification_order_max';
  if (compare(add(input.dailyUsed, input.fiatAmount), caps.dailyMax) > 0) return 'p2p.verification_daily_limit';
  if (compare(add(input.lifetimeUsed, input.fiatAmount), caps.lifetimeMax) > 0) return 'p2p.verification_lifetime_limit';
  return null;
}

export type BuyAdRangeRefusal = Exclude<LimitRefusal, 'p2p.verification_daily_limit' | 'p2p.verification_lifetime_limit'>;

const AMOUNT_REFUSALS: ReadonlySet<LimitRefusal> = new Set([
  'p2p.verification_order_min',
  'p2p.verification_order_max',
  'p2p.verification_daily_limit',
  'p2p.verification_lifetime_limit',
]);

export function buyAdRangeRefusal(
  config: VerificationLimitConfig,
  input: { tier: string | undefined; fiatCurrency: string; priceType: 'fixed' | 'float'; price: Amount; minAmt: Amount; maxAmt: Amount },
): { code: BuyAdRangeRefusal; caps?: TierCaps; currency?: string } | null {
  if (config.status === 'absent') return null;
  const at = (fiatAmount: Amount) =>
    verificationBuyRefusal(config, { tier: input.tier, fiatCurrency: input.fiatCurrency, fiatAmount, dailyUsed: ZERO, lifetimeUsed: ZERO });
  const general = at(ZERO);
  if (general && !AMOUNT_REFUSALS.has(general)) return { code: general as BuyAdRangeRefusal };
  if (config.status !== 'active' || input.priceType !== 'fixed' || !isVerificationTier(input.tier)) return null;
  for (const amount of [input.minAmt, input.maxAmt]) {
    const code = at(quantiseFiat(mul(amount, input.price, 'half-up'), input.fiatCurrency));
    if (code === 'p2p.verification_order_min' || code === 'p2p.verification_order_max') {
      return { code, caps: config.tiers[input.tier], currency: config.currency };
    }
  }
  return null;
}

export function remaining(cap: Amount, used: Amount): Amount {
  return compare(used, cap) >= 0 ? ZERO : sub(cap, used);
}
