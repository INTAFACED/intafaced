import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';

export type FundingRateBoundCode =
  'trade.funding_rate_bound_unconfigured' | 'trade.funding_rate_bound_invalid' | 'trade.funding_rate_exceeds_max';

export class FundingRateBoundError extends Error {
  readonly code: FundingRateBoundCode;

  constructor(code: FundingRateBoundCode, message: string) {
    super(message);
    this.name = 'FundingRateBoundError';
    this.code = code;
  }
}

function parseFundingMaxAbsRate(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') return null;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new FundingRateBoundError(
      'trade.funding_rate_bound_invalid',
      `TRADE_FUTURES_FUNDING_MAX_ABS_RATE must be a positive absolute decimal string (no sign), got "${raw}"`,
    );
  }
  let value: Amount;
  try {
    value = parseAmount(trimmed);
  } catch {
    throw new FundingRateBoundError(
      'trade.funding_rate_bound_invalid',
      `TRADE_FUTURES_FUNDING_MAX_ABS_RATE is not a parseable ledger decimal: "${raw}"`,
    );
  }
  if (value <= 0n) {
    throw new FundingRateBoundError(
      'trade.funding_rate_bound_invalid',
      'TRADE_FUTURES_FUNDING_MAX_ABS_RATE must be > 0 — a zero max would refuse every rate including the legitimate ones',
    );
  }
  return formatAmount(value);
}

export function resolveFundingMaxAbsRateForBoot(input: {
  fundingMarketIds: readonly string[];
  maxAbsRateRaw: string | undefined;
}): string | null {
  const max = parseFundingMaxAbsRate(input.maxAbsRateRaw);
  if (input.fundingMarketIds.length > 0 && max === null) {
    throw new FundingRateBoundError(
      'trade.funding_rate_bound_unconfigured',
      'TRADE_FUTURES_FUNDING_MAX_ABS_RATE is required when TRADE_FUTURES_FUNDING_MARKET_IDS is non-empty. ' +
        'There is no product default for the ceiling (owner residual D2 / BUILD-STOP). ' +
        'Set a positive absolute period-rate decimal, or clear the funding market list.',
    );
  }
  return max;
}

function absAmount(a: Amount): Amount {
  return a < 0n ? -a : a;
}

export function assertFundingRateWithinBound(rate: string, maxAbsRate: string | null | undefined): void {
  if (maxAbsRate == null || maxAbsRate.trim() === '') {
    throw new FundingRateBoundError(
      'trade.funding_rate_bound_unconfigured',
      'TRADE_FUTURES_FUNDING_MAX_ABS_RATE is not set — refusing to apply a funding rate with no absolute magnitude bound ' +
        '(unpublished bound = refuse; owner residual D2, no invented product ceiling)',
    );
  }
  const maxCanonical = parseFundingMaxAbsRate(maxAbsRate);
  if (maxCanonical === null) {
    throw new FundingRateBoundError(
      'trade.funding_rate_bound_unconfigured',
      'TRADE_FUTURES_FUNDING_MAX_ABS_RATE is not set — refusing funding rate application',
    );
  }

  let rateAmt: Amount;
  try {
    rateAmt = parseAmount(rate.trim());
  } catch {
    throw new FundingRateBoundError('trade.funding_rate_bound_invalid', `funding rate must be a decimal string, got "${rate}"`);
  }

  const rateAbs = absAmount(rateAmt);
  const maxAmt = parseAmount(maxCanonical);
  if (rateAbs > maxAmt) {
    throw new FundingRateBoundError(
      'trade.funding_rate_exceeds_max',
      `funding rate |${formatAmount(rateAmt)}| exceeds TRADE_FUTURES_FUNDING_MAX_ABS_RATE ${maxCanonical} — refusing rather than charging ${formatAmount(rateAbs)} × notional`,
    );
  }
}
