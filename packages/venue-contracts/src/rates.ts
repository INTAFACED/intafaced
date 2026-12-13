import type { Amount } from '@intafaced/ledger-client/money';

export interface FundingRate {
  readonly venueId: string;
  readonly symbol: string;
  readonly rate: Amount;
  readonly intervalSeconds: number;
  readonly nextFundingAt: Date;
  readonly markPrice: Amount | null;
  readonly indexPrice: Amount | null;
  readonly observedAt: Date;
}

export interface BorrowRate {
  readonly venueId: string;
  readonly asset: string;
  readonly hourlyRate: Amount;
  readonly available: Amount | null;
  readonly observedAt: Date;
}

export interface VenueTrade {
  readonly venueId: string;
  readonly symbol: string;
  readonly tradeId: string | null;
  readonly price: Amount;
  readonly amount: Amount;
  readonly takerSide: 'buy' | 'sell' | null;
  readonly tradedAt: Date;
  readonly observedAt: Date;
}

const SECONDS_PER_YEAR = 31_536_000;

export class FundingIntervalError extends Error {
  constructor(readonly intervalSeconds: unknown) {
    super(`funding interval ${describeInterval(intervalSeconds)} cannot be annualised — refused, not a zero rate`);
    this.name = 'FundingIntervalError';
  }
}

function describeInterval(intervalSeconds: unknown): string {
  if (intervalSeconds === undefined || intervalSeconds === null) return 'blank';
  if (typeof intervalSeconds === 'string' && intervalSeconds.trim() === '') return 'blank';
  if (typeof intervalSeconds === 'number' && Number.isNaN(intervalSeconds)) return 'NaN';
  return String(intervalSeconds);
}

function periodsPerYear(intervalSeconds: unknown): bigint | null {
  if (typeof intervalSeconds !== 'number' || !Number.isFinite(intervalSeconds) || intervalSeconds <= 0) {
    return null;
  }
  const periods = Math.floor(SECONDS_PER_YEAR / intervalSeconds);
  if (!Number.isSafeInteger(periods) || periods < 1) return null;
  return BigInt(periods);
}

export function annualisedFundingRate(funding: Pick<FundingRate, 'rate' | 'intervalSeconds'>): Amount {
  const periods = periodsPerYear(funding.intervalSeconds);
  if (periods === null) throw new FundingIntervalError(funding.intervalSeconds);
  return funding.rate * periods;
}
