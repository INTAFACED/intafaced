import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { HeroBalance, BentoGrid, BentoTile, ChipGroup, Coin, Skel } from '@intafaced/ui/app';
import { useCoinTicker } from './coin-prices';
import { CoinChart } from './CoinChart';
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

export function coinPrice(value: string | null, tickSize?: string | null) {
  return tickSize && (tickSize.split('.')[1]?.replace(/0+$/, '').length ?? 0) > 2 ? num.marketPrice({ tickSize }, value) : num.price(value);
}

export function Price({
  value,
  unit,
  testId = 'price',
  tickSize,
}: {
  tickSize?: string | null;
  value: string | null;
  unit: string;
  testId?: string;
}) {
  if (value === null)
    return (
      <p className="app-hero app-num" data-testid={testId}>
        {UNKNOWN}
      </p>
    );
  const { text, whole, cents } = splitNumber(coinPrice(value, tickSize));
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

export function Change({ move, suffix }: { move: Move | null; suffix: ReactNode }) {
  const size = move ? absOf(move.change) : null;
  const value = size === null ? null : `${num.price(size)}${move?.changeRatio ? ` (${num.share(absOf(move.changeRatio))})` : ''}`;
  const direction = value === null ? 'flat' : (move?.direction ?? 'flat');
  return (
    <div className="app-balance__change" data-testid="change">
      <span className={`app-num${direction === 'up' ? ' app-gain' : direction === 'down' ? ' app-down' : ''}`} dir="ltr">
        {direction !== 'flat' ? (
          <svg
            className="app-ic app-ic--s"
            viewBox="0 0 24 24"
            fill="currentColor"
            stroke="none"
            style={{ display: 'inline-block', marginInlineEnd: 'var(--app-sp-1)', verticalAlign: 'middle' }}
            aria-hidden="true"
            focusable="false"
            data-arrow={direction}
          >
            <path d={ARROW[direction]} />
          </svg>
        ) : null}
        {value ?? UNKNOWN}
      </span>
      <span className="app-balance__when">{suffix}</span>
    </div>
  );
}

export function rove(event: KeyboardEvent<HTMLDivElement>) {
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

export function CoinHead({ asset, name, market }: { asset: string; name: string | null; market: ReactNode }) {
  const { t } = coinCopy.useCopy();
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--app-sp-3)' }} data-testid="coin-head">
      <Coin asset={asset} large />
      <div style={{ display: 'grid', minInlineSize: 0 }}>
        <h1 className="coin-said" data-sr-only="">
          {t('{name} price', { name: name ?? asset })}
        </h1>
        {name ? (
          <span className="coin-said" data-sr-only="" data-testid="coin-bar__ticker">
            {asset}
          </span>
        ) : null}
        <span className="app-body" style={{ fontWeight: 'var(--app-w-body)' }} data-testid="coin-name" aria-hidden="true">
          {name ?? asset}
        </span>
        {market !== null ? <span className="app-label app-t2">{market}</span> : null}
      </div>
    </div>
  );
}

export function usePriceRange(symbol: string) {
  const { t } = coinCopy.useCopy();
  const { timeZone } = usePreferences();
  const ticker = useCoinTicker(symbol);
  const [rangeId, setRangeId] = useState<RangeSpec['id']>(DEFAULT_RANGE);
  const range = rangeById(rangeId);
  const { candles, interval, limit } = useRangeCandles(symbol, range);
  const day = useDayCandles(symbol);
  const [scrubAt, setScrubAt] = useState<number | null>(null);
  const [shownFor, setShownFor] = useState(`${rangeId}:${symbol}`);
  if (shownFor !== `${rangeId}:${symbol}`) {
    setShownFor(`${rangeId}:${symbol}`);
    setScrubAt(null);
  }

  const list = candles.status === 'ready' ? candles.data : null;
  const scrub = scrubAt === null ? null : (list?.find((c) => c.t === scrubAt) ?? null);
  if (scrubAt !== null && list && !scrub) setScrubAt(null);
  const candlesUnread = candles.status === 'loading' || candles.status === 'error' || candles.status === 'refused';
  const live = ticker.status === 'ready' ? ticker.data.last : null;
  const tickerRow = ticker.status === 'ready' ? ticker.data : null;
  const firstFilled = Boolean(list?.[0]?.filled);
  const tickerFallback = range.id === '1D' && (candlesUnread || firstFilled) ? tickerMove(tickerRow) : null;
  const liveFromList = useMemo(() => (list ? moveSince(list, live) : null), [list, live]);
  const liveMove: Move | null = liveFromList ?? tickerFallback;
  const usedTickerFallback = liveFromList === null && tickerFallback !== null;
  const move: Move | null = useMemo(
    () => (scrub ? (scrub.filled || !list ? null : moveSince(list, scrub.c)) : liveMove),
    [list, scrub, liveMove],
  );

  const tickerSince = fallbackSince(candlesUnread || (firstFilled && usedTickerFallback), range.id, tickerRow, Date.now());
  const step = stepOf(interval);
  const suffix = scrub
    ? dayAndTime(scrub.t, timeZone)
    : usedTickerFallback
      ? tickerSince !== null
        ? t('Since {time}', { time: dayAndTime(tickerSince, timeZone) })
        : t(RANGE_SUFFIX[rangeId])
      : list && startsLate(list, step, step * limit, Date.now())
        ? t('Since {time}', {
            time: dayAndTime(
              Math.max(list[0]!.t, ticker.status === 'ready' ? (partialWindowStart(ticker.data, Date.now()) ?? 0) : 0),
              timeZone,
            ),
          })
        : tickerSince !== null
          ? t('Since {time}', { time: dayAndTime(tickerSince, timeZone) })
          : t(RANGE_SUFFIX[rangeId]);

  return { ticker, tickerRow, live, rangeId, setRangeId, interval, candles, day, scrub, setScrubAt, move, suffix };
}

export function PriceCard({
  asset,
  name,
  market,
  symbol,
  quote,
  tickSize,
  perpetual,
  keys,
}: {
  asset: string;
  name: string | null;
  market: ReactNode;
  symbol: string;
  quote: string;
  tickSize?: string | null;
  perpetual: boolean;
  keys: ReactNode;
}) {
  const { t } = coinCopy.useCopy();
  const { ticker, tickerRow, live, rangeId, setRangeId, interval, candles, day, scrub, setScrubAt, move, suffix } = usePriceRange(symbol);
  return (
    <HeroBalance testId="coin-price-card" chartClass="coin-hero" label={t('{name} price', { name: name ?? asset })}>
      <div className="app-balance" data-testid="coin-price-card__figure">
        <CoinHead asset={asset} name={name} market={market} />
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

      <div style={{ display: 'contents' }} data-testid="coin-ranges" onKeyDown={rove}>
        <ChipGroup
          label={t('Chart range')}
          options={RANGES.map((r) => ({ id: r.id, label: r.id }))}
          chosen={rangeId}
          onChoose={(next) => setRangeId(rangeById(next).id)}
        />
      </div>

      {keys ? <div className="app-heropanel__keys">{keys}</div> : null}

      <DayFigures tickSize={tickSize} ticker={tickerRow} day={day} quote={quote} />

      <div className="app-chartwrap" data-testid="chart-area">
        <ChartBody
          interval={interval}
          quote={quote}
          tickSize={tickSize}
          asset={asset}
          candles={candles}
          range={rangeId}
          onScrub={(candle) => setScrubAt(candle?.t ?? null)}
        />
      </div>
    </HeroBalance>
  );
}

function DayFigures({
  ticker,
  day,
  quote,
  tickSize,
}: {
  tickSize?: string | null;
  ticker: TickerRow | null;
  day: Loadable<Candle[]>;
  quote: string;
}) {
  const { t } = coinCopy.useCopy();
  const fromCandles = day.status === 'ready' ? dayHighLow(day.data, Date.now()) : null;
  const high = ticker?.high24h ?? fromCandles?.high ?? null;
  const low = ticker?.low24h ?? fromCandles?.low ?? null;
  const volume = ticker?.quoteVolume24h ?? null;
  return (
    <div
      style={{ gridColumn: '1 / -1', order: 2, paddingInline: 'var(--app-pad)', marginBlockEnd: 'var(--app-sp-2)' }}
      data-testid="coin-stats"
    >
      <BentoGrid compact cols={3} label={t('The past 24 hours')}>
        <BentoTile label={t('24h high')} value={<span data-testid="stat-high">{coinPrice(high, tickSize)}</span>} />
        <BentoTile label={t('24h low')} value={<span data-testid="stat-low">{coinPrice(low, tickSize)}</span>} />
        <BentoTile
          label={t('24h volume')}
          value={<span data-testid="stat-volume">{volume === null ? UNKNOWN : num.volume(volume, quote)}</span>}
        />
      </BentoGrid>
    </div>
  );
}

export function TickerProblem({ ticker }: { ticker: Loadable<TickerRow> }) {
  const { t } = coinCopy.useCopy();
  if (ticker.status === 'error' || ticker.status === 'refused')
    return <Problem load={ticker} title={t('Couldn’t load the price')} testId="coin-price-failed" />;
  return <Empty testId="coin-price-failed" name={t('Couldn’t load the price')} />;
}

export function ChartBody({
  interval,
  quote,
  tickSize,
  asset,
  candles,
  range,
  onScrub,
  bodies,
  baseline,
}: {
  asset: string;
  quote: string;
  tickSize?: string | null;
  interval: RangeSpec['interval'];
  candles: Loadable<Candle[]>;
  range: RangeSpec['id'];
  onScrub: (candle: Candle | null) => void;
  bodies?: boolean;
  baseline?: string | null;
}) {
  const { t } = coinCopy.useCopy();
  const { timeZone } = usePreferences();
  if (candles.status === 'loading')
    return (
      <div style={{ display: 'grid', alignContent: 'center', minBlockSize: 'var(--app-chart-h)' }} role="status" aria-busy="true">
        <Skel rows={2} label={t('Loading the chart')} />
      </div>
    );
  if (candles.status === 'error' || candles.status === 'refused')
    return <Problem load={candles} title={t('Couldn’t load the chart')} testId="coin-chart-failed" />;
  if (candles.status === 'empty' || candles.data.length === 0)
    return (
      <div style={{ display: 'grid', alignContent: 'center', minBlockSize: 'var(--app-chart-h)' }}>
        <Empty testId="chart-empty" name={t('No trades yet')} />
      </div>
    );
  return (
    <CoinChart
      interval={interval}
      asset={asset}
      quote={quote}
      tickSize={tickSize}
      candles={candles.data}
      range={range}
      timeZone={timeZone}
      label={t('Price chart of {asset}', { asset })}
      onScrub={onScrub}
      bodies={bodies}
      baseline={baseline}
    />
  );
}
