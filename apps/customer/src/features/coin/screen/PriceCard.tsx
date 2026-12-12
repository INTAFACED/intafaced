import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Amount, amountText, ChipGroup, Skel } from '@intafaced/ui/app';
import { useCoinTicker } from './coin-prices';
import { CoinChart } from './CoinChart';
import { QuotePicker } from './QuotePicker';
import { coinCopy } from './copy';
import { fallbackSince, heroPrice, moveSince, startsLate, tickerMove, type Move } from './coin-math';
import { fmtChangeLine, fmtPrice, partialWindowStart, stepOf, usePreferences, type Candle, type Loadable, type TickerRow } from './deps';
import { Empty, Problem } from './parts';
import { DEFAULT_RANGE, RANGES, rangeById, type RangeSpec } from './ranges';
import { dayAndTime, updatedAt } from './time';
import { useRangeCandles } from './use-range-candles';

type Copy = ReturnType<typeof coinCopy.useCopy>['t'];

const RANGE_SUFFIX = {
  '1D': 'Past day',
  '1W': 'Past week',
  '1M': 'Past month',
  '6M': 'Past six months',
  '1Y': 'Past year',
  All: 'All time',
} as const satisfies Record<RangeSpec['id'], Parameters<Copy>[0]>;

const DOLLAR = '$';
const UNKNOWN = '—';

function Price({ value, decimals }: { value: string | null; decimals: number }) {
  if (value === null)
    return (
      <p className="app-hero app-num" data-testid="price">
        {UNKNOWN}
      </p>
    );
  const said = `${DOLLAR}${amountText(value, decimals)}`;
  return (
    <p className="app-hero" data-testid="price">
      <span role="img" aria-label={said}>
        {DOLLAR}
        <Amount value={value} decimals={decimals} />
      </span>
    </p>
  );
}

const ARROW = { up: 'M12 6.5 18.5 17h-13z', down: 'M12 17.5 5.5 7h13z' } as const;

function Change({ move, suffix }: { move: Move | null; suffix: ReactNode }) {
  const value = move ? fmtChangeLine(move.change, move.changeRatio) : null;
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

export function PriceCard({
  asset,
  symbol,
  tickSize,
  quotes,
  quote,
  onQuote,
  perpetual = false,
  keys,
}: {
  asset: string;
  symbol: string;
  tickSize: string;
  quotes: readonly string[];
  quote: string;
  onQuote: (quote: string) => void;
  perpetual?: boolean;
  keys: ReactNode;
}) {
  const { t } = coinCopy.useCopy();
  const { timeZone } = usePreferences();
  const ticker = useCoinTicker(symbol);
  const [rangeId, setRangeId] = useState<RangeSpec['id']>(DEFAULT_RANGE);
  const range = rangeById(rangeId);
  const { candles } = useRangeCandles(symbol, range);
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
  const hero = heroPrice(live, tickSize);

  const tickerSince = fallbackSince(candlesUnread, range.id, tickerRow, Date.now());
  const step = stepOf(range.interval);
  const suffix = scrub
    ? dayAndTime(scrub.t, timeZone)
    : list && range.id !== 'All' && startsLate(list, step, step * range.limit, Date.now())
      ? t('Since {time}', {
          time: dayAndTime(
            Math.max(list[0]!.t, ticker.status === 'ready' ? (partialWindowStart(ticker.data, Date.now()) ?? 0) : 0),
            timeZone,
          ),
        })
      : tickerSince !== null
        ? t('Since {time}', { time: dayAndTime(tickerSince, timeZone) })
        : t(RANGE_SUFFIX[rangeId]);

  const updated = ticker.status === 'ready' ? ticker.asOf : null;
  const scrubText = scrub ? `${DOLLAR}${fmtPrice(scrub.c, tickSize)}` : null;
  const picker = <QuotePicker quotes={quotes} quote={quote} onQuote={onQuote} />;

  return (
    <section data-testid="coin-price-card" className="app-panel app-heropanel coin-hero" aria-label={t('{name} price', { name: asset })}>
      <div className="app-balance" data-testid="coin-price-card__figure">
        {ticker.status === 'loading' ? (
          <Skel rows={1} label={t('Last trade price')} />
        ) : ticker.status === 'ready' ? (
          <>
            <span className="app-balance__label" data-testid="price-label">
              {scrub ? t('Closing price') : perpetual ? t('Mark price') : t('Last trade price')}
            </span>
            {scrub ? (
              <p className="app-hero app-num" data-testid="scrub-price">
                {scrubText}
              </p>
            ) : (
              <Price value={hero.value} decimals={hero.decimals} />
            )}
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
          {picker}
        </div>
      ) : null}

      <div className="app-chartwrap app-bleed" data-testid="chart-area">
        <ChartBody asset={asset} candles={candles} tickSize={tickSize} range={rangeId} onScrub={setScrub} />
      </div>

      <p className="app-pline" data-testid="updated">
        {updated !== null ? t('Last updated {time}', { time: updatedAt(updated, timeZone) }) : ''}
      </p>
    </section>
  );
}

function TickerProblem({ ticker }: { ticker: Loadable<TickerRow> }) {
  const { t } = coinCopy.useCopy();
  if (ticker.status === 'error' || ticker.status === 'refused') return <Problem load={ticker} title={t('Couldn’t load the price')} />;
  return <Empty name={t('Couldn’t load the price')} />;
}

function ChartBody({
  asset,
  candles,
  tickSize,
  range,
  onScrub,
}: {
  asset: string;
  candles: Loadable<Candle[]>;
  tickSize: string;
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
    <CoinChart
      candles={candles.data}
      tickSize={tickSize}
      range={range}
      timeZone={timeZone}
      label={t('Price chart of {asset}', { asset })}
      onScrub={onScrub}
    />
  );
}
