import { formatAmount, parseAmount } from '../../../../shared/money';
import { marketFeeRate } from '@intafaced/venue-contracts';
import type { VenueFeeRates, VenueMarket } from '../../venue-api';

export interface FeeWait {
  readonly detail: string | null;
}

type Rate = VenueFeeRates['makerFeeBps'];

function chargedOn(market: VenueMarket, own: Rate): Rate {
  if (!own.known || !market.feeTerms?.known) return { known: false };
  const { feeTimes, rebateTimes } = market.feeTerms.value;
  const terms = { known: true, value: { feeTimes: parseAmount(feeTimes), rebateTimes: parseAmount(rebateTimes) } } as const;
  const rate = marketFeeRate({ known: true, value: parseAmount(own.value) }, terms);
  return rate.known ? { known: true, value: formatAmount(rate.value) } : rate;
}

/** Each perpetual's fee for this account: its own rate times the market's own terms. A market whose terms aren't known keeps no fee. */
export function withOwnRates(perps: readonly VenueMarket[], own: VenueFeeRates | null): VenueMarket[] {
  if (!own) return [...perps];
  return perps.map((m) =>
    m.kind !== 'perpetual' || (m.makerFeeBps.known && m.takerFeeBps.known)
      ? m
      : {
          ...m,
          makerFeeBps: m.makerFeeBps.known ? m.makerFeeBps : chargedOn(m, own.makerFeeBps),
          takerFeeBps: m.takerFeeBps.known ? m.takerFeeBps : chargedOn(m, own.takerFeeBps),
        },
  );
}
