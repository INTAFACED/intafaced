import { useState, type CSSProperties } from 'react';
import { ChipGroup, Coin, Pairs, Pane, PaneEmpty, Skel, Stats, type Pair, type Stat } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/visitor.css';
import { dates, marketName, num, type MarketRow } from '../../../../data';
import { useVenueDays, useVenueYear } from '../../../../data/venue-day';
import { useVenueMarketStates, useVenueTickers, type VenueMarketState } from '../../../../data/venue-market-states';
import { useVenuePublicBook } from '../../../../data/venue-public-book';
import { HistoryChart } from '../../../../shared/HistoryChart';
import { usePreferences } from '../../../../shared/preferences';
import { venueTradeCopy } from './copy';
import { visitorCopy } from './visitor-copy';
import { depthShares, moveShare, spreadShare, walkBook, type BookLevel } from './visitor-math';

type Span = 'day' | 'month' | 'year';
type Point = { openAt: string; closePrice: string };
type Depth = CSSProperties & Record<'--vm-depth', string>;

const BOOK_ROWS = 8;
const HOUR_ROWS = 12;
const LADDER = ['100', '500', '2500', '10000'] as const;

const priceOf = (market: Pick<MarketRow, 'tickSize' | 'quote'>, value: string | null | undefined) => num.marketPrice(market, value);
const bare = (market: Pick<MarketRow, 'tickSize'>, value: string | null | undefined) =>
  num.marketPrice({ tickSize: market.tickSize }, value);
const amountOf = (value: string | null | undefined) => num.volume(value, '').trim();

function trendOf(value: string | null | undefined): 'gain' | 'loss' | undefined {
  const trend = num.trend(value);
  return trend === 'flat' ? undefined : trend;
}

function useTicker(symbol: string) {
  const tickers = useVenueTickers();
  return { row: tickers.status === 'ready' ? tickers.data.value[symbol] : undefined, reading: tickers.status === 'loading' };
}

export function MarketStrip({ market }: { market: MarketRow }) {
  const { t } = visitorCopy.useCopy();
  const { row, reading } = useTicker(market.symbol);
  const book = useVenuePublicBook(market.symbol);
  const days = useVenueDays([market.symbol]);
  const day = days.status === 'ready' ? days.data[market.symbol] : undefined;
  const top = book.status === 'ready' ? book.data.value : null;
  const none = reading ? t('Reading') : t('Not reported');
  const known = (value: string | null | undefined, show: (value: string) => string) => (value == null || value === '' ? none : show(value));
  const bid = row?.bid ?? top?.bids[0]?.price;
  const ask = row?.ask ?? top?.asks[0]?.price;
  const spread = spreadShare(bid, ask);
  const items: Stat[] = [
    { key: 'last', label: t('Last price'), value: known(row?.last ?? row?.mark ?? day?.closes.at(-1), (v) => priceOf(market, v)) },
    {
      key: 'change',
      label: t('Change 24h'),
      value: known(row?.changePct, (v) => num.percent(v)),
      trend: trendOf(row?.changePct),
    },
    { key: 'high', label: t('High 24h'), value: known(row?.high ?? day?.high, (v) => priceOf(market, v)) },
    { key: 'low', label: t('Low 24h'), value: known(row?.low ?? day?.low, (v) => priceOf(market, v)) },
    { key: 'volume', label: t('Volume 24h'), value: known(row?.quoteVolume, (v) => num.volume(v, market.quote)) },
    { key: 'bid', label: t('Best bid'), value: known(bid, (v) => priceOf(market, v)) },
    { key: 'ask', label: t('Best ask'), value: known(ask, (v) => priceOf(market, v)) },
    { key: 'spread', label: t('Spread'), value: spread === null ? none : num.share(spread) },
  ];
  return (
    <div className="vm-strip" data-testid="visitor-strip">
      <Stats items={items} label={t('Market now')} />
    </div>
  );
}

export function PriceHistory({ market, facts = true }: { market: MarketRow; facts?: boolean }) {
  const { t } = venueTradeCopy.useCopy();
  const [span, setSpan] = useState<Span>('day');
  const asset = marketName(market.base);
  return (
    <Pane
      title={t('Price of', { asset })}
      count={t('Against USDC', { asset: market.quote })}
      testId="trade-history"
      tools={
        <ChipGroup
          label={t('Chart span')}
          chosen={span}
          onChoose={setSpan}
          options={[
            { id: 'day', label: t('24 h') },
            { id: 'month', label: t('30 days') },
            { id: 'year', label: t('1 year') },
          ]}
        />
      }
    >
      <div className="vm-chart">
        {span === 'day' ? (
          <DayLine market={market} asset={asset} facts={facts} />
        ) : (
          <LongLine market={market} asset={asset} span={span} facts={facts} />
        )}
      </div>
    </Pane>
  );
}

function DayLine({ market, asset, facts }: { market: MarketRow; asset: string; facts: boolean }) {
  const read = useVenueDays([market.symbol]);
  const candles = read.status === 'ready' ? (read.data[market.symbol]?.candles ?? []) : [];
  return <Line market={market} asset={asset} span="day" points={candles} reading={read.status === 'loading'} facts={facts} />;
}

function LongLine({ market, asset, span, facts }: { market: MarketRow; asset: string; span: 'month' | 'year'; facts: boolean }) {
  const read = useVenueYear(market.symbol);
  const candles = read.status === 'ready' ? read.data : [];
  return (
    <Line
      market={market}
      asset={asset}
      span={span}
      points={span === 'month' ? candles.slice(-30) : candles}
      reading={read.status === 'loading'}
      facts={facts}
    />
  );
}

function Line({
  market,
  asset,
  span,
  points,
  reading,
  facts,
}: {
  market: MarketRow;
  asset: string;
  span: Span;
  points: readonly Point[];
  reading: boolean;
  facts: boolean;
}) {
  const { t } = venueTradeCopy.useCopy();
  const { timeZone } = usePreferences();
  if (reading) return <Skel rows={4} label={t('Price of', { asset })} />;
  if (points.length < 2)
    return (
      <div className="vm-nohistory">
        <PaneEmpty>{t('No price history', { asset })}</PaneEmpty>
        {facts ? <MarketFacts market={market} /> : null}
      </div>
    );
  return (
    <HistoryChart
      key={span}
      kind="market"
      quote={market.quote}
      tickSize={market.tickSize}
      label={t(span === 'day' ? 'Price over a day' : span === 'month' ? 'Price over a month' : 'Price over a year', { asset })}
      points={points.map((p) => ({
        value: p.closePrice,
        at: dates.stamp(p.openAt, timeZone),
        time: Date.parse(p.openAt),
        tick: span === 'day' ? dates.clock(p.openAt, timeZone, { bare: true }) : dates.day(p.openAt, timeZone),
      }))}
    />
  );
}

export function useMarketFacts(market: MarketRow): Pair[] {
  const { t } = visitorCopy.useCopy();
  const { timeZone } = usePreferences();
  const perp = market.symbol.endsWith('-PERP');
  return [
    { key: 'pair', label: t('Pair'), value: marketName(market.symbol) },
    { key: 'kind', label: t('Kind'), value: t(perp ? 'Kind perp' : 'Kind spot') },
    { key: 'quote', label: t('Priced in'), value: market.quote },
    {
      key: 'state',
      label: t('State'),
      value: t(market.limitOnly ? 'State limit' : market.orderable || perp ? 'State open' : 'State paused'),
    },
    { key: 'tick', label: t('Price step'), value: `${num.exactPrice(market.tickSize)} ${market.quote}` },
    { key: 'lot', label: t('Amount step'), value: `${num.exact(market.lotSize)} ${marketName(market.base)}` },
    {
      key: 'min',
      label: t('Smallest order'),
      value: market.minAmount ? `${num.exact(market.minAmount)} ${marketName(market.base)}` : t('Not reported'),
    },
    { key: 'listed', label: t('Listed since'), value: market.listedAt ? dates.day(market.listedAt, timeZone) : t('Not reported') },
  ];
}

function MarketFacts({ market }: { market: MarketRow }) {
  const { t } = visitorCopy.useCopy();
  return <Pairs items={useMarketFacts(market)} label={t('Known', { pair: marketName(market.symbol) })} />;
}

export function FactsPane({ market }: { market: MarketRow }) {
  const { t } = visitorCopy.useCopy();
  return (
    <Pane title={t('Known', { pair: marketName(market.symbol) })} sub={t('Known sub')} testId="visitor-facts">
      <MarketFacts market={market} />
    </Pane>
  );
}

export function PublicBook({ market }: { market: MarketRow }) {
  const { t } = visitorCopy.useCopy();
  const read = useVenuePublicBook(market.symbol);
  const base = marketName(market.base);
  const book = read.status === 'ready' ? read.data.value : null;
  const asks = book ? book.asks.slice(0, BOOK_ROWS) : [];
  const bids = book ? book.bids.slice(0, BOOK_ROWS) : [];
  const spread = spreadShare(bids[0]?.price, asks[0]?.price);
  const rows = (levels: readonly BookLevel[], side: 'ask' | 'bid') => {
    const shares = depthShares(levels);
    const lines = levels.map((level, i) => ({ level, share: shares[i]! }));
    return (side === 'ask' ? [...lines].reverse() : lines).map(({ level, share }) => {
      const style: Depth = { '--vm-depth': `${share.permille / 10n}%` };
      return (
        <tr key={side + level.price} data-side={side} style={style}>
          <td className="app-num" data-trend={side === 'ask' ? 'loss' : 'gain'}>
            {bare(market, level.price)}
          </td>
          <td className="app-num">{num.coin(level.amount)}</td>
          <td className="app-num">{amountOf(share.total)}</td>
        </tr>
      );
    });
  };
  let body;
  if (read.status === 'loading') body = <Skel rows={6} label={t('Order book')} />;
  else if (!book) body = <PaneEmpty>{t('Book unread')}</PaneEmpty>;
  else if (asks.length + bids.length === 0) body = <PaneEmpty>{t('Book empty')}</PaneEmpty>;
  else
    body = (
      <table className="app-table vm-book" aria-label={t('Order book')}>
        <thead>
          <tr>
            <th scope="col">{t('Price in', { asset: market.quote })}</th>
            <th scope="col">{t('Amount in', { asset: base })}</th>
            <th scope="col">{t('Total in', { asset: market.quote })}</th>
          </tr>
        </thead>
        <tbody aria-label={t('Sellers')}>{rows(asks, 'ask')}</tbody>
        <tbody>
          <tr className="vm-book__mid">
            <th scope="row" colSpan={3}>
              {t('Spread row', { spread: spread === null ? t('Not reported') : num.share(spread) })}
            </th>
          </tr>
        </tbody>
        <tbody aria-label={t('Buyers')}>{rows(bids, 'bid')}</tbody>
      </table>
    );
  return (
    <Pane flush title={t('Order book')} sub={t('Book sub')} testId="visitor-book">
      {body}
    </Pane>
  );
}

export function CostLadder({ market, side, compact = false }: { market: MarketRow; side: 'buy' | 'sell'; compact?: boolean }) {
  const { t } = visitorCopy.useCopy();
  const read = useVenuePublicBook(market.symbol);
  const base = marketName(market.base);
  const book = read.status === 'ready' ? read.data.value : null;
  const levels = book ? (side === 'buy' ? book.asks : book.bids) : [];
  // a future is an order of a size: nobody pays the whole amount or receives the coin
  const perp = market.symbol.endsWith('-PERP');
  const title = t(perp ? 'Future cost' : side === 'buy' ? 'Buy cost' : 'Sell cost');
  return (
    <Pane flush title={title} sub={t(compact ? 'Cost sub short' : 'Cost sub')} testId="visitor-cost">
      {read.status === 'loading' ? (
        <Skel rows={4} label={title} />
      ) : !book ? (
        <PaneEmpty>{t('Book unread')}</PaneEmpty>
      ) : levels.length === 0 ? (
        <PaneEmpty>{t('Book empty')}</PaneEmpty>
      ) : (
        <table className="app-table vm-table" aria-label={title}>
          <thead>
            <tr>
              <th scope="col">{t(perp ? 'Order in' : side === 'buy' ? 'You pay' : 'You sell for', { asset: market.quote })}</th>
              <th scope="col">{t(perp ? 'Size in' : side === 'buy' ? 'You get' : 'You give', { asset: base })}</th>
              {compact ? null : <th scope="col">{t('Average in', { asset: market.quote })}</th>}
              <th scope="col">{t('Off best')}</th>
            </tr>
          </thead>
          <tbody>
            {LADDER.map((amount) => {
              const walk = walkBook(levels, amount);
              return (
                <tr key={amount}>
                  <th scope="row" className="app-num">
                    {amountOf(amount)}
                  </th>
                  {walk.kind === 'priced' ? (
                    <>
                      <td className="app-num">{num.coin(walk.units)}</td>
                      {compact ? null : <td className="app-num">{bare(market, walk.average)}</td>}
                      <td className="app-num">{num.share(walk.gap)}</td>
                    </>
                  ) : (
                    <td colSpan={compact ? 2 : 3} className="vm-quiet">
                      {walk.kind === 'thin' ? t('Thin') : t('Not reported')}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Pane>
  );
}

export function FuturesPane({ base, compact = false }: { base: string; compact?: boolean }) {
  const { t } = visitorCopy.useCopy();
  const states = useVenueMarketStates();
  const tickers = useVenueTickers();
  const rows = tickers.status === 'ready' ? tickers.data.value : {};
  const perps: VenueMarketState[] =
    states.status === 'ready'
      ? states.data.value.markets
          .filter((m) => m.kind === 'perpetual')
          .sort((a, b) => (a.baseAsset === base ? -1 : 0) - (b.baseAsset === base ? -1 : 0))
      : [];
  const funding = !compact && perps.some((m) => m.funding1h != null);
  const interest = !compact && perps.some((m) => m.openInterest != null);
  return (
    <Pane flush title={t('Futures')} sub={t('Futures sub', { asset: marketName(base) })} testId="visitor-futures">
      {states.status === 'loading' ? (
        <Skel rows={3} label={t('Futures')} />
      ) : perps.length === 0 ? (
        <PaneEmpty>{t('No futures')}</PaneEmpty>
      ) : (
        <table className="app-table vm-table" aria-label={t('Futures')}>
          <thead>
            <tr>
              <th scope="col">{t('Market')}</th>
              <th scope="col">{t('Last price')}</th>
              <th scope="col">{t('Change 24h')}</th>
              {compact ? null : <th scope="col">{t('Volume 24h')}</th>}
              {funding ? <th scope="col">{t('Funding 1h')}</th> : null}
              {interest ? <th scope="col">{t('Open interest')}</th> : null}
              <th scope="col">
                <span className="app-sr">{t('Open')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {perps.map((m) => {
              const row = rows[m.symbol];
              const market = { tickSize: m.tickSize, quote: m.quoteAsset };
              return (
                <tr key={m.symbol} data-same={m.baseAsset === base || undefined}>
                  <th scope="row">
                    <span className="vm-coin">
                      <Coin asset={m.baseAsset} />
                      <b>{marketName(m.symbol)}</b>
                    </span>
                  </th>
                  <td className="app-num">{bare(market, row?.last ?? row?.mark)}</td>
                  <td className="app-num" data-trend={num.trend(row?.changePct)}>
                    {num.percent(row?.changePct)}
                  </td>
                  {compact ? null : <td className="app-num">{num.volume(row?.quoteVolume, m.quoteAsset)}</td>}
                  {funding ? <td className="app-num">{num.rate(m.funding1h)}</td> : null}
                  {interest ? <td className="app-num">{num.volume(m.openInterest, m.quoteAsset)}</td> : null}
                  <td>
                    <a className="app-link" href={`/trade/futures?symbol=${encodeURIComponent(m.symbol)}`}>
                      {t('Open')}
                      <span className="app-sr"> {t('Open market', { market: marketName(m.symbol) })}</span>
                    </a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Pane>
  );
}

export function HourTable({ market, compact = false }: { market: MarketRow; compact?: boolean }) {
  const { t } = visitorCopy.useCopy();
  const { timeZone } = usePreferences();
  const read = useVenueDays([market.symbol]);
  const candles = read.status === 'ready' ? (read.data[market.symbol]?.candles ?? []) : [];
  const shown = [...candles].reverse().slice(0, HOUR_ROWS);
  const base = marketName(market.base);
  return (
    <Pane flush title={t('Hours')} sub={t('Hours sub', { pair: marketName(market.symbol), quote: market.quote })} testId="visitor-hours">
      {read.status === 'loading' ? (
        <Skel rows={6} label={t('Hours')} />
      ) : shown.length === 0 ? (
        <PaneEmpty>{t('No hours')}</PaneEmpty>
      ) : (
        <table className="app-table vm-table" aria-label={t('Hours')}>
          <thead>
            <tr>
              <th scope="col">{t('Hour')}</th>
              {compact ? null : <th scope="col">{t('Open price')}</th>}
              {compact ? null : <th scope="col">{t('High')}</th>}
              {compact ? null : <th scope="col">{t('Low')}</th>}
              <th scope="col">{t('Close')}</th>
              <th scope="col">{t('Move')}</th>
              <th scope="col">{t('Volume', { asset: base })}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((c) => {
              const move = moveShare(c.openPrice, c.closePrice);
              return (
                <tr key={c.openAt}>
                  <th scope="row" className="app-num">
                    {dates.clock(c.openAt, timeZone, { bare: true })}
                  </th>
                  {compact ? null : <td className="app-num">{bare(market, c.openPrice)}</td>}
                  {compact ? null : <td className="app-num">{bare(market, c.highPrice)}</td>}
                  {compact ? null : <td className="app-num">{bare(market, c.lowPrice)}</td>}
                  <td className="app-num">{bare(market, c.closePrice)}</td>
                  <td className="app-num" data-trend={num.trend(move)}>
                    {num.percent(move)}
                  </td>
                  <td className="app-num">{num.coin(c.baseVolume)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Pane>
  );
}
