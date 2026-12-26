import { formatAmount, parseAmount } from '../../../../shared/money';
import { marketFeeRate } from '@intafaced/venue-contracts';
import type { VenueFeeRates, VenueMarket } from '../../venue-api';

type Rate = VenueFeeRates['makerFeeBps'];

function chargedOn(its: Terms, own: Rate): Rate {
  if (!own.known || !its.known) return { known: false };
  const { feeTimes, rebateTimes } = its.value;
  const terms = { known: true, value: { feeTimes: parseAmount(feeTimes), rebateTimes: parseAmount(rebateTimes) } } as const;
  const rate = marketFeeRate({ known: true, value: parseAmount(own.value) }, terms);
  return rate.known ? { known: true, value: formatAmount(rate.value) } : rate;
}

interface Once<O, R> {
  readonly own: O;
  readonly is: R;
}
/** What came of one thing and the account's own rates, for as long as both are the same two objects. */
function once<K extends object, O, R>(work: (of: K, own: O) => R): (of: K, own: O) => R {
  const seen = new WeakMap<K, Once<O, R>>();
  return (of, own) => {
    const known = seen.get(of);
    if (known && known.own === own) return known.is;
    const is = work(of, own);
    seen.set(of, { own, is });
    return is;
  };
}
type Terms = NonNullable<VenueMarket['feeTerms']>;
const [makers, takers] = [once<Terms, Rate, Rate>(chargedOn), once<Terms, Rate, Rate>(chargedOn)];
const NOT_KNOWN: Rate = { known: false };

const withRates = once((m: VenueMarket, own: VenueFeeRates): VenueMarket => ({
  ...m,
  makerFeeBps: m.makerFeeBps.known ? m.makerFeeBps : m.feeTerms ? makers(m.feeTerms, own.makerFeeBps) : NOT_KNOWN,
  takerFeeBps: m.takerFeeBps.known ? m.takerFeeBps : m.feeTerms ? takers(m.feeTerms, own.takerFeeBps) : NOT_KNOWN,
}));

/**
 * Each perpetual's fee for this account: its own rate times the market's own terms. A market whose terms aren't known keeps no fee. This is asked at every
 * new price, and a price changes no fee: a market that stayed the same object comes back as the same object too.
 */
export function withOwnRates(perps: readonly VenueMarket[], own: VenueFeeRates | null): VenueMarket[] {
  if (!own) return [...perps];
  return perps.map((m) => (m.kind !== 'perpetual' || (m.makerFeeBps.known && m.takerFeeBps.known) ? m : withRates(m, own)));
}
