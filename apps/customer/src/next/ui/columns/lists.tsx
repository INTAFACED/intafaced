import { NOT_YET, someRead } from '../../base/known.ts';
import { useAge } from '../../base/prices.ts';
import { useClosedList } from '../columns/closed-list.ts';
import type { Selection } from '../../base/period.ts';
/** The lists: what happened, what comes next, and one order. */
import { Rest } from './rest.tsx';
import { byForce } from '../../base/activity-amounts.ts';
import { isZero, mul, toStep } from '../../base/dec.ts';
import { stopEntry } from '../../base/distance.ts';
import { stopNoun } from '../../base/stop-words.ts';
import { Why } from './state.tsx';
import { Did } from './state-move.tsx';
import { useState, type JSX } from 'react';
import type { Draft } from '../../plug.ts';
import type { ActivityAsk } from '../../plug/money.ts';
import { AGAIN, useAgain } from './again.ts';
import { aheadOf, aloneBut, staysWords, useAlone } from './alone.ts';
import { stopToSet } from './one-line.ts';
import { NOT_PUBLISHED, booked, listed } from './cents-of.ts';
import { PENDING } from './pending.ts';
import {
  Away as Far,
  Face,
  MovedIn,
  Price,
  Sign,
  day,
  everyTrade,
  hour,
  long,
  plain,
  useKnown,
  useMarket,
  useOpen,
  usePlug,
  when,
  useSomeRead,
} from './kit.tsx';
import { Chips, Fact, Field, Head, Part, Row, Tabs, Words, good, useCol } from './pieces.tsx';
import { cash, inCoin, many, priced, tone } from './figure.ts';
import { WhatFor } from '../glass/what-for.tsx';
import { ToReview } from './act.tsx';
import { Soonest } from './below.tsx';
import { swapOf, swapped, byTime, useSoon, waitingFor } from './home.tsx';
import { Made, SinceMoved, SoonRow } from './home-rows.tsx';
import { baseOf, coinOf, known } from './trail.ts';
import { briefTrade, brought, onlyPaid } from './trade-line.ts';
import { useRecord, useRecordOf, type Made as OrderMade } from './made.ts';
import { GuardedNow, OrderRows, figureOf, idleTitle, underOf } from './record.tsx';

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
    live = plug.money?.activity({ what }),
    a = useKnown(live),
    shown = (a?.lines ?? []).slice(0, Math.max(40, col.rows + 4));
  let last = '';
  return (
    <>
      <Head
        face={<Sign of="clock" />}
        name="Activity"
        sub={a ? 'What happened, newest first' : 'Reading…'}
        figure={
          a?.sums?.missingFees ? 'Not known' : a?.sums ? <span className={tone(a.sums.earned)}>{cash(a.sums.earned, true)}</span> : ''
        }
        more={a?.sums?.missingFees ? 'Missing network fees' : a?.sums ? 'made by trading' : ''}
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
                name={x ?? plain(briefTrade(l.words)) + byForce(l)}
                b={
                  x ? (
                    ''
                  ) : l.pending ? (
                    <span className="dim">{PENDING}</span>
                  ) : (
                    <Made what={l.what} words={l.words} amount={brought(l)} coin={inCoin(l)} savings={l.savings} />
                  )
                }
                c={<span className="old">{hour(l.at)}</span>}
              />
            </div>
          );
        })}
        {a && !a.lines.length && !a.coming?.length && !a.unconnected ? (
          <p className="empty">Nothing has happened yet. What you do shows up here.</p>
        ) : null}
      </div>
      {live ? <Rest of={live} /> : null}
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
    trades = useSomeRead(everyTrade(plug)),
    t = trades.find((y) => l?.trade === y.id),
    // the trade this line is a part of, also when the line itself doesn't name it: over already, or still open
    during = x?.market
      ? (t ?? trades.find((y) => y.market === x.market && y.openedAt - 1000 <= x.at && x.at <= y.closedAt + 1000))
      : undefined,
    again = useAgain(during),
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
  const swap = swapOf(plug, x),
    paid = !!l && onlyPaid(l);
  return (
    <>
      <Head
        face={b ? <Face of={b} share={m?.group === 'stock'} /> : <Sign of={KIND[x.what] ?? 'line'} />}
        name={plain(x.words) + byForce(l)}
        sub={made ? underOf(made, `${day(made.record!.at)}, ${hour(made.record!.at)}`) : `${day(x.at)}, ${hour(x.at)}`}
        figure={
          made ? (
            figureOf(made)
          ) : swap ? (
            // what came of it, after the fee: the coin, or the dollars. What went stands under it.
            <>{swap.came}</>
          ) : brought(x) ? (
            <span className={tone(brought(x))}>{listed(x.what, brought(x)!, true)}</span>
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
            {l?.pending ? (
              <Words>{NOT_PUBLISHED}</Words>
            ) : l ? (
              <>
                {paid ? null : (
                  <Fact name={swap && !swap.bought ? 'Made by its price, after this fee' : 'Changed what you have by'}>
                    <Did of={l.effect} what={l.what} />
                  </Fact>
                )}
                {l.fee !== null && isZero(l.fee) ? null : (
                  <Fact name={paid ? 'Fee' : 'Fee inside it'}>{l.fee === null ? 'not known' : booked(l.fee)}</Fact>
                )}
                <WhatFor of={l} as={Fact} />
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
            <Fact name="Entry price">{priced(m, t.entry)}</Fact>
            <Fact name="Exit price">{priced(m, t.exit)}</Fact>
            <Fact name="Time held">{long(t.closedAt - t.openedAt)}</Fact>
            <Fact name="PnL after fees and funding">
              <b className={tone(t.result)}>{cash(t.result, true)}</b>
            </Fact>
            {t.said ? <Fact name={`Planned PnL at ${stopNoun(t.side)}`}>{cash(t.said.amount, true)}</Fact> : null}
          </>
        ) : null}
        <Part name="Actions" />
        {again ? <Row id="again" press={again} face={<Sign of="clock" />} name={AGAIN} /> : null}
        {plug.deal && x.market && (during || running) ? (
          <Row
            id="deal"
            to={{ k: 'deal', market: x.market, id: during?.id ?? null }}
            face={<Sign of="chart" />}
            name="View trade history"
          />
        ) : null}
        {x.market ? (
          <Row
            id="coin"
            to={coinOf(plug, x.market)}
            face={<Face of={b!} share={m?.group === 'stock'} />}
            name={`Open market · ${m?.name ?? b}`}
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
  const all = useSoon(),
    timed = all.filter(byTime),
    near = all.filter((x) => !byTime(x)),
    leaving = useKnown(plug.leaving),
    /** The same verdict as on Home, so that whoever looks at what comes next can repair it there. */
    walk = useAlone(plug, (known(plug.positions.read()) ?? []).length > 0),
    press = stopToSet(plug, walk),
    funded = [...someRead(plug.positions.read())]
      .filter((p) => p.carry)
      .sort((a, b) => Math.abs(Number(b.carry!.day)) - Math.abs(Number(a.carry!.day)));
  return (
    <>
      <Head face={<Sign of="clock" />} name="Upcoming" sub="Scheduled activity and price triggers" />
      <div className="body">
        {leaving ? <Words>{(staysWords(leaving, walk) + aloneBut(walk) + aheadOf(walk)).trim()}</Words> : null}
        {press ? <Row id="stop" to={press.page} face={<Sign of="shield" />} name={press.act} /> : null}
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
            <Part name="Nearest price triggers" a="price" b="change" c="gap / time" />
            {near.map((x) => (
              <SoonRow key={x.id} x={x} />
            ))}
          </>
        ) : (
          <Why {...waitingFor(plug)} className="empty" />
        )}
      </div>
    </>
  );
}
export function AwayIs(): JSX.Element {
  const plug = usePlug(),
    away = useKnown(plug.daily?.away),
    events = useSomeRead(plug.events);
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
    o = useSomeRead(plug.orders).find((x) => x.id === id),
    m = useMarket(o?.market),
    [text, set] = useState<string | null>(null),
    b = o ? baseOf(plug, o.market) : '';
  const gone = useRecord(o ? null : id);
  const age = useAge(o ? plug.quote(o.market) : NOT_YET);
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
  const at = o.trigger ?? o.price ?? '',
    value = text ?? at,
    price = good(value),
    changed = !!price && price !== at,
    draft: Draft = { do: 'change order', orderId: o.id, ...(price ? { price } : {}) },
    mark = known(plug.quote(o.market).read())?.mark,
    by = (x: number): string => (mark && m ? toStep(mul(mark, String(1 + x), 'half-up'), m.priceStep(mark), 'half-up') : ''),
    go = (): void => {
      if (changed) open('go', { k: 'sure', draft }, true);
    };
  return (
    <>
      <Head
        face={<Face of={b} share={m?.group === 'stock'} />}
        name={`${o.side === 'buy' ? 'Buy' : 'Sell'} ${many(o.size)} ${b}`}
        sub={
          o.closesOnly
            ? 'Reduce only'
            : stopEntry(o)
              ? `Stop entry, triggers once the mark price ${o.side === 'buy' ? 'rises' : 'falls'} there`
              : 'Waits for its price'
        }
        figure={<Price live id={o.market} />}
        more={
          age ? (
            <span className={age.quiet ? 'c-aged' : 'c-aged warn'} role="status">
              {age.say}
            </span>
          ) : (
            <MovedIn live id={o.market} />
          )
        }
      />
      <div className="body">
        <Field main label={stopEntry(o) ? 'Trigger price' : 'At'} value={value} set={set} unit="$" go={go} near={mark} />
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
            {typeof o.filled === 'string' ? `${many(o.filled)} of ${many(o.size)}` : `Not known · ${many(o.filled.remaining)} left`}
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
        <Row
          id="coin"
          to={coinOf(plug, o.market)}
          face={<Face of={b} share={m?.group === 'stock'} />}
          name={`Open market · ${m?.name ?? b}`}
        />
      </div>
    </>
  );
}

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
        {good ? <p className="lead">{plain(words)}</p> : <Words warn>{plain(words)}</Words>}
        {title ? null : <Soonest most={12} />}
      </div>
    </>
  );
}

export function ClosedList({ selection }: { selection: Selection }): JSX.Element {
  const list = useClosedList(selection),
    sum = (v: string | undefined) => (v === undefined ? 'Unknown' : <span className={tone(v)}>{booked(v, true)}</span>);
  return (
    <>
      <Head
        name="Closed trades"
        sub={list.subtitle}
        figure={list.total != null ? sum(list.total) : null}
        more={list.total != null ? 'Net PnL' : ''}
      />
      <div className="body">
        {list.why || list.gap ? <p className="words">{list.why || list.gap}</p> : null}
        {list.facts?.map((x) => (
          <Row key={x.name} id={x.name} name={x.name} more={x.more} b={sum(x.amount)} />
        ))}
        {list.count ? <Part name={list.count} b="Net PnL" /> : null}
        {list.rows?.map((t) => (
          <Row key={t.id} id={t.id} name={t.name} more={t.more} to={t.to ?? null} b={sum(t.amount)} />
        ))}
        {list.older ? <Row id="older" name="Show older" press={list.older} /> : null}
      </div>
    </>
  );
}
