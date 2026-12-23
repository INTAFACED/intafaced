import { add, compare, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { marketFeeRate, type MaybeKnown, type UserVenueFeeTerms, type VenueFeeRates } from '@intafaced/venue-contracts';
import { rateToBps } from './wire.js';
import type { Json } from './wire-json.js';

const ONE = parseAmount('1');
const TWO = parseAmount('2');
const GROWTH_MODE_TIMES = parseAmount('0.1');
const MAX_DEPLOYER_FEE_SCALE = parseAmount('10');

function decimalOf(raw: Json | undefined): Amount | null {
  if (typeof raw !== 'string') return null;
  try {
    return parseAmount(raw);
  } catch {
    return null;
  }
}

/**
 * External: what a market its deployer runs (HIP-3: stocks, indices, metals, oil) charges of the account's perpetual rate, from its own
 * `deployerFeeScale` and `growthMode`: a fee is multiplied by 1 + scale below a scale of 1 and by 2 × scale from there, growth mode
 * takes a tenth of either, and a rebate is only scaled by growth mode (Hyperliquid's "Fee formula for developers", read 23 Dec 2026, and
 * equal to the fees of public fills that day). `growthMode` is absent on a market that isn't in it. A scale outside the documented 0
 * to 10, or a growth mode that isn't a documented word, leaves the terms not known.
 */
export function deployedMarketTerms(market: { readonly [key: string]: Json }): MaybeKnown<UserVenueFeeTerms> {
  const scale = decimalOf(market.deployerFeeScale);
  const mode = market.growthMode ?? null;
  if (scale === null || compare(scale, ZERO) < 0 || compare(scale, MAX_DEPLOYER_FEE_SCALE) > 0) return { known: false };
  if (mode !== null && mode !== 'enabled') return { known: false };
  const growth = mode === 'enabled' ? GROWTH_MODE_TIMES : ONE;
  const deployed = compare(scale, ONE) < 0 ? add(ONE, scale) : mul(scale, TWO, 'ceil');
  return { known: true, value: { feeTimes: mul(growth, deployed, 'ceil'), rebateTimes: growth } };
}

/**
 * External: the account's own rates from `userFees`, before a market's terms. `activeReferralDiscount` isn't in the `user*Rate` figures:
 * the venue takes it off a fee, never off a rebate (the same formula). One that can't be read leaves every rate not known.
 */
export function accountFeeRates(fees: { readonly [key: string]: Json }): Readonly<Record<'spot' | 'perpetual', VenueFeeRates>> {
  const discount = fees.activeReferralDiscount === undefined ? ZERO : decimalOf(fees.activeReferralDiscount);
  const terms: MaybeKnown<UserVenueFeeTerms> =
    discount === null || compare(discount, ZERO) < 0 || compare(discount, ONE) > 0
      ? { known: false }
      : { known: true, value: { feeTimes: sub(ONE, discount), rebateTimes: ONE } };
  const own = (field: string): MaybeKnown<Amount> => {
    const rate = fees[field];
    return typeof rate === 'string' ? marketFeeRate({ known: true, value: rateToBps(rate) }, terms) : { known: false };
  };
  return {
    spot: { makerFeeBps: own('userSpotAddRate'), takerFeeBps: own('userSpotCrossRate') },
    perpetual: { makerFeeBps: own('userAddRate'), takerFeeBps: own('userCrossRate') },
  };
}
