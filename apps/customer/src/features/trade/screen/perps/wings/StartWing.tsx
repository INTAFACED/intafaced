import { useMemo, type ReactNode } from 'react';
import { PortalContainer } from '@intafaced/ui/lit';
import { Table } from '@intafaced/ui/lit/templates';
import { fmtAmount, fmtPct, fmtPrice, UNKNOWN, useVenueTickers, venuePrices } from '../../../../../data';
import { dec, str, times, ZERO } from '../../../../../data/decimal';
import { clockTime, stamp } from '../../../../../shared/time';
import { leverageTimes, isNotOffered, type VenueMarket, type VenuePosition } from '../../../venue-api';
import { useVenueAccount, useVenueApi } from '../../../venue/VenueKit';
import { useVenueBook, useVenueTape } from '../../../venue/live-reads';
import { useVenueRead } from '../../../venue/shared-read';
import type { DeskParts } from '../../futures/desk-parts';
import { annualisedOf } from '../../futures/venue-funding-logic';
import { hourlyFunding, majorsFirst } from '../markets-logic';
import { DESK_BOOK_DEPTH, DESK_TAPE_ROWS } from '../../desk/VenueMarketData';
import { useBalance } from '../../futures/desk-view';
import { depthWithin, percentOfWhole } from './figures';
import { MiniCandles } from './MiniCandles';
import { Change, CoinName, MarketKey, Result, Signed, SignedBars, type Bar } from './parts';
import { Figure, WingEmpty, WingSection } from './WingSection';
import { wingsCopy } from './wings-copy';

const MINIS = 4;
const MOVERS = 14;
const LARGE = '100000';
const SLOW_MS = 60_000;
const FUNDING_HOURS = 48;
const HOUR_MS = 3_600_000;
const LIQUIDATIONS = 50;
const TWO_PERCENT = 2n;
const NO_POSITIONS: readonly VenuePosition[] = [];

export function StartWing({ parts, scanner, layer }: { parts: DeskParts; scanner: ReactNode; layer: React.RefObject<HTMLElement | null> }) {
  const { t } = wingsCopy.useCopy();
  const { market, perps } = parts;
  return (
    <>
      <WingSection title={t('Scanner')} note={t('Markets count', { count: perps.length })} area="scan" grow>
        <PortalContainer container={layer}>
          <div className="wg-scan">{scanner}</div>
        </PortalContainer>
      </WingSection>
      <div className="wg-stack" data-area="market">
        <Minis parts={parts} />
        <MarketContext market={market} />
        <LargeTrades market={market} />
      </div>
      <Movers perps={perps} choose={parts.choose} />
      <Liquidations parts={parts} />
    </>
  );
}

function Minis({ parts }: { parts: DeskParts }) {
  const { market, perps, choose } = parts;
  const account = useVenueAccount(parts.owner, { positions: true });
  const positions = account.positions.data?.value ?? NO_POSITIONS;
  const held = positions.filter((one) => one.symbol !== market.symbol);
  const more = majorsFirst(perps).filter((one) => one.symbol !== market.symbol && !held.some((p) => p.symbol === one.symbol));
  const shown = [...held.map((one) => one.symbol), ...more.map((one) => one.symbol)].slice(0, MINIS);
  return (
    <div className="wg-minis">
      {shown.map((symbol) => (
        <Mini
          key={symbol}
          symbol={symbol}
          choose={choose}
          market={perps.find((one) => one.symbol === symbol) ?? null}
          position={held.find((one) => one.symbol === symbol) ?? null}
        />
      ))}
    </div>
  );
}

function Mini({
  symbol,
  market,
  position,
  choose,
}: {
  symbol: string;
  market: VenueMarket | null;
  position: VenuePosition | null;
  choose: (symbol: string) => void;
}) {
  const shown = useBalance();
  return (
    <section className="wg-mini" aria-label={symbol}>
      <header>
        <MarketKey symbol={symbol} choose={choose} />
        {position ? <Held position={position} size={shown(fmtAmount(position.size))} /> : null}
        <span className="wg-mini-end lt-num">
          {position ? (
            <Result value={position.unrealisedPnl} />
          ) : market?.mark.known ? (
            fmtPrice(market.mark.value, market.tickSize)
          ) : (
            UNKNOWN
          )}
        </span>
      </header>
      <MiniCandles symbol={symbol} />
    </section>
  );
}

export function Held({ position, size }: { position: Pick<VenuePosition, 'side'>; size: string }) {
  const { t } = wingsCopy.useCopy();
  return (
    <span className="wg-held">
      <Signed value={position.side === 'long' ? '1' : '-1'}>
        {t(position.side === 'long' ? 'Long' : 'Short')} {size}
      </Signed>
    </span>
  );
}

const openInterestOf = (market: VenueMarket): string | null => {
  const size = market.openInterest?.known ? dec(market.openInterest.value.size) : null;
  const mark = market.mark.known ? dec(market.mark.value) : null;
  return size === null || mark === null ? null : str(times(size, mark));
};

function MarketContext({ market }: { market: VenueMarket }) {
  const { t } = wingsCopy.useCopy();
  const venue = useVenueApi();
  const tickers = useVenueTickers();
  const prices = useMemo(() => venuePrices(tickers), [tickers]);
  const volume = prices.status === 'ready' ? (prices.data[market.symbol]?.quoteVolume24h ?? null) : null;
  const since = useMemo(() => new Date(Date.now() - FUNDING_HOURS * HOUR_MS).toISOString(), []);
  const history = useVenueRead(
    (signal) => venue.fundingHistory(market.baseAsset, since, signal),
    `wing-funding-history:${market.baseAsset}`,
    SLOW_MS,
  );
  const hourly = hourlyFunding(market);
  const yearly = market.funding.known ? annualisedOf(market.funding.value.rate, market.funding.value.intervalSeconds) : null;
  const bars: Bar[] = (history.data?.value ?? []).slice(-FUNDING_HOURS).map((one) => ({
    key: one.fundingAt,
    value: dec(one.rate),
    label: t('Funding bar', { time: stamp(one.fundingAt), rate: fmtPct(one.rate, { places: 4 }) }),
  }));
  const compact = (value: string | null) => fmtAmount(value, { places: 2, compact: true });
  return (
    <WingSection title={t('Market context')} note={market.symbol}>
      <div className="wg-context">
        <dl className="wg-figures">
          <Figure name={t('Open interest')}>{compact(openInterestOf(market))}</Figure>
          <Figure name={t('Volume')}>{compact(volume)}</Figure>
          <Figure name={t('Funding hour')}>{fmtPct(hourly, { places: 4 })}</Figure>
          <Figure name={t('Funding year')}>{fmtPct(yearly)}</Figure>
          <Figure name={t('Index')}>{market.index?.known ? fmtPrice(market.index.value, market.tickSize) : UNKNOWN}</Figure>
          <Figure name={t('Max leverage')}>{market.maxLeverageBps === null ? UNKNOWN : `${leverageTimes(market.maxLeverageBps)}×`}</Figure>
        </dl>
        <div className="wg-context-charts">
          <p className="wg-label">{t('Depth near')}</p>
          <Depth market={market} />
          <p className="wg-label">{t('Funding history')}</p>
          {history.data === null ? (
            <WingEmpty>{history.failure?.message ?? t('Reading')}</WingEmpty>
          ) : bars.length === 0 ? (
            <WingEmpty>{t('No funding set')}</WingEmpty>
          ) : (
            <SignedBars bars={bars} name={t('Funding history')} />
          )}
        </div>
      </div>
    </WingSection>
  );
}

function Depth({ market }: { market: VenueMarket }) {
  const { t } = wingsCopy.useCopy();
  const book = useVenueBook(market.symbol, DESK_BOOK_DEPTH);
  const bids = book.data?.value.bids ?? [];
  const asks = book.data?.value.asks ?? [];
  const [bid, ask] = [dec(bids[0]?.price), dec(asks[0]?.price)];
  if (book.data === null) return <WingEmpty>{book.failure?.message ?? t('Reading')}</WingEmpty>;
  if (bid === null || ask === null) return <WingEmpty>{UNKNOWN}</WingEmpty>;
  const middle = (bid + ask) / 2n;
  const reach = (middle * TWO_PERCENT) / 100n;
  const sides = { bids: depthWithin(bids, middle, reach), asks: depthWithin(asks, middle, reach) };
  const total = (side: typeof sides.bids) => side.at(-1)?.total ?? ZERO;
  const most = total(sides.bids) > total(sides.asks) ? total(sides.bids) : total(sides.asks);
  const words = t('Depth words', {
    bids: fmtAmount(str(total(sides.bids)), { places: 2, compact: true }),
    asks: fmtAmount(str(total(sides.asks)), { places: 2, compact: true }),
  });
  const column = (side: typeof sides.bids, direction: 'up' | 'down') => (
    <span className="wg-depth-side" data-direction={direction}>
      {side.map((one) => (
        <i key={str(one.price)} style={{ blockSize: percentOfWhole(one.total, most) }} />
      ))}
    </span>
  );
  return (
    <div className="wg-depth" role="img" aria-label={words}>
      {column([...sides.bids].reverse(), 'up')}
      {column(sides.asks, 'down')}
    </div>
  );
}

function LargeTrades({ market }: { market: VenueMarket }) {
  const { t } = wingsCopy.useCopy();
  const tape = useVenueTape(market.symbol, DESK_TAPE_ROWS);
  const least = dec(LARGE) ?? ZERO;
  const read = tape.data?.value ?? null;
  const rows = (read ?? []).flatMap((print) => {
    const value = times(dec(print.price) ?? ZERO, dec(print.amount) ?? ZERO);
    return value < least ? [] : [{ ...print, value: str(value) }];
  });
  return (
    <WingSection title={t('Large trades')} note={t('Over value', { value: fmtAmount(LARGE, { compact: true }) })} grow>
      {read === null ? (
        <WingEmpty>{tape.failure?.message ?? t('Reading')}</WingEmpty>
      ) : rows.length === 0 ? (
        <WingEmpty>{t('No large trades', { count: read.length })}</WingEmpty>
      ) : (
        <Table
          caption={t('Large trades')}
          dense
          scroll
          rows={rows}
          rowKey={(row) => row.tradeId}
          columns={[
            { key: 'time', label: t('Time'), cell: (row) => clockTime(row.tradedAt, undefined, { seconds: true }) },
            { key: 'side', label: t('Side'), cell: (row) => <TakerSide side={row.takerSide ?? null} /> },
            { key: 'price', label: t('Price'), align: 'end', cell: (row) => fmtPrice(row.price, market.tickSize) },
            { key: 'value', label: t('Value'), align: 'end', cell: (row) => fmtAmount(row.value, { places: 2, compact: true }) },
          ]}
        />
      )}
    </WingSection>
  );
}

export function TakerSide({ side }: { side: 'buy' | 'sell' | null }) {
  const { t } = wingsCopy.useCopy();
  if (side === null) return <>{UNKNOWN}</>;
  return <Signed value={side === 'buy' ? '1' : '-1'}>{t(side === 'buy' ? 'Buy' : 'Sell')}</Signed>;
}

interface Mover {
  symbol: string;
  price: string | null;
  tick: string;
  change: string;
}

function Movers({ perps, choose }: { perps: readonly VenueMarket[]; choose: (symbol: string) => void }) {
  const { t } = wingsCopy.useCopy();
  const tickers = useVenueTickers();
  const { up, down } = useMemo(() => {
    const prices = venuePrices(tickers);
    const moved = perps.flatMap((market): Mover[] => {
      const ticker = prices.status === 'ready' ? prices.data[market.symbol] : undefined;
      const change = ticker?.changePct24h ?? null;
      if (change === null) return [];
      return [
        { symbol: market.symbol, price: market.mark.known ? market.mark.value : (ticker?.last ?? null), tick: market.tickSize, change },
      ];
    });
    const order = [...moved].sort((a, b) => ((dec(a.change) ?? ZERO) > (dec(b.change) ?? ZERO) ? -1 : 1));
    return {
      up: order.filter((one) => (dec(one.change) ?? ZERO) > ZERO).slice(0, MOVERS),
      down: order
        .filter((one) => (dec(one.change) ?? ZERO) < ZERO)
        .reverse()
        .slice(0, MOVERS),
    };
  }, [perps, tickers]);
  const side = (name: string, rows: readonly Mover[]) => (
    <Table
      caption={name}
      dense
      scroll
      rows={rows}
      rowKey={(row) => row.symbol}
      empty={<WingEmpty>{UNKNOWN}</WingEmpty>}
      columns={[
        { key: 'market', label: name, cell: (row) => <MarketKey symbol={row.symbol} choose={choose} /> },
        { key: 'price', label: t('Price'), align: 'end', cell: (row) => fmtPrice(row.price, row.tick) },
        { key: 'change', label: t('Day'), align: 'end', cell: (row) => <Change ratio={row.change} /> },
      ]}
    />
  );
  return (
    <WingSection title={t('Movers')} note={t('Markets count', { count: perps.length })} area="movers">
      <div className="wg-pair">
        {side(t('Gainers'), up)}
        {side(t('Losers'), down)}
      </div>
    </WingSection>
  );
}

function Liquidations({ parts }: { parts: DeskParts }) {
  const { t } = wingsCopy.useCopy();
  const venue = useVenueApi();
  const { id, displayName } = parts.status.venue;
  const read = useVenueRead(
    (signal) => venue.liquidationAlerts({ limit: LIQUIDATIONS, venueId: id }, signal),
    `wing-liquidations:${id}`,
    SLOW_MS,
  );
  const rows = (read.data?.value ?? []).filter((one) => one.kind === 'liquidation');
  const tickOf = (symbol: string) => parts.perps.find((one) => one.symbol === symbol)?.tickSize ?? null;
  return (
    <WingSection title={t('Liquidations')} area="liquidations">
      {read.data === null ? (
        <WingEmpty>
          {isNotOffered(read.failure) ? t('No liquidation feed', { venue: displayName }) : (read.failure?.message ?? t('Reading'))}
        </WingEmpty>
      ) : (
        <Table
          caption={t('Liquidations')}
          dense
          scroll
          rows={rows}
          rowKey={(row) => `${row.alertedAt}:${row.symbol}:${row.price}:${row.size}`}
          empty={<WingEmpty>{t('None')}</WingEmpty>}
          columns={[
            { key: 'time', label: t('Time'), cell: (row) => clockTime(row.alertedAt) },
            { key: 'market', label: t('Market'), cell: (row) => <CoinName symbol={row.symbol} /> },
            {
              key: 'side',
              label: t('Side'),
              cell: (row) => <Signed value={row.side === 'long' ? '-1' : '1'}>{t(row.side === 'long' ? 'Long' : 'Short')}</Signed>,
            },
            { key: 'price', label: t('Price'), align: 'end', cell: (row) => fmtPrice(row.price, tickOf(row.symbol)) },
            {
              key: 'value',
              label: t('Value'),
              align: 'end',
              cell: (row) => fmtAmount(str(times(dec(row.price) ?? ZERO, dec(row.size) ?? ZERO)), { places: 2, compact: true }),
            },
          ]}
        />
      )}
    </WingSection>
  );
}
