import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChipGroup, Coin, Figures, Skel } from '@intafaced/ui/app';
import { useCoinTicker } from './coin-prices';
import { CoinChart } from './CoinChart';
import { QuotePicker } from './QuotePicker';
import { coinCopy } from './copy';
import { dayHighLow, fallbackSince, moveSince, startsLate, tickerMove, type Move } from './coin-math';
import { dec, num, partialWindowStart, splitNumber, stepOf, str, usePreferences, type Candle, type Loadable, type TickerRow } from './deps';
import { Empty, Problem } from './parts';
import { DEFAULT_RANGE, RANGES, rangeById, type RangeSpec } from './ranges';
import { dayAndTime } from './time';
import { useDayCandles, useRangeCandles } from './use-range-candles';

type Copy = ReturnType<typeof coinCopy.useCopy>['t'];

const RANGE_SUFFIX = {
  '1D': 'past 24 h',
  '1W': 'past week',
  '1M': 'past month',
  '3M': 'past 3 months',
  '1Y': 'past year',
} as const satisfies Record<RangeSpec['id'], Parameters<Copy>[0]>;

const UNKNOWN = '—';

const absOf = (value: string | null): string | null => {
  const parsed = dec(value);
  return parsed === null ? null : str(parsed < 0n ? -parsed : parsed);
};

/** The one hero figure: the price to its places, cents in grey, the market's quote after it (as drawn: 46,923.00 USDC). */
function Price({ value, unit, testId = 'price' }: { value: string | null; unit: string; testId?: string }) {
  if (value === null)
    return (
      <p className="app-hero app-num" data-testid={testId}>
        {UNKNOWN}
      </p>
    );
  const { text, whole, cents } = splitNumber(num.price(value));
  return (
    <p className="app-hero" data-testid={testId}>
      <span role="img" aria-label={`${text} ${unit}`}>
        <span className="app-hero__figure">
          {whole}
          {cents ? <span className="app-hero__cents">{cents}</span> : null}
        </span>
        <span className="app-hero__cur">{unit}</span>
      </span>
    </p>
  );
}

const ARROW = { up: 'M12 6.5 18.5 17h-13z', down: 'M12 17.5 5.5 7h13z' } as const;

function Change({ move, suffix }: { move: Move | null; suffix: ReactNode }) {
  const size = move ? absOf(move.change) : null;
  const value = size === null ? null : `${num.price(size)}${move?.changeRatio ? ` (${num.share(absOf(move.changeRatio))})` : ''}`;
  const direction = value === null ? 'flat' : (move?.direction ?? 'flat');
  return (
    <div className="app-balance__change" data-testid="change">
      <span className={`app-num${direction === 'up' ? ' app-gain' : direction === 'down' ? ' app-down' : ''}`} dir="ltr">
        {direction !== 'flat' ? (
          <svg className="app-ic app-ic--s coin-arrow" viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-arrow={direction}>
            <path d={ARROW[direction]} />
          </svg>
        ) : null}
        {value ?? UNKNOWN}
      </span>
      <span className="app-balance__when">{suffix}</span>
    </div>
  );
}

function rove(event: KeyboardEvent<HTMLDivElement>) {
  const buttons = [...event.currentTarget.querySelectorAll('button')];
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  const last = buttons.length - 1;
  const next =
    event.key === 'ArrowRight' || event.key === 'ArrowDown'
      ? at === last
        ? 0
        : at + 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        ? at === 0
          ? last
          : at - 1
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? last
            : null;
  if (next === null) return;
  event.preventDefault();
  buttons[next]?.focus();
}

/** The coin's head: its mark, its name and the market the page prices (BTC-PERP, perpetual). The h1 says "Bitcoin price". */
export function CoinHead({ asset, name, market }: { asset: string; name: string | null; market: ReactNode }) {
  const { t } = coinCopy.useCopy();
  return (
    <div className="coin-head" data-testid="coin-head">
      <Coin asset={asset} />
      <div className="coin-head__words">
        <h1 className="coin-said">{t('{name} price', { name: name ?? asset })}</h1>
        <span className="coin-head__name" data-testid="coin-name" aria-hidden="true">
          {name ?? asset}
        </span>
        {market !== null ? <span className="coin-head__sub">{market}</span> : null}
      </div>
    </div>
  );
}

export function PriceCard({
  asset,
  name,
  market,
  symbol,
  quotes,
  quote,
  onQuote,
  keys,
}: {
  asset: string;
  name: string | null;
  market: ReactNode;
  symbol: string;
  quotes: readonly string[];
  quote: string;
  onQuote: (quote: string) => void;
  keys: ReactNode;
}) {
  const { t } = coinCopy.useCopy();
  const { timeZone } = usePreferences();
  const ticker = useCoinTicker(symbol);
  const [rangeId, setRangeId] = useState<RangeSpec['id']>(DEFAULT_RANGE);
  const range = rangeById(rangeId);
  const { candles } = useRangeCandles(symbol, range);
  const day = useDayCandles(symbol);
  const [scrub, setScrub] = useState<Candle | null>(null);
  const [shownFor, setShownFor] = useState(`${rangeId}:${symbol}`);
  if (shownFor !== `${rangeId}:${symbol}`) {
    setShownFor(`${rangeId}:${symbol}`);
    setScrub(null);
  }

  const list = candles.status === 'ready' ? candles.data : null;
  const candlesUnread = candles.status === 'loading' || candles.status === 'error' || candles.status === 'refused';
  const live = ticker.status === 'ready' ? ticker.data.last : null;
  const tickerRow = ticker.status === 'ready' ? ticker.data : null;
  const liveMove: Move | null = useMemo(
    () => (list ? moveSince(list, live) : range.id === '1D' && candlesUnread ? tickerMove(tickerRow) : null),
    [list, live, range.id, tickerRow, candlesUnread],
  );
  const move: Move | null = useMemo(() => (scrub && list ? moveSince(list, scrub.c) : liveMove), [list, scrub, liveMove]);

  const tickerSince = fallbackSince(candlesUnread, range.id, tickerRow, Date.now());
  const step = stepOf(range.interval);
  const suffix = scrub
    ? dayAndTime(scrub.t, timeZone)
    : list && startsLate(list, step, step * range.limit, Date.now())
      ? t('Since {time}', {
          time: dayAndTime(
            Math.max(list[0]!.t, ticker.status === 'ready' ? (partialWindowStart(ticker.data, Date.now()) ?? 0) : 0),
            timeZone,
          ),
        })
      : tickerSince !== null
        ? t('Since {time}', { time: dayAndTime(tickerSince, timeZone) })
        : t(RANGE_SUFFIX[rangeId]);

  return (
    <section
      data-testid="coin-price-card"
      className="app-panel app-heropanel coin-hero"
      aria-label={t('{name} price', { name: name ?? asset })}
    >
      <div className="app-balance" data-testid="coin-price-card__figure">
        <CoinHead asset={asset} name={name} market={market} />
        {ticker.status === 'loading' ? (
          <Skel rows={1} label={t('Last trade price')} />
        ) : ticker.status === 'ready' ? (
          <>
            {scrub ? <Price value={scrub.c} unit={quote} testId="scrub-price" /> : <Price value={live} unit={quote} />}
            <Change move={move} suffix={suffix} />
          </>
        ) : (
          <TickerProblem ticker={ticker} />
        )}
      </div>

      <div className="coin-ranges" data-testid="coin-ranges" onKeyDown={rove}>
        <ChipGroup
          label={t('Chart range')}
          options={RANGES.map((r) => ({ id: r.id, label: r.id }))}
          chosen={rangeId}
          onChoose={(next) => setRangeId(rangeById(next).id)}
        />
      </div>

      {keys || quotes.length > 1 ? (
        <div className="coin-keys">
          {keys}
          <QuotePicker quotes={quotes} quote={quote} onQuote={onQuote} />
        </div>
      ) : null}

      <DayFigures ticker={tickerRow} day={day} quote={quote} />

      <div className="app-chartwrap app-bleed" data-testid="chart-area">
        <ChartBody asset={asset} candles={candles} range={rangeId} onScrub={setScrub} />
      </div>
    </section>
  );
}

/**
 * The day in one strip: 24 h high, low and volume. The venue's ticker gives them where it publishes them; where it leaves
 * the high or low out, they are read from the same day's 5-minute candles the chart draws. The volume is the traded value in
 * the market's quote, never a coin count; where no venue publishes it, it reads "—".
 */
function DayFigures({ ticker, day, quote }: { ticker: TickerRow | null; day: Loadable<Candle[]>; quote: string }) {
  const { t } = coinCopy.useCopy();
  const fromCandles = day.status === 'ready' ? dayHighLow(day.data, Date.now()) : null;
  const high = ticker?.high24h ?? fromCandles?.high ?? null;
  const low = ticker?.low24h ?? fromCandles?.low ?? null;
  const volume = ticker?.quoteVolume24h ?? null;
  return (
    <div className="coin-day" data-testid="coin-stats">
      <Figures
        label={t('The past 24 hours')}
        items={[
          { label: t('24h high'), value: <span data-testid="stat-high">{num.price(high)}</span> },
          { label: t('24h low'), value: <span data-testid="stat-low">{num.price(low)}</span> },
          {
            label: t('24h volume'),
            value: <span data-testid="stat-volume">{volume === null ? UNKNOWN : `${num.sized(volume)} ${quote}`}</span>,
          },
        ]}
      />
    </div>
  );
}

function TickerProblem({ ticker }: { ticker: Loadable<TickerRow> }) {
  const { t } = coinCopy.useCopy();
  if (ticker.status === 'error' || ticker.status === 'refused')
    return <Problem load={ticker} title={t('Couldn’t load the price')} testId="coin-price-failed" />;
  return <Empty testId="coin-price-failed" name={t('Couldn’t load the price')} />;
}

function ChartBody({
  asset,
  candles,
  range,
  onScrub,
}: {
  asset: string;
  candles: Loadable<Candle[]>;
  range: RangeSpec['id'];
  onScrub: (candle: Candle | null) => void;
}) {
  const { t } = coinCopy.useCopy();
  const { timeZone } = usePreferences();
  if (candles.status === 'loading')
    return (
      <div className="coin-wait" role="status" aria-busy="true">
        <Skel rows={2} label={t('Loading the chart')} />
      </div>
    );
  if (candles.status === 'error' || candles.status === 'refused')
    return <Problem load={candles} title={t('Couldn’t load the chart')} testId="coin-chart-failed" />;
  if (candles.status === 'empty' || candles.data.length < 2)
    return (
      <div className="coin-wait">
        <Empty testId="chart-empty" name={t('No trades yet')} />
      </div>
    );
  return (
    <CoinChart candles={candles.data} range={range} timeZone={timeZone} label={t('Price chart of {asset}', { asset })} onScrub={onScrub} />
  );
}
