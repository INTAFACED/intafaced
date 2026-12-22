import { useMemo } from 'react';
import { UNKNOWN, direction, fmtPct, fmtPrice, useVenueTickers, venuePrices } from '../../../../data';
import { useNow } from '../../../../shared/outside';
import { countdown } from '../futures/ContractStrip';
import { intervalText } from '../futures/venue-funding-logic';
import { percentOf } from '../futures/venue-risk-logic';
import { missingOf } from './asset-figures';
import { FiguresStrip } from './FiguresStrip';
import { StripMarkets, type StripProps } from './StripMarkets';
import { perpStripCopy } from './strip-copy';
import { clockTime } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import { useSummit } from '../summit/summit-context';

export function PerpStrip(props: StripProps) {
  return useSummit() ? <LiveFigures {...props} /> : <PhoneStrip {...props} />;
}

function LiveFigures(props: StripProps) {
  return <FiguresStrip {...props} read={useVenueTickers()} />;
}

function PhoneStrip({ market, perps, choose, layer }: StripProps) {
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
        <StripMarkets market={market} perps={perps} choose={choose} layer={layer} />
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
