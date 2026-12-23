import { compare, mul, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { MaybeKnown, UserVenueFeeTerms, VenueFeeRates } from './user-venue.js';

const ONE = parseAmount('1');

/** The terms of a market that charges the account's own rate as it is. */
export const ACCOUNT_RATE_TERMS: UserVenueFeeTerms = { feeTimes: ONE, rebateTimes: ONE };

/** A market whose terms aren't known has no known fee: the account's rate alone is never shown as that market's. */
export function marketFeeRate(rate: MaybeKnown<Amount>, terms: MaybeKnown<UserVenueFeeTerms> | undefined): MaybeKnown<Amount> {
  if (!rate.known || !terms?.known) return { known: false };
  const times = compare(rate.value, ZERO) > 0 ? terms.value.feeTimes : terms.value.rebateTimes;
  // Rounded up, so a fee is never shown below what is charged, nor a rebate above what is paid.
  return { known: true, value: mul(rate.value, times, 'ceil') };
}

export function marketFeeRates(rates: VenueFeeRates, terms: MaybeKnown<UserVenueFeeTerms> | undefined): VenueFeeRates {
  return { makerFeeBps: marketFeeRate(rates.makerFeeBps, terms), takerFeeBps: marketFeeRate(rates.takerFeeBps, terms) };
}
