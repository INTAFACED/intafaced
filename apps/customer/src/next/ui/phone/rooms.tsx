/** The other three rooms. Each begins with one figure that lies on the liquid, as Home does, and has quiet glass under it. */
import { dateWords, numberWords } from '../columns/locale.ts';
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import { cmp, isZero, toPixel } from '../../base/dec.ts';
import { closedParts, noneEnded } from '../../base/ended.ts';
import { countedIn } from '../../base/total.ts';
import { short } from '../../base/format.ts';
import { NOT_YET } from '../../base/known.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Dec, Market, Trade } from '../../plug.ts';
import type { Asset, Back, Board, Figures, PathPoint } from '../../plug/markets.ts';
import type { ActivityAsk, Line as Told, Move, Where } from '../../plug/money.ts';
import { booked, madeIn } from '../columns/cents.ts';
import { paidOn, rowsOf } from '../columns/happened.ts';
import { Made, sharesOf, swapped } from '../columns/home.tsx';
import {
  Face,
  Moved,
  Price,
  Sign,
  biggest,
  cash,
  day,
  hour,
  inCoin,
  many,
  pct,
  plain,
  tone,
  useKnown,
  usePlug,
  when,
} from '../columns/kit.tsx';
import { Rest, sinceWhen } from '../columns/rest.tsx';
import { Did, Why, summed, useGap, useWhy } from '../columns/state.tsx';
import { lastOf, madeBy, onlyFee, partOf } from '../columns/trade-line.ts';
import { dueWords, outcomeOf } from '../columns/outcome.ts';
import { baseOf, known } from '../columns/trail.ts';
import { shadeOf, useLook } from '../glass/tone.ts';
import { Lens } from '../glass/parts.tsx';
import { Small } from '../glass/small.tsx';
import { came, saidOf } from './add.tsx';
import { Line, Presses, Tile, Title, Tube, fit, isShare, still, useLines, whole } from './home.tsx';
import { useOpens } from './opens.ts';
import { apart } from './place.ts';
import { Pane } from './pool.tsx';
import { useKept, useOn } from '../columns/kept.ts';
import { withKept } from '../columns/with-kept.ts';

const Lead = ({
  label,
  figure,
  aside,
  children,
}: {
  label: ReactNode;
  figure: ReactNode;
  /** At the right of the label: how far back the room looks. */ aside?: ReactNode;
  children?: ReactNode;
}): JSX.Element => (
  <header className="lead-in">
    <h1>{label}</h1>
    {aside}
    <strong>{figure}</strong>
    <p>{children}</p>
  </header>
);

// ---------------------------------------------------------------- Markets
type Sort = 'busy' | 'far' | 'up' | 'down' | 'yours';
const BACK: readonly (readonly [Back, string])[] = [
    ['1D', 'Day'],
    ['1W', 'Week'],
    ['1M', 'Month'],
  ],
  OF = { '1D': 'day', '1W': 'week', '1M': 'month', '3M': 'quarter' } as const;
/** How a line says that its day is not like any other. */
const timesOf = (f: Figures | undefined): string => (f?.times ? `${Number(f.times).toFixed(1)}× a usual day` : '');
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
    return all
      .flatMap((a) => {
        const f = board?.rows[a.id],
          c = back === '1D' ? quotes?.[a.main]?.change24h : f?.[OF[back]];
        return f && toPixel(f.volume ?? '0') > 2e6 && c ? [[a.id, Math.abs(Number(c))] as const] : [];
      })
      .sort((x, y) => y[1] - x[1])
      .slice(0, 3)
      .map(([id]) => id);
  });
  const real = useMemo(() => Object.values(board?.rows ?? {}).filter((f) => f.counts), [board]),
    went = useMemo(
      () =>
        real
          .flatMap((f) => {
            const v = f[OF[back]];
            return v ? [v] : [];
          })
          .sort(cmp),
      [real, back],
    ),
    odd = real.filter((f) => f.day !== null && Number(f.times ?? 0) >= 2).length,
    middle = went[went.length >> 1];
  const today = back === '1D',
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
      {!told ? null : (
        <div className="breadth" aria-hidden>
          <i className="up" style={{ flexGrow: rose || 1 }} />
          <i className="down" style={{ flexGrow: fell || 1 }} />
        </div>
      )}
      {far.length ? (
        <section className="tiles three" aria-label={`Furthest ${WHEN[back]}`}>
          {far.map((id) => (
            <Tile
              key={id}
              id={id}
              back={back}
              far={today ? null : (board?.rows[id]?.[OF[back]] ?? '')}
              more={today ? timesOf(board?.rows[id]) : `${pct(board?.rows[id]?.day, 1)} in 24h`}
            />
          ))}
        </section>
      ) : null}
      <MarketsList at={-1} back={back} />
      <div className="home-end" />
    </div>
  );
}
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
    [sort, set] = useState<Sort>('busy'),
    [group, show] = useState<Market['group'] | 'all'>('all'),
    all = useKnown(plug.daily?.assets) ?? [],
    board = useKnown(plug.daily?.board),
    quotesReady = useQuotesReady(),
    paths = useKnown(plug.daily?.paths?.(back)),
    list = useKnown(plug.watchlist) ?? [];
  const shown = useKept([all, sort, group, back, quotesReady, board ? Math.floor(Date.now() / 15_000) : 0, list, buy], () => {
    const quotes = known(plug.quotes.read());
    let x: readonly Asset[] = buy
      ? biggest(all, (a) => toPixel(board?.rows[a.id]?.volume ?? '0'))
      : all.filter((a) => group === 'all' || a.group === group);
    if (sort === 'yours') x = list.flatMap((id) => all.find((a) => a.markets.includes(id)) ?? []);
    // Up and Down follow the figure that stands in the line: the change of the price shown.
    else if (sort === 'far')
      x = x
        .filter((a) => board?.rows[a.id]?.counts && Number(board.rows[a.id]!.times ?? 0) > 0)
        .slice()
        .sort((a, b) => Number(board!.rows[b.id]!.times) - Number(board!.rows[a.id]!.times));
    else if (sort !== 'busy') {
      const k = sort === 'up' ? -1 : 1,
        ch = (a: Asset): number => Number((back === '1D' ? quotes?.[a.main]?.change24h : board?.rows[a.id]?.[OF[back]]) ?? NaN);
      x = x
        .filter((a) => Number.isFinite(ch(a)) && (sort === 'up' ? ch(a) > 0 : ch(a) < 0))
        .slice()
        .sort((a, b) => k * (ch(a) - ch(b)));
    }
    return x;
  });
  // Every market can be reached: the list goes on as the thumb nears its end.
  const [n, longer] = useState(40),
    end = useRef<HTMLElement>(null);
  useEffect(() => {
    longer(40);
  }, [sort, group, back]);
  useEffect(() => {
    const el = end.current;
    if (!el || shown.length <= n) return;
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
          says={buy ? '' : saysOf(board, a, sort, a.symbol.length + apart(plug, a).length)}
          far={back === '1D' ? null : (board?.rows[a.id]?.[OF[back]] ?? '')}
        />
      ))}
      {all.length && !shown.length ? (
        <p className="words">
          {sort === 'down'
            ? `None of these fell ${WHEN[back]}.`
            : sort === 'up'
              ? `None of these rose ${WHEN[back]}.`
              : sort === 'far'
                ? 'What is usual here isn’t known yet.'
                : sort === 'yours'
                  ? 'Your list is empty.'
                  : buy
                    ? 'No coin can be bought here right now. You can still trade its price: open it in Markets.'
                    : 'Nothing of this kind is traded here right now.'}
        </p>
      ) : !all.length ? (
        <Why what="The markets" of={[plug.daily?.assets]} />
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
/** Beside its short name stands what the list is ordered by, so nobody wonders why a line is where it is. */
/** A small phone has room for fewer letters. */
const ROOMY = innerWidth > 380 ? 7 : 5;
const saysOf = (
  board: Board | null,
  a: Asset,
  sort: Sort,
  /** How many letters stand before it: after a long name fewer words fit. */ wide: number,
): string => {
  const f = board?.rows[a.id];
  return !f
    ? ''
    : sort === 'busy'
      ? !isZero(f.volume ?? '0')
        ? `$${short(f.volume!)}${wide > ROOMY ? '' : ' traded'}`
        : ''
      : wide > ROOMY
        ? timesOf(f).replace(' a usual day', ' usual')
        : timesOf(f);
};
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
    place = apart(usePlug(), a);
  return (
    <Line
      className="have"
      press={() => open(buy ? { k: 'swap', id: a.id, way: 'buy' } : { k: 'coin', id: a.id }, at)}
      face={<Face of={a.symbol} share={a.group === 'stock'} />}
      name={a.name ?? a.symbol}
      sub={<span data-open>{`${a.symbol}${place ? ` ${place}` : ''}${says ? `, ${says}` : ''}`}</span>}
      mid={<Small path={path} hand={still} {...(back !== '1D' && far ? { tone: tone(far, 4) as 'up' } : {})} />}
      b={<Price id={buy ? (a.own ?? a.main) : a.main} />}
      d={
        far === null ? (
          <Moved id={buy ? (a.own ?? a.main) : a.main} />
        ) : (
          <span className={tone(far || null, 4)}>{far ? pct(far) : '–'}</span>
        )
      }
    />
  );
});

// ---------------------------------------------------------------- Money
const WHERE: Record<Where, readonly [string, string]> = {
  trading: ['Trading', 'chart'],
  wallet: ['Your wallet', 'wallet'],
  spending: ['Spending', 'card'],
};
const USABLE: Record<Where, string> = { wallet: 'in wallet', trading: 'in trading', spending: 'to spend' };
/** Whole percents that add up to a hundred: what rounding leaves over goes to those that lost most by it. */
function hundred(all: readonly number[]): readonly number[] {
  const sum = all.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return all.map(() => 0);
  const raw = all.map((v) => (v / sum) * 100),
    out = raw.map(Math.floor),
    left = 100 - out.reduce((a, b) => a + b, 0);
  raw
    .map((v, i) => [v - out[i]!, i] as const)
    .sort((a, b) => b[0] - a[0])
    .slice(0, left)
    .forEach(([, i]) => {
      out[i]!++;
    });
  return out;
}
const FaceOf = ({ m }: { m: Move }): JSX.Element => (
  <Sign of={m.kind === 'send' ? 'person' : m.kind === 'deposit' || m.kind === 'receive' ? 'in' : 'between'} />
);
export function MoneyRoom(): JSX.Element {
  const gap = useGap(usePlug().money?.places);
  const plug = usePlug(),
    open = useOpens();
  useLines(plug);
  useLook();
  // Only re-render MoneyRoom when displayed 0.1% portfolio shares or unpriced-coin count change, not on every tick.
  usePart(plug.holdings, (list) => {
    let sum = 0;
    const by = new Map<string, number>();
    const blankSet = new Set<string>();
    for (const h of countedIn(list)) {
      if (h.onItsWay) continue;
      const v = Number(h.value ?? 0);
      if (v > 0) {
        by.set(h.asset, (by.get(h.asset) ?? 0) + v);
        sum += v;
      } else if (!h.value && cmp(h.amount, '0') > 0) blankSet.add(h.asset);
    }
    const shareKey = sum > 0 ? [...by.entries()].map(([a, v]) => `${a}:${Math.round((v / sum) * 1000)}`).join() : '';
    return `${shareKey}|${blankSet.size}`;
  });
  const places = useKnown(plug.money?.places) ?? [],
    gaps = useKnown(plug.money?.gaps) ?? [],
    people = useKnown(plug.money?.people) ?? [],
    moves = useKnown(plug.money?.moves) ?? [],
    parts = sharesOf(plug),
    sum = parts.reduce((n, x) => n + x.v, 0) || 1,
    first = parts.slice(0, parts.length > 8 ? 7 : 8),
    others = parts.slice(first.length);
  // What stands still until they do something is never told as if it were already travelling.
  const waits = moves.filter((m) => m.needs && !m.endedAt),
    going = moves.filter((m) => !m.needs && !m.endedAt),
    done = moves.filter((m) => m.endedAt).slice(0, 6),
    counted = places.filter((p) => !p.aside),
    held = counted.reduce((n, p) => n + Number(p.value), 0) || 1,
    whole100 = hundred(counted.map((p) => Number(p.value)));
  // The same sum as on the Mac and in the search line, and under it the places it lies in.
  const may = plug.money?.mayLeave,
    left = useKnown(may),
    ready = places.flatMap((p) => (p.read !== 'unknown' && cmp(p.mayLeave, '0') > 0 ? [[p.where, p.mayLeave] as const] : [])),
    hold = plug.holdings.read(),
    unread = places.filter((p) => p.read === 'unknown'),
    lost = hold.is === 'unknown' || (places.length > 0 && unread.length === places.length),
    [main, cents] = (lost || may?.read().is === 'unknown' ? 'Not known' : left ? cash(left) : gap).split('.');
  // A coin without a price has no share in a picture of shares: it is counted beside it, never left out in silence.
  const blank = new Set(
    countedIn(known(hold) ?? [])
      .filter((h) => !h.value && cmp(h.amount, '0') > 0)
      .map((h) => h.asset),
  ).size;
  return (
    <div className="money">
      <Lead
        label="Can leave now"
        figure={
          <>
            {main}
            {cents ? <i>{`.${cents}`}</i> : null}
          </>
        }
      >
        {lost ? (
          <span>It can’t be read right now</span>
        ) : ready.length || unread.length ? (
          <>
            {ready.map(([w, v]) => (
              <span key={w}>
                {whole(v)} {USABLE[w]}
              </span>
            ))}
            {unread.map((p) => (
              <span key={p.where}>{WHERE[p.where][0]} not read</span>
            ))}
          </>
        ) : (
          ' '
        )}
      </Lead>
      <Presses />
      {waits.length ? (
        <Pane className="warm" needs label="Needs you">
          <Title>Needs you</Title>
          {waits.map((m) => (
            <Line
              key={m.id}
              className="need"
              to={{ k: 'move', id: m.id }}
              face={<FaceOf m={m} />}
              name={outcomeOf(m).line}
              sub={outcomeOf(m).under}
              mid={
                <em className="press">{m.needs!.what === 'code' ? 'Enter code' : m.needs!.what === 'signature' ? 'Sign it' : 'Go on'}</em>
              }
            />
          ))}
        </Pane>
      ) : null}
      {going.length ? (
        <Pane label="On its way">
          <Title>On its way</Title>
          {going.map((m) => (
            <Line
              key={m.id}
              className="need"
              to={{ k: 'move', id: m.id }}
              face={<FaceOf m={m} />}
              name={outcomeOf(m).line}
              sub={dueWords(m)}
            />
          ))}
        </Pane>
      ) : null}
      <Pane className="places" label="Where it lies">
        <Title to={{ k: 'worth' }}>Where it lies</Title>
        {places.map((p) => (
          <Line
            key={p.where}
            className="place"
            to={{ k: 'place', where: p.where }}
            face={<Sign of={WHERE[p.where][1]} />}
            name={WHERE[p.where][0]}
            sub={p.where === 'wallet' ? 'Only you' : p.keptBy}
            mid={
              <span className="fill">
                <i style={{ width: !p.aside && Number(p.value) > 0 ? `${Math.max(1.5, (Number(p.value) / held) * 100)}%` : 0 }} />
              </span>
            }
            b={p.read === 'unknown' ? 'Not read' : cash(p.value)}
            d={p.read === 'unknown' ? '' : <span className="dim">{p.aside ? 'not counted' : `${whole100[counted.indexOf(p)]}%`}</span>}
          />
        ))}
        {gaps.map((g) => (
          <p key={g.id} className="words warn">
            {g.words}
          </p>
        ))}
      </Pane>
      {parts.length > 1 ? (
        <Pane className="made" label="What it is made of">
          <Title
            to={{ k: 'worth' }}
            more={
              <span className="dim">
                {others.length
                  ? `${parts.length - (parts.some((x) => x.id === 'USDC') ? 1 : 0)} coins${parts.some((x) => x.id === 'USDC') ? ' and dollars' : ''}`
                  : ''}
              </span>
            }
          >
            What it is made of
          </Title>
          <Tube />
          <div className="m-of">
            {first.map((x) => (
              <button key={x.id} type="button" onClick={() => open(x.id === 'USDC' ? { k: 'worth' } : { k: 'coin', id: x.id }, -1)}>
                <i style={{ background: shadeOf(x.id, parts) }} />
                <b>{x.name}</b>
                <span>{((x.v / sum) * 100).toFixed(1)}%</span>
              </button>
            ))}
            {others.length ? (
              <button type="button" onClick={() => open({ k: 'worth' }, -1)}>
                <i className="more" />
                <b>{others.length} more</b>
                <span>{((others.reduce((n, x) => n + x.v, 0) / sum) * 100).toFixed(1)}%</span>
              </button>
            ) : null}
          </div>
          {blank ? (
            <p className="words">{blank === 1 ? 'One more coin has no price right now' : `${blank} more coins have no price right now`}</p>
          ) : null}
        </Pane>
      ) : null}
      <Pane className="people" label="People">
        <Title to={{ k: 'people' }}>Send to somebody</Title>
        <div className="faces" style={{ gridTemplateColumns: `repeat(${Math.max(4, Math.min(4, people.length) + 1)},minmax(0,1fr))` }}>
          {people.slice(0, 4).map((p) => (
            <button key={p.id} type="button" onClick={() => open({ k: 'send', to: p.address, name: p.name }, -1)}>
              {p.name ? <i>{[...p.name][0]!.toUpperCase()}</i> : <Sign of="person" />}
              <b>{p.name ?? `${p.address.slice(0, 6)}…`}</b>
              <small>{p.lastSent ? when(p.lastSent) : ''}</small>
            </button>
          ))}
          <button type="button" onClick={() => open({ k: 'people' }, -1)}>
            <i className="new">
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M8 3.500v9M3.500 8h9" />
              </svg>
            </i>
            <b>New</b>
            <small />
          </button>
        </div>
      </Pane>
      <Pane label="Money you moved">
        <Title>Money you moved</Title>
        {done.map((m) => (
          <Line
            key={m.id}
            className="thin"
            to={{ k: 'move', id: m.id }}
            face={<FaceOf m={m} />}
            name={outcomeOf(m).line}
            b={<span className="dim">{when(m.endedAt!)}</span>}
          />
        ))}
        {done.length
          ? null
          : came(plug).map((e) => (
              <Line
                key={e.id}
                className="thin"
                to={{ k: 'line', id: e.id }}
                face={<Sign of={e.what === 'deposit' ? 'in' : 'out'} />}
                name={saidOf(e.words)}
                b={<span className="dim">{when(e.at)}</span>}
              />
            ))}
        {done.length || came(plug).length ? null : <Why what="What moved" of={[plug.money?.moves]} none="No money has moved yet." />}
      </Pane>
      <div className="home-end" />
    </div>
  );
}

// ---------------------------------------------------------------- Activity
const KIND: Record<string, string> = {
  deposit: 'in',
  withdrawal: 'out',
  transfer: 'between',
  funding: 'clock',
  fee: 'line',
  trade: 'chart',
  stop: 'shut',
  target: 'check',
  liquidation: 'warn',
};
/** In a list, the short way to say how a trade ended. */
const brief = (t: string): string =>
  saidOf(t)
    .replace('closed at its target', 'hit its target')
    .replace('closed by its stop', 'hit its stop')
    .replace(/^\$[\d.,]+ in transit to/, 'On its way to')
    .replace(/ at [\d.,]+$/, '')
    .replace(/ · \d+ h$/, '');
const dayName = (t: number): string => {
  const d = new Date(t),
    y = new Date(Date.now() - 86_400_000);
  return d.toDateString() === new Date().toDateString()
    ? 'Today'
    : d.toDateString() === y.toDateString()
      ? 'Yesterday'
      : dateWords(d, { weekday: 'long', day: 'numeric', month: 'long' });
};
export function ActivityRoom(): JSX.Element {
  const plug = usePlug(),
    gap = useGap(plug.seen?.activity),
    [what, set] = useState<NonNullable<ActivityAsk['what']>>('all'),
    [many, more] = useState(40),
    live = plug.money?.activity({ what }),
    now = useKnown(live),
    // One reading for the figure, its days and the first lines, the last whole one until the newest is there.
    drawn = useLive(plug.seen?.activity ?? NOT_YET),
    until = sinceWhen(drawn),
    kept = 'value' in drawn ? drawn.value : null,
    { trades, untold } = kept ?? { trades: null, untold: null },
    a = useMemo(() => withKept(now, what === 'all' ? kept : null), [now, kept, what]),
    /** Thirty days and the one that runs. */
    days = useMemo(() => {
      const first = new Date(Date.now() - 30 * 86_400_000).setHours(0, 0, 0, 0);
      return kept && !kept.uncounted ? kept.days.filter((d) => d.at >= first) : null;
    }, [kept]),
    [on, pick] = useState<number | null>(null);
  const byId = useMemo(() => new Map((trades ?? []).map((t) => [t.id, t])), [trades]),
    last = useMemo(() => lastOf(a?.lines ?? [], byId), [a, byId]);
  const rows = useMemo(() => rowsOf(a?.lines ?? [], what === 'funding' ? 'each' : 'day', a?.more), [a, what]),
    cut = rows.length > many || !!a?.more,
    by: { name: string; rows: (typeof rows)[number][] }[] = [];
  for (const r of rows.slice(0, many)) {
    const n = dayName(r.at);
    if (by.at(-1)?.name !== n) by.push({ name: n, rows: [] });
    by.at(-1)!.rows.push(r);
  }
  const own = what === 'all' || what === 'trades',
    /** What each day came to, as the engine says it: its lines leave out what a transfer cost, and those of trades the funding too. */
    made = useMemo(() => new Map((kept?.days ?? []).map((d) => [new Date(d.at).toDateString(), d.cents])), [kept]);
  // A hundred payments of funding may be one line: it reads on until there are as many lines as were asked for.
  useOn([a, many], () => {
    if (a?.more && rows.length < many) void live?.older();
  });
  const all = useMemo(() => (days ? madeIn(days).made : null), [days]),
    one = on === null ? null : (days?.[on] ?? null),
    won = one ? one.won : (days?.reduce((n, d) => n + d.won, 0) ?? 0),
    lost = one ? one.lost : (days?.reduce((n, d) => n + d.lost, 0) ?? 0),
    figure = one ? one.cents : all,
    seen = one ? [one] : (days ?? []),
    from = seen[0]?.at ?? Infinity,
    /** What stands in the place of "0 won, 0 lost". */
    none =
      won || lost
        ? null
        : noneEnded({
            parts: seen.some(closedParts),
            untold: !!untold?.some((x) => x.at >= from && (!one || new Date(x.at).toDateString() === new Date(one.at).toDateString())),
            when: one ? 'that day' : drawn.is === 'known' && !drawn.value.trades.length ? 'yet' : 'in 30 days',
          });
  return (
    <div className="activity">
      <Lead
        label={
          one
            ? dayName(one.at)
            : days?.length
              ? `Made by your trades since ${dateWords(days[0]!.at, { day: 'numeric', month: 'long' })}${until ? `, until ${until}` : ''}`
              : 'Made by your trades'
        }
        figure={figure === null ? gap : <span className={tone(figure)}>{cash(figure, true)}</span>}
      >
        {days && none && figure !== null ? (
          <>
            <span>{none}</span>
            {Number(figure) ? <span>all fees inside</span> : null}
          </>
        ) : days ? (
          <>
            <span>{won} won</span>
            <span>{lost} lost</span>
            <span>all fees inside</span>
          </>
        ) : (
          ' '
        )}
      </Lead>
      {days?.some((d) => Number(d.booked)) ? <Bars days={days} on={on} pick={pick} /> : null}
      <div className="filter">
        <Lens<NonNullable<ActivityAsk['what']>>
          of={[
            ['all', 'All'],
            ['trades', 'Trades'],
            ['money', 'Money'],
            ['funding', 'Funding'],
          ]}
          on={what}
          set={(w) => {
            set(w);
            more(40);
          }}
          label="What to show"
        />
      </div>
      {by.map((d, i) => {
        const whole = !(cut && i === by.length - 1),
          // Until the day's own figure is read, no other one stands in its place. Only funding is the sum of its lines, once all of them are here.
          sum = own
            ? made.get(new Date(d.rows[0]!.at).toDateString())
            : what === 'funding' && whole
              ? summed(d.rows.flatMap((r) => r.of))
              : null;
        return (
          <Pane key={d.name} className="dayof" label={d.name}>
            <Title more={sum && !isZero(sum) ? <span className={tone(sum)}>{cash(sum, true)}</span> : null}>{d.name}</Title>
            {d.rows.map(({ key, of }) =>
              of.length > 1 ? (
                <Funding
                  key={key}
                  of={of}
                  press={() => {
                    set('funding');
                    more(40);
                  }}
                />
              ) : (
                <OneLine key={key} l={of[0]!} trade={of[0]!.trade ? byId.get(of[0]!.trade) : undefined} last={last.has(of[0]!.id)} />
              ),
            )}
          </Pane>
        );
      })}
      {cut ? (
        <button type="button" className="further" onClick={() => more(many + 60)}>
          Show older
        </button>
      ) : null}
      {a ? null : (
        <Pane label="What happened">
          <Title>What happened</Title>
          <Why what="What happened" of={[plug.money?.activity({ what })]} />
        </Pane>
      )}
      {a && !a.lines.length ? (
        <Pane label="Nothing yet">
          <Title>Nothing yet</Title>
          <p className="words">What you do shows up here.</p>
        </Pane>
      ) : null}
      {live ? <Rest of={live} {...(what === 'all' ? { seen: drawn } : {})} /> : null}
      <div className="home-end" />
    </div>
  );
}
/** What happened, how large and at which price under it; at the right what it brought, and when. An order that only opened cost its fee and lost nothing, so it says that. */
const OneLine = memo(function OneLine({
  l,
  trade,
  last,
}: {
  l: Told;
  trade: Trade | undefined;
  /** It stands for the whole trade. */ last: boolean;
}): JSX.Element {
  const plug = usePlug(),
    b = l.market ? baseOf(plug, l.market) : null,
    x = swapped(plug, l),
    part = partOf(l, trade, last),
    at = /^([\d.,]+) at ([\d.,]+)$/.exec(plain(l.more ?? ''));
  const sub = at ? `${many(at[1]!.replace(/,/g, ''), 5)}${b ? ` ${b}` : ''} at ${plainPrice(at[2]!)}` : plain(l.more ?? '');
  return (
    <Line
      className="told"
      to={{ k: 'line', id: l.id }}
      face={b ? <Face of={b} share={isShare(plug, l.market!)} /> : <Sign of={KIND[l.what] ?? 'line'} />}
      name={x ?? plain(brief(l.words))}
      sub={sub}
      b={
        x ? (
          ''
        ) : onlyFee(l, trade, part) ? (
          <span className="dim">{l.fee && !isZero(l.fee) ? `${booked(l.fee)} fee` : ''}</span>
        ) : l.what === 'trade' ? (
          <Did of={madeBy(l, trade, part)} />
        ) : (
          <Made what={l.what} words={l.words} amount={l.amount} coin={inCoin(l)} />
        )
      }
      d={<span className="dim">{hour(l.at)}</span>}
    />
  );
});
/** The exchange takes at most six digits, and the average of several parts has no end. */
const plainPrice = (p: string): string => numberWords(Number(p.replace(/,/g, '')), { maximumSignificantDigits: 6 });
function Funding({ of, press }: { of: readonly Told[]; press(): void }): JSX.Element {
  const plug = usePlug(),
    { markets, times } = paidOn(of),
    on = markets.map((m) => baseOf(plug, m)),
    all = fit(on, 36),
    some = fit(on, 28),
    left = on.length - some.split(', ').length;
  return (
    <Line
      className="told"
      press={press}
      face={<Sign of="clock" />}
      name={on.length === 1 ? `${on[0]} funding` : `Funding of ${on.length} trades`}
      sub={on.length === 1 ? '' : all === on.join(', ') ? all : `${some} and ${left} more`}
      b={<Did of={summed(of)} />}
      d={<span className="dim">{times > 1 ? `${times} times` : hour(of[0]!.at)}</span>}
    />
  );
}
/** A month of days: what each brought, up or down from one line. A finger along it reads them. */
function Bars({
  days,
  on,
  pick,
}: {
  days: readonly { at: number; booked: Dec; cents: Dec }[];
  on: number | null;
  pick(i: number | null): void;
}): JSX.Element {
  const top = Math.max(...days.map((d) => Number(d.booked)), 0),
    low = Math.min(...days.map((d) => Number(d.booked)), 0),
    all = top - low || 1,
    zero = (top / all) * 100,
    best = top > 0 ? days.findIndex((d) => Number(d.booked) === top) : -1,
    worst = low < 0 ? days.findIndex((d) => Number(d.booked) === low) : -1,
    read = (e: React.PointerEvent): void => {
      const r = e.currentTarget.getBoundingClientRect();
      pick(Math.max(0, Math.min(days.length - 1, Math.floor(((e.clientX - r.left - 16) / (r.width - 32)) * days.length))));
    };
  return (
    <div
      className="bars nodrag"
      role="img"
      aria-label="What each day brought"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        read(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) read(e);
      }}
      onPointerUp={() => pick(null)}
      onPointerCancel={() => pick(null)}
    >
      <div className="b-in">
        <i className="zero" style={{ top: `${zero}%` }} />
        {days.map((d, i) => {
          const v = Number(d.booked),
            h = (Math.abs(v) / all) * 100;
          return (
            <span key={d.at} className={on === null || on === i ? '' : 'off'}>
              {v ? (
                <i
                  className={v > 0 ? 'up' : 'down'}
                  style={v > 0 ? { bottom: `${100 - zero}%`, height: `max(2px,${h}%)` } : { top: `${zero}%`, height: `max(2px,${h}%)` }}
                />
              ) : null}
            </span>
          );
        })}
        {on === null
          ? [
              [best, 'up'],
              [worst, 'down'],
            ].map(([i, c]) =>
              Number(i) < 0 ? null : (
                <small
                  key={c}
                  className={c as string}
                  style={{ left: `clamp(30px,${((Number(i) + 0.5) / days.length) * 100}%,100% - 30px)` }}
                >
                  {cash(days[Number(i)]!.cents, true)}
                </small>
              ),
            )
          : null}
      </div>
      <p>
        <span>{day(days[0]!.at)}</span>
        {days.length > 2 ? <span>{day(days[Math.floor(days.length / 2)]!.at)}</span> : null}
        <span>today</span>
      </p>
    </div>
  );
}
