import { div, formatAmount, mul, parseAmount, type Amount, type AmountString } from '@intafaced/ledger-client/money';
import type { UserVenueMarket } from '@intafaced/venue-contracts';

/** What the markets list reads of a perpetual: each a decimal string, null where the venue publishes none. */
export interface PerpFacts {
  /** The most leverage the venue allows, as a multiple ("40"). */
  readonly maxLeverage: AmountString | null;
  /** The venue's funding rate as a ratio per hour, whatever interval it settles on ("0.0000125"). */
  readonly funding1h: AmountString | null;
  /** The open contracts' value in the quote asset, at the venue's mark. */
  readonly openInterest: AmountString | null;
}

const HOUR_SECONDS = parseAmount('3600');
const BPS_PER_X = parseAmount('10000');

/**
 * A perpetual's facts for the markets list, worked from the venue's own market read, the one the desk shows them from.
 * Read only; a spot market has none.
 */
export function perpFactsOf(
  m: Pick<UserVenueMarket, 'kind' | 'maxLeverageBps' | 'mark' | 'funding'> & { readonly openInterest?: UserVenueMarket['openInterest'] },
): PerpFacts {
  if (m.kind !== 'perpetual') return { maxLeverage: null, funding1h: null, openInterest: null };
  const maxLeverage = m.maxLeverageBps === null ? null : div(parseAmount(String(m.maxLeverageBps)), BPS_PER_X);
  const funding1h = m.funding.known
    ? div(mul(m.funding.value.rate, HOUR_SECONDS), parseAmount(String(m.funding.value.intervalSeconds)))
    : null;
  const openInterest = m.openInterest?.known && m.mark.known ? mul(m.openInterest.value.size, m.mark.value) : null;
  const fmt = (value: Amount | null) => (value === null ? null : formatAmount(value));
  return { maxLeverage: fmt(maxLeverage), funding1h: fmt(funding1h), openInterest: fmt(openInterest) };
}
