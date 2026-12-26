/**
 * Beside the chart of a recorded hour: the markets it has, and what each of the last minutes meant for the trade in front. Where a price ends it, that
 * is how near the price came; a short is ended from above, so there it is the highest one of each minute. Where that price is far away or unknown, it is what
 * the trade was worth at the end of the minute.
 */
import { useMemo, useRef } from 'react';
import { moved } from '../../../base/at-price';
import { abs, add, cmp, div, mul, sub, toPixel } from '../../../base/dec';
import { clockTime } from '../../../base/shared';
import type { Dec } from '../../../plug';
import { snapped, useBars, useBox } from '../chart';
import { base, cash, pct, price, tone, useFeed, useMarket, usePlug, useQuote, useShell, val } from '../core';
import { Head } from '../look';
import type { RecordedDesk } from './now';

const ROW = 22,
  /** Its own name, and the names of its columns. */
  HEADS = 54,
  FAR = '0.05';
function MarketRow({ id, change }: { id: string; /** Since the first of the recorded minutes. */ change: Dec | null }) {
  const { market, go } = useShell(),
    m = useMarket(id),
    q = val(useQuote(id)),
    by = q && change && cmp(change, '0') > 0 ? div(sub(q.mark, change), change, 'half-up') : null;
  return (
    <button type="button" className={market === id ? 'watchrow selected' : 'watchrow'} onClick={() => go('desk', id)}>
      <b>{base(id)}</b>
      <i />
      <span>{q ? price(q.mark, m) : '–'}</span>
      <span className={by ? tone(by) : undefined}>{by ? pct(by, 2) : ''}</span>
    </button>
  );
}
export function Near({ now }: { now: RecordedDesk }) {
  const s = now.scenario,
    since = s.leadCandles.find((c) => c.symbol === s.primaryMarket)?.candles[0]?.openMs;
  return (
    <section className="panel watch near">
      <Head name="Markets">
        <i className="grow" />
        {since !== undefined && <small>Since {clockTime(since, 'device', { bare: true })}</small>}
      </Head>
      {s.markets.map((m) => (
        <MarketRow key={m.symbol} id={m.symbol} change={s.leadCandles.find((c) => c.symbol === m.symbol)?.candles[0]?.openPrice ?? null} />
      ))}
      <Minutes now={now} />
    </section>
  );
}
function Minutes({ now }: { now: RecordedDesk }) {
  const s = now.scenario,
    main = s.primaryMarket,
    m = useMarket(main),
    [bars] = useBars(main, '1m'),
    r = val(useFeed(usePlug().positions))?.find((x) => x.market === main) ?? null,
    first = s.positions.find((x) => x.symbol === main),
    last = r?.liquidation ?? first?.liquidationPrice ?? null,
    // Farther away than this no minute brings it nearer to the eye, and what the trade made says more.
    ends = first && last && cmp(abs(sub(first.markPrice, last)), mul(first.markPrice, FAR, 'floor')) <= 0 ? last : null,
    long = (r?.side ?? first?.side) === 'long',
    ref = useRef<HTMLDivElement>(null),
    { h } = useBox(ref, undefined, 'laid out'),
    seats = Math.floor((h - HEADS) / ROW),
    rows = useMemo(() => [...(val(bars) ?? [])].reverse().slice(0, Math.max(0, seats)), [bars, seats]);
  if (!m || !first) return null;
  const list = rows.map((c) => {
      const at = snapped(m, ends ? (long ? c.l : c.h) : c.c);
      return {
        t: c.t,
        at,
        // The recorded trade itself, from what it had made at the decision.
        is: ends ? (long ? sub(at, ends) : sub(ends, at)) : add(first.unrealisedPnl, moved(first.side, first.size, first.markPrice, at)),
      };
    }),
    most = Math.max(...list.map((x) => Math.abs(toPixel(x.is))), 1e-9);
  return (
    <div className="minutes" ref={ref} data-made={!ends || undefined}>
      {seats >= 3 && (
        <>
          <Head name={ends ? `Room to ${price(ends, m)}` : `${base(main)} ${first.side}, held`} />
          <div className="minute labels">
            <span>Minute</span>
            <span>{!ends ? 'Price' : long ? 'Low' : 'High'}</span>
            <span>{ends ? 'Left' : 'P&L'}</span>
          </div>
          {list.map((x) => {
            const over = !!ends && cmp(x.is, '0') <= 0;
            return (
              <div className="minute" key={x.t} data-over={over || undefined}>
                <i style={{ width: `${Math.max(0, Math.min(100, (Math.abs(toPixel(x.is)) / most) * 100))}%` }} />
                <span>{clockTime(x.t, 'device', { bare: true })}</span>
                <span>{price(x.at, m)}</span>
                {ends ? <span>{over ? 'Reached' : price(abs(x.is), m)}</span> : <span className={tone(x.is)}>{cash(x.is, true)}</span>}
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}
