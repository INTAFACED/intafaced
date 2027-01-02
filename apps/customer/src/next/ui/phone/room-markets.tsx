/** Phone Markets room and reusable market picker list. */
import { dayOf } from '../../base/day.ts';
import { memo, startTransition, useEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { cmp, median, toPixel } from '../../base/dec.ts';
import { phoneAround } from '../../base/phone-around.ts';
import { short } from '../../base/format.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Dec, Market } from '../../plug.ts';
import type { Asset, Back, PathPoint } from '../../plug/markets.ts';
import { Face, Moved, NEVER, Price, biggest, useKnown, usePlug } from '../columns/kit.tsx';
import { pct, tone } from '../columns/figure.ts';
import { Why, useGap, useWhy } from '../columns/state.tsx';
import { known } from '../columns/trail.ts';
import { Lens } from '../glass/parts.tsx';
import { Small, useSinceTone } from '../glass/small.tsx';
import { Line, Tile, still } from './home.tsx';
import { useOpens } from './opens.ts';
import { apart } from './place.ts';
import { Pane } from './pool.tsx';
import { Lead } from './room-lead.tsx';
import { dayMove, furthest, oddOf, saysOf, timesOf, unusualFirst } from './unusual.ts';
import { useKept } from '../columns/kept.ts';

type Sort = 'busy' | 'far' | 'up' | 'down' | 'yours';
const BACK: readonly (readonly [Back, string])[] = [
    ['1D', 'Day'],
    ['1W', 'Week'],
    ['1M', 'Month'],
  ],
  OF = { '1D': 'day', '1W': 'week', '1M': 'month', '3M': 'quarter' } as const;
const GROUPS: readonly (readonly [Market['group'] | 'all', string])[] = [
  ['all', 'All'],
  ['crypto', 'Coins'],
  ['stock', 'Shares'],
  ['index', 'Indexes'],
  ['metal', 'Metals'],
  ['commodity', 'Oil, gas'],
];

function hasAnyQuote(q: Readonly<Record<string, unknown>> | null | undefined): boolean {
  if (!q) return false;
  for (const _ in q) return true;
  return false;
}

/** Flips false -> true once when quotes first populate, without re-rendering on subsequent price ticks. */
function useQuotesReady(): boolean {
  const plug = usePlug();
  return useSyncExternalStore(
    (cb) => plug.quotes.watch(cb),
    () => hasAnyQuote(known(plug.quotes.read())),
  );
}

export function MarketsRoom(): JSX.Element {
  const plug = usePlug(),
    [back, reach] = useState<Back>('1D'),
    read = plug.daily?.moved(),
    why = useWhy('The market', read),
    gap = useGap(plug.daily?.assets, plug.daily?.board),
    moved = useKnown(read),
    all = useKnown(plug.daily?.assets) ?? [],
    board = useKnown(plug.daily?.board),
    quotesReady = useQuotesReady();
  // What went furthest today, up or down, among what is really traded.
  const far = useKept([all, !!board, quotesReady, back, board ? Math.floor(Date.now() / 60_000) : 0], () => {
    const quotes = known(plug.quotes.read());
    return furthest(all, board, (a, f) => (back === '1D' ? dayMove(quotes, a) : f[OF[back]]));
  });
  const real = useMemo(() => Object.values(board?.rows ?? {}).filter((f) => f.counts), [board]),
    went = useMemo(
      () =>
        real.flatMap((f) => {
          const v = f[OF[back]];
          return v ? [v] : [];
        }),
      [real, back],
    ),
    odd = oddOf(board),
    middle = useMemo(() => median(went), [went]);
  const comes = useLive(plug.daily?.board ?? NEVER).is === 'loading' && !!plug.daily,
    today = back === '1D',
    rose = today ? (moved?.rose ?? 0) : went.filter((v) => cmp(v, '0') > 0).length,
    fell = today ? (moved?.fell ?? 0) : went.filter((v) => cmp(v, '0') < 0).length,
    told = today ? !!moved : went.length > 0;
  return (
    <div className="markets">
      <Lead
        label={`Markets ${WHEN[back]}`}
        aside={<Lens<Back> of={BACK} on={back} set={reach} label="How far back" />}
        figure={
          told ? (
            <>
              {rose} rose<i>, {fell} fell</i>
            </>
          ) : (
            gap
          )
        }
      >
        {today && why ? (
          why
        ) : today ? (
          moved?.traded ? (
            <>
              <span data-open>${short(moved.traded)} traded</span>
              {odd ? <span>{odd} move twice as far as usual</span> : null}
            </>
          ) : (
            ' '
          )
        ) : middle ? (
          <span>Median move {pct(middle, 1)}</span>
        ) : (
          ' '
        )}
      </Lead>
      {told ? (
        <div className="breadth" aria-hidden>
          <i className="up" style={{ flexGrow: rose || 1 }} />
          <i className="down" style={{ flexGrow: fell || 1 }} />
        </div>
      ) : comes ? (
        <div className="breadth" aria-hidden />
      ) : null}
      {far.length ? (
        <section className="tiles three" aria-label={`Furthest ${WHEN[back]}`}>
          {far.map((id) => (
            <Tile
              key={id}
              id={id}
              back={back}
              far={today ? null : (board?.rows[id]?.[OF[back]] ?? '')}
              more={today ? timesOf(board?.rows[id]) : 'day'}
            />
          ))}
        </section>
      ) : comes ? (
        // The list under it is what a thumb is on its way to: it keeps its place while the three are read.
        <div className="tiles three waits" aria-hidden />
      ) : null}
      <MarketsList at={-1} back={back} />
      <div className="home-end" />
    </div>
  );
}
const marketOf = (a: Asset, buy = false): string => (buy ? (a.own ?? a.main) : a.main);
const direction = (x: Dec | null | undefined): string => (x == null ? '?' : !/[1-9]/.test(x) ? '0' : x.startsWith('-') ? '-' : '+');

/** `buy`: the coins people know, the largest first, never a dollar coin or a wrapped one; a touch leads to how much. */
export function MarketsList({
  buy,
  at,
  back = '1D',
}: {
  buy?: true;
  at: number;
  /** The time its lines and its changes are about. */ back?: Back;
}): JSX.Element {
  const plug = usePlug(),
    [sort, set] = useState<Sort>(!buy && phoneAround.unusual() ? 'far' : 'busy'),
    [group, show] = useState<Market['group'] | 'all'>('all'),
    all = useKnown(plug.daily?.assets) ?? [],
    board = useKnown(plug.daily?.board),
    paths = useKnown(plug.daily?.paths?.(back)),
    list = useKnown(plug.watchlist) ?? [],
    beat = board ? Math.floor(Date.now() / 15_000) : 0,
    choices = useKept([all, buy, group, beat], () =>
      buy ? biggest(all, (a) => toPixel(board?.rows[a.id]?.volume ?? '0')) : all.filter((a) => group === 'all' || a.group === group),
    ),
    moving = sort === 'up' || sort === 'down';
  // Keep the order between scheduled sorts, even if a third coin changes sides under a finger.
  const ready = useQuotesReady();
  const ranked = useKept([choices, sort, back, ready], () => {
    if (!moving) return choices;
    const quotes = known(plug.quotes.read()),
      change = (a: Asset) => (back === '1D' ? dayOf(quotes?.[marketOf(a, buy)]).move : board?.rows[a.id]?.[OF[back]]);
    return [...choices].sort((a, b) => {
      const x = change(a),
        y = change(b);
      return x == null ? (y == null ? 0 : 1) : y == null ? -1 : sort === 'up' ? cmp(y, x) : cmp(x, y);
    });
  });
  // Whoever saw in the way around what moves unusually finds their own Markets in that order.
  useEffect(() => {
    if (buy || phoneAround.unusual()) return;
    return phoneAround.watch(() => {
      if (phoneAround.unusual()) set('far');
    });
  }, [buy]);
  // A price tick only changes membership when a change arrives, goes away or crosses zero.
  const today = known(
    usePart(plug.quotes, (quotes) =>
      moving && back === '1D' ? ranked.map((a) => direction(dayOf(quotes[marketOf(a, buy)]).move)).join('') : null,
    ),
  );
  const sides = moving && back !== '1D' ? ranked.map((a) => direction(board?.rows[a.id]?.[OF[back]])).join('') : today;
  const shown = useKept([ranked, sort, sides, list, buy], () => {
    if (sort === 'yours') {
      const eligible = buy ? choices : all;
      return [...new Set(list.flatMap((id) => eligible.find((a) => a.markets.includes(id)) ?? []))];
    }
    if (sort === 'far') return unusualFirst(choices, board);
    if (!moving) return choices;
    const sign = sort === 'up' ? '+' : '-';
    return ranked.filter((_, i) => sides?.[i] === sign);
  });
  // Every market can be reached: render the visible above-the-fold slice on Frame 1, expand to 40 on Frame 2, and continue on scroll.
  const [n, longer] = useState(14),
    end = useRef<HTMLElement>(null),
    lastQuery = useRef({ sort, group, back });
  useEffect(() => {
    if (n >= 40) return;
    const raf = requestAnimationFrame(() => startTransition(() => longer((k) => (k < 40 ? 40 : k))));
    return () => cancelAnimationFrame(raf);
  }, [n]);
  useEffect(() => {
    const prev = lastQuery.current;
    if (prev.sort === sort && prev.group === group && prev.back === back) return;
    lastQuery.current = { sort, group, back };
    longer(40);
  }, [sort, group, back]);
  useEffect(() => {
    const el = end.current;
    if (!el || n < 40 || shown.length <= n) return;
    const o = new IntersectionObserver(
      (e) => {
        if (e.some((x) => x.isIntersecting)) longer((k) => k + 40);
      },
      { rootMargin: '900px' },
    );
    o.observe(el);
    return () => o.disconnect();
  }, [n, shown.length]);
  const rows = (
    <>
      {shown.slice(0, n).map((a) => (
        <MarketRow
          key={a.id}
          a={a}
          buy={!!buy}
          at={at}
          path={paths?.[a.id]}
          back={back}
          says={buy ? '' : saysOf(board?.rows[a.id], sort === 'busy', a.symbol.length + apart(plug, a).length, back !== '1D')}
          far={back === '1D' ? null : (board?.rows[a.id]?.[OF[back]] ?? '')}
        />
      ))}
      {!shown.length ? (
        <Why
          what={sort === 'yours' ? 'Your list' : moving ? 'Market changes' : 'The markets'}
          of={[
            plug.daily?.assets,
            ...(sort === 'yours' ? [plug.watchlist] : moving ? [back === '1D' ? plug.quotes : plug.daily?.board] : []),
          ]}
          none={
            sort === 'yours'
              ? list.length
                ? 'None of your markets are available here.'
                : 'Your list is empty.'
              : moving && sides?.includes('?')
                ? 'Some changes aren’t available yet.'
                : moving && choices.length
                  ? `None of these ${sort === 'up' ? 'rose' : 'fell'} ${WHEN[back]}.`
                  : sort === 'far'
                    ? 'What is usual here isn’t known yet.'
                    : buy
                      ? 'No coin can be bought here right now. You can still trade its price: open it in Markets.'
                      : 'Nothing of this kind is traded here right now.'
          }
        />
      ) : null}
      {shown.length > n ? <i ref={end} className="list-end" aria-hidden /> : null}
    </>
  );
  const sorts = (
    <Lens<Sort>
      of={[
        ['busy', buy ? 'Largest' : 'Most traded'],
        ...(buy ? [] : [['far', 'Unusual'] as const]),
        ['up', 'Up'],
        ['down', 'Down'],
        ['yours', 'Your list'],
      ]}
      on={sort}
      set={set}
      label="In which order"
    />
  );
  if (buy)
    return (
      <div className="pick">
        <div className="filter">{sorts}</div>
        {rows}
      </div>
    );
  return (
    <>
      <div className="filter">{sorts}</div>
      <nav className="groups" aria-label="What kind">
        {GROUPS.map(([k, w]) => (
          <button
            key={k}
            type="button"
            aria-pressed={k === group && sort !== 'yours'}
            onClick={() => {
              show(k);
              if (sort === 'yours') set('busy');
            }}
          >
            {w}
          </button>
        ))}
      </nav>
      <Pane className="list" label="Markets">
        {rows}
      </Pane>
    </>
  );
}
const WHEN = { '1D': 'in 24 hours', '1W': 'in a week', '1M': 'in a month', '3M': 'in 3 months' } as const;
const MarketRow = memo(function MarketRow({
  a,
  buy,
  at,
  path,
  back,
  says,
  far,
}: {
  a: Asset;
  buy: boolean;
  at: number;
  path: readonly PathPoint[] | undefined;
  back: Back;
  says: string;
  /** What it did in the week or the month; null while the list shows the day, which moves with the price. */ far: Dec | null;
}): JSX.Element {
  const open = useOpens(),
    place = apart(usePlug(), a),
    ink = useSinceTone(marketOf(a, buy));
  return (
    <Line
      className="have"
      press={() => open(buy ? { k: 'swap', id: a.id, way: 'buy' } : { k: 'coin', id: a.id }, at)}
      face={<Face of={a.symbol} share={a.group === 'stock'} />}
      name={a.name ?? a.symbol}
      sub={<span data-open>{`${a.symbol}${place ? ` ${place}` : ''}${says ? `, ${says}` : ''}`}</span>}
      mid={<Small path={path} hand={still} tone={far === null ? ink : back !== '1D' && far ? (tone(far, 4) as 'up') : undefined} />}
      b={<Price id={marketOf(a, buy)} />}
      d={far === null ? <Moved id={marketOf(a, buy)} /> : <span className={tone(far || null, 4)}>{far ? pct(far) : '–'}</span>}
    />
  );
});
