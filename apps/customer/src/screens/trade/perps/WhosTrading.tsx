import { useState } from 'react';
import { Segmented } from '@intafaced/ui/lit';
import {
  ANALYTICS_WINDOWS,
  useMarketAnalytics,
  type AnalyticsWindow,
} from '../../../features/trade/market-analytics/market-analytics-read';
import { marketAnalyticsCopy } from '../../../features/trade/market-analytics/market-analytics-copy';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { assetCopy } from './asset-copy';
import { useDeskPlace, useScrolledTo } from './places';

const utc = (iso: string) => iso.slice(0, 16).replace('T', ' ');

/**
 * The market details panel's Who's trading tab, market analytics on the desk (J-cex-spot-14 #9): in a named window, what takers bought and sold of this market, the difference between them,
 * how many trades each side started and the price range, computed by svc-trade from the venue's public trade tape on
 * each read. A window always named; a refusal in its own words, never a figure made up.
 */
export function WhosTrading({ market }: { market: VenueMarket }) {
  const { t } = marketAnalyticsCopy.useCopy();
  const words = assetCopy.useCopy().t;
  const [window, setWindow] = useState<AnalyticsWindow>('1h');
  const read = useMarketAnalytics(market.symbol, window).resource;
  const data = read.status === 'ready' ? read.data : null;
  const base = market.baseAsset;
  const shown = useScrolledTo<HTMLDivElement>(useDeskPlace() === 'whos-trading');
  return (
    <div data-testid="perps-whos-trading" ref={shown}>
      <Segmented<AnalyticsWindow>
        label={t('window')}
        value={window}
        onChange={setWindow}
        options={ANALYTICS_WINDOWS.map((w) => ({ value: w, label: w, name: t(`window_${w}`) }))}
        marks={{ 'data-testid': 'perps-whos-windows' }}
      />
      {read.status === 'loading' ? (
        <p className="pds-note" role="status">
          {words('Whos reading')}
        </p>
      ) : read.status === 'failed' ? (
        <p className="pds-note" role="alert" data-testid="perps-whos-refused" data-code={read.failure.code ?? ''}>
          {read.failure.code === 'trade.venue.not_offered' || read.failure.code === 'trade.market_not_found'
            ? t('pairUnknownTitle')
            : t('failedBody')}
        </p>
      ) : data ? (
        <section className="scan-volume">
          <h3 className="scan-section-head" data-testid="perps-whos-window">
            {t('windowLine', { window: t(`window_${data.window}`), from: utc(data.from), to: utc(data.to) })}
          </h3>
          <dl className="volume-grid">
            {(
              [
                ['differential', t('differential'), `${data.aggressorDifferential} ${base}`],
                ['bought', t('bought'), `${data.buyVolume} ${base}`],
                ['sold', t('sold'), `${data.sellVolume} ${base}`],
                ['trades', t('trades'), String(data.trades)],
                ['split', t('tradesSplit', { buys: String(data.buyTrades), sells: String(data.sellTrades) }), ''],
                ['range', t('range'), data.high !== null && data.low !== null ? `${data.low} – ${data.high}` : t('rangeNone')],
              ] as const
            ).map(([key, label, value]) => (
              <div key={key} className="vol-pair" data-figure={key} data-testid={`perps-whos-${key}`}>
                <dt className="vol-label">{label}</dt>
                <dd className="vol-value lt-num">{value}</dd>
              </div>
            ))}
          </dl>
          {data.complete ? null : (
            <p className="pds-note" data-testid="perps-whos-partial">
              {t('partial', { from: utc(data.coveredFrom ?? data.from), to: utc(data.to) })}
            </p>
          )}
          <p className="pds-note">{t('differentialNote', { base })}</p>
        </section>
      ) : null}
    </div>
  );
}
