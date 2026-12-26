/**
 * Beside the chart of a recorded hour: the markets it has, and minute by minute how near the price came to the one that ends the trade. A short is ended
 * from above, so there it is the highest price of each minute.
 */
import { useMemo, useRef } from 'react';
import { abs, cmp, div, sub, toPixel } from '../../../base/dec';
import { clockTime } from '../../../base/shared';
import { snapped, useBars, useBox } from '../chart';
import { base, price, useFeed, useMarket, usePlug, useQuote, useShell, val } from '../core';
import { Head } from '../look';
import type { RecordedDesk } from './now';

const ROW = 22;
function MarketRow({ id }: { id: string }) {
  const { market, go } = useShell(),
    m = useMarket(id),
    q = val(useQuote(id));
  return (
    <button type="button" className={market === id ? 'watchrow selected' : 'watchrow'} onClick={() => go('desk', id)}>
      <b>{base(id)}</b>
      <i />
      <span>{q ? price(q.mark, m) : '–'}</span>
      <span />
    </button>
  );
}
export function Near({ now }: { now: RecordedDesk }) {
  const s = now.scenario;
  return (
    <section className="panel watch near">
      <Head name="Markets" />
      {s.markets.map((m) => (
        <MarketRow key={m.symbol} id={m.symbol} />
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
    r = val(useFeed(usePlug().positions))?.find((x) => x.market === main),
    at = r ?? null,
    ends = at?.liquidation ?? s.positions.find((x) => x.symbol === main)?.liquidationPrice ?? null,
    long = (at?.side ?? s.positions.find((x) => x.symbol === main)?.side) === 'long',
    ref = useRef<HTMLDivElement>(null),
    { h } = useBox(ref, undefined, 'laid out'),
    rows = useMemo(() => [...(val(bars) ?? [])].reverse().slice(0, Math.max(0, Math.floor(h / ROW))), [bars, h]);
  if (!ends || !m) return null;
  const list = rows.map((c) => {
      const near = snapped(m, long ? c.l : c.h),
        left = long ? sub(near, ends) : sub(ends, near);
      return { t: c.t, near, left, share: div(left, near, 'half-up') };
    }),
    most = Math.max(...list.map((x) => Math.abs(toPixel(x.left))), 1e-9);
  return (
    <>
      <Head name={`Room to ${price(ends, m)}`} />
      <div className="minute labels">
        <span>Minute</span>
        <span>{long ? 'Low' : 'High'}</span>
        <span>Left</span>
      </div>
      <div className="minutes" ref={ref}>
        {list.map((x) => (
          <div className="minute" key={x.t} data-over={cmp(x.left, '0') <= 0 || undefined}>
            <i style={{ width: `${Math.max(0, Math.min(100, (toPixel(x.left) / most) * 100))}%` }} />
            <span>{clockTime(x.t, 'device', { bare: true })}</span>
            <span>{price(x.near, m)}</span>
            <span>{cmp(x.left, '0') <= 0 ? 'Reached' : price(abs(x.left), m)}</span>
          </div>
        ))}
      </div>
    </>
  );
}
