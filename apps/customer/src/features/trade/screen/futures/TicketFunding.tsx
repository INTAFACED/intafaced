import type { KeyValueRow } from '@intafaced/ui/lit/templates';
import { useNow } from '../../../../shared/outside';
import type { VenueMarket } from '../../venue-api';
import { countdown } from './ContractStrip';
import { fundingDirection, intervalText } from './venue-funding-logic';
import { venueFundingCopy } from './venue-funding-copy';
import { percentOf } from './venue-risk-logic';

/** The countdown to the venue's next funding, ticking each second in its own part so the ticket around it does not redraw. */
function NextFunding({ at }: { at: string }) {
  const { t } = venueFundingCopy.useCopy();
  const left = countdown(at, useNow(1_000));
  return <time dateTime={at}>{left === null ? t('Next now') : t('Next in', { time: left })}</time>;
}

/**
 * The ticket's funding line (intafaced issue 14857): the rate the venue publishes on the contract now, digit for digit, its
 * interval and a live countdown to the next payment, with what the position this order opens does with it at that rate.
 * The venue charges or pays it on the person's own venue account; INTAFACED holds none of it.
 */
export function useTicketFundingRow(market: VenueMarket, side: 'buy' | 'sell'): KeyValueRow {
  const { t } = venueFundingCopy.useCopy();
  if (!market.funding.known) return { label: t('Ticket funding'), value: t('Ticket funding unpublished'), unset: true };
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
