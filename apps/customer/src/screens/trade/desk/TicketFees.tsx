import { rateShown } from '../../../features/trade/venue/fee-rates';
import { spotVenueCopy } from './venue-copy';
import type { TicketRates } from './ticket-fees';

/** The venue's maker and taker rates on the ticket, before review and before any wallet: each a percent, a rebate named. */
export function TicketFees({ rates }: { rates: TicketRates | null }) {
  const { t } = spotVenueCopy.useCopy();
  const rate = (bps: string) => {
    const shown = rateShown(bps);
    return shown.kind === 'zero' ? '0%' : shown.kind === 'rebate' ? t('Ticket rebate', { pct: shown.value }) : `${shown.value}%`;
  };
  return (
    <p className="lt-note lt-num" data-testid="venue-ticket-fees" data-source={rates?.source ?? 'none'}>
      {rates
        ? t(rates.source === 'market' ? 'Ticket fees market' : 'Ticket fees starting', {
            maker: rate(rates.makerFeeBps),
            taker: rate(rates.takerFeeBps),
          })
        : t('Ticket fees none')}
    </p>
  );
}
