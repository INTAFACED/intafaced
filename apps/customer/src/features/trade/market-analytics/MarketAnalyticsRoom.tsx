// volt-room: /trade/analytics/:pair
import { useMemo, useState } from 'react';
import { MonitorTemplate } from '@intafaced/ui/lit/templates';
import type { RoomState } from '@intafaced/ui/lit/templates';
import { navigate } from '../../../app/location';
import { useWhenSet } from '../../../shared/outside';
import { whosTradingHref } from '../../../screens/trade/perps/places';
import { useMarketAnalytics, ANALYTICS_WINDOWS, type AnalyticsWindow } from './market-analytics-read';
import { marketAnalyticsCopy } from './market-analytics-copy';

/**
 * Market analytics, /trade/analytics/:pair (SP-markets-data-03 b; J-cex-spot-14 #9), on the monitor template. A perpetual's
 * address opens the desk on that market with its market details panel on Who's trading, which shows the same figures; a
 * spot pair keeps this room until the spot desk takes spot markets. Figures as
 * `useMarketAnalytics` reads them: the venue's public trade tape when the user-venue door is on, else our own engine's.
 */

const utc = (iso: string) => iso.slice(0, 16).replace('T', ' ');

/** "BTC-USDT" from the address, as "BTC/USDT". */
export function symbolOf(pair: string): string {
  return pair.toUpperCase().replace(/[-_]/, '/');
}

/** "BTC/USDC" or "BTC-USDC" as the venue symbol "BTC-USDC". */
const venueSymbolOf = (pair: string): string => pair.toUpperCase().replace(/[/_]/g, '-');

/** A perpetual's address (`BTC-PERP`): the venue names every perpetual so. */
const isPerpetual = (pair: string) => venueSymbolOf(pair).endsWith('-PERP');

export function MarketAnalyticsRoom({ pair }: { pair: string }) {
  const perpetual = isPerpetual(pair);
  useWhenSet(perpetual ? venueSymbolOf(pair) : null, (symbol) => navigate(whosTradingHref(symbol), true));
  return perpetual ? null : <SpotAnalytics pair={pair} />;
}

function SpotAnalytics({ pair }: { pair: string }) {
  const { t } = marketAnalyticsCopy.useCopy();
  const symbol = symbolOf(pair);
  const base = symbol.split('/')[0] ?? symbol;
  const [window, setWindow] = useState<AnalyticsWindow>('1h');
  const read = useMarketAnalytics(pair, window);

  const state: RoomState = useMemo(() => {
    const r = read.resource;
    if (r.status === 'loading') return { kind: 'loading' };
    if (r.status === 'failed') {
      const code = r.failure.code ?? '';
      if (code === 'trade.market_not_found' || code === 'BadSymbol' || code === 'trade.venue.not_offered')
        return {
          kind: 'refused',
          refusal: { variant: 'refused', title: t('pairUnknownTitle'), body: t('pairUnknownBody'), reference: code },
        };
      if (code === 'trade.analytics_window_unset')
        return {
          kind: 'refused',
          refusal: { variant: 'refused', title: t('windowUnsetTitle'), body: t('windowUnsetBody'), reference: code },
        };
      return {
        kind: 'refused',
        refusal: { variant: 'unreachable', title: t('failedTitle'), body: t('failedBody'), reference: code || undefined },
      };
    }
    return { kind: 'ready' };
  }, [read.resource, t]);

  const data = read.resource.status === 'ready' ? read.resource.data : null;
  const figures = data
    ? [
        <div key="diff" data-testid="analytics-differential">
          <span>{t('differential')}</span>
          <strong>{data.aggressorDifferential}</strong>
          <span>{t('differentialNote', { base })}</span>
        </div>,
        <div key="bought" data-testid="analytics-bought">
          <span>{t('bought')}</span> <strong>{data.buyVolume}</strong>
        </div>,
        <div key="sold" data-testid="analytics-sold">
          <span>{t('sold')}</span> <strong>{data.sellVolume}</strong>
        </div>,
        <div key="trades" data-testid="analytics-trades">
          <span>{t('trades')}</span> <strong>{data.trades}</strong>
          <span>{t('tradesSplit', { buys: String(data.buyTrades), sells: String(data.sellTrades) })}</span>
        </div>,
      ]
    : [];

  return (
    <MonitorTemplate
      title={`${t('title')} · ${symbol}`}
      description={t('description')}
      state={state}
      mode="pro"
      figures={figures}
      actions={
        <div role="group" aria-label={t('window')} data-testid="analytics-windows">
          {ANALYTICS_WINDOWS.map((w) => (
            <button key={w} type="button" aria-pressed={w === window} onClick={() => setWindow(w)}>
              {t(`window_${w}`)}
            </button>
          ))}
        </div>
      }
      panels={
        data ? (
          <div>
            <p data-testid="analytics-window">
              {t('windowLine', { window: t(`window_${data.window}`), from: utc(data.from), to: utc(data.to) })}
            </p>
            {data.complete ? null : (
              <p data-testid="analytics-partial">{t('partial', { from: utc(data.coveredFrom ?? data.from), to: utc(data.to) })}</p>
            )}
            <p data-testid="analytics-range">
              {t('range')}: {data.high !== null && data.low !== null ? `${data.low} – ${data.high}` : t('rangeNone')}
            </p>
          </div>
        ) : null
      }
      explain={<p>{t('explain')}</p>}
    />
  );
}
