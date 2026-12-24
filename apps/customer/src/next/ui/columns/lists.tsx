/** The lists: markets, what happened, what comes next, one order, and what the one line at the top finds. */
import { isZero, toPixel } from '../../base/dec.ts';
import { Why, Did } from './state.tsx';
import { memo, useContext, useRef, useState, type JSX } from 'react';
import { short } from '../../base/format.ts';
import { isOld } from '../../base/old.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Draft, Market } from '../../plug.ts';
import type { Asset, Figures } from '../../plug/markets.ts';
import type { ActivityAsk } from '../../plug/money.ts';
import { booked } from './cents.ts';
import { Spark } from './chart.tsx';
import {
  Away as Far,
  Chips,
  Fact,
  Face,
  Field,
  Head,
  HouseIs,
  Moved,
  Part,
  Price,
  Rest,
  Row,
  Sign,
  Tabs,
  Words,
  biggest,
  cash,
  day,
  everyTrade,
  good,
  hour,
  inCoin,
  long,
  many,
  pct,
  plain,
  priced,
  tone,
  useCol,
  useKnown,
  useMarket,
  useOpen,
  usePlug,
  when,
} from './kit.tsx';
import { ToReview } from './act.tsx';
import { Soonest } from './below.tsx';
import { Made, SinceMoved, SoonRow, soon, swapOf, swapped } from './home.tsx';
import { baseOf, coinOf, known } from './trail.ts';
import { brought, onlyPaid } from './trade-line.ts';
import { useKept } from './kept.ts';
import { useRecord, useRecordOf, type Made as OrderMade } from './made.ts';
import { GuardedNow, OrderRows, figureOf, idleTitle, underOf } from './record.tsx';

type Sort = 'busy' | 'up' | 'down' | 'yours';
export function Markets({ buy }: { buy?: true }): JSX.Element {
  const plug = usePlug(),
    col = useCol(),
    [sort, set] = useState<Sort>('busy'),
    [group, show] = useState<Market['group'] | 'all'>('all'),
    all = useKnown(plug.daily?.assets) ?? [],
    board = useKnown(plug.daily?.board),
    paths = useKnown(plug.daily?.paths?.('1D')),
    list = useKnown(plug.watchlist) ?? [],
    wide = col.span === 2;
  const moved = useKnown(plug.daily?.moved()),
    quotes = useKnown(plug.quotes);
  const shown = useKept(
    [all, sort, group, board ? Math.floor(Date.now() / 15_000) : 0, quotes ? Math.floor(Date.now() / 15_000) : 0, list, buy, col.rows],
    () => {
      // To buy: the coins people know, the largest first, never a dollar coin or a wrapped one.
      let x: readonly Asset[] = buy
        ? biggest(all, (a) => toPixel(board?.rows[a.id]?.volume ?? '0'))
        : all.filter((a) => group === 'all' || a.group === group);
      if (sort === 'yours') x = list.flatMap((id) => all.find((a) => a.markets.includes(id)) ?? []);
      // Up and Down follow the figure that stands in the line: the change of the price shown.
      else if (sort !== 'busy') {
        const k = sort === 'up' ? -1 : 1,
          ch = (a: Asset): number => Number(quotes?.[a.main]?.change24h ?? NaN);
        x = x
          .filter((a) => Number.isFinite(ch(a)) && (sort === 'up' ? ch(a) > 0 : ch(a) < 0))
          .slice()
          .sort((a, b) => k * (ch(a) - ch(b)));
      }
      return x.slice(0, Math.max(60, col.rows));
    },
  );
  return (
    <>
      <Head
        face={<Sign of={buy ? 'in' : 'chart'} />}
        name={buy ? 'Buy a coin' : 'Markets'}
        sub={
          buy
            ? 'Pick one, then say how much'
            : moved
              ? `${moved.rose} rose and ${moved.fell} fell in 24 hours`
              : `${all.length} to choose from`
        }
        figure={buy ? '' : moved?.traded ? <span data-open>${short(moved.traded)}</span> : ''}
        more={buy ? '' : 'traded in a day'}
      />
      <Tabs<Sort>
        of={[
          ['busy', buy ? 'Largest' : 'Most traded'],
          ['up', 'Up in 24h'],
          ['down', 'Down in 24h'],
          ['yours', 'Your list'],
        ]}
        on={sort}
        set={set}
      />
      {buy ? null : (
        <Tabs<Market['group'] | 'all'>
          of={[
            ['all', 'All'],
            ['crypto', 'Coins'],
            ['stock', 'Shares'],
            ['index', 'Indexes'],
            ['metal', 'Metals'],
          ]}
          on={group}
          set={show}
        />
      )}
      <div className={`part m${wide ? ' far' : ''}`}>
        <span className="name">Name</span>
        <span className="n s">day</span>
        <span className="n b">price</span>
        <span className="n c">24h</span>
        {wide ? (
          <>
            <span className="n c">week</span>
            <span className="n c">month</span>
            <span className="n c">90 days</span>
            <span className="n a">usual day</span>
            <span className="n a">traded</span>
          </>
        ) : null}
      </div>
      <div className="body">
        {shown.map((a) => (
          <Line key={a.id} a={a} buy={!!buy} wide={wide} path={paths?.[a.id]} f={wide ? board?.rows[a.id] : undefined} />
        ))}
        {all.length && !shown.length ? (
          <p className="empty">
            {sort === 'down'
              ? 'None of these fell in 24 hours.'
              : sort === 'up'
                ? 'None of these rose in 24 hours.'
                : sort === 'yours'
                  ? 'Your list is empty.'
                  : buy
                    ? 'No coin can be bought here right now. You can still trade its price: open it in Markets.'
                    : 'Nothing of this kind is traded here right now.'}
          </p>
        ) : null}
      </div>
    </>
  );
}
const Line = memo(
  function Line({
    a,
    buy,
    wide,
    path,
    f,
  }: {
    a: Asset;
    buy: boolean;
    wide: boolean;
    path: readonly { t: number; v: number }[] | undefined;
    f: Figures | undefined;
  }): JSX.Element {
    const col = useCol(),
      open = useOpen(),
      id = `m:${a.id}`,
      on = col.pick === id,
      to = buy ? { k: 'swap' as const, id: a.id, way: 'buy' as const } : { k: 'coin' as const, id: a.id },
      one = (v: string | null | undefined): JSX.Element => <span className={`n c ${tone(v, 3)}`}>{v ? pct(v, 1) : '–'}</span>;
    return (
      <button
        type="button"
        className={`row m${on ? ' on' : ''}`}
        data-row="to"
        data-id={id}
        aria-current={on || undefined}
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true });
          open(id, to);
        }}
      >
        <Face of={a.symbol} share={a.group === 'stock'} />
        <span className="name">
          {a.name ?? a.symbol}
          {a.name && a.name !== a.symbol && a.name.length + a.symbol.length < (wide ? 24 : 15) ? <small>{a.symbol}</small> : null}
        </span>
        <span className="n s">
          <Spark path={path} up={(path?.at(-1)?.v ?? 0) >= 0} />
        </span>
        <span className="n b">
          <Price id={a.main} />
        </span>
        <span className="n c">
          <Moved id={a.main} />
        </span>
        {wide ? (
          <>
            {one(f?.week)}
            {one(f?.month)}
            {one(f?.quarter)}
            <span className="n a">{f?.usual ? `±${pct(f.usual, 1, false)}` : '–'}</span>
            <span className="n a">{f?.volume ? short(f.volume) : '–'}</span>
          </>
        ) : null}
      </button>
    );
  },
  (a, b) => a.a === b.a && a.buy === b.buy && a.wide === b.wide && a.path === b.path && a.f === b.f,
);

/** In a list, the short way to say how a trade ended. */
const brief = (t: string): string =>
  t
    .replace('closed at its target', 'hit its target')
    .replace('closed by its stop', 'hit its stop')
    .replace(/ at [\d.,]+$/, '')
    .replace(/ · \d+ h$/, '');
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
export function Activity(): JSX.Element {
  const plug = usePlug(),
    col = useCol(),
    [what, set] = useState<NonNullable<ActivityAsk['what']>>('all'),
    a = useKnown(plug.money?.activity({ what })),
    shown = (a?.lines ?? []).slice(0, Math.max(40, col.rows + 4));
  let last = '';
  return (
    <>
      <Head
        face={<Sign of="clock" />}
        name="Activity"
        sub={a ? 'What happened, newest first' : 'Reading…'}
        figure={a ? <span className={tone(a.sums.earned)}>{cash(a.sums.earned, true)}</span> : ''}
        more="made by trading"
      />
      <Tabs<NonNullable<ActivityAsk['what']>>
        of={[
          ['all', 'All'],
          ['trades', 'Trades'],
          ['money', 'Money'],
          ['funding', 'Funding'],
        ]}
        on={what}
        set={set}
      />
      <div className="body">
        {shown.map((l) => {
          const d = new Date(l.at).toDateString() === new Date().toDateString() ? 'Today' : day(l.at),
            head = d !== last;
          last = d;
          const b = l.market ? baseOf(plug, l.market) : null;
          const x = swapped(plug, l);
          return (
            <div key={l.id}>
              {head ? <Part name={d} /> : null}
              <Row
                id={`line:${l.id}`}
                to={{ k: 'line', id: l.id }}
                face={b ? <Face of={b} share={l.market!.includes(':')} /> : <Sign of={KIND[l.what] ?? 'line'} />}
                name={x ?? plain(brief(l.words))}
                b={x ? '' : <Made what={l.what} words={l.words} amount={brought(l)} coin={inCoin(l)} />}
                c={<span className="old">{hour(l.at)}</span>}
              />
            </div>
          );
        })}
        {a && !a.lines.length ? <p className="empty">Nothing has happened yet. What you do shows up here.</p> : null}
        {a?.gaps.map((g) => (
          <Words key={g} warn>
            {g}
          </Words>
        ))}
      </div>
    </>
  );
}
/** One order of before, from the exchange's record. */
const OrderFacts = ({ made }: { made: OrderMade }): JSX.Element => (
  <>
    <OrderRows market={made.record!.market} made={made} as={Fact} />
    <GuardedNow market={made.record!.market} since={made.record!.at} as={Fact} />
  </>
);
function OrderHead({ made }: { made: OrderMade }): JSX.Element {
  const r = made.record!,
    m = useMarket(r.market),
    b = baseOf(usePlug(), r.market);
  return (
    <Head
      face={<Face of={b} share={m?.group === 'stock'} />}
      name={idleTitle(r) ?? `${b} ${r.side === 'buy' ? 'bought' : 'sold'}`}
      sub={underOf(made, `${day(r.at)}, ${hour(r.at)}`)}
      figure={figureOf(made)}
    />
  );
}
export function LineIs({ id }: { id: string }): JSX.Element {
  const plug = usePlug(),
    l = useKnown(plug.money?.activity({ id }))?.lines[0] ?? null,
    e = useKnown(plug.events)?.find((x) => x.id === id),
    x = l ?? e,
    trades = useKnown(everyTrade(plug)) ?? [],
    t = trades.find((y) => l?.trade === y.id),
    // the trade this line is a part of, also when the line itself doesn't name it: over already, or still open
    during = x?.market
      ? (t ?? trades.find((y) => y.market === x.market && y.openedAt - 1000 <= x.at && x.at <= y.closedAt + 1000))
      : undefined,
    running = !!useKnown(plug.positions)?.some((p) => p.market === x?.market && p.openedAt && x.at >= p.openedAt - 1000),
    made = useRecordOf(id),
    m = useMarket(x?.market),
    b = x?.market ? baseOf(plug, x.market) : null;
  if (!x)
    return (
      <>
        <Head name="Activity" />
        <div className="empty">Reading…</div>
      </>
    );
  const swap = swapOf(plug, { ...x, more: l?.more ?? null }),
    paid = !!l && onlyPaid(l);
  return (
    <>
      <Head
        face={b ? <Face of={b} share={m?.group === 'stock'} /> : <Sign of={KIND[x.what] ?? 'line'} />}
        name={plain(x.words)}
        sub={made ? underOf(made, `${day(made.record!.at)}, ${hour(made.record!.at)}`) : `${day(x.at)}, ${hour(x.at)}`}
        figure={
          made ? (
            figureOf(made)
          ) : swap ? (
            // what came of it: the coin, or the dollars. What went stands under it.
            <>{swap.bought ? swap.coin : cash(swap.usd)}</>
          ) : brought(x) ? (
            <span className={tone(brought(x))}>{cash(brought(x), true)}</span>
          ) : (
            ''
          )
        }
      />
      <div className="body">
        {made ? (
          <OrderFacts made={made} />
        ) : (
          <>
            {swap ? (
              <>
                {swap.bought || !swap.sized ? null : <Fact name="Sold">{swap.coin}</Fact>}
                {swap.price ? <Fact name="Price">{priced(m, swap.price)}</Fact> : null}
                {swap.bought ? <Fact name="Worth">{cash(swap.usd)}</Fact> : null}
              </>
            ) : l?.more ? (
              <Words>
                {/^([\d.]+) at ([\d.]+)$/.exec(l.more)
                  ? l.more.replace(/^([\d.]+) at ([\d.]+)$/, (_, n: string, p: string) => `${many(n)} ${b ?? ''} at ${priced(m, p)}`)
                  : plain(l.more)}
              </Words>
            ) : null}
            {x.did && !swap ? (
              <>
                <Fact name="Size">
                  {many(x.did.size)} {b}
                </Fact>
                <Fact name="Price">{priced(m, x.did.price)}</Fact>
              </>
            ) : null}
            {l ? (
              <>
                {paid ? null : (
                  <Fact name={swap && !swap.bought ? 'Made by its price, after this fee' : 'Changed what you have by'}>
                    <Did of={l.effect} />
                  </Fact>
                )}
                {l.fee !== null && isZero(l.fee) ? null : (
                  <Fact name={paid ? 'Fee' : 'Fee inside it'}>{l.fee === null ? 'not known' : booked(l.fee)}</Fact>
                )}
              </>
            ) : null}
          </>
        )}
        {t ? (
          <>
            <Part name="The whole trade" />
            <Fact name={t.side === 'long' ? 'Long' : 'Short'}>
              {many(t.size)} {b}
            </Fact>
            <Fact name="In at">{priced(m, t.entry)}</Fact>
            <Fact name="Out at">{priced(m, t.exit)}</Fact>
            <Fact name="Held">{long(t.closedAt - t.openedAt)}</Fact>
            <Fact name="Brought, all costs inside">
              <b className={tone(t.result)}>{cash(t.result, true)}</b>
            </Fact>
            {t.said ? <Fact name="Its stop had promised">{cash(t.said.amount, true)}</Fact> : null}
          </>
        ) : null}
        <Part name="From here" />
        {plug.deal && x.market && (during || running) ? (
          <Row
            id="deal"
            to={{ k: 'deal', market: x.market, id: during?.id ?? null }}
            face={<Sign of="chart" />}
            name="This trade, from its first order on"
          />
        ) : null}
        {x.market ? (
          <Row
            id="coin"
            to={coinOf(plug, x.market)}
            face={<Face of={b!} share={m?.group === 'stock'} />}
            name={`Look at ${m?.name ?? b}`}
          />
        ) : (
          <Row id="worth" to={{ k: 'worth' }} face={<Sign of="wallet" />} name="Everything you have" />
        )}
        {l?.move ? <Row id="move" to={{ k: 'move', id: l.move }} face={<Sign of="between" />} name="Where this money is" /> : null}
      </div>
    </>
  );
}

export function Next(): JSX.Element {
  const plug = usePlug();
  useLive(plug.orders);
  useLive(plug.positions);
  useLive(plug.quotes);
  useKnown(plug.daily?.alerts);
  const all = soon(plug),
    timed = all.filter((x) => x.until),
    near = all.filter((x) => !x.until),
    leaving = useKnown(plug.leaving),
    funded = [...(known(plug.positions.read()) ?? [])]
      .filter((p) => p.carry)
      .sort((a, b) => Math.abs(Number(b.carry!.day)) - Math.abs(Number(a.carry!.day)));
  return (
    <>
      <Head face={<Sign of="clock" />} name="What comes next" sub="By itself, whether you look or not" />
      <div className="body">
        {leaving ? <Words>{leaving.words}</Words> : null}
        {timed.length ? (
          <>
            <Part name="At a time" b="brings" c="in" />
            {timed.map((x) =>
              x.id === 'funding' ? (
                <Fact key={x.id} name={x.name} b={<span className={tone(x.brings)}>{cash(x.brings, true)}</span>} c="" />
              ) : (
                <SoonRow key={x.id} x={x} />
              ),
            )}
          </>
        ) : null}
        {funded.map((p) => (
          <Row
            key={p.market}
            id={`fund:${p.market}`}
            to={coinOf(plug, p.market)}
            face={<Face of={baseOf(plug, p.market)} share={p.market.includes(':')} />}
            name={`${baseOf(plug, p.market)} ${p.side}`}
            more="a day"
            b={<span className={tone(p.carry!.day)}>{cash(p.carry!.day, true)}</span>}
            c=""
          />
        ))}
        {near.length ? (
          <>
            <Part name="At a price, the nearest first" a="at" b="from now" c="away" />
            {near.map((x) => (
              <SoonRow key={x.id} x={x} />
            ))}
          </>
        ) : (
          <p className="empty">
            {isOld(plug.positions) || isOld(plug.orders)
              ? 'Your trades and orders are being checked.'
              : 'No stop, target, order or alert waits for a price.'}
          </p>
        )}
      </div>
    </>
  );
}
export function AwayIs(): JSX.Element {
  const plug = usePlug(),
    away = useKnown(plug.daily?.away),
    events = useKnown(plug.events) ?? [];
  if (!away)
    return (
      <>
        <Head face={<Sign of="clock" />} name="Since you left" />
        <p className="empty">You were here all the time.</p>
      </>
    );
  return (
    <>
      <Head face={<Sign of="clock" />} name={`Since you left`} sub={`${day(away.since)}, ${hour(away.since)}`} />
      <div className="body">
        <Part name="Prices of what is yours" a="price" b="" c="change" />
        {away.moved.map((m) => (
          <SinceMoved
            key={m.asset.id}
            id={m.asset.id}
            main={m.asset.main}
            name={m.asset.name ?? m.asset.symbol}
            share={m.asset.group === 'stock'}
            from={m.from}
          />
        ))}
        <Part name="What happened" b="in dollars" c="at" />
        {events
          .filter((e) => e.at > away.since)
          .slice(0, 40)
          .map((e) => (
            <Row
              key={e.id}
              id={`line:${e.id}`}
              to={{ k: 'line', id: e.id }}
              face={e.market ? <Face of={baseOf(plug, e.market)} share={e.market.includes(':')} /> : <Sign of={KIND[e.what] ?? 'line'} />}
              name={e.words}
              b={<Made what={e.what} words={e.words} amount={brought(e)} />}
              c={<span className="old">{when(e.at)}</span>}
            />
          ))}
        {away.told.length ? (
          <>
            <Part name="What we told you" />
            {away.told.map((t) => (
              <Fact key={t.id} name={t.words || t.title} c={when(t.at)} />
            ))}
          </>
        ) : null}
      </div>
    </>
  );
}

export function OrderIs({ id }: { id: string }): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    o = (useKnown(plug.orders) ?? []).find((x) => x.id === id),
    m = useMarket(o?.market),
    [text, set] = useState<string | null>(null),
    b = o ? baseOf(plug, o.market) : '';
  const gone = useRecord(o ? null : id);
  if (gone)
    return (
      <>
        <OrderHead made={gone} />
        <div className="body">
          <OrderFacts made={gone} />
        </div>
      </>
    );
  if (!o)
    return (
      <>
        <Head face={<Sign of="clock" />} name="This order" />
        <Why what="Your orders" of={[plug.orders]} none="It isn’t there any more: filled or cancelled." />
      </>
    );
  const at = o.price ?? o.trigger ?? '',
    value = text ?? at,
    price = good(value),
    changed = !!price && price !== at,
    draft: Draft = { do: 'change order', orderId: o.id, ...(price ? { price } : {}) },
    mark = known(plug.quote(o.market).read())?.mark,
    by = (x: number): string =>
      mark && m ? String(Number((toPixel(mark) * (1 + x)).toFixed(m.priceStep(mark).split('.')[1]?.length ?? 0))) : '',
    go = (): void => {
      if (changed) open('go', { k: 'sure', draft }, true);
    };
  return (
    <>
      <Head
        face={<Face of={b} share={m?.group === 'stock'} />}
        name={`${o.side === 'buy' ? 'Buy' : 'Sell'} ${many(o.size)} ${b}`}
        sub={o.closesOnly ? 'It can only make your trade smaller' : 'Waits for its price'}
        figure={<Price live id={o.market} />}
        more={
          <>
            <Moved live id={o.market} /> in 24h
          </>
        }
      />
      <div className="body">
        <Field main label="At" value={value} set={set} unit="$" go={go} />
        <Chips
          near
          on={value}
          of={[-0.05, -0.02, -0.01, 0.01, 0.02, 0.05].map((x) => [`${x < 0 ? '−' : '+'}${Math.abs(x * 100)}%`, by(x)] as const)}
          set={set}
        />
        <ToReview
          go={go}
          off={!changed}
          page={{ k: 'sure', draft }}
          say={changed ? value : ''}
          words={changed ? 'Review the new price' : 'It stands here'}
        />
        <Fact name="The price has to go">{at ? <Far id={o.market} to={at} /> : '–'}</Fact>
        <Fact name="Filled">
          <span data-own>
            {many(o.filled)} of {many(o.size)}
          </span>
        </Fact>
        <Fact name="Placed">{o.undated ? 'Not known' : `${day(o.at)}, ${hour(o.at)}`}</Fact>
        <Part name="Do" />
        <Row
          id="cancel"
          to={{ k: 'sure', draft: { do: 'cancel', orders: [o.id], market: o.market } }}
          face={<Sign of="shut" />}
          name="Cancel it"
        />
        <Row id="coin" to={coinOf(plug, o.market)} face={<Face of={b} share={m?.group === 'stock'} />} name={`Look at ${m?.name ?? b}`} />
      </div>
    </>
  );
}

/** "about −$27": two signs in a row before a figure can't be read. */
const clean = (t: string): string => t.replace(/≈ ?/g, 'about ');
const SAY = [
  ['buy 0.01 btc coin', 'to own it'],
  ['long eth $300 stop 3%', 'a trade with its stop'],
  ['close half of btc', 'part of a trade'],
  ['btc stop 45000', 'where it ends'],
  ['tell me when btc hits 50000', 'an alert'],
  ['send 50 to mara', 'money to a person'],
  ['withdraw 500', 'to your wallet'],
] as const;
/** What became of something that needs no review. */
export function Told({ words, good, title }: { words: string; good: boolean; title?: string }): JSX.Element {
  return (
    <>
      {title ? (
        <Head face={<Sign of="line" />} name={title} />
      ) : (
        <Head face={<Sign of={good ? 'check' : 'warn'} />} name={good ? 'Done' : 'It didn’t happen'} sub={hour(Date.now())} />
      )}
      <div className="body">
        {good ? <p className="lead">{words}</p> : <Words warn>{words}</Words>}
        {title ? null : <Soonest most={12} />}
      </div>
    </>
  );
}
/** What the words at the top mean. The first line is chosen already, and its page stands beside. */
export function Find(): JSX.Element {
  const { finds } = useContext(HouseIs),
    live = finds.use(),
    was = useRef(live),
    s = live.text ? live : was.current,
    col = useCol();
  if (live.text) was.current = live;
  let i = -1;
  return (
    <>
      <Head face={<Sign of="find" />} name={s.text || 'Search'} sub={s.rows.length ? `${s.rows.length} found` : 'Nothing has that name'} />
      <div className="body">
        {s.groups.map((g, n) => (
          <div key={g.title + n}>
            <Part name={g.title} />
            {g.rows.map((r) => {
              const k = ++i,
                t = r.thing,
                base =
                  t.is === 'market' || t.is === 'position' || t.is === 'order' || t.is === 'trade' || t.is === 'danger'
                    ? (t as { market: Market | null }).market
                    : null;
              return (
                <button
                  key={r.id}
                  type="button"
                  className={`row${k === s.at ? ' on' : ''}`}
                  data-row="to"
                  data-id={r.id}
                  aria-current={k === s.at || undefined}
                  disabled={r.gone}
                  onClick={() => finds.pick(k)}
                >
                  {base ? (
                    <Face of={base.base} share={base.group === 'stock'} />
                  ) : (
                    <Sign of={t.is === 'line' ? 'chart' : t.is === 'place' ? 'go' : 'line'} />
                  )}
                  <span className="name">
                    {plain(clean(r.title))}
                    {t.is === 'danger' ? null : <small>{plain(clean(r.off ?? r.note))}</small>}
                  </span>
                  {t.is === 'market' ? (
                    <>
                      <span className="n b">
                        <Price id={t.market.id} />
                      </span>
                      <span className="n c">
                        <Moved id={t.market.id} />
                      </span>
                    </>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
        {col.next ? null : s.rows[s.at]?.off ? <Words warn>{plain(s.rows[s.at]!.off!)}</Words> : null}
        <Rest least={9}>
          {() => (
            <>
              <Part name="You can also say" />
              {SAY.map(([t, w]) => (
                <Row key={t} id={`say:${t}`} press={() => finds.say(t)} face={<Sign of="go" />} name={t} more={w} />
              ))}
            </>
          )}
        </Rest>
      </div>
    </>
  );
}
void usePart;
void Tabs;
