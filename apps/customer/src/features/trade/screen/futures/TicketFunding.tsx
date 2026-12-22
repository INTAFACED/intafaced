import type { KeyValueRow } from '@intafaced/ui/lit/templates';
import { UNKNOWN } from '../../../../data';
import { useNow } from '../../../../shared/outside';
import type { VenueMarket } from '../../venue-api';
import { countdown } from './ContractStrip';
import { fundingDirection, intervalText } from './venue-funding-logic';
import { venueFundingCopy } from './venue-funding-copy';
import { percentOf } from './venue-risk-logic';

function NextFunding({ at }: { at: string }) {
  const { t } = venueFundingCopy.useCopy();
  const left = countdown(at, useNow(1_000));
  return <time dateTime={at}>{left === null ? t('Next now') : t('Next in', { time: left })}</time>;
}

export function useTicketFundingRow(market: VenueMarket, side: 'buy' | 'sell'): KeyValueRow {
  const { t } = venueFundingCopy.useCopy();
  if (!market.funding.known) {
    const unread = !market.mark.known;
    return { label: t('Ticket funding'), value: unread ? UNKNOWN : t('Ticket funding unpublished'), unset: true };
  }
  const funding = market.funding.value;
  const direction = fundingDirection(funding.rate, side);
  return {
    label: t('Ticket funding'),
    value: (
      <span data-testid="venue-ticket-funding" data-value={funding.rate}>
        {t('Rate value', { percent: percentOf(funding.rate), every: intervalText(funding.intervalSeconds) })}
        {', '}
        <NextFunding at={funding.nextFundingAt} />
      </span>
    ),
    note: t(`Ticket funding ${side === 'buy' ? 'long' : 'short'} ${direction}`),
  };
}
