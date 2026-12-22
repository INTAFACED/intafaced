import { useMemo, useState } from 'react';
import { Coin, Key, Pane, PaneEmpty, PaneTabs, Pairs, Stats, type Pair, type Stat } from '@intafaced/ui/app';
import {
  useVenueMarketStates,
  useVenueSparklines,
  useVenueTickers,
  venueModeOf,
  type VenueMarketState,
  type VenueModeKey,
  type VenueTickersRead,
} from '../../../data/venue-market-states';
import { compareDecimal, dec, str, sumOf } from '../../../data/decimal';
import { direction, fmtAmount, fmtPct, fmtPrice, fmtUsd } from '../../../data/format';
import type { Decimal, Loadable } from '../../../data/types';
import { coinHref } from '../../../app/navigation';
import { MarketSpark } from '../../../shared/MarketSpark';
import { maintenanceOf } from '../../../shared/market-maintenance';
import { clockTime } from '../../../shared/time';
import { usePreferences } from '../../../shared/preferences';
import { wayInDeskCopy } from './way-in-desk-copy';

type Kind = 'all' | 'perpetual' | 'spot';
type Line = { market: VenueMarketState; ticker: VenueTickersRead['value'][string] | undefined; mode: VenueModeKey | null };

const DOLLARS = new Set(['USD', 'USDC', 'USDT']);
const SPARKS = 18;
const trendOf = (value: Decimal | null | undefined): 'gain' | 'loss' | 'flat' => {
  const way = direction(value);
  return way === 'up' ? 'gain' : way === 'down' ? 'loss' : 'flat';
};
const MODES: readonly VenueModeKey[] = ['OPEN', 'LIMIT_ONLY', 'REDUCE_ONLY', 'CANCEL_ONLY', 'PRELAUNCH', 'HALTED', 'DELISTING'];

function quoted(value: Decimal | null | undefined, quote: string): string {
  if (dec(value) === null) return fmtUsd(null);
  return DOLLARS.has(quote) ? fmtUsd(value, { compact: true }) : `${fmtAmount(value, { compact: true, places: 2 })} ${quote}`;
}

function fundingPlaces(rate: Decimal | null | undefined): number {
  const fraction = typeof rate === 'string' ? (rate.split('.')[1] ?? '').replace(/0+$/, '') : '';
  return Math.max(4, fraction.length - 2);
}

function byVolume(a: Line, b: Line): number {
  return -(compareDecimal(a.ticker?.quoteVolume, b.ticker?.quoteVolume) ?? (a.ticker?.quoteVolume ? 1 : b.ticker?.quoteVolume ? -1 : 0));
}

export function useLiveMarkets() {
  const states = useVenueMarketStates();
  const tickers = useVenueTickers();
  const lines = useMemo<Line[]>(() => {
    if (states.status !== 'ready') return [];
    const map = tickers.status === 'ready' ? tickers.data.value : {};
    return states.data.value.markets.map((market) => ({ market, ticker: map[market.symbol], mode: venueModeOf(market) })).sort(byVolume);
  }, [states, tickers]);
  return { states, tickers, lines };
}

export type LiveMarkets = ReturnType<typeof useLiveMarkets>;

function failed(load: Loadable<unknown>): boolean {
  return load.status === 'error' || load.status === 'refused';
}

export function MarketsTape({ live }: { live: LiveMarkets }) {
  const { t } = wayInDeskCopy.useCopy();
  const { states, tickers, lines } = live;
  if (states.status !== 'ready') return null;
  const venue = states.data.value.venue.displayName;
  const open = lines.filter((line) => line.mode === 'OPEN').length;
  const moved = lines.filter((line) => dec(line.ticker?.changePct) !== null);
  const rise = moved.reduce<Line | null>(
    (best, line) => (best && (compareDecimal(line.ticker?.changePct, best.ticker?.changePct) ?? 0) <= 0 ? best : line),
    null,
  );
  const fall = moved.reduce<Line | null>(
    (best, line) => (best && (compareDecimal(line.ticker?.changePct, best.ticker?.changePct) ?? 0) >= 0 ? best : line),
    null,
  );
  const volumes = lines.flatMap((line) => {
    const value = dec(line.ticker?.quoteVolume);
    return value !== null && DOLLARS.has(line.market.quoteAsset) ? [value] : [];
  });
  const known = tickers.status === 'ready' && volumes.length > 0;
  const move = (line: Line | null): Stat['value'] =>
    line ? (
      <>
        {line.market.symbol} <span data-trend={trendOf(line.ticker?.changePct)}>{fmtPct(line.ticker?.changePct)}</span>
      </>
    ) : (
      t('noneKnown')
    );
  const items: Stat[] = [
    { key: 'venue', label: t('venue'), value: venue, sub: states.data.value.test ? t('test') : undefined },
    { key: 'open', label: t('marketsOpen'), value: t('openOf', { open, total: lines.length }) },
    { key: 'volume', label: t('volumeAll'), value: known ? fmtUsd(str(sumOf(volumes)), { compact: true }) : t('noneKnown') },
    { key: 'rise', label: t('topGain'), value: move(rise) },
    { key: 'fall', label: t('topFall'), value: move(fall) },
  ];
  return (
    <div className="wy-tape">
      <Stats items={items} label={t('liveMarkets')} />
    </div>
  );
}

export function MarketsTable({ live, rows }: { live: LiveMarkets; rows?: number }) {
  const { t } = wayInDeskCopy.useCopy();
  const { timeZone } = usePreferences();
  const [kind, setKind] = useState<Kind>('all');
  const { states, tickers, lines } = live;
  const shown = (kind === 'all' ? lines : lines.filter((line) => line.market.kind === kind)).slice(0, rows);
  const symbols = shown.slice(0, SPARKS).map((line) => line.market.symbol);
  const sparks = useVenueSparklines(symbols);
  const venue = states.status === 'ready' ? states.data.value.venue.displayName : null;
  const test = states.status === 'ready' && states.data.value.test;
  const count = (k: Exclude<Kind, 'all'>) => lines.filter((line) => line.market.kind === k).length;
  const perps = lines.filter((line) => line.market.kind === 'perpetual');
  const interest = perps.some((line) => dec(line.market.openInterest) !== null);
  const funding = perps.some((line) => dec(line.market.funding1h) !== null);
  const tabs = (
    <PaneTabs
      label={t('liveMarkets')}
      value={kind}
      onChange={setKind}
      tabs={[
        { id: 'all', label: t('all'), count: lines.length },
        { id: 'perpetual', label: t('perps'), count: count('perpetual') },
        { id: 'spot', label: t('spot'), count: count('spot') },
      ]}
      tools={
        states.status === 'ready' ? (
          <span className="wy-asof">
            {test && <b className="wy-test">{t('test')}</b>}
            {t('asOf', { time: clockTime(Date.parse(states.data.asOf), timeZone) })}
          </span>
        ) : undefined
      }
    />
  );
  let body;
  if (states.status === 'loading' || (states.status === 'ready' && tickers.status === 'loading'))
    body = (
      <p className="wy-quiet" role="status">
        {t('loading')}
      </p>
    );
  else if (failed(states))
    body = (
      <PaneEmpty
        action={
          states.status === 'error' ? (
            <Key variant="line" onClick={states.retry}>
              {t('retry')}
            </Key>
          ) : undefined
        }
      >
        {t('unavailable')}
      </PaneEmpty>
    );
  else if (lines.length === 0) body = <PaneEmpty>{t('empty')}</PaneEmpty>;
  else
    body = (
      <table className="app-table wy-markets" aria-label={t('liveMarkets')}>
        <thead>
          <tr>
            <th scope="col">{t('market')}</th>
            <th scope="col">{t('last')}</th>
            <th scope="col">{t('change')}</th>
            <th scope="col" data-wide="">
              {t('low')}
            </th>
            <th scope="col" data-wide="">
              {t('high')}
            </th>
            <th scope="col">{t('volume')}</th>
            {interest && (
              <th scope="col" data-wide="">
                {t('openInterest')}
              </th>
            )}
            {funding && (
              <th scope="col" data-wide="">
                {t('funding')}
              </th>
            )}
            <th scope="col">{t('trend')}</th>
            <th scope="col">{t('state')}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(({ market, ticker, mode }) => {
            const line = sparks.status === 'ready' ? sparks.data[market.symbol] : undefined;
            const perp = market.kind === 'perpetual';
            return (
              <tr key={market.symbol}>
                <th scope="row">
                  <a href={coinHref(market.baseAsset, false)}>
                    <Coin asset={market.baseAsset} />
                    <b>{market.baseAsset}</b>
                    <small>{perp ? t('perp') : `${t('spotKind')} · ${market.quoteAsset}`}</small>
                  </a>
                </th>
                <td className="app-num">{fmtPrice(ticker?.last ?? ticker?.mark, market.tickSize)}</td>
                <td className="app-num" data-trend={trendOf(ticker?.changePct)}>
                  {fmtPct(ticker?.changePct)}
                </td>
                <td className="app-num" data-wide="">
                  {fmtPrice(ticker?.low, market.tickSize)}
                </td>
                <td className="app-num" data-wide="">
                  {fmtPrice(ticker?.high, market.tickSize)}
                </td>
                <td className="app-num">{quoted(ticker?.quoteVolume, market.quoteAsset)}</td>
                {interest && (
                  <td className="app-num" data-wide="">
                    {perp ? quoted(market.openInterest, market.quoteAsset) : fmtUsd(null)}
                  </td>
                )}
                {funding && (
                  <td className="app-num" data-wide="" data-trend={perp ? trendOf(market.funding1h) : undefined}>
                    {perp ? fmtPct(market.funding1h, { places: fundingPlaces(market.funding1h) }) : fmtUsd(null)}
                  </td>
                )}
                <td className="wy-spark">
                  {line ? (
                    <MarketSpark points={line.closes} times={line.times} opening={line.opening} trend={trendOf(ticker?.changePct)} />
                  ) : (
                    <span className="wy-quiet">{t('noTrend')}</span>
                  )}
                </td>
                <td data-mode={mode ?? 'unknown'}>{mode ? t(mode) : t('unknownState')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  return (
    <Pane title={t('liveMarkets')} sub={venue ? t('marketsSub', { venue }) : t('marketsSubUnnamed')} fill flush testId="live-markets">
      {tabs}
      {body}
    </Pane>
  );
}

export function MarketStates({ live }: { live: LiveMarkets }) {
  const { t } = wayInDeskCopy.useCopy();
  const { states, lines } = live;
  const modes = MODES.map((mode) => ({ mode, count: lines.filter((line) => line.mode === mode).length })).filter(
    (row, index) => row.count > 0 || index === 0,
  );
  const unreported = lines.filter((line) => line.mode === null).length;
  const reported = lines.filter((line) => line.market.upcomingMaintenance && line.market.upcomingMaintenance.status !== 'unavailable');
  const planned = reported.filter((line) => maintenanceOf(line.market.upcomingMaintenance) !== null).length;
  const total: Pair = { key: 'total', label: t('all'), value: lines.length, kind: 'total' };
  const items: Pair[] = [
    ...modes.map((row) => ({ key: row.mode, label: t(row.mode), value: row.count })),
    ...(unreported > 0 ? [{ key: 'unreported', label: t('unknownState'), value: unreported }] : []),
    { key: 'maintenance', label: t('maintenance'), value: reported.length > 0 ? planned : t('noneKnown') },
    total,
  ];
  return (
    <Pane title={t('statesTitle')} sub={t('statesSub')}>
      {states.status === 'ready' ? <Pairs items={items} /> : <PaneEmpty>{failed(states) ? t('unavailable') : t('loading')}</PaneEmpty>}
    </Pane>
  );
}
