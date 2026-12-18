import { formatAmount, parseAmount } from '../../shared/money';

const DAYS_PER_YEAR = 365;
const DOLLAR_COINS = new Set(['USDT', 'USDC', 'USD']);
const SCALE_PLACES = 18;

export function displayPlaces(asset: string): number {
  return DOLLAR_COINS.has(asset) ? 2 : 8;
}

export type InterestEstimate = {
  interest: string;
  days: number;
  belowDisplay: boolean;
  smallest: string;
};

export function estimateInterest(input: {
  amount: string;
  aprBps: number;
  days: number;
  compounding?: 'simple' | 'daily';
  places?: number;
}): InterestEstimate | null {
  if (!Number.isInteger(input.aprBps) || input.aprBps < 0 || !Number.isInteger(input.days) || input.days <= 0) return null;
  let amount: bigint;
  try {
    amount = parseAmount(input.amount.trim());
  } catch {
    return null;
  }
  if (amount <= 0n) return null;
  let raw: bigint;
  if (input.compounding === 'daily') {
    let debt = amount;
    for (let day = 0; day < input.days; day++) debt += (debt * BigInt(input.aprBps)) / 10_000n / BigInt(DAYS_PER_YEAR);
    raw = debt - amount;
  } else {
    raw = (amount * BigInt(input.aprBps) * BigInt(input.days)) / (10_000n * BigInt(DAYS_PER_YEAR));
  }
  const places = Math.min(Math.max(input.places ?? 8, 0), SCALE_PLACES);
  const cut = 10n ** BigInt(SCALE_PLACES - places);
  const floored = (raw / cut) * cut;
  return {
    interest: formatAmount(floored),
    days: input.days,
    belowDisplay: raw > 0n && floored === 0n,
    smallest: formatAmount(cut),
  };
}

export function estimateDays(termDays: number | null): number {
  return termDays !== null && termDays > 0 ? termDays : DAYS_PER_YEAR;
}
