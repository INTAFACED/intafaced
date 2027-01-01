import { dayOf } from '../../../base/day';
import { NyMark } from '../../../base/day-words';
import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Dec, Market, Level, Print } from '../../../plug';
import { add, cmp, sub, mul, plain, toPixel } from '../../../base/dec';
import { short } from '../../../base/format';
import {
  Age,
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
  useStored,
  val,
} from '../core';
import { OwnHere, ownHere, ownSays } from './own-here';
import { FROM, fromOf, useBigger } from './tape-from';
import { OneClick } from '../one-click';
import { PriceStudy, usePricePoint } from './PriceStudy';
import { Head } from '../look';
import { fit, useFinish, whole } from '../look/finish';
import { useFrame } from '../parts';
import { Spark, useBox, useBars } from '../chart';
import type { Stood } from '../chart/Lines';
import { useRecorded } from '../recorded/now';

/** Every size of a market with the same number of decimals: the points stand under each other. */
const places = (step: string) => step.split('.')[1]?.length ?? 0;
function depthRows(levels: readonly Level[]) {
  let sum = '0';
  return levels.map((l) => ({ ...l, total: (sum = add(sum, l.size)) }));
}
type Depth = ReturnType<typeof depthRows>;
/** All that waits on one side, for the line that says both beside their numbers. From six figures on it is said short, or the coin's name is cut. */
function sumOf(rows: Depth): string {
  const all = rows.at(-1)?.total ?? '0';
  return cmp(all, '100000') < 0 ? number(toPixel(all), 3, 1) : short(all);
}
/** Of a coin that costs a fraction of a cent the sums are nine figures long and run into the sizes beside them. Then they are said short. */
const LONG_SUM = 10_000_000;
/** In a book narrower than this the sizes and sums of a coin such as Ether have no room for all of their figures. */
const NARROW = 240,
  LONG_SUM_NARROW = 1_000_000;
/** How many decimals a size or a sum shows, so that it has at most so many figures. The point after a thousand takes the room of one. */
function decimals(v: Dec, figures: number, most: number): number {
  const whole = v.split('.')[0]!.length;
  return Math.min(most, Math.max(0, figures - whole - (whole > 3 ? 1 : 0)));
}
/** The room of one figure in a row, in points. A comma or a point takes less than half of it. */
const FIGURE = 8.25;
const figures = (text: string): number => [...text].reduce((all, sign) => all + (sign === ',' || sign === '.' ? 0.42 : 1), 0);
/** A coin that costs a fraction of a dollar has a price as long as "0.003821". In a narrow box that leaves the rest of the row less room. */
const isLong = (shown: string): boolean => figures(shown) > 6;
/** Beside a long price: the padding and the gaps, the last column, and the space that keeps two figures apart, in points. */
const LADDER_REST = 24 + 44 + 7,
  // The arrow, the time.
  TAPE_REST = 18 + 52 + 15 + 6;
/** From "0.00001" on. */
const LONG_STEP = 7;
/** How many figures a size has room for in a narrow tape beside an ordinary price. */
const TAPE_SIZE = 6.5;
/** A size with as many of its decimals as the row has room for, and said short when even its whole part has none. */
function sizeIn(room: number, size: Dec, most: number): string {
  for (let count = most; count >= 0; count--) {
    const shown = number(size, count);
    if (figures(shown) <= room) return shown;
  }
  return short(size);
}
const Ladder = memo(function Ladder({
  rows,
  max,
  narrow,
  tight,
  ask = false,
  step,
  m,
}: {
  rows: Depth;
  max: number;
  narrow: boolean;
  /** How wide the box is when the price is long and the box narrow, otherwise 0. */
  tight: number;
  ask?: boolean;
  /** What the rows are joined to. */
  step: Dec | undefined;
  m: Market;
}) {
  const { at } = useShell(),
    p = usePlug(),
    orders = useFeed(p.orders),
    fine = places(m.sizeStep),
    long = max >= (tight ? 10_000 : narrow ? LONG_SUM_NARROW : LONG_SUM),
    sized = (l: Level) =>
      narrow
        ? sizeIn(tight ? (tight - LADDER_REST) / FIGURE - figures(price(l.price, m)) : 7.5, l.size, decimals(l.size, 7, fine))
        : number(l.size, fine);
  const mine = val(orders),
    own = useMemo(() => ownHere(mine, m.id, ask ? 'sell' : 'buy', step), [mine, m.id, ask, step]);
  return (
    <div className={'depth ' + (ask ? 'asks' : 'bids')} aria-label={ask ? 'Asks' : 'Bids'}>
      {rows.map((l) => {
        const here = own.size ? own.get(plain(l.price)) : undefined,
          row = (
            <button
              disabled={p.mode === 'watching'}
              key={l.price}
              data-price={l.price}
              className={'level' + (here ? ' ownOrder' : '')}
              onClick={() => at(l.price, m.id)}
              title={
                (here ? ownSays(here, m) + ' · ' : '') +
                (p.mode === 'watching'
                  ? 'View only'
                  : (ask ? 'Ask' : 'Bid') +
                    ' · Limit at ' +
                    l.price +
                    // Where the row has no room for all of it.
                    (sized(l) !== number(l.size, fine) ? ` · ${number(l.size, fine)} ${m.base}` : ''))
              }
            >
              <i style={{ width: Math.min(100, (toPixel(l.total) / Math.max(max, 1e-12)) * 100) + '%' }} />
              <span className={ask ? 'neg' : 'pos'}>{price(l.price, m)}</span>
              <span>{sized(l)}</span>
              <span>{long ? short(l.total) : number(l.total, narrow ? decimals(l.total, 6, Math.min(3, fine)) : Math.min(3, fine))}</span>
            </button>
          );
        return here ? (
          <div className="ownRow" key={l.price}>
            {row}
            <OwnHere orders={here} m={m} />
          </div>
        ) : (
          row
        );
      })}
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
    { move, closed } = dayOf(q),
    [s] = useBars(m.id, '1h'),
    list = val(s)?.slice(-24);
  return (
    <div className="bookExtra">
      <div className="spread">
        <small>{'Hourly · ' + (list?.length ?? 0) + ' bars'}</small>
        <small className={tone(move, 'percent')}>
          {pct(move)}
          <NyMark closed={closed} />
        </small>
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
    { w, h } = useBox(ref, undefined, 'laid out'),
    narrow = w > 0 && w < NARROW,
    tight = narrow && q && isLong(price(q.mark, m)) ? w : 0,
    /** While the next market's book is read its trades fill the box, each time anew. */ tape = useRef<{ w: number; h: number } | null>(
      null,
    );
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
      <OneClick part="book" price={study.point?.price ?? null} m={m} />
      <div className={'level labels' + (tight ? ' tight' : '')}>
        Price<span>Size</span>
        <span>Total</span>
      </div>
      <div
        className={'ladder' + (source.is === 'old' ? ' before' : '') + (tight ? ' tight' : '')}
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
              <Ladder rows={asks} max={max} narrow={narrow} tight={tight} ask step={step} m={m} />
              <div className="mid">
                <b className={q?.last && q.tradesOf !== undefined ? 'before' : way}>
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
                  ) : q?.last && q.tradesOf !== undefined ? (
                    <Age at={q.tradesOf} />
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
              <Ladder rows={bids} max={max} narrow={narrow} tight={tight} step={step} m={m} />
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
                      {sumOf(bids)} / {sumOf(asks)} {m.base}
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
                {extra > 418 && (
                  <>
                    <div className="subhead">Trades</div>
                    <Tape m={m} large={false} />
                  </>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="mid">{available ? 'No orders' : <State of={book} />}</div>
            {height > 222 && <SessionRange m={m} />}
            <Tape m={m} large={false} stood={tape} />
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
const Trade = memo(function Trade({
  t,
  m,
  heavy,
  past,
  width,
  tight,
}: {
  t: Print;
  m: Market;
  heavy: boolean;
  past: boolean;
  width: number;
  tight: boolean;
}) {
  const { at } = useShell(),
    watching = usePlug().mode === 'watching',
    whole = number(t.size, places(m.sizeStep)),
    shown = !width
      ? whole
      : sizeIn(tight ? (width - TAPE_REST) / FIGURE - figures(price(t.price, m)) : TAPE_SIZE, t.size, places(m.sizeStep));
  return (
    <button
      disabled={watching}
      data-price={t.price}
      className={'level tape' + (heavy ? ' heavy' : '') + (past ? ' past' : '')}
      onClick={() => at(t.price, m.id)}
      title={(watching ? 'View only' : 'Set limit') + (shown === whole ? '' : ` · ${whole} ${m.base}`)}
    >
      <span className={t.unsided ? '' : t.side === 'buy' ? 'pos' : 'neg'}>
        {t.unsided ? '' : t.side === 'buy' ? '▲' : '▼'} {price(t.price, m)}
      </span>
      <span>{shown}</span>
      <small>{past && day(t.at) !== day(Date.now()) ? day(t.at) : time(t.at)}</small>
    </button>
  );
});
export function Tape({
  m,
  large,
  from = '',
  stood,
}: {
  m: Market;
  large: boolean;
  /** Only trades worth so many dollars. */ from?: Dec;
  stood?: Stood;
}) {
  const p = usePlug(),
    source = useMemo(() => p.prints(m.id), [p, m.id]);
  const study = usePricePoint();
  const saved = useMemo(() => {
    const before = source.read();
    return before.is === 'old' ? new Set(before.value.map((row) => row.id)) : null;
  }, [source]);
  const s = useDisplay(useFeed(source));
  const prints = val(s);
  // Once they came in, their age stands where a word stood: a line above them would push every row down and up again.
  const came = useRef<typeof source | null>(null);
  useLayoutEffect(() => {
    if (s.is === 'known') came.current = source;
  }, [s.is, source]);
  const stopped = s.is === 'old' && came.current === source ? s.at : null;
  // From here on they are from before: the live ones push them out, and until then they fill the box, quietly and with their day.
  // A tape mounted after the first tick finds both already in one list, so a hole in time tells them apart there.
  const before = useMemo(() => {
    if (s.is !== 'known') return -Infinity;
    const at = s.value.findIndex((row, i) => i > 0 && s.value[i - 1]!.at - row.at > 5 * 60_000 && (!saved || saved.has(row.id)));
    return at < 0 ? -Infinity : s.value[at]!.at;
  }, [s, saved]);
  const bigger = useBigger(source, from);
  const sizes = useMemo(() => prints?.map((t) => toPixel(t.size)).sort((a, b) => b - a), [prints]);
  const cut = sizes?.[Math.floor(sizes.length / 4)] ?? 0;
  const ref = useRef<HTMLDivElement>(null),
    { w, h } = useBox(ref, undefined, undefined, stood);
  /** In a narrow box a long price needs the room of the two beside it, so its rows are laid out by what stands in them. */
  const width = w > 0 && w < NARROW ? w : 0,
    tight = width > 0 && !!prints?.[0] && isLong(price(prints[0].price, m));
  const L = useFinish().level,
    { row, rows } = fit(h, h > 700 ? L + 2 : L);
  const [limit, extend] = useState(40),
    [scope, setScope] = useState(`${m.id}|${large}|${from}`);
  if (scope !== `${m.id}|${large}|${from}`) {
    setScope(`${m.id}|${large}|${from}`);
    if (limit !== 40) extend(40);
  }
  const shown = useMemo(() => {
    const some = bigger ?? prints;
    return large ? some?.filter((t) => toPixel(t.size) >= cut) : some;
  }, [prints, bigger, large, cut]);
  const cap = Math.max(limit, rows + 16);
  // Other rows, another height: the newest stays whole at the top. Whoever has scrolled down to read stays where they are. A new list begins at its top.
  const begun = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!begun.current) begun.current = true;
    else if (el && el.scrollTop < L * 3) el.scrollTop = 0;
  }, [h, L, rows]);
  return (
    <>
      <div className={'level tape labels' + (tight ? ' tight' : '')}>
        Price<span>Size</span>
        <span>{stopped === null ? 'Time' : <Age at={stopped} say />}</span>
      </div>
      {study.point && s.is === 'known' && <PriceStudy point={study.point} m={m} />}
      <div
        ref={ref}
        className={'scroll printsList' + (s.is === 'old' ? ' before' : '') + (tight ? ' tight' : '')}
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
        <Buffered of={stopped === null || s.is !== 'old' ? s : { ...s, is: 'known' }}>
          {shown?.slice(0, cap).map((t) => (
            <Trade
              t={t}
              key={t.id}
              m={m}
              heavy={!!sizes && sizes.length >= 10 && toPixel(t.size) >= sizes[Math.floor(sizes.length * 0.07)]!}
              past={t.at <= before}
              width={width}
              tight={tight}
            />
          ))}
          {prints && !shown?.length && <div className="pending tapeNone">{prints.length ? 'None this big yet' : 'Waiting for trades'}</div>}
        </Buffered>
      </div>
    </>
  );
}
const TapeFrom = ({ from, keep }: { from: Dec; keep: (from: Dec) => void }) => (
  <select
    className={'tapeFrom' + (from ? ' active' : '')}
    aria-label="Smallest trade shown"
    title="Smallest trade shown"
    value={from}
    onChange={(e) => keep(e.target.value)}
  >
    {FROM.map(([v, says]) => (
      <option key={v} value={v}>
        {says}
      </option>
    ))}
  </select>
);
export function Trades({ m }: { m: Market }) {
  const [tape, setTape] = useState('Trades'),
    [kept, keep] = useStored('tape-from', ''),
    from = fromOf(kept),
    tabs = useFrame()?.tabs;
  return (
    <section className="panel prints">
      <Head name={<Tabs items={['Trades', 'Large']} value={tape} onChange={setTape} />}>
        {!tabs && <TapeFrom from={from} keep={keep} />}
        {tabs && (
          <>
            <i className="grow" />
            <TapeFrom from={from} keep={keep} />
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
      <Tape m={m} large={tape === 'Large'} from={from} />
    </section>
  );
}
/** The price step stands beside the name. One as long as "0.000001" leaves a narrow box no room for both words. */
function LiveBook({ m }: { m: Market }) {
  const q = val(useQuote(m.id)),
    ref = useRef<HTMLElement>(null),
    { w } = useBox(ref, undefined, 'laid out');
  const long = w > 0 && w < NARROW && !!q && m.priceStep(q.mark).length >= LONG_STEP;
  return (
    <section className={'panel book' + (long ? ' longStep' : '')} ref={ref}>
      <Head name={long ? 'Book' : 'Order book'} />
      <Book m={m} />
    </section>
  );
}
export function BookBox({ m }: { m: Market }) {
  // Nobody recorded a book: in the recorded hour its place says what the position is worth at each price.
  const recorded = useRecorded();
  return recorded ? <recorded.Rungs m={m} /> : <LiveBook m={m} />;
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
