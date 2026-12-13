import type { KeyValueRow } from '@intafaced/ui/lit/templates';
import { feeDrawn, ratePercent, type TicketSummary } from './ticket-summary';
import type { futuresVenueCopy } from './venue-copy';

type T = ReturnType<typeof futuresVenueCopy.useCopy>['t'];

export function feeRows(
  summary: Pick<TicketSummary, 'feeRole' | 'venueFee' | 'builderFee'> | null,
  t: T,
  quote: string,
  waits: string,
): KeyValueRow[] {
  const venue = summary?.venueFee ?? null;
  const role = summary?.feeRole ?? null;
  const builder = summary?.builderFee ?? null;
  return [
    {
      label: venue && role ? t(role === 'maker' ? 'Venue fee maker' : 'Venue fee taker', { pct: ratePercent(venue.bps) }) : t('Venue fee'),
      value: venue && role ? `${feeDrawn(venue.amount)} ${quote}` : waits,
    },
    {
      label: builder ? t('Builder fee', { pct: ratePercent(builder.bps) }) : t('Builder fee unset'),
      value: builder ? `${feeDrawn(builder.amount)} ${quote}` : summary ? t('Builder fee none') : waits,
    },
  ];
}
