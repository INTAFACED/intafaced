import { More } from '../../../proto/box/Rows';
import { TRIAL } from '../../../proto/box/trial';
import { drawsSpark, MarketSpark } from '../../../shared/MarketSpark';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Coin, Note, Row, Rows, type Trend } from '@intafaced/ui/app';
import { coinCopy, coinName } from './copy';
import {
  ChartSourceContext,
  computeMovers,
  dec,
  isHiddenPath,
  marketName,
  marketVenue,
  num,
  sharedNames,
  useChartCandles,
  useVenueChartMarkets,
  type Loadable,
  type MarketRow,
  type TickerRow,
} from './deps';

const SparksOn = createContext(false);

function VenueSparks({ children }: { children: ReactNode }) {
  const read = useVenueChartMarkets();
  if (read.status !== 'ready') return <>{children}</>;
  return (
    <ChartSourceContext.Provider value={read.data}>
      <SparksOn.Provider value>{children}</SparksOn.Provider>
    </ChartSourceContext.Provider>
  );
}

function SparkScope({ venue, children }: { venue: boolean; children: ReactNode }) {
  return venue ? <VenueSparks>{children}</VenueSparks> : <SparksOn.Provider value>{children}</SparksOn.Provider>;
}

function DayLine({ symbol, trend }: { symbol: string; trend: Trend }) {
  const candles = useChartCandles(symbol, '1h', 24);
  if (candles.status !== 'ready') return null;
  const points = candles.data.map((candle) => (candle.filled ? null : candle.c));
  if (!drawsSpark(points)) return null;
  return (
    <MarketSpark points={points} times={candles.data.map((c) => c.t)} opening={candles.data.find((c) => !c.filled)?.o} trend={trend} />
  );
}

function MoverLine({ symbol, trend }: { symbol: string; trend: Trend }) {
  return useContext(SparksOn) ? <DayLine symbol={symbol} trend={trend} /> : null;
}

const SHOWN = 3;

export function AlsoMoving({
  asset,
  markets,
  perpetuals,
  tickers,
  venue,
}: {
  asset: string;
  markets: readonly MarketRow[];
  perpetuals: ReadonlySet<string>;
  tickers: Loadable<Readonly<Record<string, TickerRow>>>;
  venue: boolean;
}) {
  const copy = coinCopy.useCopy();
  const { t } = copy;
  const rows = useMemo(() => {
    if (tickers.status !== 'ready') return [];
    const others = markets.filter((m) => m.orderable && m.base !== asset);
    const { gainers, losers } = computeMovers(tickers.data, others, SHOWN);
    const size = (row: TickerRow) => {
      const pct = dec(row.changePct24h) ?? 0n;
      return pct < 0n ? -pct : pct;
    };
    return [...gainers, ...losers].sort((a, b) => (size(a) === size(b) ? 0 : size(a) > size(b) ? -1 : 1)).slice(0, SHOWN);
  }, [asset, markets, tickers]);
  const shared = useMemo(() => sharedNames(markets.map((m) => m.symbol)), [markets]);
  const kinds = useMemo(() => new Map(markets.map((m) => [m.symbol, m])), [markets]);
  return (
    <section className="app-panel" aria-labelledby="coin-movers-title" data-testid="coin-movers">
      <div className="app-panel__head">
        <h2 className="app-head" id="coin-movers-title">
          {t('Also moving')}
        </h2>
        <a className="app-link" href="/trade">
          <span>{t('All markets')}</span>
        </a>
      </div>
      {rows.length === 0 ? (
        <Note name={t(tickers.status === 'loading' ? 'Reading the markets' : 'Nothing else moved')} />
      ) : (
        <SparkScope venue={venue}>
          <Rows label={t('Also moving')}>
            {rows.map((row) => {
              const market = kinds.get(row.symbol);
              const base = market?.base ?? row.symbol;
              const pct = dec(row.changePct24h);
              const trend: Trend = pct === null || pct === 0n ? 'flat' : pct > 0n ? 'gain' : 'loss';
              const named = coinName(marketName(base), copy) ?? marketName(base);
              const desk = `/trade/futures/${encodeURIComponent(row.symbol)}`;
              const noCoinPage = marketVenue(row.symbol) !== null && !isHiddenPath(desk);
              return (
                <li key={row.symbol} data-row="mover" {...(TRIAL ? { className: 'bx-has-more', 'data-thing': `coin:${base}` } : {})}>
                  <Row
                    href={noCoinPage ? desk : `/coin/${encodeURIComponent(base)}`}
                    lead={<Coin asset={base} />}
                    name={shared.has(marketName(row.symbol)) ? row.symbol : marketName(row.symbol)}
                    sub={perpetuals.has(row.symbol) ? named : t('{name}, spot', { name: named })}
                    trailing={<MoverLine symbol={row.symbol} trend={trend} />}
                    value={num.price(row.last)}
                    note={num.percent(row.changePct24h)}
                    noteTrend={trend}
                  />
                  <More thing={`coin:${base}`} />
                </li>
              );
            })}
          </Rows>
        </SparkScope>
      )}
    </section>
  );
}
