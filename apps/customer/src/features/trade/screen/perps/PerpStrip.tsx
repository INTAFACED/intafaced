import { useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import { Menu } from '@intafaced/ui/lit';
import { UNKNOWN, direction, fmtPct, fmtPrice, useVenueTickers, venuePrices } from '../../../../data';
import { useNow } from '../../../../shared/outside';
import type { VenueMarket } from '../../venue-api';
import { countdown } from '../futures/ContractStrip';
import { intervalText } from '../futures/venue-funding-logic';
import { percentOf } from '../futures/venue-risk-logic';
import { missingOf } from './asset-figures';
import { majorsFirst } from './markets-logic';
import { perpStripCopy } from './strip-copy';
import { clockTime } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';

export function PerpStrip({
  market,
  perps,
  choose,
  layer,
}: {
  market: VenueMarket;
  perps: readonly VenueMarket[];
  choose: (symbol: string) => void;
  layer: React.RefObject<HTMLElement | null>;
}) {
  const { timeZone } = usePreferences();
  const { t } = perpStripCopy.useCopy();
  const read = useVenueTickers();
  const tickers = useMemo(() => venuePrices(read), [read]);
  const change = tickers.status === 'ready' ? (tickers.data[market.symbol]?.changePct24h ?? null) : null;
  const funding = market.funding.known ? market.funding.value : null;
  const now = useNow(1_000);
  const left = funding ? countdown(funding.nextFundingAt, now) : null;
  return (
    <section className="lt-stack-tight lt-tight" aria-label={t('Strip', { symbol: market.symbol })} data-testid="perps-phone-strip">
      <span className="lt-row">
        <Menu
          tone="bare"
          size="sm"
          align="start"
          className="pd-strip-markets"
          testId="perps-strip-markets"
          container={layer}
          look={{ list: 'cc-interval-menu', item: 'cc-interval-option' }}
          triggerLabel={t('Change market', { symbol: market.symbol })}
          label={
            <>
              <strong data-testid="perps-strip-symbol">{market.symbol}</strong>
              <ChevronDown aria-hidden="true" />
            </>
          }
          items={majorsFirst(perps).map((one) => ({
            key: one.symbol,
            label: one.symbol,
            hint: one.mark.known ? fmtPrice(one.mark.value, one.tickSize) : UNKNOWN,
            chosen: one.symbol === market.symbol,
            onSelect: () => choose(one.symbol),
          }))}
        />
        <span className="lt-label">{t('Mark')}</span>
        <span
          className="lt-num"
          data-testid="perps-strip-mark"
          data-value={market.mark.known ? market.mark.value : undefined}
          title={market.mark.known ? undefined : t('Not published')}
        >
          {market.mark.known ? fmtPrice(market.mark.value, market.tickSize) : UNKNOWN}
        </span>
        <span
          className="lt-num"
          data-testid="perps-strip-change"
          data-sign={direction(change) ?? undefined}
          title={change === null ? `${t('Change')}: ${t(`Change ${missingOf(tickers.status)}`)}` : t('Change')}
        >
          {change === null ? UNKNOWN : fmtPct(change)}
        </span>
      </span>
      <span className="lt-row">
        <span className="lt-label">{t('Funding')}</span>
        <span className="lt-num" data-testid="perps-strip-funding" data-rate={funding?.rate}>
          {funding ? (
            <>
              {t('Rate', { percent: percentOf(funding.rate), every: intervalText(funding.intervalSeconds) })}{' '}
              <time dateTime={funding.nextFundingAt}>
                {left === null ? clockTime(funding.nextFundingAt, timeZone) : t('Next in', { time: left })}
              </time>
            </>
          ) : (
            t('Not published')
          )}
        </span>
      </span>
    </section>
  );
}
