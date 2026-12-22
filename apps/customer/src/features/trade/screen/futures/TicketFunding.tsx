import type { KeyValueRow } from '@intafaced/ui/lit/templates';
import { useNow } from '../../../../shared/outside';
import type { VenueMarket } from '../../venue-api';
import { countdown } from './ContractStrip';
import { fundingDirection, intervalText } from './venue-funding-logic';
import { venueFundingCopy } from './venue-funding-copy';
import { percentOf } from './venue-risk-logic';

function NextFunding({ at, whole }: { at: string; whole: boolean }) {
  const { t } = venueFundingCopy.useCopy();
  const left = countdown(at, useNow(1_000));
  return (
    <time dateTime={at}>
      {left === null ? t(whole ? 'Next sentence now' : 'Next now') : t(whole ? 'Next sentence' : 'Next in', { time: left })}
    </time>
  );
}

export function useTicketFundingRow(market: VenueMarket, side: 'buy' | 'sell', desktop = false): KeyValueRow {
  const { t } = venueFundingCopy.useCopy();
  if (!market.funding.known)
    return desktop
      ? { label: t('Ticket funding'), value: t('Ticket funding unavailable'), note: t('Ticket funding why'), unset: true }
      : { label: t('Ticket funding'), value: t('Ticket funding unpublished'), unset: true };
  const funding = market.funding.value;
  const direction = fundingDirection(funding.rate, side);
  const holder = side === 'buy' ? 'long' : 'short';
  const rate = { percent: percentOf(funding.rate), every: intervalText(funding.intervalSeconds) };
  if (desktop)
    return {
      label: t('Ticket funding'),
      value: (
        <span data-testid="venue-ticket-funding" data-value={funding.rate}>
          {t('Rate per', rate)}
        </span>
      ),
      note: (
        <>
          {t(`Funding ${holder} ${direction}`)} <NextFunding at={funding.nextFundingAt} whole />
        </>
      ),
    };
  return {
    label: t('Ticket funding'),
    value: (
      <span data-testid="venue-ticket-funding" data-value={funding.rate}>
        {t('Rate value', rate)}
        {', '}
        <NextFunding at={funding.nextFundingAt} whole={false} />
      </span>
    ),
    note: t(`Ticket funding ${holder} ${direction}`),
  };
}
