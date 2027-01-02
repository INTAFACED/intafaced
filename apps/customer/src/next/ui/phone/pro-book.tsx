/**
 * The order book beside the form, for one thumb. A tap takes the price of its row. A finger that rests takes the book in hand: the row it is on stands large
 * above it with what waits up to there, and letting go takes that price. So a row may be as low as a book needs it, and nobody has to hit it at once.
 * It only ever fills a price in. Nothing is sent from here.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import { createPortal } from 'react-dom';
import { add, cmp, isDec, mul, plain, sub, toPixel } from '../../base/dec.ts';
import { short } from '../../base/format.ts';
import type { Dec, Level, Market } from '../../plug.ts';
import { useLive } from '../../base/use-live.ts';
import { usePlug } from '../columns/kit.tsx';
import { many, priced } from '../columns/figure.ts';
import { known } from '../columns/trail.ts';
import { Age } from '../desk/core.tsx';
import { ownHere, ownSays } from '../desk/parts/own-here.tsx';
import { Sign } from '../columns/kit.tsx';
import { Pick } from './pro-pick.tsx';
import { tick } from './touch.ts';

/** How high a row is drawn, and what stands over, between and under them. */
const ROW = 21,
  REST = 20 + 40 + 44,
  /** So long a finger rests before it has the book in hand. */ RESTS_MS = 170;
interface Row extends Level {
  total: Dec;
}
const summed = (levels: readonly Level[]): readonly Row[] => {
  let sum: Dec = '0';
  return levels.map((l) => ({ ...l, total: (sum = add(sum, l.size)) }));
};
/** A size in the width there is: never more than five figures. */
const sizeIn = (size: Dec): string =>
  cmp(size, '10000') >= 0 ? short(size) : many(size, size.startsWith('0.') ? 4 : cmp(size, '100') < 0 ? 3 : 1);

export function ProBook({
  m,
  own,
  stops,
  take,
  left,
  swap,
}: {
  m: Market;
  /** The price that stands in the order, to be seen in the book. */ own: Dec | null;
  /** Where their stop loss waits. */ stops: Dec | null;
  take(price: Dec): void;
  left: boolean;
  swap(): void;
}): JSX.Element {
  const plug = usePlug(),
    quote = useLive(useMemo(() => plug.quote(m.id), [plug, m.id])),
    q = known(quote),
    orders = known(useLive(plug.orders)),
    tickStep = q ? m.priceStep(q.mark) : null,
    [group, join] = useState(''),
    step = group || tickStep || undefined,
    book = useLive(useMemo(() => plug.book(m.id, step), [plug, m.id, step])),
    now = known(book),
    box = useRef<HTMLDivElement>(null),
    face = useRef<HTMLDivElement>(null),
    [rows, fit] = useState(7),
    [whole, count] = useState(false),
    /** What a finger holds still: the rows stay under it while it chooses. */ [held, hold] = useState<typeof now>(null),
    [at, point] = useState<{ price: Dec; total: Dec | null; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current!,
      on = (): void => fit(Math.max(4, Math.min(20, Math.floor((el.offsetHeight - REST) / 2 / ROW))));
    on();
    const seen = new ResizeObserver(on);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const shown = held ?? now,
    asks = useMemo(() => summed(shown?.asks.slice(0, rows) ?? []), [shown?.asks, rows]),
    bids = useMemo(() => summed(shown?.bids.slice(0, rows) ?? []), [shown?.bids, rows]),
    most = Math.max(toPixel(asks.at(-1)?.total ?? '0'), toPixel(bids.at(-1)?.total ?? '0'), 1e-12),
    mine = useMemo(
      () => ({ sell: ownHere(orders ?? undefined, m.id, 'sell', step), buy: ownHere(orders ?? undefined, m.id, 'buy', step) }),
      [orders, m.id, step],
    ),
    spread = asks[0] && bids[0] ? sub(asks[0].price, bids[0].price) : null,
    last = q?.last ?? q?.mark ?? null;
  const latest = useRef({ take, now, asks, bids });
  latest.current = { take, now, asks, bids };
  // ---- a finger that rests has the book in hand
  useEffect(() => {
    const el = face.current!;
    let t: ReturnType<typeof setTimeout> | undefined,
      on = false,
      x = 0,
      y = 0,
      was: Dec | null = null;
    const look = (): void => {
      const line = [...el.querySelectorAll<HTMLElement>('[data-price]')].reduce<{ el: HTMLElement; far: number } | null>((near, one) => {
        const r = one.getBoundingClientRect(),
          far = Math.abs(y - (r.top + r.height / 2));
        return !near || far < near.far ? { el: one, far } : near;
      }, null);
      const price = line?.el.dataset['price'] ?? null;
      if (price === null) return;
      if (price !== was) tick(4);
      was = price;
      const row = [...latest.current.asks, ...latest.current.bids].find((one) => one.price === price);
      point({ price, total: row?.total ?? null, x, y });
    };
    const end = (): void => {
      clearTimeout(t);
      on = false;
      was = null;
      hold(null);
      point(null);
    };
    const start = (e: TouchEvent): void => {
        const f = e.touches[0];
        end();
        if (!f || e.touches.length > 1) return;
        x = f.clientX;
        y = f.clientY;
        t = setTimeout(() => {
          on = true;
          hold(latest.current.now);
          look();
        }, RESTS_MS);
      },
      move = (e: TouchEvent): void => {
        const f = e.touches[0];
        if (!f) return;
        if (!on) {
          if (Math.abs(f.clientX - x) + Math.abs(f.clientY - y) > 8) end();
          return;
        }
        e.preventDefault();
        x = f.clientX;
        y = f.clientY;
        look();
      },
      up = (e: TouchEvent): void => {
        const price = on ? was : null,
          r = el.getBoundingClientRect(),
          // Led out of the book, it is let go without a price.
          inside = x > r.left - 24 && x < r.right + 24 && y > r.top - 24 && y < r.bottom + 24;
        end();
        if (price === null) return;
        e.preventDefault();
        if (inside) latest.current.take(price);
      };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', up, { passive: false });
    el.addEventListener('touchcancel', end);
    return () => {
      end();
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', end);
    };
  }, []);
  const line = (l: Row, ask: boolean): JSX.Element => {
    const here = mine[ask ? 'sell' : 'buy'].get(plain(l.price)),
      stop =
        stops !== null &&
        step &&
        cmp(stops, l.price) * (ask ? 1 : -1) <= 0 &&
        cmp(sub(ask ? l.price : stops, ask ? stops : l.price), step) < 0;
    return (
      <button
        key={l.price}
        type="button"
        data-price={l.price}
        className={`${ask ? 'ask' : 'bid'}${here ? ' mine' : ''}${stop ? ' stop' : ''}${own !== null && isDec(own) && cmp(own, l.price) === 0 ? ' picked' : ''}${at?.price === l.price ? ' under' : ''}`}
        aria-label={`${ask ? 'Ask' : 'Bid'} ${priced(m, l.price)}, ${many(l.size, 8)} ${m.base}${here ? `. ${ownSays(here, m)}` : ''}${stop ? '. Your stop loss' : ''}`}
        onClick={() => {
          tick(4);
          take(l.price);
        }}
      >
        <i style={{ width: `${Math.min(100, (toPixel(l.total) / most) * 100).toFixed(1)}%` }} />
        <span>{priced(m, l.price)}</span>
        <b>{sizeIn(whole ? l.total : l.size)}</b>
      </button>
    );
  };
  return (
    <div className="p-book" ref={box}>
      <div className="p-book-in">
        <button
          type="button"
          className="p-heads"
          aria-label={whole ? 'Sums. Show sizes' : 'Sizes. Show sums'}
          onClick={() => count(!whole)}
        >
          <span>Price</span>
          <span>
            {whole ? 'Total' : 'Size'} · {m.base}
          </span>
        </button>
        <div className="p-rows nodrag" ref={face} data-held={held ? '' : undefined} role="group" aria-label="Order book">
          <div className="asks">{[...asks].reverse().map((l) => line(l, true))}</div>
          <button
            type="button"
            className="p-mid"
            {...(last ? { 'data-price': last } : {})}
            disabled={!last}
            aria-label={last ? `Last price ${priced(m, last)}` : 'No price'}
            onClick={() => last && take(last)}
          >
            <b>{last ? priced(m, last) : '–'}</b>
            <small>
              {!shown ? (
                book.is === 'unknown' ? (
                  'Book can’t be read'
                ) : (
                  'Reading the book…'
                )
              ) : book.is === 'old' ? (
                <Age say at={book.at} />
              ) : spread ? (
                `Spread ${many(spread, 8)}`
              ) : asks.length ? (
                'No bids'
              ) : (
                'No asks'
              )}
            </small>
          </button>
          <div className="bids">{bids.map((l) => line(l, false))}</div>
        </div>
        <div className="p-foot">
          {tickStep ? (
            <Pick
              label="Price grouping"
              value={group}
              of={[
                ['', many(tickStep, 10)],
                ...[10, 100, 1000].map(
                  (by) => [mul(tickStep, String(by), 'half-up'), many(mul(tickStep, String(by), 'half-up'), 10)] as const,
                ),
              ]}
              set={join}
            />
          ) : null}
          <button
            type="button"
            className="p-swap"
            aria-label={left ? 'Put the book on the left' : 'Put the book on the right'}
            onClick={swap}
          >
            <Sign of="between" />
          </button>
        </div>
      </div>
      {at
        ? createPortal(
            <div
              className="loupe p-loupe"
              aria-hidden
              style={{ transform: `translate3d(${Math.max(10, Math.min(innerWidth - 170, at.x - 80))}px,${Math.max(14, at.y - 118)}px,0)` }}
            >
              <b data-open>{priced(m, at.price)}</b>
              {at.total ? (
                <span>
                  {many(at.total, 3)} {m.base} up to here
                </span>
              ) : (
                <span>Last price</span>
              )}
            </div>,
            box.current?.closest('.ph') ?? document.body,
          )
        : null}
    </div>
  );
}
