/** Panels that read the market itself: what waits around the price, and who has been pressing on it. Both draw what the desk's book and trades already bring. */
import { useId, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { abs, add, cmp, div, mul, sign, toPixel } from '../../../base/dec';
import { short } from '../../../base/format';
import type { Dec, Market, Print } from '../../../plug';
import { useBox } from '../chart';
import { Buffered, pct, price, State, time, tone, units, useDisplay, useFeed, useMarket, useOnline, usePlug, val } from '../core';
import { Head } from '../look';
import type { BoxProps } from '../parts';
import {
  barsOf,
  curveOf,
  flowOf,
  grow,
  largestOf,
  lasting,
  volumeAtPrice,
  upTo,
  wallOf,
  type Bars,
  type Curve,
  type Hit,
  type Step,
} from './flow-tools';
import { Linked } from './linked';
import './flow-tools.css';

/** "$1.24M", or "3.1 BTC" on a market that isn't priced in dollars. */
function worth(v: Dec, m: Market, plus = false): string {
  const before = sign(v) < 0 ? '−' : plus && sign(v) > 0 ? '+' : '',
    said = short(abs(v));
  return before + (m.quote.startsWith('USD') ? `$${said}` : `${said} ${m.quote}`);
}
const line = (points: readonly string[]): string => points.join('');
const at = (v: number): string => v.toFixed(1);

function OfMarket({ box, name, children }: { box: BoxProps; name: string; children: (m: Market) => ReactNode }) {
  const markets = useFeed(usePlug().markets),
    m = useMarket(box.market);
  return (
    <Linked market={box.market} show={box.show}>
      {m ? (
        children(m)
      ) : (
        <section className="panel pulseBox">
          <Head name={name} />
          <div className="pending">{val(markets) ? 'Market unavailable' : <State of={markets} />}</div>
        </section>
      )}
    </Linked>
  );
}
/** Both sides with their sums, each over its own half of the drawing, and between them what they come to. */
function Sides({
  left,
  right,
  shares,
  children,
}: {
  left: ReactNode;
  right: ReactNode;
  shares: readonly [bigint, bigint];
  children: ReactNode;
}) {
  return (
    <>
      <div className="pulseSides">
        <span>{left}</span>
        <span className="pulseMiddle">{children}</span>
        <span>{right}</span>
      </div>
      <div className="ratio pulseRatio" aria-hidden>
        <i style={{ width: `${shares[0]}%` }} />
      </div>
    </>
  );
}
const Side = ({ name, sum, share, up }: { name: string; sum: string; share: bigint; up: boolean }) => (
  <>
    <small>{name}</small> <b className={up ? 'pos' : 'neg'}>{sum}</b> <small>{`${share}%`}</small>
  </>
);

// ------------------------------------------------------------------ depth

export function DepthCurve(box: BoxProps) {
  return (
    <OfMarket box={box} name="Depth">
      {(m) => <Depth key={m.id} m={m} h={box.h} />}
    </OfMarket>
  );
}
function Depth({ m, h }: { m: Market; h: number }) {
  const p = usePlug(),
    online = useOnline(),
    // Without a price step it is the live levels alone, the ones under every other book of this market: no request of its own. And it stands beside the
    // market in front without becoming it.
    source = useDisplay(useFeed(useMemo(() => p.book(m.id, undefined, true), [p, m.id]))),
    book = val(source),
    curve = useMemo(() => book && curveOf(book), [book]);
  return (
    <section className="panel pulseBox">
      <Head name="Depth">
        {curve && (
          <small title="As far from the middle as the live book reaches on both sides.">
            Within {pct(div(curve.reach, curve.mid, 'half-up'), 3, false)}
          </small>
        )}
        <i className="grow" />
        {!online ? <small className="warn">Offline</small> : book && <State of={source} />}
      </Head>
      {!book ? (
        <Buffered of={source}>{null}</Buffered>
      ) : !curve ? (
        <div className="pending">
          {book.bids.length && book.asks.length
            ? 'Waiting for the next book'
            : book.bids.length
              ? 'No asks'
              : book.asks.length
                ? 'No bids'
                : 'No orders'}
        </div>
      ) : (
        <div className={'pulseBody' + (source.is === 'old' || !online ? ' before' : '')}>
          <Sides
            left={<Side name="Bids" sum={worth(curve.bids.at(-1)?.total ?? '0', m)} share={curve.shares[0]} up />}
            right={<Side name="Asks" sum={worth(curve.asks.at(-1)?.total ?? '0', m)} share={curve.shares[1]} up={false} />}
            shares={curve.shares}
          >
            <small>Spread</small> {units(curve.spread)}
          </Sides>
          {h >= 200 && <Walls curve={curve} m={m} />}
          <Stairs curve={curve} m={m} />
          <div className="pulseAxis">
            <span>{price(curve.bids.at(-1)?.price ?? curve.mid, m)}</span>
            <span>{price(curve.asks.at(-1)?.price ?? curve.mid, m)}</span>
          </div>
        </div>
      )}
    </section>
  );
}
function Walls({ curve, m }: { curve: Curve; m: Market }) {
  const [bid, ask] = [wallOf(curve.bids), wallOf(curve.asks)];
  return (
    <div className="pulseNotes">
      <span>{bid && `Largest ${worth(bid.worth, m)} at ${price(bid.price, m)}`}</span>
      <span>{ask && `Largest ${worth(ask.worth, m)} at ${price(ask.price, m)}`}</span>
    </div>
  );
}
/** Room at both ends, so that the last step is seen as a step, and above, so that the highest line isn't cut. */
const END = 5,
  ABOVE = 4;
function Stairs({ curve, m }: { curve: Curve; m: Market }) {
  const ref = useRef<HTMLDivElement>(null),
    { w, h } = useBox(ref),
    ink = useId(),
    /** How far from the middle the pointer is: 0 there, 1 at the end. */
    [far, point] = useState<number | null>(null);
  const middle = w / 2,
    half = Math.max(1, middle - END),
    reach = toPixel(curve.reach) || 1,
    top = toPixel(curve.top) || 1,
    x = (one: Step, way: number) => middle + (way * half * toPixel(one.away)) / reach,
    y = (total: Dec) => h - ((h - ABOVE) * toPixel(total)) / top;
  const look = (e: PointerEvent<HTMLElement>): void => {
    // From the box itself: the event says where in a child it happened.
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width > 0) point(Math.min(1, Math.abs(e.clientX - box.left - box.width / 2) / (box.width / 2 - END) || 0));
  };
  const seen = far === null ? null : { bid: upTo(curve.bids, far * reach), ask: upTo(curve.asks, far * reach) };
  const sides = [
    { name: 'bid', steps: curve.bids, way: -1, wall: wallOf(curve.bids), seen: seen?.bid },
    { name: 'ask', steps: curve.asks, way: 1, wall: wallOf(curve.asks), seen: seen?.ask },
  ] as const;
  const said = (one: Step | null | undefined) => (one ? `${worth(one.total, m)} to ${price(one.price, m)}` : 'Nothing yet');
  return (
    <div className="pulsePlot" ref={ref} onPointerMove={look} onPointerLeave={() => point(null)} onPointerCancel={() => point(null)}>
      {w > 0 && h > 0 && (
        <svg
          width={w}
          height={h}
          role="img"
          aria-label={`Waiting around ${price(curve.mid, m)}: bids ${worth(curve.bids.at(-1)?.total ?? '0', m)}, asks ${worth(curve.asks.at(-1)?.total ?? '0', m)}`}
        >
          <path className="pulseGrid" d={[0.25, 0.5, 0.75].map((f) => `M0 ${at(h - (h - ABOVE) * f)}H${w}`).join('')} />
          {sides.map(({ name, steps, way, wall }) => {
            const stairs = line(steps.map((one) => `H${at(x(one, way))}V${at(y(one.total))}`)),
              start = `M${at(middle)} ${h}`,
              end = `H${way < 0 ? 0 : w}`,
              before = wall && steps[steps.indexOf(wall) - 1];
            return (
              <g key={name} className={name}>
                <linearGradient id={ink + name} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="currentColor" stopOpacity=".34" />
                  <stop offset="1" stopColor="currentColor" stopOpacity=".05" />
                </linearGradient>
                <path d={`${start}${stairs}${end}V${h}Z`} fill={`url(#${ink + name})`} />
                <path className="pulseLine" d={start + stairs + end} />
                {wall && (
                  <path className="pulseWall" d={`M${at(x(wall, way))} ${at(y(before ? before.total : '0'))}V${at(y(wall.total))}`} />
                )}
              </g>
            );
          })}
          <path className="pulseMid" d={`M${at(middle)} 0V${h}`} />
          {far !== null &&
            sides.map(({ name, way, seen: one }) => (
              <g key={name} className={name}>
                <path className="pulseCross" d={`M${at(middle + way * half * far)} 0V${h}`} />
                {one && <circle cx={middle + way * half * far} cy={y(one.total)} r="3" fill="currentColor" />}
              </g>
            ))}
        </svg>
      )}
      <div className="pulseSays">
        {seen && far !== null ? (
          <>
            <b>{pct((far * reach) / toPixel(curve.mid), 3, false)} away</b>
            <span className="pos">{said(seen.bid)}</span>
            <span className="neg">{said(seen.ask)}</span>
          </>
        ) : (
          <b title="Halfway between the best bid and the best ask">{units(curve.mid)}</b>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ flow

export function TradeFlow(box: BoxProps) {
  return (
    <OfMarket box={box} name="Trade flow">
      {(m) => <Pressure key={m.id} m={m} h={box.h} />}
    </OfMarket>
  );
}
const NOTHING: { readonly from: readonly Print[] | null; readonly hits: readonly Hit[] } = { from: null, hits: [] };
function useRecentTrades(m: Market) {
  const p = usePlug(),
    online = useOnline(),
    source = useDisplay(useFeed(useMemo(() => p.prints(m.id), [p, m.id]))),
    prints = val(source);
  const [seen, see] = useState(NOTHING);
  // After a silence nobody knows what was missed, so what was remembered from before it doesn't count any more.
  if (prints && seen.from !== prints) see({ from: prints, hits: grow(source.is === 'known' ? seen.hits : [], prints) });
  return { hits: seen.hits, source, prints, online };
}
function Pressure({ m, h }: { m: Market; h: number }) {
  const { hits, source, prints, online } = useRecentTrades(m),
    flow = useMemo(() => flowOf(hits), [hits]);
  return (
    <section className="panel pulseBox">
      <Head name="Trade flow">
        {flow && (
          <small title="Only trades this box has seen without a gap: the latest ones when it opened, and all since, up to five minutes.">
            {flow.count} {flow.count === 1 ? 'trade' : 'trades'} · {lasting(flow.to - flow.from)}
          </small>
        )}
        <i className="grow" />
        {!online ? <small className="warn">Offline</small> : prints && <State of={source} />}
      </Head>
      {!prints ? (
        <Buffered of={source}>{null}</Buffered>
      ) : !flow ? (
        <div className="pending">{prints.length ? 'This market doesn’t say who bought and who sold' : 'Waiting for trades'}</div>
      ) : (
        <div className={'pulseBody' + (source.is === 'old' || !online ? ' before' : '')}>
          <Sides
            left={<Side name="Buys" sum={worth(flow.buys, m)} share={flow.shares[0]} up />}
            right={<Side name="Sells" sum={worth(flow.sells, m)} share={flow.shares[1]} up={false} />}
            shares={flow.shares}
          >
            <small>Net</small> <b className={sign(flow.net) > 0 ? 'pos' : sign(flow.net) < 0 ? 'neg' : ''}>{worth(flow.net, m, true)}</b>
          </Sides>
          {h >= 200 && (
            <div className="pulseNotes">
              <span>
                Largest {flow.largest.side} {worth(flow.largest.worth, m)} at {price(flow.largest.price, m)}
              </span>
              {flow.unsided > 0 ? (
                <span>{flow.unsided} without a side left out</span>
              ) : (
                <span>
                  Price meanwhile <b className={tone(flow.move, 'percent')}>{pct(flow.move, 3)}</b>
                </span>
              )}
            </div>
          )}
          <Tides hits={hits} from={flow.from} to={flow.to} m={m} />
        </div>
      )}
    </section>
  );
}
/** One bar with the space beside it, in points: the least, and the most while there are only a few. */
const SLOT = 8,
  WIDEST = 22;
/** From this height on the running sum has a place of its own above the bars. */
const TWO = 84;
function Tides({ hits, from, to, m }: { hits: readonly Hit[]; from: number; to: number; m: Market }) {
  const ref = useRef<HTMLDivElement>(null),
    { w, h } = useBox(ref),
    room = Math.max(1, Math.floor(w / SLOT)),
    drawn: Bars = useMemo(() => barsOf(hits, room), [hits, room]);
  const { bars, running, each } = drawn;
  const slot = Math.min(WIDEST, w / Math.max(1, bars.length)),
    left = w - slot * bars.length,
    thick = Math.max(2, slot - 2);
  const upper = h >= TWO ? Math.round(h * 0.4) : 0,
    // One measure for both, and the line stands where both just fit: a quiet side leaves its room to the other.
    mostBought = Math.max(0, ...bars.map((bar) => bar.buy)),
    mostSold = Math.max(0, ...bars.map((bar) => bar.sell)),
    scale = Math.max(0, h - upper - 6) / (mostBought + mostSold || 1),
    middle = upper + 3 + mostBought * scale,
    tall = (v: number) => (v > 0 ? Math.max(1, v * scale) : 0);
  const [low, high] = [Math.min(0, ...running), Math.max(0, ...running)],
    y = (v: number) => 3 + ((upper - 12) * (high - v)) / (high - low || 1),
    end = running.at(-1) ?? 0;
  const sum = `M${at(left)} ${at(y(0))}` + line(running.map((v, i) => `L${at(left + slot * (i + 1))} ${at(y(v))}`));
  // The bars never overlap. Keep the exact rectangles in one path per side so each new trade updates two elements.
  let buys = '',
    sells = '';
  for (const [i, bar] of bars.entries()) {
    const x = left + slot * i + (slot - thick) / 2;
    if (bar.buy > 0) buys += `M${x} ${middle - 0.5}v-${tall(bar.buy)}h${thick}V${middle - 0.5}Z`;
    if (bar.sell > 0) sells += `M${x} ${middle + 0.5}v${tall(bar.sell)}h${thick}V${middle + 0.5}Z`;
  }
  const long = slot * bars.length;
  return (
    <>
      <div className="pulsePlot" ref={ref}>
        {w > 0 && h > 0 && (
          <svg width={w} height={h} role="img" aria-label={`Bought above the line and sold below it, one bar for each ${lasting(each)}`}>
            {upper > 0 && (
              <g className={end < 0 ? 'ask' : 'bid'}>
                <path className="pulseGrid" d={`M0 ${at(y(0))}H${w}`} />
                <path d={`${sum}V${at(y(0))}Z`} fill="currentColor" opacity=".13" />
                <path className="pulseLine" d={sum} />
                <circle cx={w - 3} cy={y(end)} r="2.5" fill="currentColor" />
              </g>
            )}
            {buys && <path className="pulseBars bid" d={buys} />}
            {sells && <path className="pulseBars ask" d={sells} />}
            <path className="pulseMid" d={`M0 ${at(middle)}H${w}`} />
          </svg>
        )}
        {upper > 0 && (
          <small className="pulseName" style={high < -low ? { top: upper - 14 } : undefined}>
            Net, adding up
          </small>
        )}
      </div>
      <div className="pulseAxis">
        <span style={{ marginInlineStart: long > 170 ? left : 0 }}>{long > 170 ? time(from) : ''}</span>
        <span>{lasting(each)} bars</span>
        <span title={m.base}>{time(to)}</span>
      </div>
    </>
  );
}

export function LargeTrades(box: BoxProps) {
  return (
    <OfMarket box={box} name="Large trades">
      {(m) => <Recent key={m.id} m={m} h={box.h} ranked />}
    </OfMarket>
  );
}
export function VolumeProfile(box: BoxProps) {
  return (
    <OfMarket box={box} name="Volume by price">
      {(m) => <Recent key={m.id} m={m} h={box.h} />}
    </OfMarket>
  );
}
function Recent({ m, h, ranked = false }: { m: Market; h: number; ranked?: boolean }) {
  const { hits, source, prints, online } = useRecentTrades(m),
    first = hits.at(-1),
    last = hits[0],
    rows = Math.min(30, Math.max(3, Math.floor((h - (ranked ? 63 : 88)) / 20)));
  return (
    <section className={'panel pulseBox ' + (ranked ? 'largeTrades' : 'byPrice')}>
      <Head name={ranked ? 'Large trades' : 'Volume by price'}>
        {first && last && prints && (
          <small title="Recent trades received without a gap, up to five minutes.">
            {hits.length} {hits.length === 1 ? 'trade' : 'trades'} · {lasting(last.at - first.at)}
          </small>
        )}
        <i className="grow" />
        {!online ? <small className="warn">Offline</small> : prints && <State of={source} />}
      </Head>
      {!prints ? (
        <Buffered of={source}>{null}</Buffered>
      ) : !last ? (
        <div className="pending">Waiting for trades</div>
      ) : (
        <div className={'recentRows' + (source.is === 'old' || !online ? ' before' : '')}>
          {ranked ? <Largest m={m} hits={hits} rows={rows} /> : <ByPrice m={m} hits={hits} rows={rows} />}
        </div>
      )}
    </section>
  );
}

const spanOf = (v: Dec, peak: Dec) => ({ width: (sign(peak) > 0 ? div(mul(v, '100', 'half-up'), peak, 'half-up') : '0') + '%' });
function Largest({ m, hits, rows }: { m: Market; hits: readonly Hit[]; rows: number }) {
  const trades = useMemo(() => largestOf(hits, rows), [hits, rows]),
    peak = trades[0]?.worth ?? '0';
  return (
    <>
      <div className="recentLabels">
        <span>Time</span>
        <span>Side</span>
        <span>Price</span>
        <span>Size · {m.base}</span>
        <span>Relative value</span>
        <span>Value ↓</span>
      </div>
      {trades.map((t) => {
        const ink = t.unsided ? '' : t.side === 'buy' ? 'pos' : 'neg';
        return (
          <div className="recentLine" key={t.id} title={units(t.size) + ' ' + m.base + ' · ' + units(t.worth) + ' ' + m.quote}>
            <small>{time(t.at)}</small>
            <span className={ink}>{t.unsided ? '–' : t.side === 'buy' ? 'Buy' : 'Sell'}</span>
            <span>{price(t.price, m)}</span>
            <span>{units(t.size)}</span>
            <span className="recentBar">
              <i className={ink} style={spanOf(t.worth, peak)} />
            </span>
            <b>{worth(t.worth, m)}</b>
          </div>
        );
      })}
    </>
  );
}
function ByPrice({ m, hits, rows }: { m: Market; hits: readonly Hit[]; rows: number }) {
  const bands = useMemo(() => volumeAtPrice(hits, m.priceStep(hits[0]!.price), rows), [hits, m, rows]),
    peak = bands.reduce((best, b) => (cmp(b.total, best) > 0 ? b.total : best), '0'),
    total = add(...bands.map((b) => b.total)),
    bought = add(...bands.map((b) => b.buy)),
    sold = add(...bands.map((b) => b.sell));
  return (
    <>
      <div className="recentLabels">
        <span>Price</span>
        <span>
          <span className="pos">Buy</span> / <span className="neg">Sell</span>
          {bands.some((b) => sign(b.unknown) > 0) && ' / Unknown'}
        </span>
        <span>Volume · {m.base}</span>
      </div>
      {bands.map((b) => {
        const range = price(b.low, m) + (cmp(b.low, b.high) === 0 ? '' : ' – ' + price(b.high, m));
        return (
          <div
            className={'recentLine' + (b.total === peak ? ' busiest' : '')}
            key={b.low}
            title={
              range +
              ' · Buy ' +
              units(b.buy) +
              ' · Sell ' +
              units(b.sell) +
              (sign(b.unknown) ? ' · Unknown ' + units(b.unknown) : '') +
              ' ' +
              m.base
            }
          >
            <span>{range}</span>
            <span className="recentBar">
              <i className="pos" style={spanOf(b.buy, peak)} />
              <i className="neg" style={spanOf(b.sell, peak)} />
              <i style={spanOf(b.unknown, peak)} />
            </span>
            <b>{units(b.total)}</b>
          </div>
        );
      })}
      <div className="recentTotal">
        <span>Total · {m.base}</span>
        <span>
          <span className="pos">{units(bought)}</span> / <span className="neg">{units(sold)}</span>
          {bands.some((b) => sign(b.unknown) > 0) && ' / ' + units(add(...bands.map((b) => b.unknown)))}
        </span>
        <b>{units(total)}</b>
      </div>
    </>
  );
}
