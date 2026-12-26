import { div, formatAmount, mul, parseAmount, type Amount, type AmountString } from '@intafaced/ledger-client/money';
import type { UserVenueMarket } from '@intafaced/venue-contracts';

export interface PerpFacts {
  readonly maxLeverage: AmountString | null;
  readonly funding1h: AmountString | null;
  readonly funding: { readonly rate: AmountString; readonly intervalSeconds: number; readonly nextFundingAt: string } | null;
  readonly openInterest: AmountString | null;
}

const HOUR_SECONDS = parseAmount('3600');
const BPS_PER_X = parseAmount('10000');

export function perpFactsOf(
  m: Pick<UserVenueMarket, 'kind' | 'maxLeverageBps' | 'mark' | 'funding'> & { readonly openInterest?: UserVenueMarket['openInterest'] },
): PerpFacts {
  if (m.kind !== 'perpetual') return { maxLeverage: null, funding1h: null, funding: null, openInterest: null };
  const maxLeverage = m.maxLeverageBps === null ? null : div(parseAmount(String(m.maxLeverageBps)), BPS_PER_X);
  const funding1h = m.funding.known
    ? div(mul(m.funding.value.rate, HOUR_SECONDS), parseAmount(String(m.funding.value.intervalSeconds)))
    : null;
  const funding = m.funding.known
    ? {
        rate: formatAmount(m.funding.value.rate),
        intervalSeconds: m.funding.value.intervalSeconds,
        nextFundingAt: m.funding.value.nextFundingAt.toISOString(),
      }
    : null;
  const openInterest = m.openInterest?.known && m.mark.known ? mul(m.openInterest.value.size, m.mark.value) : null;
  const fmt = (value: Amount | null) => (value === null ? null : formatAmount(value));
  return { maxLeverage: fmt(maxLeverage), funding1h: fmt(funding1h), funding, openInterest: fmt(openInterest) };
}
