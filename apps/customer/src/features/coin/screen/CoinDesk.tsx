import { Suspense, useMemo, useState, type ReactNode } from 'react';
import type { VenueFill } from '@intafaced/contracts/trade-venue-door';
import { Coin, Fail, Icon, Key, Pane, PaneEmpty, PaneRow, PaneTabs, Skel, Stats, Workspace, type Stat } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/coin.css';
import { exposure, moveCase, moveWords, MOVES, tone, useWorkspace, type TicketView, type TradePreview } from '../../../shared/trace';
import type { Resource } from '../../../shared/resource';
import { aboutFor } from './about';
import { MoverLine, SparkScope } from './AlsoMoving';
import { SHOWN, useActivity, useCoinOrders, type OpenOrder } from './CoinActivity';
import type { CoinAccount } from './coin-account';
import {
  equityAtRisk,
  holdingLines,
  nearestLiquidation,
  RETURN_DAYS,
  returnSince,
  spotHeld,
  type HoldingLine,
  type HoldingRead,
} from './coin-desk';
import { positionOf, type Position } from './coin-math';
import { coinCopy, coinName } from './copy';
import {
  add,
  Amount,
  APP_CHAIN_ID,
  ChartSourceContext,
  dec,
  FILLS_PAGE,
  isClosingPerpFill,
  marketName,
  Money,
  networkLabel,
  num,
  PAR_ASSETS,
  partlyRead,
  PortfolioTicket,
  ratio,
  str,
  UNKNOWN,
  useChartCandles,
  useFavorites,
  useLotBook,
  useOwnMadeWalletConnectedOnEveryDevice,
  usePreferences,
  useSession,
  useStanding,
  useTradingAddress,
  useVenueChartMarkets,
  useVenueMode,
  VenueFrame,
  VisitorCoinPanes,
  VisitorTicket,
  WalletBar,
  type Holding,
  type Loadable,
  type MarketRow,
  type TickerRow,
  type VenueUp,
} from './deps';
import { CoinLink, Empty, Problem } from './parts';
import { ChartBody, Change, coinPrice, Price, rove, TickerProblem, usePriceRange } from './PriceCard';
import { RANGES } from './ranges';
import { dayAndTime } from './time';
import { PracticeMark } from '../../../shared/PracticeMark';

export type DeskProps = {
  asset: string;
  name: string | null;
  stable: boolean;
  market: MarketRow | null;
  perpetual: boolean;
  quote: string | null;
  quotes: readonly string[];
  onQuote: (quote: string) => void;
  marketWords: ReactNode;
  keys: ReactNode;
  account: Resource<CoinAccount> | null;
  holds: Holding | null;
  holdsRead: HoldingRead;
  onLedger: boolean;
  perpSymbol: string | null;
  tickers: Loadable<Readonly<Record<string, TickerRow>>>;
  states: Readonly<Record<string, Loadable<TickerRow>>>;
  markets: readonly MarketRow[];
  venue: boolean;
  onDetails: () => void;
  details: ReactNode;
};

type Trading = {
  status: VenueUp;
  owner: string | null;
  total: string | null;
  cashMark: string | null;
  reading: boolean;
  rows: readonly { asset: string; amount: string; usdValue: string | null; priceUsd: string | null }[] | null;
};

const signedCoin = (value: string | null, lead = false) =>
  value === null ? UNKNOWN : value.startsWith('-') ? `−${num.coin(value.slice(1))}` : `${lead ? '+' : ''}${num.coin(value)}`;

export function CoinDesk(props: DeskProps) {
  const mode = useVenueMode();
  const { hideBalances } = usePreferences();
  if (mode.mode === 'on' && mode.status.available && !hideBalances)
    return (
      <VenueFrame mode={mode}>
        <VenueDesk {...props} status={mode.status} />
      </VenueFrame>
    );
  return <DeskBody {...props} trading={null} />;
}

function VenueDesk({ status, ...props }: DeskProps & { status: VenueUp }) {
  useOwnMadeWalletConnectedOnEveryDevice();
  const owner = useTradingAddress();
  if (!owner) return <DeskBody {...props} trading={{ status, owner: null, total: null, cashMark: null, reading: false, rows: null }} />;
  return <OwnerDesk {...props} status={status} owner={owner} />;
}

function OwnerDesk({ status, owner, ...props }: DeskProps & { status: VenueUp; owner: string }) {
  const chainId = status.chainId ?? APP_CHAIN_ID;
  const read = useStanding(
    owner,
    chainId,
    {
      network: networkLabel(chainId).name,
      venue: status.venue.displayName,
      venueTest: status.test,
      deposit: status.deposit ?? null,
      withdrawalNetworks: status.withdrawalNetworks,
    },
    'USD',
  );
  const standing = read.standing;
  const rows = partlyRead(read) || read.pricesFailed ? null : (standing.valuation?.rows ?? null);
  return (
    <DeskBody
      {...props}
      trading={{
        status,
        owner,
        total: rows ? standing.totalUsd : null,
        cashMark: rows?.find((row) => row.asset === 'USDC')?.priceUsd ?? null,
        reading: standing.reading,
        rows,
      }}
    />
  );
}

function DeskBody({ trading, ...p }: DeskProps & { trading: Trading | null }) {
  const { t } = coinCopy.useCopy();
  const { hideBalances } = usePreferences();
  const { work, remember } = useWorkspace(`coin:${trading?.owner ?? 'own'}`);
  const [shock, setShock] = useState(work.shock ?? MOVES[0]);
  const [preview, setPreview] = useState<TradePreview | null>(null);
  const choose = (move: number) => {
    setShock(move);
    work.shock = move;
    remember();
  };
  const book = useLotBook('saved');
  const ready = (symbol: string | null) => {
    const state = symbol ? p.states[symbol] : undefined;
    return state?.status === 'ready' ? state.data : null;
  };
  const spotTicker = p.market && !p.perpetual ? ready(p.market.symbol) : null;
  const perpTicker = ready(p.perpSymbol);
  const row = trading?.rows?.find((r) => r.asset === p.asset);
  const { read: spotRead, units: spotUnits, value: spotValue } = spotHeld(p.asset, trading, p.holds, p.holdsRead);
  const dollarLast = spotTicker && p.market && PAR_ASSETS.has(p.market.quote) ? spotTicker.last : null;
  const mark = PAR_ASSETS.has(p.asset) ? '1' : (row?.priceUsd ?? p.holds?.priceUsd ?? dollarLast ?? perpTicker?.last ?? null);
  const positions = p.account?.status === 'ready' ? p.account.data.positions : null;
  const lots = book.status === 'ready' ? (book.data.assets.find((entry) => entry.assetId === p.asset) ?? null) : null;
  const lot = lots ? positionOf(lots, mark) : null;
  const risk = exposure(spotValue, positions);
  const { lines, combined } = holdingLines({
    spot: { units: spotUnits, value: spotValue, entry: lot?.averagePrice ?? null, open: lot?.result ?? null },
    positions: positions ?? [],
    spotTicker,
    perpTicker,
    move: shock,
  });
  const view: TicketView = {
    work,
    remember,
    net: risk.net,
    mark,
    spot: spotValue,
    total: trading?.total ?? null,
    cashMark: trading?.cashMark ?? null,
    units: spotUnits,
    shock,
    onShock: choose,
    onPreview: setPreview,
  };
  const visitor = useSession().userId === null;
  const name = p.name ?? p.asset;
  const chart = p.stable ? (
    <DollarPane asset={p.asset} name={p.name} />
  ) : p.market ? (
    <DeskChartScope venue={p.venue} head={<DeskHead asset={p.asset} name={p.name} market={null} />}>
      <DeskChart
        key={p.market.symbol}
        asset={p.asset}
        name={p.name}
        market={p.marketWords}
        symbol={p.market.symbol}
        quote={p.perpetual ? p.market.quote : (p.quote ?? p.market.quote)}
        quotes={p.perpetual ? [] : p.quotes}
        onQuote={p.onQuote}
        tickSize={p.market.tickSize}
        perpetual={p.perpetual}
        keys={p.keys}
        average={lot?.averagePrice ?? null}
      />
    </DeskChartScope>
  ) : (
    <NoMarketPane asset={p.asset} name={p.name} quote={p.quote} quotes={p.quotes} />
  );
  return (
    <Workspace
      scroll
      label={t('{name} price', { name })}
      sideLabel={t('Trade {asset}', { asset: p.asset })}
      testId="coin-desk"
      side={
        <div className="cn-rail">
          {!visitor ? (
            <TicketArea asset={p.asset} trading={trading} view={view} hidden={hideBalances} />
          ) : p.market ? (
            <Suspense fallback={<Skel rows={4} label={t('Trade {asset}', { asset: p.asset })} />}>
              <VisitorTicket market={p.market} />
            </Suspense>
          ) : null}
          <JumpList
            asset={p.asset}
            markets={p.markets}
            tickers={p.tickers}
            venue={p.venue}
            trading={trading}
            holds={p.holds}
            read={spotRead}
          />
        </div>
      }
    >
      {chart}
      {visitor ? (
        p.venue && p.market ? (
          <Suspense fallback={<Skel rows={6} label={t('Reading the markets')} />}>
            <VisitorCoinPanes market={p.market} />
          </Suspense>
        ) : null
      ) : (
        <>
          <HoldingPane
            asset={p.asset}
            future={p.perpetual ? (p.market?.symbol ?? null) : null}
            account={p.account}
            holds={p.holds}
            read={spotRead}
            connected={trading?.owner != null}
            onLedger={p.onLedger}
            lot={lot}
            lots={book.status}
            lines={lines}
            combined={combined}
            move={shock}
            hidden={hideBalances}
            spotWeight={trading?.total ? share(spotValue, trading.total) : null}
            margin={positions ? equityAtRisk(positions) : null}
            liquidation={positions ? nearestLiquidation(positions) : null}
            distance={risk.distance}
          />
          <ScenarioPane
            asset={p.asset}
            view={view}
            preview={preview}
            move={shock}
            onMove={choose}
            reading={p.account?.status === 'loading' || spotRead === 'reading'}
            hidden={hideBalances}
          />
          <PaneRow cols="minmax(0, 1.3fr) minmax(0, 1fr)">
            {p.account ? <ActivityPane asset={p.asset} name={name} account={p.account} own={!p.venue} hidden={hideBalances} /> : <span />}
            <OrdersPane asset={p.asset} account={p.account} hidden={hideBalances} />
          </PaneRow>
        </>
      )}
      <AboutPane asset={p.asset} name={name} onDetails={p.onDetails} />
      {p.details}
    </Workspace>
  );
}

const share = (part: string | null, all: string | null) => {
  const a = dec(part),
    b = dec(all);
  if (a === null || b === null || b <= 0n) return null;
  const value = ratio(a, b);
  return value === null ? null : str(value);
};

function DeskHead({ asset, name, market, tools }: { asset: string; name: string | null; market: ReactNode; tools?: ReactNode }) {
  const { t } = coinCopy.useCopy();
  return (
    <div className="cn-id">
      <div className="cn-id__name" data-testid="coin-head">
        <Coin asset={asset} large />
        <h1 className="coin-said" data-sr-only="">
          {t('{name} price', { name: name ?? asset })}
        </h1>
        {name ? (
          <span className="coin-said" data-sr-only="" data-testid="coin-bar__ticker">
            {asset}
          </span>
        ) : null}
        <span className="cn-name" data-testid="coin-name" aria-hidden="true">
          {name ?? asset}
        </span>
        {market !== null ? <span className="cn-pair">{market}</span> : null}
      </div>
      {tools}
    </div>
  );
}

function DeskChartScope({ venue, head, children }: { venue: boolean; head: ReactNode; children: ReactNode }) {
  return venue ? <VenueScope head={head}>{children}</VenueScope> : <>{children}</>;
}

function VenueScope({ head, children }: { head: ReactNode; children: ReactNode }) {
  const { t } = coinCopy.useCopy();
  const read = useVenueChartMarkets();
  if (read.status === 'ready') return <ChartSourceContext.Provider value={read.data}>{children}</ChartSourceContext.Provider>;
  return (
    <Pane label={t('Chart range')} testId={read.status === 'loading' ? undefined : 'coin-chart-problem'}>
      {head}
      {read.status === 'loading' ? (
        <Skel rows={3} label={t('Loading the chart')} />
      ) : read.status === 'error' ? (
        <Problem load={read} title={t('Couldn’t load the chart')} />
      ) : (
        <Fail name={t('Couldn’t load the chart')} />
      )}
    </Pane>
  );
}

function DeskChart({
  asset,
  name,
  market,
  symbol,
  quote,
  quotes,
  onQuote,
  tickSize,
  perpetual,
  keys,
  average,
}: {
  asset: string;
  name: string | null;
  market: ReactNode;
  symbol: string;
  quote: string;
  quotes: readonly string[];
  onQuote: (quote: string) => void;
  tickSize?: string | null;
  perpetual: boolean;
  keys: ReactNode;
  average: string | null;
}) {
  const { t } = coinCopy.useCopy();
  const { userId } = useSession();
  const favorites = useFavorites(userId);
  const { ticker, tickerRow, live, rangeId, setRangeId, interval, candles, day, scrub, setScrubAt, move, suffix } = usePriceRange(symbol);
  const daily = useChartCandles(symbol, '1d', 365);
  const [now] = useState(() => Date.now());
  const dailyRows = daily.status === 'ready' ? daily.data : null;
  const saved = favorites.isFavorite(symbol);
  const dayRows = day.status === 'ready' ? day.data : null;
  const high = tickerRow?.high24h ?? null;
  const low = tickerRow?.low24h ?? null;
  const volume = tickerRow?.quoteVolume24h ?? null;
  const [bodies, setBodies] = useState(false);
  const [cost, setCost] = useState(true);
  const held = average !== null && PAR_ASSETS.has(quote) ? average : null;
  const costAt = cost ? held : null;
  const shownRows = candles.status === 'ready' ? candles.data.filter((c) => !c.filled) : [];
  const costPlace =
    costAt === null || shownRows.length === 0
      ? null
      : (dec(costAt) ?? 0n) > (dec(dayHigh(shownRows)) ?? 0n)
        ? 'Avg cost above'
        : (dec(costAt) ?? 0n) < (dec(dayLow(shownRows)) ?? 0n)
          ? 'Avg cost below'
          : 'Avg cost at';
  const tools = (
    <div className="cn-tools">
      {quotes.length > 1 ? (
        <div className="cn-quotes" role="group" aria-label={t('Price in')} data-testid="quote-pill">
          {quotes.map((option) => (
            <Key key={option} variant="quiet" aria-pressed={option === quote} onPress={() => onQuote(option)}>
              {option}
            </Key>
          ))}
        </div>
      ) : null}
      <Key
        variant="quiet"
        aria-pressed={saved}
        aria-label={t(saved ? 'Remove from watchlist' : 'Add to watchlist', { asset })}
        onPress={() => favorites.toggle(symbol)}
      >
        <Icon name="star" small />
      </Key>
      {keys ? <div className="cn-keys">{keys}</div> : null}
    </div>
  );
  return (
    <Pane label={t('{name} price', { name: name ?? asset })} testId="coin-price-card">
      <DeskHead asset={asset} name={name} market={market} tools={tools} />
      <div className="cn-market" data-testid="coin-price-card__figure">
        <div className="cn-last">
          {ticker.status === 'loading' ? (
            <Skel rows={1} label={t('Last trade price')} />
          ) : ticker.status === 'ready' ? (
            <>
              <span className="coin-said" data-sr-only="" data-testid="price-label">
                {scrub ? t('Closing price') : perpetual ? t('Mark price') : t('Last trade price')}
              </span>
              {scrub ? (
                <Price tickSize={tickSize} value={scrub.filled ? null : scrub.c} unit={quote} testId="scrub-price" />
              ) : (
                <Price tickSize={tickSize} value={live} unit={quote} />
              )}
              <Change move={move} suffix={suffix} />
            </>
          ) : (
            <TickerProblem ticker={ticker} />
          )}
        </div>
        <div className="cn-day" data-testid="coin-stats" role="group" aria-label={t('The past 24 hours')}>
          <div className="cn-fact cn-fact--range">
            <span>{t('24h range')}</span>
            <span className="cn-range">
              <b className="app-num" data-testid="stat-low">
                {coinPrice(low ?? dayLow(dayRows), tickSize)}
              </b>
              <RangeBar low={low} high={high} last={live} />
              <b className="app-num" data-testid="stat-high">
                {coinPrice(high ?? dayHigh(dayRows), tickSize)}
              </b>
            </span>
          </div>
          <div className="cn-fact">
            <span>{t('24h volume')}</span>
            <b className="app-num" data-testid="stat-volume">
              {volume === null ? UNKNOWN : num.volume(volume, quote)}
            </b>
          </div>
        </div>
      </div>
      <div className="cn-view">
        {costPlace !== null && costAt !== null ? (
          <p className="cn-costline">
            <i aria-hidden="true" />
            {t(costPlace, { price: num.priceUsd(costAt) })}
          </p>
        ) : null}
        {held !== null ? (
          <Key variant="quiet" aria-pressed={cost} onPress={() => setCost(!cost)}>
            {t('Avg cost')}
          </Key>
        ) : null}
        <div className="cn-quotes" role="group" aria-label={t('Chart style')}>
          <Key variant="quiet" aria-pressed={!bodies} onPress={() => setBodies(false)}>
            {t('Line')}
          </Key>
          <Key variant="quiet" aria-pressed={bodies} onPress={() => setBodies(true)}>
            {t('Candles')}
          </Key>
        </div>
      </div>
      <div className="cn-plot" data-testid="chart-area">
        <ChartBody
          interval={interval}
          quote={quote}
          tickSize={tickSize}
          asset={asset}
          candles={candles}
          range={rangeId}
          onScrub={(candle) => setScrubAt(candle?.t ?? null)}
          bodies={bodies}
          baseline={costAt ?? undefined}
        />
      </div>
      <div className="cn-returns" data-testid="coin-ranges" role="group" aria-label={t('Chart range')} onKeyDown={rove}>
        {RANGES.map((range) => {
          const change = range.id === '1D' ? (tickerRow?.changePct24h ?? null) : returnSince(dailyRows, live, RETURN_DAYS[range.id], now);
          return (
            <div key={range.id} className="cn-return">
              <Key variant="quiet" aria-pressed={range.id === rangeId} onPress={() => setRangeId(range.id)}>
                {range.id}
              </Key>
              <span className="app-num" data-trend={tone(change)}>
                {change === null ? UNKNOWN : num.percent(change)}
              </span>
            </div>
          );
        })}
      </div>
    </Pane>
  );
}

const dayHigh = (rows: readonly { h: string; filled?: boolean }[] | null) =>
  rows?.reduce<string | null>((best, c) => (c.filled ? best : best === null || (dec(c.h) ?? 0n) > (dec(best) ?? 0n) ? c.h : best), null) ??
  null;
const dayLow = (rows: readonly { l: string; filled?: boolean }[] | null) =>
  rows?.reduce<string | null>((best, c) => (c.filled ? best : best === null || (dec(c.l) ?? 0n) < (dec(best) ?? 0n) ? c.l : best), null) ??
  null;

function RangeBar({ low, high, last }: { low: string | null; high: string | null; last: string | null }) {
  const { t } = coinCopy.useCopy();
  const lo = dec(low),
    hi = dec(high),
    at = dec(last);
  if (lo === null || hi === null || at === null || hi <= lo) return <i className="cn-rangebar" aria-hidden="true" />;
  const place = Number(((at - lo) * 1000n) / (hi - lo)) / 10;
  return (
    <i
      className="cn-rangebar"
      role="img"
      aria-label={t('Day range words', { low: num.price(low), high: num.price(high), last: num.price(last) })}
    >
      <b style={{ insetInlineStart: `${Math.min(100, Math.max(0, place))}%` }} />
    </i>
  );
}

function DollarPane({ asset, name }: { asset: string; name: string | null }) {
  const { t } = coinCopy.useCopy();
  return (
    <Pane label={t('{name} price', { name: name ?? asset })} testId="coin-price-card">
      <DeskHead asset={asset} name={name} market={null} />
      <p className="app-hero app-num cn-dollar" data-testid="dollar-price">
        <span>{t('Dollar price')}</span> <span className="app-label app-t2">{t('Counted at 1 USD')}</span>
      </p>
    </Pane>
  );
}

function NoMarketPane({
  asset,
  name,
  quote,
  quotes,
}: {
  asset: string;
  name: string | null;
  quote: string | null;
  quotes: readonly string[];
}) {
  const { t } = coinCopy.useCopy();
  return (
    <Pane label={t('{name} price', { name: name ?? asset })} testId="coin-nomarket">
      <DeskHead asset={asset} name={name} market={null} />
      <Empty
        name={quote && quotes.length > 1 ? t('No pair market title', { pair: `${asset}/${quote}` }) : t('No market title', { asset })}
        sub={t('No market body')}
        action={{ label: t('Go to Markets'), href: '/trade' }}
      />
    </Pane>
  );
}

function HoldingPane({
  asset,
  future,
  account,
  holds,
  read,
  connected,
  onLedger,
  lot,
  lots,
  lines,
  combined,
  move,
  hidden,
  spotWeight,
  margin,
  liquidation,
  distance,
}: {
  asset: string;
  /** The future this coin trades as, when it has no open spot market. */
  future: string | null;
  account: Resource<CoinAccount> | null;
  holds: Holding | null;
  read: HoldingRead;
  connected: boolean;
  onLedger: boolean;
  lot: Position | null;
  lots: Loadable<unknown>['status'];
  lines: HoldingLine[];
  combined: HoldingLine | null;
  move: number;
  hidden: boolean;
  spotWeight: string | null;
  margin: string | null;
  liquidation: string | null;
  distance: string | null;
}) {
  const { t } = coinCopy.useCopy();
  const perps = lines.filter((line) => line.kind !== 'spot');
  const first = perps[0];
  const count = first?.leverageBps
    ? t(first.kind === 'long' ? 'Long {times}' : 'Short {times}', { times: num.times(first.leverageBps) })
    : undefined;
  const body = hidden ? (
    <div className="cn-pad">
      <Amount value="" hidden />
    </div>
  ) : account?.status === 'loading' || (read === 'reading' && !holds && !first) ? (
    <div className="cn-pad">
      <Skel rows={3} label={t('Your position')} />
    </div>
  ) : account?.status === 'failed' ? (
    <div className="cn-pad" data-state="failed">
      <Fail name={t('Your position could not be read')} />
    </div>
  ) : lines.length === 0 ? (
    <div data-state="none">
      <PaneEmpty
        action={
          <Key
            variant="line"
            href={future ? `/trade/futures/${encodeURIComponent(future)}` : `/trade/buy?asset=${encodeURIComponent(asset)}`}
          >
            {future ? t('Trade {asset}', { asset }) : t('Buy or sell')}
          </Key>
        }
      >
        <strong>{t('No {asset} position', { asset })}</strong> {t('No position body', { asset })}
      </PaneEmpty>
    </div>
  ) : (
    <>
      <table className="cn-table" aria-label={t('Your holding of {asset}', { asset })}>
        <thead>
          <tr>
            <th scope="col">{t('Source')}</th>
            <th scope="col">{t('{asset} units', { asset })}</th>
            <th scope="col">{t('Avg entry')}</th>
            <th scope="col">{t('Exposure')}</th>
            <th scope="col">{t('Open P&L')}</th>
            <th scope="col">{t('24h move')}</th>
            <th scope="col">{t('If {move}', { move: moveWords(move) })}</th>
          </tr>
        </thead>
        <tbody>
          {[...lines, ...(combined && lines.length > 1 ? [combined] : [])].map((line) => (
            <tr key={line.key} data-line={line.key === 'combined' ? 'combined' : line.kind}>
              <th scope="row">
                <span className="cn-source" data-kind={line.key === 'combined' ? undefined : line.kind}>
                  {line.key === 'combined'
                    ? t('Combined')
                    : line.kind === 'spot'
                      ? t('Spot')
                      : t(line.kind === 'long' ? 'Long {times}' : 'Short {times}', { times: num.times(line.leverageBps ?? 0) })}
                </span>
              </th>
              <td className="app-num">
                {line.key === 'spot' && line.units === null
                  ? t(read === 'reading' ? 'Spot reading' : 'Spot unread')
                  : signedCoin(line.units, line.kind !== 'spot' || line.key === 'combined')}
              </td>
              <td className="app-num">
                {line.entry === null
                  ? line.kind === 'spot' && line.key !== 'combined' && lots === 'loading'
                    ? t('Reading your lot book')
                    : UNKNOWN
                  : num.priceUsd(line.entry)}
              </td>
              <td className="app-num">{num.money(line.exposure)}</td>
              <td className="app-num" data-trend={tone(line.open)}>
                {num.moneyChange(line.open)}
              </td>
              <td className="app-num" data-trend={tone(line.day)}>
                {num.moneyChange(line.day)}
              </td>
              <td className="app-num" data-trend={tone(line.move)}>
                {num.moneyChange(line.move)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Stats
        label={t('Account details')}
        items={[
          { key: 'weight', label: t('Spot weight'), value: spotWeight === null ? UNKNOWN : num.share(spotWeight) },
          ...(perps.length
            ? [
                { key: 'margin', label: t('Margin in use'), value: num.money(margin) },
                {
                  key: 'liq',
                  label: t('Nearest liquidation'),
                  value: liquidation === null ? UNKNOWN : num.priceUsd(liquidation),
                  sub: distance === null ? undefined : t('{share} away', { share: num.share(distance) }),
                },
              ]
            : []),
        ]}
      />
      {read === 'unread' ? (
        <p className="cn-about cn-pad" role="status">
          {t('Holding unread', { asset })}
        </p>
      ) : null}
      {holds ? <SpotFacts asset={asset} holds={holds} connected={connected} onLedger={onLedger} lot={lot} lots={lots} /> : null}
    </>
  );
  return (
    <Pane
      flush
      title={
        <span data-testid="coin-h2">
          {t('Your position')}
          <PracticeMark />
        </span>
      }
      count={hidden ? undefined : count}
      tools={
        <a className="app-link" href="/money">
          {t('Account details')}
        </a>
      }
      testId="your-coin"
    >
      {body}
    </Pane>
  );
}

function SpotFacts({
  asset,
  holds,
  connected,
  onLedger,
  lot,
  lots,
}: {
  asset: string;
  holds: Holding;
  connected: boolean;
  onLedger: boolean;
  lot: Position | null;
  lots: Loadable<unknown>['status'];
}) {
  const { t } = coinCopy.useCopy();
  const items: Stat[] = [
    {
      key: 'balance',
      label: t(!connected ? 'Your balance' : onLedger ? 'Trading account and INTAFACED balance' : 'In your trading account'),
      value: (
        <span data-figure="quantity">
          <Amount value={`${num.coin(holds.total)} ${asset}`} hidden={false} />
        </span>
      ),
    },
    {
      key: 'value',
      label: t('Value'),
      value: <Money value={holds.usdValue === null ? null : num.money(holds.usdValue)} hidden={false} testId="coin-yours__value" />,
    },
    {
      key: 'available',
      label: t('Available'),
      value: (
        <span data-figure="available">
          <Amount value={`${num.coin(holds.available)} ${asset}`} hidden={false} />
        </span>
      ),
    },
    {
      key: 'average',
      label: t('Average price'),
      value: (
        <span data-figure="average-price">
          {lots === 'loading' ? t('Reading your lot book') : lot?.averagePrice ? num.priceUsd(lot.averagePrice) : t('Not known')}
        </span>
      ),
    },
    {
      key: 'cost',
      label: t('Cost basis'),
      value: <span data-figure="cost-basis">{lot?.costBasis ? num.money(lot.costBasis) : t('Not known')}</span>,
    },
    {
      key: 'result',
      label: t('Result'),
      trend: tone(lot?.result ?? null),
      value: <span data-figure="result">{lot?.result ? num.moneyChange(lot.result) : t('Not known')}</span>,
    },
  ];
  return (
    <div className="cn-facts" data-testid="coin-position">
      <Stats items={items} label={t('Your balance')} />
    </div>
  );
}

function ScenarioPane({
  asset,
  view,
  preview,
  move,
  onMove,
  reading,
  hidden,
}: {
  asset: string;
  view: TicketView;
  preview: TradePreview | null;
  move: number;
  onMove: (move: number) => void;
  reading: boolean;
  hidden: boolean;
}) {
  const { t } = coinCopy.useCopy();
  const cases = MOVES.map((p) => ({ move: p, ...moveCase(view, preview, p) }));
  const largest = cases.reduce((top, c) => {
    for (const v of [c.now, c.after]) {
      const size = dec(v);
      if (size !== null && (size < 0n ? -size : size) > top) return size < 0n ? -size : size;
    }
    return top;
  }, 0n);
  const width = (value: string | null) => {
    const size = dec(value);
    if (size === null || largest === 0n) return 0;
    return Number(((size < 0n ? -size : size) * 1000n) / largest) / 10;
  };
  const exposed = dec(view.net);
  const note = hidden
    ? undefined
    : preview
      ? t('Scenario note trade', { side: t(preview.side), units: num.coin(preview.units), asset })
      : t('Scenario note none');
  return (
    <Pane flush title={t('Price scenarios')} sub={note} testId="coin-scenarios">
      {hidden ? (
        <div className="cn-pad">
          <Amount value="" hidden />
        </div>
      ) : exposed === null ? (
        <div className="cn-pad">
          {reading ? <Skel rows={2} label={t('Price scenarios')} /> : <p className="cn-about">{t('Exposure unknown', { asset })}</p>}
        </div>
      ) : exposed === 0n && !preview ? (
        <PaneEmpty>{t('Nothing exposed', { asset })}</PaneEmpty>
      ) : (
        <table className="cn-table cn-cases" aria-label={t('Price scenarios')}>
          <thead>
            <tr>
              <th scope="col">{t('Move')}</th>
              <th scope="col">{t('{asset} price', { asset })}</th>
              <th scope="col">{t('Gain or loss now')}</th>
              <th scope="col" className="cn-bars-col">
                <span aria-hidden="true">{t('Loss or gain')}</span>
              </th>
              <th scope="col">{t('After the trade')}</th>
              <th scope="col">{t('Difference')}</th>
              <th scope="col">{t('Account after the move')}</th>
            </tr>
          </thead>
          <tbody>
            {cases.map((c) => (
              <tr key={c.move}>
                <th scope="row">
                  <Key
                    variant="quiet"
                    aria-pressed={c.move === move}
                    aria-label={t('Use {move}', { move: moveWords(c.move) })}
                    onPress={() => onMove(c.move)}
                  >
                    {moveWords(c.move)}
                  </Key>
                </th>
                <td className="app-num">{num.priceUsd(c.mark)}</td>
                <td className="app-num" data-trend={tone(c.now)}>
                  {num.moneyChange(c.now)}
                </td>
                <td className="cn-bars-col" aria-hidden="true">
                  <span className="cn-bars">
                    <span className="cn-bars__loss">
                      {tone(c.now) === 'loss' ? <i data-when="now" style={{ inlineSize: `${width(c.now)}%` }} /> : null}
                      {tone(c.after) === 'loss' ? <i data-when="after" style={{ inlineSize: `${width(c.after)}%` }} /> : null}
                    </span>
                    <span className="cn-bars__gain">
                      {tone(c.now) === 'gain' ? <i data-when="now" style={{ inlineSize: `${width(c.now)}%` }} /> : null}
                      {tone(c.after) === 'gain' ? <i data-when="after" style={{ inlineSize: `${width(c.after)}%` }} /> : null}
                    </span>
                  </span>
                </td>
                <td className="app-num" data-trend={tone(c.after)}>
                  {c.after === null ? UNKNOWN : num.moneyChange(c.after)}
                </td>
                <td className="app-num" data-trend={tone(c.difference)}>
                  {c.difference === null ? UNKNOWN : num.moneyChange(c.difference)}
                </td>
                <td className="app-num">{num.money(c.account)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Pane>
  );
}

function ActivityPane({
  asset,
  name,
  account,
  own,
  hidden,
}: {
  asset: string;
  name: string;
  account: Resource<CoinAccount>;
  own: boolean;
  hidden: boolean;
}) {
  const { t } = coinCopy.useCopy();
  const activity = useActivity(asset, account, own && !hidden);
  const all = `/money/activity?asset=${encodeURIComponent(asset)}`;
  return (
    <Pane
      flush
      title={<span id="coin-recent-title">{t('Your {name} activity', { name })}</span>}
      tools={
        <CoinLink href={all} testId="coin-recent__all">
          <span>{t('All')}</span>
        </CoinLink>
      }
      testId="recent"
    >
      {hidden ? (
        <div className="cn-pad">
          <Amount value="" hidden />
        </div>
      ) : activity.status === 'loading' ? (
        <div className="cn-pad">
          <Skel rows={2} label={t('Your {name} activity', { name })} />
        </div>
      ) : activity.status === 'failed' ? (
        <div className="cn-pad" data-state="failed">
          <Fail name={t('Couldn’t load your trades')} />
        </div>
      ) : activity.fills.length === 0 ? (
        <div data-testid="coin-recent__empty" data-state="none">
          <PaneEmpty>
            {activity.full ? (
              <>
                <strong>{t('No latest activity', { asset, count: FILLS_PAGE })}</strong> {t('No latest activity body', { asset })}
              </>
            ) : (
              <>
                <strong>{t('No activity yet', { asset })}</strong> {t('No activity body', { asset })}
              </>
            )}
          </PaneEmpty>
        </div>
      ) : (
        <table className="cn-table cn-fills" aria-label={t('Your {name} activity', { name })}>
          <thead>
            <tr>
              <th scope="col">{t('Trade')}</th>
              <th scope="col">{t('Amount')}</th>
              <th scope="col">{t('Fee or result')}</th>
            </tr>
          </thead>
          <tbody>
            {activity.fills.slice(0, SHOWN).map((fill) => (
              <FillLine key={fill.fillId} fill={fill} asset={asset} />
            ))}
          </tbody>
        </table>
      )}
    </Pane>
  );
}

function FillLine({ fill, asset }: { fill: VenueFill; asset: string }) {
  const { t } = coinCopy.useCopy();
  const { timeZone } = usePreferences();
  const charged = dec(fill.venueFee);
  const fee = charged === null ? null : add(charged, dec(fill.builderFee) ?? 0n);
  const result = dec(fill.realisedPnl);
  const closed = isClosingPerpFill(fill) || (result !== null && result !== 0n);
  const paid = fee === null ? null : PAR_ASSETS.has(fill.feeAsset) ? num.cents(str(-fee)) : num.coin(str(-fee));
  const value = closed
    ? result === null
      ? t('Not reported')
      : `${num.exactPrice(fill.realisedPnl)} ${fill.feeAsset}`
    : paid === null
      ? t('Not reported')
      : `${paid} ${fill.feeAsset}`;
  const trend = result === null || result === 0n ? undefined : result > 0n ? 'gain' : 'loss';
  return (
    <tr data-row="fill" data-fill={fill.fillId}>
      <th scope="row">
        <span className="cn-source" data-kind={fill.side === 'buy' ? 'long' : 'short'}>
          {t(fill.side === 'buy' ? 'Bought on {market}' : 'Sold on {market}', { market: marketName(fill.symbol) })}
        </span>
        <small className="cn-under">{dayAndTime(Date.parse(fill.filledAt), timeZone)}</small>
      </th>
      <td className="app-num">
        {t('{amount} {asset} at {price}', { amount: num.coin(fill.amount), asset, price: num.price(fill.price) })}
      </td>
      <td className="app-num" data-trend={closed ? trend : undefined}>
        <span data-figure="fee">{value}</span> <small className="cn-under">{closed ? t('Result before fees') : t('Fee paid')}</small>
      </td>
    </tr>
  );
}

function OrdersPane({ asset, account, hidden }: { asset: string; account: Resource<CoinAccount> | null; hidden: boolean }) {
  const { t } = coinCopy.useCopy();
  return account === null || hidden ? (
    <Pane flush title={t('Open orders in {asset}', { asset })} testId="coin-orders">
      {hidden ? (
        <div className="cn-pad">
          <Amount value="" hidden />
        </div>
      ) : (
        <PaneEmpty>{t('Orders after sign-in')}</PaneEmpty>
      )}
    </Pane>
  ) : (
    <ReadOrders asset={asset} account={account} />
  );
}

function ReadOrders({ asset, account }: { asset: string; account: Resource<CoinAccount> }) {
  const { t } = coinCopy.useCopy();
  const read = useCoinOrders(asset, account);
  return (
    <Pane
      flush
      title={
        <>
          {t('Open orders in {asset}', { asset })}
          <PracticeMark />
        </>
      }
      count={read.status === 'ready' ? num.count(read.orders.length) : undefined}
      testId="coin-orders"
    >
      {read.status === 'loading' ? (
        <div className="cn-pad">
          <Skel rows={2} label={t('Open orders')} />
        </div>
      ) : read.status === 'failed' ? (
        <div className="cn-pad" data-state="failed">
          <Fail name={t('Orders unread')} />
        </div>
      ) : read.orders.length === 0 ? (
        <PaneEmpty>{t('No open orders', { asset })}</PaneEmpty>
      ) : (
        <table className="cn-table" aria-label={t('Open orders in {asset}', { asset })}>
          <thead>
            <tr>
              <th scope="col">{t('Side')}</th>
              <th scope="col">{t('Price')}</th>
              <th scope="col">{t('Amount')}</th>
              <th scope="col">{t('Filled')}</th>
            </tr>
          </thead>
          <tbody>
            {read.orders.map((order) => (
              <OrderLine key={order.id} order={order} />
            ))}
          </tbody>
        </table>
      )}
    </Pane>
  );
}

function OrderLine({ order }: { order: OpenOrder }) {
  const { t } = coinCopy.useCopy();
  return (
    <tr>
      <th scope="row">
        <span className="cn-source" data-kind={order.side === 'buy' ? 'long' : 'short'}>
          {t(order.side === 'buy' ? 'Buy' : 'Sell')} {marketName(order.symbol)}
        </span>
        {order.reduceOnly ? <small className="cn-note"> {t('Reduce only')}</small> : null}
      </th>
      <td className="app-num">{num.price(order.price)}</td>
      <td className="app-num">{num.coin(order.amount)}</td>
      <td className="app-num">{num.coin(order.filled)}</td>
    </tr>
  );
}

function AboutPane({ asset, name, onDetails }: { asset: string; name: string; onDetails: () => void }) {
  const { t } = coinCopy.useCopy();
  const paragraphs = aboutFor(asset);
  return (
    <Pane
      id="coin-about"
      title={
        <Key variant="head" onPress={onDetails} data-testid="coin-details-open" aria-haspopup="dialog">
          {t('About {name}', { name })}
        </Key>
      }
      testId="about"
    >
      <p className="cn-about">{paragraphs ? paragraphs[0] : t('No description of {name}', { name })}</p>
    </Pane>
  );
}

function TicketArea({ asset, trading, view, hidden }: { asset: string; trading: Trading | null; view: TicketView; hidden: boolean }) {
  const { t } = coinCopy.useCopy();
  if (hidden)
    return (
      <Pane title={t('Preview trade')} testId="coin-ticket">
        <p className="cn-about">{t('Balances hidden')}</p>
      </Pane>
    );
  if (!trading)
    return (
      <Pane title={t('Preview trade')} testId="coin-ticket">
        <p className="cn-about">{t('Own ticket')}</p>
      </Pane>
    );
  if (!trading.owner) return <Setup asset={asset} />;
  const fallback = (
    <Pane title={t('Preview trade')} testId="coin-ticket">
      <p className="cn-about">{t('No pair to preview', { asset })}</p>
    </Pane>
  );
  return (
    <Suspense fallback={<Skel rows={4} label={t('Preview trade')} />}>
      <PortfolioTicket
        key={`${trading.owner}:${asset}`}
        asset={asset}
        owner={trading.owner}
        status={trading.status}
        fallback={fallback}
        view={view}
      />
    </Suspense>
  );
}

function Setup({ asset }: { asset: string }) {
  const { t } = coinCopy.useCopy();
  const steps: { key: string; title: string; body: string; action?: ReactNode }[] = [
    {
      key: 'connect',
      title: t('Step connect'),
      body: t('Step connect body'),
      action: (
        <WalletBar
          drawKey={(key) => (
            <Key key={key.id} variant="lime" href={key.href} disabled={key.busy} onClick={key.onPress}>
              {key.label}
            </Key>
          )}
        />
      ),
    },
    {
      key: 'fund',
      title: t('Step fund'),
      body: t('Step fund body'),
      action: (
        <Key variant="line" href="/money">
          {t('Open Money')}
        </Key>
      ),
    },
    { key: 'preview', title: t('Step preview'), body: t('Step preview body') },
  ];
  return (
    <Pane title={t('Start trading {asset}', { asset })} testId="coin-setup">
      <ol className="cn-steps">
        {steps.map((step, index) => (
          <li key={step.key}>
            <span className="cn-steps__n" aria-hidden="true">
              {index + 1}
            </span>
            <span className="cn-steps__words">
              <b>{step.title}</b>
              <small>{step.body}</small>
            </span>
            {step.action}
          </li>
        ))}
      </ol>
    </Pane>
  );
}

type JumpTab = 'watch' | 'movers' | 'held';

const MOVERS_SHOWN = 12;

function JumpList({
  asset,
  markets,
  tickers,
  venue,
  trading,
  holds,
  read,
}: {
  asset: string;
  markets: readonly MarketRow[];
  tickers: Loadable<Readonly<Record<string, TickerRow>>>;
  venue: boolean;
  trading: Trading | null;
  holds: Holding | null;
  read: HoldingRead;
}) {
  const copy = coinCopy.useCopy();
  const { t } = copy;
  const { userId } = useSession();
  const favorites = useFavorites(userId);
  const [tab, setTab] = useState<JumpTab>(favorites.favorites.length ? 'watch' : 'movers');
  const picks = useMemo(() => {
    const open = markets.filter((m) => m.orderable && !PAR_ASSETS.has(m.base));
    const rank = (m: MarketRow) => (m.symbol.endsWith('-PERP') ? 2 : m.quote === 'USDC' ? 0 : 1);
    const best = new Map<string, MarketRow>();
    for (const m of open) {
      const held = best.get(m.base);
      if (!held || rank(m) < rank(held)) best.set(m.base, m);
    }
    return [...best.values()];
  }, [markets]);
  const listed = useMemo(() => new Map(markets.map((m) => [m.symbol, m])), [markets]);
  const prices = tickers.status === 'ready' ? tickers.data : null;
  const marketOf = (base: string) => picks.find((m) => m.base === base) ?? null;
  const size = (row: TickerRow) => {
    const pct = dec(row.changePct24h) ?? 0n;
    return pct < 0n ? -pct : pct;
  };
  const volume = (row: TickerRow) => dec(row.quoteVolume24h) ?? 0n;
  const order = (a: TickerRow, b: TickerRow) =>
    size(a) !== size(b) ? (size(a) > size(b) ? -1 : 1) : volume(a) === volume(b) ? 0 : volume(a) > volume(b) ? -1 : 1;
  const movers = prices
    ? picks
        .flatMap((m) => (m.base === asset ? [] : (prices[m.symbol] ?? [])))
        .sort(order)
        .slice(0, MOVERS_SHOWN)
    : null;
  const held = [
    ...(trading?.rows ?? []).filter((row) => /[1-9]/.test(row.amount)).map((row) => row.asset),
    ...(holds && /[1-9]/.test(holds.total) ? [holds.asset] : []),
  ];
  const rows =
    tab === 'watch'
      ? favorites.favorites.flatMap((symbol) => listed.get(symbol) ?? [])
      : tab === 'movers'
        ? (movers ?? []).flatMap((row) => listed.get(row.symbol) ?? [])
        : [...new Set(held)].flatMap((base) => marketOf(base) ?? []);
  return (
    <section className="cn-jump" aria-label={t('Jump list')} data-testid="coin-movers">
      <PaneTabs<JumpTab>
        label={t('Jump list')}
        tabs={[
          { id: 'watch', label: t('Watchlist'), count: favorites.favorites.length ? num.count(favorites.favorites.length) : undefined },
          { id: 'movers', label: t('Movers') },
          ...(userId === null ? [] : [{ id: 'held' as const, label: t('Held') }]),
        ]}
        value={tab}
        onChange={setTab}
        tools={
          <a className="app-link" href="/trade">
            {t('Markets')}
          </a>
        }
      />
      {rows.length === 0 ? (
        <PaneEmpty>
          {tab === 'watch'
            ? t('Watchlist empty')
            : tab === 'held'
              ? t(read === 'known' ? 'Nothing held' : read === 'reading' ? 'Holdings reading' : 'Holdings unread')
              : t(prices ? 'Nothing else moved' : 'Reading the markets')}
        </PaneEmpty>
      ) : (
        <SparkScope venue={venue} symbols={rows.map((m) => m.symbol)}>
          <ul className="cn-jumplist">
            {rows.map((m) => {
              const ticker = prices?.[m.symbol] ?? null;
              const change = ticker?.changePct24h ?? null;
              const trend = num.trend(change);
              const named = coinName(m.base, copy);
              return (
                <li key={m.symbol}>
                  <a href={`/coin/${encodeURIComponent(m.base)}`} aria-current={m.base === asset ? 'page' : undefined}>
                    <span className="cn-jumplist__coin">
                      <Coin asset={m.base} />
                      <b>{marketName(m.base)}</b>
                      {named ? <small>{named}</small> : null}
                    </span>
                    <span className="cn-jumplist__spark" aria-hidden="true">
                      <MoverLine symbol={m.symbol} trend={trend} />
                    </span>
                    <span className="app-num">{ticker?.last ? num.price(ticker.last) : UNKNOWN}</span>
                    <span className="app-num" data-trend={trend === 'flat' ? undefined : trend}>
                      {change === null ? UNKNOWN : num.percent(change)}
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        </SparkScope>
      )}
    </section>
  );
}

export function DeskWaiting({ asset, name, children }: { asset: string; name: string | null; children?: ReactNode }) {
  const { t } = coinCopy.useCopy();
  return (
    <Workspace scroll label={t('{name} price', { name: name ?? asset })}>
      <div data-region="chart">
        <Pane label={t('{name} price', { name: name ?? asset })} testId={children ? 'coin-markets-failed' : undefined}>
          <DeskHead asset={asset} name={name} market={null} />
          {children ?? (
            <>
              <Skel rows={1} label={t('Last trade price')} />
              <Skel rows={3} label={t('Loading the chart')} />
            </>
          )}
        </Pane>
      </div>
    </Workspace>
  );
}
