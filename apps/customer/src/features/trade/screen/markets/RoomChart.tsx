import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import { num } from '../../../../data/figures';
import { dec } from '../../../../data/decimal';
import { chartValue } from '../../../../shared/chart-value';
import { clockTime, dayDate } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import { marketsCopy } from './copy';
import type { MarketData } from './deps';
import type { Span } from './room-candles';

const tenth = (v: number): number => Math.round(v * 10) / 10;

const W = 1000;
const H = 200;

export function extremes(candles: readonly VenueCandle[]) {
  let low = candles[0]!.lowPrice,
    high = candles[0]!.highPrice;
  for (const c of candles) {
    if ((dec(c.lowPrice) ?? 0n) < (dec(low) ?? 0n)) low = c.lowPrice;
    if ((dec(c.highPrice) ?? 0n) > (dec(high) ?? 0n)) high = c.highPrice;
  }
  return { low, high };
}

export function PriceLine({
  candles,
  market,
  span,
  label,
}: {
  candles: readonly VenueCandle[];
  market: MarketData;
  span: Span;
  label: string;
}) {
  const { t } = marketsCopy.useCopy();
  const { timeZone } = usePreferences();
  const closes = candles.map((c) => chartValue(c.closePrice));
  const top = Math.max(...closes),
    bottom = Math.min(...closes);
  const y = (v: number) => (top === bottom ? H / 2 : 8 + ((top - v) / (top - bottom)) * (H - 16));
  const x = (i: number) => (i / (closes.length - 1)) * W;
  const line = closes.map((v, i) => `${i ? 'L' : 'M'}${tenth(x(i))} ${tenth(y(v))}`).join(' ');
  const first = candles[0]!,
    last = candles[candles.length - 1]!;
  const opened = dec(first.openPrice),
    closed = dec(last.closePrice);
  const trend = opened === null || closed === null || opened === closed ? 'flat' : closed > opened ? 'gain' : 'loss';
  const highest = candles.reduce((a, c) => ((dec(c.closePrice) ?? 0n) > (dec(a.closePrice) ?? 0n) ? c : a), first);
  const lowest = candles.reduce((a, c) => ((dec(c.closePrice) ?? 0n) < (dec(a.closePrice) ?? 0n) ? c : a), first);
  const when = (iso: string) => (span === '24h' ? clockTime(iso, timeZone, { bare: true }) : dayDate(iso, timeZone));
  const middle = candles[Math.floor(candles.length / 2)]!;
  return (
    <figure
      className="mk-chart"
      data-trend={trend}
      role="img"
      aria-label={t('Chart words', {
        label,
        from: num.marketPrice(market, first.openPrice),
        to: num.marketPrice(market, last.closePrice),
        low: num.marketPrice(market, lowest.closePrice),
        high: num.marketPrice(market, highest.closePrice),
      })}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <path className="mk-chart__area" d={`${line} L${W} ${H} L0 ${H} Z`} />
        <path className="mk-chart__line" d={line} vectorEffect="non-scaling-stroke" />
        {opened !== null && top !== bottom ? (
          <path className="mk-chart__open" d={`M0 ${tenth(y(chartValue(first.openPrice)))} H${W}`} vectorEffect="non-scaling-stroke" />
        ) : null}
      </svg>
      <span className="mk-chart__x" aria-hidden="true">
        <span>{when(first.openAt)}</span>
        <span>{when(middle.openAt)}</span>
        <span>{when(last.openAt)}</span>
      </span>
    </figure>
  );
}
