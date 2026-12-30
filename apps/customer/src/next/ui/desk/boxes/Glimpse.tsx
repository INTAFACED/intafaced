// What a box would show, small and live, before you put it on the desk.
import type { Kind } from './kinds';
import { dayOf } from '../../../base/day';
import { toPixel } from '../../../base/dec.ts';
import { useMemo } from 'react';
import { cash, inTrading, pct, price, tone, useFeed, useMarket, usePlug, useQuote, useShell, val } from '../core';
import { Spark, useBars } from '../chart';

export const WHY: Record<string, string> = {
  chart: 'Candles, indicators',
  book: 'Bids and asks',
  trades: 'Latest trades',
  ticket: 'Buy, sell',
  watchlist: 'Your markets',
  account: 'Your money',
  positions: 'Open now',
  orders: 'Not filled yet',
  history: 'Fills, closed trades',
  funding: 'Holding cost',
  exposure: 'Liquidation and stops',
  scanner: 'Strength and flows',
  depth: 'Bid and ask totals',
  flow: 'Buys vs sells · up to 5m',
  blocks: 'By value · up to 5m',
  profile: 'By level · up to 5m',
  pulse: '1m, 15m, 4h indicators',
  turnover: '24 closed hours',
  relative: 'Returns · up to 24h',
  strip: 'Price, 24h, volume',
} satisfies Record<Kind, string>;

/** Small bars from the middle: right and green for up, left and red for down. */
const Bars = ({ of }: { of: readonly number[] }) => {
  const most = Math.max(...of.map(Math.abs), 1e-9),
    h = 22 / Math.max(1, of.length);
  return (
    <svg width="50" height="24" viewBox="0 0 50 24" aria-hidden>
      {of.map((v, i) => {
        const w = Math.max(1, (Math.abs(v) / most) * 24);
        return (
          <rect
            key={i}
            x={v < 0 ? 25 - w : 25}
            y={1 + i * h}
            width={w}
            height={Math.max(1, h - 1)}
            fill={v < 0 ? 'var(--down)' : 'var(--up)'}
            opacity=".72"
          />
        );
      })}
    </svg>
  );
};
const Line = ({ market }: { market: string }) => {
  const [bars] = useBars(market, '1h'),
    all = val(bars);
  return all?.length ? <Spark points={all.slice(-48)} /> : null;
};
const Depth = ({ market }: { market: string }) => {
  const p = usePlug(),
    b = val(useFeed(useMemo(() => p.book(market), [p, market])));
  return b ? (
    <Bars
      of={[
        ...b.asks
          .slice(0, 4)
          .map((l) => -Math.sqrt(toPixel(l.size)))
          .reverse(),
        ...b.bids.slice(0, 4).map((l) => Math.sqrt(toPixel(l.size))),
      ]}
    />
  ) : null;
};
const Tape = ({ market }: { market: string }) => {
  const p = usePlug(),
    t = val(useFeed(useMemo(() => p.prints(market), [p, market])));
  return t ? <Bars of={t.slice(0, 8).map((x) => Math.sqrt(toPixel(x.size)) * (x.side === 'buy' ? 1 : -1))} /> : null;
};
const Watched = () => {
  const p = usePlug(),
    w = val(useFeed(p.watchlist)),
    q = val(p.quotes.read());
  return w ? <Bars of={w.slice(0, 6).map((id) => Number(dayOf(q?.[id]).move ?? 0))} /> : null;
};
const Money = () => {
  const a = val(useFeed(usePlug().account));
  return a ? <b>{cash(inTrading(a).all)}</b> : null;
};
const Open = () => {
  const a = val(useFeed(usePlug().account));
  return a ? <b className={tone(a.openProfit)}>{cash(a.openProfit, true)}</b> : null;
};
const Waiting = () => {
  const o = val(useFeed(usePlug().orders));
  return o ? <b>{o.length}</b> : null;
};
const Mark = ({ market }: { market: string }) => {
  const m = useMarket(market),
    q = val(useQuote(market));
  return m && q ? <b>{price(q.mark, m)}</b> : null;
};
const Rate = ({ market }: { market: string }) => {
  const q = val(useQuote(market));
  return q?.funding ? <b>{pct(q.funding.rate, 4)}</b> : null;
};
const Done = () => {
  const f = val(useFeed(usePlug().fills));
  return f ? <b>{f.length}</b> : null;
};
const Sides = () => (
  <svg width="50" height="24" viewBox="0 0 50 24" aria-hidden>
    <rect y="6" width="24" height="12" rx="2" fill="var(--up)" opacity=".5" />
    <rect x="26" y="6" width="24" height="12" rx="2" fill="var(--down)" opacity=".4" />
  </svg>
);
export function Glimpse({ kind }: { kind: string }) {
  const { market } = useShell();
  return (
    <i className="glimpse">
      {kind === 'chart' ? (
        <Line market={market} />
      ) : kind === 'book' ? (
        <Depth market={market} />
      ) : kind === 'trades' ? (
        <Tape market={market} />
      ) : kind === 'ticket' ? (
        <Sides />
      ) : kind === 'watchlist' || kind === 'scanner' ? (
        <Watched />
      ) : kind === 'account' ? (
        <Money />
      ) : kind === 'positions' || kind === 'exposure' ? (
        <Open />
      ) : kind === 'orders' ? (
        <Waiting />
      ) : kind === 'history' ? (
        <Done />
      ) : kind === 'funding' ? (
        <Rate market={market} />
      ) : kind === 'strip' ? (
        <Mark market={market} />
      ) : null}
    </i>
  );
}
