import { dayOf } from '../../../base/day';
import { NyMark } from '../../../base/day-words';
import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent,
  type RefObject,
} from 'react';
import type { Book as BookData, Dec, Known, Level, Market, Order, Print } from '../../../plug';
import { add, cmp, sub, mul, plain, toPixel } from '../../../base/dec';
import { short } from '../../../base/format';
import { useFigures, usePart, whileSeen } from '../../../base/use-live';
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
interface RowWords {
  price: Dec;
  px: string;
  sz: string;
  tot: string;
  scale: number;
  title: string;
}
interface RowLine {
  btn: HTMLButtonElement;
  bar: HTMLElement;
  px: HTMLElement;
  sz: HTMLElement;
  tot: HTMLElement;
}
function barScale(fraction: number): string {
  return 'scaleX(' + Math.round(fraction * 10000) / 10000 + ')';
}
function scaleOf(total: Dec, max: number): number {
  const ratio = Math.min(1, toPixel(total) / Math.max(max, 1e-12));
  return Math.round(ratio * 10000) / 10000;
}
function rowWords(
  l: Depth[number],
  max: number,
  narrow: boolean,
  tight: number,
  ask: boolean,
  watching: boolean,
  fine: number,
  long: boolean,
  m: Market,
  here: readonly Order[] | undefined,
): RowWords {
  const px = price(l.price, m),
    wholeSz = number(l.size, fine),
    sz = narrow ? sizeIn(tight ? (tight - LADDER_REST) / FIGURE - figures(px) : 7.5, l.size, decimals(l.size, 7, fine)) : wholeSz,
    tot = long ? short(l.total) : number(l.total, narrow ? decimals(l.total, 6, Math.min(3, fine)) : Math.min(3, fine)),
    scale = scaleOf(l.total, max),
    title =
      (here ? ownSays(here, m) + ' · ' : '') +
      (watching
        ? 'View only'
        : (ask ? 'Ask' : 'Bid') +
          ' · Limit at ' +
          l.price +
          // Where the row has no room for all of it.
          (sz !== wholeSz ? ` · ${wholeSz} ${m.base}` : ''));
  return { price: l.price, px, sz, tot, scale, title };
}
function writeRow(line: RowLine, next: RowWords): void {
  const nextScale = 'scaleX(' + next.scale + ')';
  if (line.btn.dataset.price !== next.price) line.btn.dataset.price = next.price;
  if (line.bar.style.transform !== nextScale) line.bar.style.transform = nextScale;
  if (line.px.textContent !== next.px) line.px.textContent = next.px;
  if (line.sz.textContent !== next.sz) line.sz.textContent = next.sz;
  if (line.tot.textContent !== next.tot) line.tot.textContent = next.tot;
  if (line.btn.title !== next.title) line.btn.title = next.title;
}
function curvePath(rows: Depth, side: 0 | 1, max: number): string {
  const xy = rows
    .map((l, i) => 'H' + (100 + ((i + 1) / rows.length) * 100 * (side ? 1 : -1)) + 'V' + (59 - (57 * toPixel(l.total)) / (max || 1)))
    .join('');
  return 'M100 59' + xy;
}
function ownKey(levels: readonly Level[], count: number, own: ReadonlyMap<Dec, readonly Order[]>): string {
  if (!own.size) return '';
  let out = '';
  const n = Math.min(count, levels.length);
  for (let i = 0; i < n; i++) {
    const key = plain(levels[i]!.price);
    if (own.has(key)) out += (out ? ',' : '') + i + ':' + key;
  }
  return out;
}
const Ladder = memo(function Ladder({
  rows,
  max,
  narrow,
  tight,
  ask = false,
  own,
  watching,
  lines,
  pick,
  m,
}: {
  rows: Depth;
  max: number;
  narrow: boolean;
  /** How wide the box is when the price is long and the box narrow, otherwise 0. */
  tight: number;
  ask?: boolean;
  own: ReadonlyMap<Dec, readonly Order[]>;
  watching: boolean;
  lines: RefObject<(RowLine | null)[]>;
  pick: (e: MouseEvent<HTMLButtonElement>) => void;
  m: Market;
}) {
  const fine = places(m.sizeStep),
    long = max >= (tight ? 10_000 : narrow ? LONG_SUM_NARROW : LONG_SUM);
  return (
    <div className={'depth ' + (ask ? 'asks' : 'bids')} aria-label={ask ? 'Asks' : 'Bids'}>
      {rows.map((l, i) => {
        const here = own.size ? own.get(plain(l.price)) : undefined,
          shown = rowWords(l, max, narrow, tight, ask, watching, fine, long, m, here),
          row = (
            <button
              ref={(btn) => {
                if (!btn) {
                  lines.current[i] = null;
                  return;
                }
                const [bar, px, sz, tot] = btn.children;
                if (bar instanceof HTMLElement && px instanceof HTMLElement && sz instanceof HTMLElement && tot instanceof HTMLElement) {
                  lines.current[i] = { btn, bar, px, sz, tot };
                }
              }}
              disabled={watching}
              key={here ? undefined : i}
              data-price={shown.price}
              className={'level' + (here ? ' ownOrder' : '')}
              onClick={pick}
              title={shown.title}
            >
              <i style={{ transform: 'scaleX(' + shown.scale + ')' }} />
              <span className={ask ? 'neg' : 'pos'}>{shown.px}</span>
              <span>{shown.sz}</span>
              <span>{shown.tot}</span>
            </button>
          );
        return here ? (
          <div className="ownRow" key={i}>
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
interface BalanceParts {
  bidsPct: HTMLElement | null;
  asksPct: HTMLElement | null;
  ratio: HTMLElement | null;
  sums: HTMLElement | null;
  spread: HTMLElement | null;
  bidsFill: SVGPathElement | null;
  bidsLine: SVGPathElement | null;
  asksFill: SVGPathElement | null;
  asksLine: SVGPathElement | null;
}
const DepthCurve = memo(function DepthCurve({
  asks,
  bids,
  max,
  parts,
}: {
  asks: Depth;
  bids: Depth;
  max: number;
  parts: RefObject<BalanceParts>;
}) {
  const bidsD = curvePath(bids, 0, max),
    asksD = curvePath(asks, 1, max);
  return (
    <svg className="depthcurve" viewBox="0 0 200 60" preserveAspectRatio="none" role="img" aria-label="Cumulative bids and asks">
      <g>
        <path
          ref={(el) => {
            parts.current.bidsFill = el;
          }}
          d={bidsD + 'V60Z'}
          fill="var(--up)"
          opacity=".11"
        />
        <path
          ref={(el) => {
            parts.current.bidsLine = el;
          }}
          d={bidsD}
          stroke="var(--up)"
          fill="none"
          vectorEffect="non-scaling-stroke"
        />
      </g>
      <g>
        <path
          ref={(el) => {
            parts.current.asksFill = el;
          }}
          d={asksD + 'V60Z'}
          fill="var(--down)"
          opacity=".11"
        />
        <path
          ref={(el) => {
            parts.current.asksLine = el;
          }}
          d={asksD}
          stroke="var(--down)"
          fill="none"
          vectorEffect="non-scaling-stroke"
        />
      </g>
    </svg>
  );
});
function SessionRange({ m }: { m: Market }) {
  const p = usePlug(),
    q = val(useFigures(useMemo(() => p.quote(m.id), [p, m.id]))),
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
function Late({ seen }: { seen: RefObject<number | undefined> }) {
  const now = useNow(),
    at = seen.current,
    s = at ? Math.floor((now - at) / 1000) : 0;
  return s >= 2 ? (
    <span className="late" title="The best prices are live. The rest is from the last whole book.">
      {' · '}
      {s} s ago
    </span>
  ) : null;
}
/** Which way the last trade moved the price. */
function nextWay(was: { id: string; last: string; way: string }, last: string | null | undefined, id: string): string {
  if (was.id !== id) {
    was.id = id;
    was.last = last ?? '';
    was.way = '';
  } else if (last && last !== was.last) {
    if (was.last) was.way = cmp(last, was.last) > 0 ? 'pos' : 'neg';
    was.last = last;
  }
  return was.way;
}
export function Book({ m }: { m: Market }) {
  const { at } = useShell(),
    p = usePlug(),
    watching = p.mode === 'watching',
    quoteStore = useMemo(() => p.quote(m.id), [p, m.id]),
    orders = useFigures(p.orders),
    mine = val(orders);
  const [group, setGroup] = useState(''),
    [marketId, setMarketId] = useState(m.id),
    [frozen, freeze] = useState<Known<BookData> | null>(null);
  if (marketId !== m.id) {
    setMarketId(m.id);
    if (group !== '') setGroup('');
    if (frozen !== null) freeze(null);
  }
  const ref = useRef<HTMLDivElement>(null),
    { w, h } = useBox(ref, undefined, 'laid out'),
    narrow = w > 0 && w < NARROW;
  // Subscribe only to structural quote shape so 10 Hz price ticks write straight to the mid DOM node without re-rendering Book.
  const quoteWatch = useMemo(() => whileSeen(quoteStore.watch), [quoteStore]);
  useSyncExternalStore(quoteWatch, () => {
    const cur = quoteStore.read();
    if (cur.is !== 'known' && cur.is !== 'old') return cur.is;
    const v = cur.value,
      tk = m.priceStep(v.mark),
      t = narrow && isLong(price(v.mark, m)) ? 1 : 0,
      tr = v.last && v.tradesOf !== undefined ? v.tradesOf : '';
    return `${cur.is}|${cur.is === 'old' ? cur.at : 0}|${tk}|${t}|${v.last ? 1 : 0}|${tr}`;
  });
  const quoteSnap = quoteStore.read(),
    q = val(quoteSnap),
    shownQuote = useDisplay(quoteSnap),
    tick = q ? m.priceStep(q.mark) : null,
    tight = narrow && q && isLong(price(q.mark, m)) ? w : 0;
  // Subscribe to complete depth at the selected tick. Faster best-bid updates
  // can run right through the last twenty levels before the next full book.
  const step = group || tick || undefined;
  const bookStore = useMemo(() => p.book(m.id, step), [p, m.id, step]),
    bookWatch = useMemo(() => whileSeen(bookStore.watch), [bookStore]);
  const ownAsks = useMemo(() => ownHere(mine, m.id, 'sell', step), [mine, m.id, step]),
    ownBids = useMemo(() => ownHere(mine, m.id, 'buy', step), [mine, m.id, step]);
  // Fit whole pairs around a stable midpoint. In a thin book the real tape gets the rest.
  const L = useFinish().level;
  const height = h || 480,
    space = height - 32,
    summary = height >= 884 ? Math.min(200, space - 720) : 0;
  const rows = Math.max(1, Math.min(20, Math.floor((space - summary) / (height < 700 ? 2 * L : 2 * L + 4))));
  // Subscribe only to structural book shape (state, row counts, own-order slots) so 10 Hz depth ticks write straight to row DOM nodes.
  useSyncExternalStore(bookWatch, () => {
    const cur = frozen ?? bookStore.read();
    if (cur.is !== 'known' && cur.is !== 'old') return cur.is;
    const v = cur.value,
      na = Math.min(rows, v.asks.length),
      nb = Math.min(rows, v.bids.length),
      c = Math.min(rows, Math.max(v.asks.length, v.bids.length)),
      hasSeen = v.seen ? 1 : 0,
      own = ownAsks.size || ownBids.size ? ownKey(v.asks, c, ownAsks) + ';' + ownKey(v.bids, c, ownBids) : '';
    return `${cur.is}|${cur.is === 'old' ? cur.at : 0}|${na}|${nb}|${hasSeen}|${own}`;
  });
  const bookSnap = bookStore.read(),
    study = usePricePoint(),
    opening = useOpening(),
    source = useDisplay(frozen ?? bookSnap),
    available = val(source);
  const na = available?.asks.length ?? 0,
    nb = available?.bids.length ?? 0,
    count = Math.min(rows, Math.max(na, nb));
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
  const wayBox = useRef({ id: m.id, last: '', way: '' }),
    way = nextWay(wayBox.current, q?.last, m.id);
  const askLines = useRef<(RowLine | null)[]>([]),
    bidLines = useRef<(RowLine | null)[]>([]),
    midPrice = useRef<HTMLElement>(null),
    midSpread = useRef<HTMLSpanElement>(null),
    seenAt = useRef<number | undefined>(available?.seen),
    balance = useRef<BalanceParts>({
      bidsPct: null,
      asksPct: null,
      ratio: null,
      sums: null,
      spread: null,
      bidsFill: null,
      bidsLine: null,
      asksFill: null,
      asksLine: null,
    });
  seenAt.current = available?.seen;
  const pick = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      const px = e.currentTarget.dataset.price;
      if (px) at(px, m.id);
    },
    [at, m.id],
  );
  const fine = places(m.sizeStep),
    showSpread = !group && asks.length > 0 && bids.length > 0;
  useLayoutEffect(() => {
    const writeMid = () => {
      const el = midPrice.current;
      if (!el) return;
      const cur = quoteStore.read(),
        nowQ = val(cur);
      const cls = nowQ?.last && nowQ.tradesOf !== undefined ? 'before' : nextWay(wayBox.current, nowQ?.last, m.id);
      const text = shownQuote.is === 'loading' ? '…' : nowQ?.last ? price(nowQ.last, m) : nowQ ? 'Mark ' + price(nowQ.mark, m) : m.base;
      if (el.className !== cls) el.className = cls;
      if (el.textContent !== text) el.textContent = text;
    };
    writeMid();
    return quoteWatch(writeMid);
  }, [quoteStore, quoteWatch, m, shownQuote.is]);
  useLayoutEffect(() => {
    if (lines === 0) return;
    const writeBook = () => {
      const cur = frozen ?? bookStore.read(),
        av = val(cur);
      if (!av) return;
      seenAt.current = av.seen;
      const c = Math.min(rows, Math.max(av.asks.length, av.bids.length)),
        nextAsks = depthRows(av.asks.slice(0, c)),
        nextBids = depthRows(av.bids.slice(0, c));
      if (nextAsks.length !== asks.length || nextBids.length !== bids.length) return;
      const aa = toPixel(nextAsks.at(-1)?.total ?? '0'),
        bb = toPixel(nextBids.at(-1)?.total ?? '0'),
        mx = Math.max(aa, bb),
        long = mx >= (tight ? 10_000 : narrow ? LONG_SUM_NARROW : LONG_SUM);
      for (let i = 0; i < nextAsks.length; i++) {
        const line = askLines.current[i];
        if (!line) continue;
        const l = nextAsks[i]!,
          here = ownAsks.size ? ownAsks.get(plain(l.price)) : undefined;
        writeRow(line, rowWords(l, mx, narrow, tight, true, watching, fine, long, m, here));
      }
      for (let i = 0; i < nextBids.length; i++) {
        const line = bidLines.current[i];
        if (!line) continue;
        const l = nextBids[i]!,
          here = ownBids.size ? ownBids.get(plain(l.price)) : undefined;
        writeRow(line, rowWords(l, mx, narrow, tight, false, watching, fine, long, m, here));
      }
      const sp = nextAsks.length && nextBids.length ? sub(nextAsks[0]!.price, nextBids[0]!.price) : null;
      if (showSpread && midSpread.current) {
        const spText = 'Spread ' + units(sp);
        if (midSpread.current.textContent !== spText) midSpread.current.textContent = spText;
      }
      if (extra > 0) {
        const bp = balance.current,
          sh = bb / (aa + bb || 1),
          shScale = barScale(sh);
        if (bp.bidsPct) {
          const text = '▲ Bids ' + pct(sh, 0, false);
          if (bp.bidsPct.textContent !== text) bp.bidsPct.textContent = text;
        }
        if (bp.asksPct) {
          const text = 'Asks ' + pct(1 - sh, 0, false) + ' ▼';
          if (bp.asksPct.textContent !== text) bp.asksPct.textContent = text;
        }
        if (bp.ratio && bp.ratio.style.transform !== shScale) bp.ratio.style.transform = shScale;
        if (bp.sums) {
          const text = `${sumOf(nextBids)} / ${sumOf(nextAsks)} ${m.base}`;
          if (bp.sums.textContent !== text) bp.sums.textContent = text;
        }
        if (bp.spread) {
          const text = `${units(sp)} ${m.quote}`;
          if (bp.spread.textContent !== text) bp.spread.textContent = text;
        }
        if (bp.bidsFill && bp.bidsLine && bp.asksFill && bp.asksLine) {
          const bd = curvePath(nextBids, 0, mx),
            ad = curvePath(nextAsks, 1, mx);
          bp.bidsFill.setAttribute('d', bd + 'V60Z');
          bp.bidsLine.setAttribute('d', bd);
          bp.asksFill.setAttribute('d', ad + 'V60Z');
          bp.asksLine.setAttribute('d', ad);
        }
      }
    };
    writeBook();
    return frozen ? undefined : bookWatch(writeBook);
  }, [
    bookStore,
    bookWatch,
    frozen,
    lines,
    rows,
    asks.length,
    bids.length,
    tight,
    narrow,
    watching,
    fine,
    m,
    ownAsks,
    ownBids,
    showSpread,
    extra,
  ]);
  function pin() {
    const cur = bookStore.read();
    if (val(cur)) freeze((prev) => prev ?? cur);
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
              <Ladder
                rows={asks}
                max={max}
                narrow={narrow}
                tight={tight}
                ask
                own={ownAsks}
                watching={watching}
                lines={askLines}
                pick={pick}
                m={m}
              />
              <div className="mid">
                <b ref={midPrice} className={q?.last && q.tradesOf !== undefined ? 'before' : way}>
                  {shownQuote.is === 'loading' ? '…' : q?.last ? price(q.last, m) : q ? 'Mark ' + price(q.mark, m) : m.base}
                </b>
                <small>
                  {shownQuote.is === 'old' ? (
                    <State of={shownQuote} />
                  ) : source.is === 'old' ? (
                    <State of={source} />
                  ) : frozen ? (
                    'Paused'
                  ) : bookSnap.is !== 'known' ? (
                    <State of={bookSnap} />
                  ) : q?.last && q.tradesOf !== undefined ? (
                    <Age at={q.tradesOf} />
                  ) : !asks.length ? (
                    'No asks'
                  ) : !bids.length ? (
                    'No bids'
                  ) : (
                    <>
                      {group ? 'Grouped' : <span ref={midSpread}>{'Spread ' + units(spread)}</span>}
                      {available.seen ? <Late seen={seenAt} /> : null}
                    </>
                  )}
                </small>
              </div>
              <Ladder
                rows={bids}
                max={max}
                narrow={narrow}
                tight={tight}
                own={ownBids}
                watching={watching}
                lines={bidLines}
                pick={pick}
                m={m}
              />
            </div>
            {extra > 0 && (
              <div className="bookRest">
                <div className="balance">
                  <Pair
                    name={
                      <span
                        ref={(el) => {
                          balance.current.bidsPct = el;
                        }}
                        className="pos"
                      >
                        ▲ Bids {pct(share, 0, false)}
                      </span>
                    }
                  >
                    <span
                      ref={(el) => {
                        balance.current.asksPct = el;
                      }}
                      className="neg"
                    >
                      Asks {pct(1 - share, 0, false)} ▼
                    </span>
                  </Pair>
                  <div className="ratio">
                    <i
                      ref={(el) => {
                        balance.current.ratio = el;
                      }}
                      style={{ transform: barScale(share) }}
                    />
                  </div>
                  <Pair name={asks.length === bids.length ? count + ' levels' : bids.length + ' bids · ' + asks.length + ' asks'}>
                    <span
                      ref={(el) => {
                        balance.current.sums = el;
                      }}
                      data-open
                    >
                      {sumOf(bids)} / {sumOf(asks)} {m.base}
                    </span>
                  </Pair>
                  {extra >= 150 && (
                    <Pair name={group ? 'Grouped spread' : 'Spread'}>
                      <span
                        ref={(el) => {
                          balance.current.spread = el;
                        }}
                      >
                        {units(spread)} {m.quote}
                      </span>
                    </Pair>
                  )}
                  <DepthCurve asks={asks} bids={bids} max={max} parts={balance} />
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
            <div className="mid">{available ? 'No orders' : <State of={bookSnap} />}</div>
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
export function Tape({ m, large, from = '' }: { m: Market; large: boolean; /** Only trades worth so many dollars. */ from?: Dec }) {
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
    { w, h } = useBox(ref);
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
  // Other rows, another height: the newest stays whole at the top. Whoever has scrolled down to read stays where they are.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.scrollTop < L * 3) el.scrollTop = 0;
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
  const p = usePlug(),
    longStep = val(
      usePart(
        useMemo(() => p.quote(m.id), [p, m.id]),
        (q) => m.priceStep(q.mark).length >= LONG_STEP,
      ),
    ),
    ref = useRef<HTMLElement>(null),
    { w } = useBox(ref, undefined, 'laid out');
  const long = w > 0 && w < NARROW && longStep === true;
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
