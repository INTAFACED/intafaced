import { memo, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import type { Market, Level, Print } from '../../../plug';
import { add, cmp, sub, mul, toPixel } from '../../../base/dec';
import { short } from '../../../base/format';
import {
  useNow,
  Buffered,
  day,
  number,
  Pair,
  pct,
  price,
  State,
  Tabs,
  time,
  tone,
  units,
  useFeed,
  useDisplay,
  useOpening,
  usePlug,
  useQuote,
  useShell,
  val,
} from '../core';
import { PriceStudy, usePricePoint } from './PriceStudy';
import { Head } from '../look';
import { fit, useFinish, whole } from '../look/finish';
import { InSight, useFrame } from '../parts';
import { Spark, useBox, useBars } from '../chart';
import { Rungs } from '../recorded/Rungs';
import { useRecorded } from '../recorded/now';

/** Every size of a market with the same number of decimals: the points stand under each other. */
const places = (step: string) => step.split('.')[1]?.length ?? 0;
function depthRows(levels: readonly Level[]) {
  let sum = '0';
  return levels.map((l) => ({ ...l, total: (sum = add(sum, l.size)) }));
}
type Depth = ReturnType<typeof depthRows>;
/** Of a coin that costs a fraction of a cent the sums are nine figures long and run into the sizes beside them. Then they are said short. */
const LONG_SUM = 10_000_000;
const Ladder = memo(function Ladder({ rows, max, ask = false, m }: { rows: Depth; max: number; ask?: boolean; m: Market }) {
  const { at } = useShell(),
    p = usePlug(),
    orders = useFeed(p.orders),
    fine = places(m.sizeStep),
    long = max >= LONG_SUM;
  const own = new Set(
    val(orders)
      ?.filter((o) => o.market === m.id && o.kind === 'limit' && o.price)
      .map((o) => o.price),
  );
  return (
    <div className={'depth ' + (ask ? 'asks' : 'bids')} aria-label={ask ? 'Asks' : 'Bids'}>
      {rows.map((l) => (
        <button
          disabled={p.mode === 'watching'}
          key={l.price}
          data-price={l.price}
          className={'level' + (own.has(l.price) ? ' ownOrder' : '')}
          onClick={() => at(l.price, m.id)}
          title={
            p.mode === 'watching'
              ? 'View only'
              : (own.has(l.price) ? 'Your order · ' : '') + (ask ? 'Ask' : 'Bid') + ' · Limit at ' + l.price
          }
        >
          <i style={{ width: Math.min(100, (toPixel(l.total) / Math.max(max, 1e-12)) * 100) + '%' }} />
          <span className={ask ? 'neg' : 'pos'}>{price(l.price, m)}</span>
          <span>{number(l.size, fine)}</span>
          <span>{long ? short(l.total) : number(l.total, Math.min(3, fine))}</span>
        </button>
      ))}
    </div>
  );
});
const DepthCurve = memo(function DepthCurve({ asks, bids, max }: { asks: Depth; bids: Depth; max: number }) {
  return (
    <svg className="depthcurve" viewBox="0 0 200 60" preserveAspectRatio="none" role="img" aria-label="Cumulative bids and asks">
      {[bids, asks].map((rows, side) => {
        const xy = rows
          .map((l, i) => 'H' + (100 + ((i + 1) / rows.length) * 100 * (side ? 1 : -1)) + 'V' + (59 - (57 * toPixel(l.total)) / (max || 1)))
          .join('');
        const d = 'M100 59' + xy,
          ink = side ? 'var(--down)' : 'var(--up)';
        return (
          <g key={side}>
            <path d={d + 'V60Z'} fill={ink} opacity=".11" />
            <path d={d} stroke={ink} fill="none" vectorEffect="non-scaling-stroke" />
          </g>
        );
      })}
    </svg>
  );
});
function SessionRange({ m }: { m: Market }) {
  const q = val(useQuote(m.id)),
    [s] = useBars(m.id, '1h'),
    list = val(s)?.slice(-24);
  return (
    <div className="bookExtra">
      <div className="spread">
        <small>{'Hourly · ' + (list?.length ?? 0) + ' bars'}</small>
        <small className={tone(q?.change24h, 'percent')}>{pct(q?.change24h)}</small>
        <State of={s} />
      </div>
      <div className="rangeLine">{!!list?.length && <Spark points={list} fill />}</div>
      {q?.low24h && q.high24h && (
        <div className="spread">
          <small>Low {price(q.low24h, m)}</small>
          <small>High {price(q.high24h, m)}</small>
        </div>
      )}
    </div>
  );
}
/** The best prices are always live. Behind them, a whole book that is late says how late. */
function Late({ seen }: { seen?: number | undefined }) {
  const now = useNow(),
    s = seen ? Math.floor((now - seen) / 1000) : 0;
  return s >= 2 ? (
    <span className="late" title="The best prices are live. The rest is from the last whole book.">
      {' · '}
      {s} s ago
    </span>
  ) : null;
}
/** Which way the last trade moved the price. */
function useWay(last: string | null | undefined, id: string) {
  const was = useRef({ id, last: last ?? '', way: '' }),
    w = was.current;
  if (w.id !== id) {
    w.id = id;
    w.last = last ?? '';
    w.way = '';
  } else if (last && last !== w.last) {
    if (w.last) w.way = cmp(last, w.last) > 0 ? 'pos' : 'neg';
    w.last = last;
  }
  return w.way;
}
export function Book({ m }: { m: Market }) {
  const p = usePlug(),
    quote = useQuote(m.id),
    q = val(quote),
    shownQuote = useDisplay(quote),
    way = useWay(q?.last, m.id);
  // Subscribe to complete depth at the selected tick. Faster best-bid updates
  // can run right through the last twenty levels before the next full book.
  const tick = q ? m.priceStep(q.mark) : null;
  const [group, setGroup] = useState(''),
    [marketId, setMarketId] = useState(m.id),
    [frozen, freeze] = useState<ReturnType<typeof useFeed<import('../../../plug').Book>> | null>(null);
  if (marketId !== m.id) {
    setMarketId(m.id);
    if (group !== '') setGroup('');
    if (frozen !== null) freeze(null);
  }
  const step = group || tick || undefined;
  const book = useFeed(useMemo(() => p.book(m.id, step), [p, m.id, step]));
  const ref = useRef<HTMLDivElement>(null),
    { h } = useBox(ref, undefined, 'laid out');
  const study = usePricePoint();
  const opening = useOpening();
  const source = useDisplay(frozen ?? book),
    available = val(source);
  // Fit whole pairs around a stable midpoint. In a thin book the real tape gets the rest.
  const L = useFinish().level;
  const height = h || 480,
    space = height - 32,
    summary = height >= 884 ? Math.min(200, space - 720) : 0;
  const rows = Math.max(1, Math.min(20, Math.floor((space - summary) / (height < 700 ? 2 * L : 2 * L + 4))));
  const na = available?.asks.length ?? 0,
    nb = available?.bids.length ?? 0;
  const count = Math.min(rows, Math.max(na, nb));
  const asks = useMemo(() => depthRows(available?.asks.slice(0, count) ?? []), [available?.asks, count]),
    bids = useMemo(() => depthRows(available?.bids.slice(0, count) ?? []), [available?.bids, count]);
  const a = toPixel(asks.at(-1)?.total ?? '0'),
    b = toPixel(bids.at(-1)?.total ?? '0'),
    max = Math.max(a, b),
    share = b / (a + b || 1);
  const lines = asks.length + bids.length;
  const desired = lines * (L + 2);
  const spare = Math.max(0, space - desired);
  const extra = spare >= 100 ? spare : 0;
  const level = Math.max(L - 1, (space - extra) / Math.max(1, lines));
  const spread = asks.length && bids.length ? sub(asks[0]!.price, bids[0]!.price) : null;
  function pin() {
    if (available) freeze((prev) => prev ?? book);
  }
  return (
    <>
      <div className="level labels">
        Price<span>Size</span>
        <span>Total</span>
      </div>
      <div
        className={'ladder' + (source.is === 'old' ? ' before' : '')}
        ref={ref}
        style={{ '--level': whole(level) + 'px' } as CSSProperties}
      >
        {opening && (source.is === 'loading' || !h) ? (
          <div className="pending" role="status" aria-label="Loading order book" />
        ) : available && lines > 0 ? (
          <>
            <div
              className="stairs"
              onPointerOver={study.show}
              onPointerEnter={pin}
              onPointerLeave={(e) => {
                study.clear();
                if (!e.currentTarget.matches(':focus-visible') && !e.currentTarget.querySelector(':focus-visible')) freeze(null);
              }}
              onFocus={(e) => {
                pin();
                study.show(e);
              }}
              onBlur={(e) => {
                study.clear();
                if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(':hover')) freeze(null);
              }}
            >
              <Ladder rows={asks} max={max} ask m={m} />
              <div className="mid">
                <b className={way}>
                  {shownQuote.is === 'loading' ? '…' : q?.last ? price(q.last, m) : q ? 'Mark ' + price(q.mark, m) : m.base}
                </b>
                <small>
                  {shownQuote.is === 'old' ? (
                    <State of={shownQuote} />
                  ) : source.is === 'old' ? (
                    <State of={source} />
                  ) : frozen ? (
                    'Paused'
                  ) : book.is !== 'known' ? (
                    <State of={book} />
                  ) : !asks.length ? (
                    'No asks'
                  ) : !bids.length ? (
                    'No bids'
                  ) : (
                    <>
                      {group ? 'Grouped' : 'Spread ' + units(spread)}
                      <Late seen={available?.seen} />
                    </>
                  )}
                </small>
              </div>
              <Ladder rows={bids} max={max} m={m} />
            </div>
            {extra > 0 && (
              <div className="bookRest">
                <div className="balance">
                  <Pair name={<span className="pos">▲ Bids {pct(share, 0, false)}</span>}>
                    <span className="neg">Asks {pct(1 - share, 0, false)} ▼</span>
                  </Pair>
                  <div className="ratio">
                    <i style={{ width: share * 100 + '%' }} />
                  </div>
                  <Pair name={asks.length === bids.length ? count + ' levels' : bids.length + ' bids · ' + asks.length + ' asks'}>
                    <span data-open>
                      {number(b, 3, 1)} / {number(a, 3, 1)} {m.base}
                    </span>
                  </Pair>
                  {extra >= 150 && (
                    <Pair name={group ? 'Grouped spread' : 'Spread'}>
                      {units(spread)} {m.quote}
                    </Pair>
                  )}
                  <DepthCurve asks={asks} bids={bids} max={max} />
                </div>
                {extra > 264 && <SessionRange m={m} />}
                {extra > 418 && <TradesUnder m={m} />}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="mid">{available ? 'No orders' : <State of={book} />}</div>
            {height > 222 && <SessionRange m={m} />}
            <Tape m={m} large={false} />
          </>
        )}
      </div>
      {study.point && source.is === 'known' && <PriceStudy point={study.point} m={m} />}
      {tick && (
        <select
          aria-label="Price grouping"
          className="grouping"
          value={group}
          onChange={(e) => {
            freeze(null);
            setGroup(e.target.value);
          }}
        >
          <option value="">{tick}</option>
          {[10, 100, 1000].map((f) => (
            <option key={f} value={mul(tick, String(f), 'half-up')}>
              {units(mul(tick, String(f), 'half-up'))}
            </option>
          ))}
        </select>
      )}
    </>
  );
}
const Trade = memo(function Trade({ t, m, heavy, past }: { t: Print; m: Market; heavy: boolean; past: boolean }) {
  const { at } = useShell(),
    watching = usePlug().mode === 'watching';
  return (
    <button
      disabled={watching}
      data-price={t.price}
      className={'level tape' + (heavy ? ' heavy' : '') + (past ? ' past' : '')}
      onClick={() => at(t.price, m.id)}
      title={watching ? 'View only' : 'Set limit'}
    >
      <span className={t.unsided ? '' : t.side === 'buy' ? 'pos' : 'neg'}>
        {t.unsided ? '' : t.side === 'buy' ? '▲' : '▼'} {price(t.price, m)}
      </span>
      <span>{number(t.size, places(m.sizeStep))}</span>
      <small>{past && day(t.at) !== day(Date.now()) ? day(t.at) : time(t.at)}</small>
    </button>
  );
});
export function Tape({ m, large }: { m: Market; large: boolean }) {
  const p = usePlug(),
    source = useMemo(() => p.prints(m.id), [p, m.id]);
  const study = usePricePoint();
  const saved = useMemo(() => {
    const before = source.read();
    return before.is === 'old' ? new Set(before.value.map((row) => row.id)) : null;
  }, [source]);
  const s = useDisplay(useFeed(source));
  const prints = val(s);
  // From here on they are from before: the live ones push them out, and until then they fill the box, quietly and with their day.
  // A tape mounted after the first tick finds both already in one list, so a hole in time tells them apart there.
  const before = useMemo(() => {
    if (s.is !== 'known') return -Infinity;
    const at = s.value.findIndex((row, i) => i > 0 && s.value[i - 1]!.at - row.at > 5 * 60_000 && (!saved || saved.has(row.id)));
    return at < 0 ? -Infinity : s.value[at]!.at;
  }, [s, saved]);
  const sizes = useMemo(() => prints?.map((t) => toPixel(t.size)).sort((a, b) => b - a), [prints]);
  const cut = sizes?.[Math.floor(sizes.length / 4)] ?? 0;
  const ref = useRef<HTMLDivElement>(null),
    { h } = useBox(ref);
  const L = useFinish().level,
    { row, rows } = fit(h, h > 700 ? L + 2 : L);
  const [limit, extend] = useState(40),
    [scope, setScope] = useState(`${m.id}|${large}`);
  if (scope !== `${m.id}|${large}`) {
    setScope(`${m.id}|${large}`);
    if (limit !== 40) extend(40);
  }
  const shown = useMemo(() => (large ? prints?.filter((t) => toPixel(t.size) >= cut) : prints), [prints, large, cut]);
  const cap = Math.max(limit, rows + 16);
  // Other rows, another height: the newest stays whole at the top. Whoever has scrolled down to read stays where they are.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.scrollTop < L * 3) el.scrollTop = 0;
  }, [h, L, rows]);
  return (
    <>
      <div className="level tape labels">
        Price<span>Size</span>
        <span>Time</span>
      </div>
      {study.point && s.is === 'known' && <PriceStudy point={study.point} m={m} />}
      <div
        ref={ref}
        className={'scroll printsList' + (s.is === 'old' ? ' before' : '')}
        onPointerOver={study.show}
        onPointerLeave={study.clear}
        onFocus={study.show}
        onBlur={study.clear}
        onScroll={(e) => {
          study.clear();
          if (shown && cap < shown.length) {
            const el = e.currentTarget;
            if (el.scrollTop + el.clientHeight >= el.scrollHeight - 100) extend((n) => Math.min(shown.length, n + 40));
          }
        }}
        style={h ? ({ '--level': row + 'px', clipPath: `inset(0 0 ${Math.max(0, h - row * rows)}px)` } as CSSProperties) : undefined}
      >
        <Buffered of={s}>
          {shown?.slice(0, cap).map((t) => (
            <Trade
              t={t}
              key={t.id}
              m={m}
              heavy={!!sizes && sizes.length >= 10 && toPixel(t.size) >= sizes[Math.floor(sizes.length * 0.07)]!}
              past={t.at <= before}
            />
          ))}
          {prints && !prints.length && <div className="pending">Waiting for trades</div>}
        </Buffered>
      </div>
    </>
  );
}
/** The markets whose trades stand under a book that is tall enough for them: nobody else shows them a second time. */
const underBook = new Set<string>(),
  told = new Set<() => void>();
const watchUnder = (f: () => void): (() => void) => {
  told.add(f);
  return () => told.delete(f);
};
function TradesUnder({ m }: { m: Market }) {
  useLayoutEffect(() => {
    const say = (): void => told.forEach((f) => f());
    underBook.add(m.id);
    say();
    return () => {
      underBook.delete(m.id);
      say();
    };
  }, [m.id]);
  return (
    <>
      <div className="subhead">Trades</div>
      <Tape m={m} large={false} />
    </>
  );
}
export function Trades({ m }: { m: Market }) {
  const [tape, setTape] = useState('Trades'),
    tabs = useFrame()?.tabs;
  return (
    <section className="panel prints">
      <Head name={<Tabs items={['Trades', 'Large']} value={tape} onChange={setTape} />}>
        {tabs && (
          <>
            <i className="grow" />
            <button
              aria-pressed={tape === 'Large'}
              className={tape === 'Large' ? 'active' : ''}
              onClick={() => setTape(tape === 'Large' ? 'Trades' : 'Large')}
            >
              Large
            </button>
          </>
        )}
      </Head>
      <Tape m={m} large={tape === 'Large'} />
    </section>
  );
}
/** From here on there is room for four prices on each side and the middle, or for five trades. */
const BOOK_FITS = 214,
  TRADES_FIT = 136;
/**
 * Under the order, where nothing is typed yet: the book, and where that is in sight already the last trades, unless those are too. It only takes
 * what the order leaves over, so nothing above it ever moves for it. Whether there is a trade has to be known first: then it doesn't come and go again.
 */
export function UnderOrder({ m }: { m: Market }) {
  const sight = useContext(InSight),
    known = val(useFeed(usePlug().positions)) !== undefined,
    under = useSyncExternalStore(watchUnder, () => underBook.has(m.id));
  const ref = useRef<HTMLElement>(null),
    show = !sight || !known ? null : !sight.book ? 'book' : !sight.trades && !under ? 'trades' : null;
  const { h } = useBox(ref);
  return (
    <section
      className={'underOrder ' + (show === 'book' ? 'book' : 'prints')}
      ref={ref}
      aria-label={show === 'book' ? 'Order book' : 'Trades'}
    >
      {show === 'book' && h >= BOOK_FITS ? (
        <>
          <div className="subhead">
            <b>Order book</b>
          </div>
          <Book m={m} />
        </>
      ) : show === 'trades' && h >= TRADES_FIT ? (
        <>
          <div className="subhead">
            <b>Trades</b>
          </div>
          <Tape m={m} large={false} />
        </>
      ) : null}
    </section>
  );
}
export function BookBox({ m }: { m: Market }) {
  // Nobody recorded a book: in the recorded hour its place says what the position is worth at each price.
  if (useRecorded()) return <Rungs m={m} />;
  return (
    <section className="panel book">
      <Head name="Order book" />
      <Book m={m} />
    </section>
  );
}
export function Flow({ m, wide }: { m: Market; wide: boolean }) {
  const [tab, setTab] = useState('Order book');
  return (
    <>
      <section className="panel book">
        <div className="head">{wide ? <b>Order book</b> : <Tabs items={['Order book', 'Trades']} value={tab} onChange={setTab} />}</div>
        {wide || tab === 'Order book' ? <Book m={m} /> : <Tape m={m} large={false} />}
      </section>
      {wide && <Trades m={m} />}
    </>
  );
}
