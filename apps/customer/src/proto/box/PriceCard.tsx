import { useId, useState, type PointerEvent } from 'react';
import { Coin as CoinMark, Key } from '@intafaced/ui/app';
import { formatNumber, displayLocale } from '@intafaced/i18n';
import { num } from '../../data/figures';
import { ratio, str, sub, toFixedString, type Scaled } from '../../data/decimal';
import { clockTime, dayDate, monthShort, weekdayShort } from '../../shared/time';
import { usePreferences } from '../../shared/preferences';
import { useEventListener, useWhenSet } from '../../shared/outside';
import { isShown } from './shown';
import type { Coin } from './store';
import {
  heightOf,
  loadChart,
  nearestTo,
  placeOf,
  RANGES,
  RANGE_LABEL,
  RANGE_WORDS,
  scaleOf,
  setRange,
  stepRange,
  usePriceAge,
  usePriceLine,
  useRange,
  type PriceLine,
  type Range,
} from './price-chart';

const LABELS = 5;
const bare = { bare: true } as const;

const axisTime = (at: number, range: Range) =>
  range === 'day'
    ? clockTime(at, undefined, bare)
    : range === 'week'
      ? weekdayShort(at)
      : range === 'month'
        ? dayDate(at, undefined, at)
        : monthShort(at);
const pointTime = (at: number, range: Range) =>
  range === 'day'
    ? clockTime(at)
    : range === 'week'
      ? `${weekdayShort(at)} ${clockTime(at)}`
      : range === 'month'
        ? `${dayDate(at, undefined, at)} ${clockTime(at)}`
        : dayDate(at, undefined, at, { year: true });

const tickText = (value: Scaled, places: number) =>
  formatNumber(toFixedString(value, places), displayLocale(), { minFractionDigits: places, maxFractionDigits: places });

function stepOf(e: KeyboardEvent): 1 | -1 | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return null;
  const otherLetters = /^\P{ASCII}$/u.test(e.key);
  if (e.key === ']' || (otherLetters && e.code === 'BracketRight')) return 1;
  if (e.key === '[' || (otherLetters && e.code === 'BracketLeft')) return -1;
  return null;
}

export function RangeTabs({ listen, menu }: { listen: boolean; menu: boolean }) {
  const range = useRange();
  useEventListener<KeyboardEvent>(
    listen ? document : null,
    'keydown',
    (e) => {
      const by = stepOf(e);
      if (by === null || (menu && by < 0)) return;
      e.preventDefault();
      e.stopPropagation();
      stepRange(by);
    },
    true,
  );
  return (
    <span className="bx-ranges" role="group" aria-label="Chart range">
      {RANGES.map((r) => (
        <Key
          key={r}
          variant="quiet"
          data-bx="range"
          data-mode={r}
          tabIndex={-1}
          aria-pressed={r === range}
          aria-label={RANGE_WORDS[r]}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setRange(r)}
        >
          {RANGE_LABEL[r]}
        </Key>
      ))}
    </span>
  );
}

export function PriceCard({ coin, trend }: { coin: Coin; trend: (value: string | null | undefined) => string }) {
  const range = useRange();
  const entry = usePriceLine(coin.coin, range);
  const age = usePriceAge();
  useWhenSet(`${coin.coin}:${range}`, () => void loadChart(coin.coin, range));
  useEventListener(typeof document === 'undefined' ? null : document, 'visibilitychange', () => {
    if (isShown()) void loadChart(coin.coin, range);
  });
  const line = entry?.line ?? null;
  const first = line?.points[0]?.price;
  const last = line?.points.at(-1)?.price;
  const moved =
    range === 'day' ? coin.change : first !== undefined && last !== undefined ? decimalOrNull(ratio(sub(last, first), first)) : null;
  const since = line?.short ? `prices since ${dayDate(line.points[0]!.at)}` : null;
  const note = [since, line?.test ? 'TEST prices' : null].filter(Boolean).join(' · ');
  return (
    <>
      <div className="bx-price">
        <span className="bx-price-name">
          <CoinMark asset={coin.coin} />
          <b>{coin.name}</b>
          <span className="bx-q">{coin.coin}</span>
        </span>
        <strong>{num.price(coin.last)}</strong>
        <span className="bx-price-move">
          {moved !== null ? (
            <>
              <span className={trend(moved)}>{num.percent(moved)}</span> <span className="bx-q">{RANGE_WORDS[range]}</span>
            </>
          ) : (
            ' '
          )}
        </span>
        <span className="bx-q" data-price-note>
          {age ? <span data-bx="age">{age}</span> : null}
          {age && note ? ' · ' : ''}
          {note || (age ? '' : ' ')}
        </span>
      </div>
      {line ? (
        <Chart key={range} line={line} range={range} name={coin.name} tone={trend(moved) || 'is-flat'} />
      ) : (
        <div className="bx-chart-none bx-q" role="status">
          {!entry || entry.loading ? 'Loading the chart…' : 'No chart for this range'}
        </div>
      )}
    </>
  );
}
const decimalOrNull = (value: Scaled | null) => (value === null ? null : str(value));

function Chart({ line, range, name, tone }: { line: PriceLine; range: Range; name: string; tone: string }) {
  usePreferences();
  const fill = useId();
  const [x, setX] = useState<number | null>(null);
  const { points, close } = line;
  const scale = scaleOf([...points.map((p) => p.price), ...(close === null ? [] : [close])]);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${Math.round(placeOf(points, i) * 100) / 100} ${heightOf(scale, p.price)}`).join('');
  const under = x === null ? null : nearestTo(points, x);
  const at = under === null ? 0 : placeOf(points, under);
  const closeAt = close === null ? 0 : heightOf(scale, close);
  const follow = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width > 0) setX(Math.max(0, Math.min(100, ((e.clientX - box.left) / box.width) * 100)));
  };
  const side = (place: number) => (place < 15 ? 'start' : place > 85 ? 'end' : undefined);
  const labels = [...new Set(Array.from({ length: LABELS }, (_, i) => nearestTo(points, (i / (LABELS - 1)) * 100)))];
  return (
    <div className={`bx-chart ${tone}`} data-chart={range} role="img" aria-label={`${name} price, ${RANGE_WORDS[range]}`}>
      <div className="bx-chart-prices bx-q" aria-hidden="true">
        {scale.ticks.map((t) => (
          <span key={String(t)} style={{ insetBlockStart: `${heightOf(scale, t)}%` }}>
            {tickText(t, scale.places)}
          </span>
        ))}
      </div>
      <div className="bx-plot" onPointerMove={follow} onPointerLeave={() => setX(null)}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          {scale.ticks.map((t) => (
            <line key={String(t)} className="bx-chart-grid" x1="0" x2="100" y1={heightOf(scale, t)} y2={heightOf(scale, t)} />
          ))}
          <path d={`${path}L100 100L0 100Z`} fill={`url(#${fill})`} />
          {close !== null ? <line className="bx-chart-close" strokeDasharray="4 3" x1="0" x2="100" y1={closeAt} y2={closeAt} /> : null}
          <path className="bx-chart-line" d={path} />
          {under !== null ? <line className="bx-chart-rule" x1={at} x2={at} y1="0" y2="100" /> : null}
        </svg>
        {under !== null ? (
          <span
            className="bx-chart-dot"
            style={{ insetInlineStart: `${at}%`, insetBlockStart: `${heightOf(scale, points[under]!.price)}%` }}
          />
        ) : null}
        {close !== null ? (
          <span className="bx-chart-close-label bx-q" data-above={closeAt > 75 || undefined} style={{ insetBlockStart: `${closeAt}%` }}>
            Last close {num.price(str(close))}, 00:00 UTC
          </span>
        ) : null}
      </div>
      {under !== null ? (
        <div className="bx-chart-under bx-chart-at bx-q" aria-hidden="true">
          <span data-side={side(at)} style={{ insetInlineStart: `${at}%` }}>
            <b>{num.price(str(points[under]!.price))}</b> {pointTime(points[under]!.at, range)}
          </span>
        </div>
      ) : (
        <div className="bx-chart-under bx-chart-times bx-q" aria-hidden="true">
          {labels.map((i) => (
            <span key={i} data-side={side(placeOf(points, i))} style={{ insetInlineStart: `${placeOf(points, i)}%` }}>
              {axisTime(points[i]!.at, range)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
