/** What led to a line. For a trade: the way of the price while it was open, every step with its cost, and what its stop had said. */
import { coverOf } from '../../base/cover.ts';
import { stopNoun } from '../../base/stop-words.ts';
import { useEffect, useState, type JSX, type ReactNode } from 'react';
import { isZero, neg, toPixel } from '../../base/dec.ts';
import type { Candle, Dec, Market, MarketId, Position, Side, Step, Trade } from '../../plug.ts';
import type { Line } from '../../plug/money.ts';
import { AGAIN, useAgain } from '../columns/again.ts';
import { NOT_PUBLISHED, booked, listed } from '../columns/cents-of.ts';
import { PENDING } from '../columns/pending.ts';
import { paidOn } from '../columns/happened.ts';
import { Why } from '../columns/state.tsx';
import { Did, summed, useMove } from '../columns/state-move.tsx';
import {
  Face,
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
  useSize,
  useSomeRead,
} from '../columns/kit.tsx';
import { cash, inCoin, many, priced, tone } from '../columns/figure.ts';
import { useRecordOf } from '../columns/made.ts';
import { GuardedNow, OrderRows } from '../columns/record.tsx';
import { baseOf, coinOf } from '../columns/trail.ts';
import { ENDED, keyDay } from './activity-look.ts';
import { freeSpot, type Spot } from './apart.ts';
import { WhatFor } from './what-for.tsx';

const STEPS: readonly (readonly [Step, number])[] = [
  ['5m', 3e5],
  ['15m', 9e5],
  ['1h', 36e5],
  ['4h', 144e5],
  ['1d', 864e5],
];
/** About as far as one answer reaches back. A finer step that surely ends before the beginning isn't even asked for. */
const REACH: Readonly<Partial<Record<Step, number>>> = { '5m': 1.8e8, '15m': 3.4e8, '1h': 2.1e9 };
/** The finest candles that reach back to the beginning. Null: they aren't read, or can't be. */
function usePath(market: MarketId, from: number, to: number): readonly Candle[] | null {
  const plug = usePlug(),
    most = (to - from) / 160,
    [i, coarser] = useState(() =>
      Math.max(
        0,
        STEPS.findIndex((s) => s[1] >= most && Date.now() - from < (REACH[s[0]] ?? Infinity)),
      ),
    ),
    [step, ms] = STEPS[i]!,
    all = useKnown(plug.candles(market, step)),
    short = !!all?.length && all[0]!.t > from - ms && i < STEPS.length - 1;
  useEffect(() => {
    if (short) coarser((n) => Math.min(STEPS.length - 1, n + 1));
  }, [short]);
  if (!all?.length || short) return null;
  const pad = Math.max((to - from) * 0.28, ms * 7);
  return all.filter((c) => c.t >= from - pad && c.t <= to + pad);
}
interface Course {
  market: MarketId;
  side: Side;
  entry: Dec;
  exit: Dec;
  from: number;
  to: number;
  stop: Dec | null;
  running?: boolean;
}
function Path({ c }: { c: Course }): JSX.Element {
  const m = useMarket(c.market),
    path = usePath(c.market, c.from, c.to),
    [box, { w, h }] = useSize<HTMLDivElement>(),
    E = Number(c.entry),
    O = Number(c.exit),
    S = c.stop ? Number(c.stop) : null;
  let art: ReactNode = null,
    tags: ReactNode = null;
  if (w) {
    // Without the prices between them, the way in and the way out still stand there: a dashed line says that the rest isn't known.
    const read = !!path && path.length > 1,
      pad = (c.to - c.from) * 0.28,
      all = read ? path : [],
      t0 = all[0]?.t ?? c.from - pad,
      t1 = Math.max(all.at(-1)?.t ?? c.to + pad, c.to),
      vs = [...all.flatMap((x) => [x.h, x.l]), E, O],
      lo0 = Math.min(...vs),
      hi0 = Math.max(...vs),
      near = S !== null && S > lo0 - (hi0 - lo0) * 0.6 && S < hi0 + (hi0 - lo0) * 0.6,
      lo = near ? Math.min(lo0, S!) : lo0,
      hi = near ? Math.max(hi0, S!) : hi0;
    const X = (t: number): number => ((t - t0) / (t1 - t0 || 1)) * w,
      Y = (v: number): number => 16 + (1 - (v - lo) / (hi - lo || 1)) * (h - 32),
      P = (list: readonly { t: number; c: number }[]): string =>
        list.map((x, i) => `${i ? 'L' : 'M'}${X(x.t).toFixed(1)} ${Y(x.c).toFixed(1)}`).join('');
    const mid = [{ t: c.from, c: E }, ...all.filter((x) => x.t > c.from && x.t < c.to), { t: c.to, c: O }],
      y = Y(E),
      won = (O - E) * (c.side === 'long' ? 1 : -1) >= 0,
      good = c.side === 'long' ? 'over' : 'under',
      id = `s${c.from}${c.market.replace(/\W/g, '')}`;
    art = (
      <svg width={w} height={h} aria-hidden>
        <defs>
          <clipPath id={`${id}over`}>
            <rect width={w} height={Math.max(0, y)} />
          </clipPath>
          <clipPath id={`${id}under`}>
            <rect y={y} width={w} height={Math.max(0, h - y)} />
          </clipPath>
        </defs>
        {read ? <path className="rest" d={P(all)} /> : null}
        {!read ? (
          <path className="guess" d={P(mid)} />
        ) : (
          (['over', 'under'] as const).map((k) => (
            <g key={k} clipPath={`url(#${id}${k})`} className={k === good ? 'up' : 'down'}>
              <path className="f" d={`${P(mid)}V${y}H${X(c.from)}Z`} />
              <path className="l" d={P(mid)} />
            </g>
          ))
        )}
        <path className="in" d={`M${X(c.from)} ${y}H${X(c.to)}`} />
        {near ? <path className="stop" d={`M${X(c.from)} ${Y(S!)}H${X(c.to)}`} /> : null}
        <circle cx={X(c.from)} cy={y} r="3" />
        <circle className={won ? 'up' : 'down'} cx={X(c.to)} cy={Y(O)} r="4" />
      </svg>
    );
    // Each name stands on the side where the price didn't go near it.
    const end = X(c.to),
      left = X(c.from),
      way = [...all.map((x) => ({ t: x.t, c: x.c })), { t: c.to, c: O }],
      over = (from: number, to: number, v: number): boolean => {
        const near = way.filter((x) => X(x.t) >= from && X(x.t) <= to);
        return near.length ? near.filter((x) => x.c > v).length > near.length / 2 : O > E;
      },
      inR = left > w - 120,
      outR = end > w - 110;
    let inTop = over(inR ? left - 90 : left, inR ? left : left + 90, E) ? y + 6 : y - 20,
      outTop = over(outR ? end - 90 : end, outR ? end : end + 90, O) ? Y(O) + 7 : Y(O) - 20;
    // A trade of a few minutes begins and ends at one spot: then the higher price stands above both, and the lower one under them.
    const [inFrom, outFrom] = [inR ? left - 110 : left, outR ? end - 110 : end + 8];
    if (Math.abs(inFrom - outFrom) < 110 && Math.abs(inTop - outTop) < 16) {
      const [above, under] = [Math.min(y, Y(O)) - 20, Math.max(y, Y(O)) + 7];
      [inTop, outTop] = O > E ? [under, above] : [above, under];
    }
    const inside = (top: number): number => Math.max(-2, Math.min(h - 14, top)),
      spot = (from: number, top: number): Spot => ({ from, to: from + 110, top: inside(top) }),
      // The stop's name turns at the right edge like the others. Where it would lie on one of them it stays away: the line under the drawing says the stop too.
      stopR = left > w - 110,
      [above, under] = near ? [Y(S!) - 15, Y(S!) + 3] : [0, 0],
      stop = near
        ? freeSpot(
            (S! > hi0 ? [above, under] : [under, above]).map((top) => spot(stopR ? left - 110 : Math.max(0, left), top)),
            [spot(inFrom, inTop), spot(outFrom, outTop)],
          )
        : null;
    tags = (
      <>
        <span style={{ ...(inR ? { right: w - left } : { left: Math.max(0, left) }), top: inside(inTop) }}>
          Entry price {priced(m, c.entry)}
        </span>
        <span
          className={won ? 'up' : 'down'}
          style={{ ...(outR ? { right: Math.max(0, w - end) } : { left: end + 8 }), top: inside(outTop) }}
        >
          {c.running ? 'Now' : 'Exit price'} {priced(m, c.exit)}
        </span>
        {stop ? (
          <span className="warn" style={{ ...(stopR ? { right: w - left } : { left: stop.from }), top: stop.top }}>
            Stop {priced(m, c.stop)}
          </span>
        ) : null}
      </>
    );
  }
  return (
    <div className="s-path" ref={box}>
      {art}
      {tags}
    </div>
  );
}
const stamp = (at: number, near: number): string => (keyDay(at) === keyDay(near) ? hour(at) : `${day(at)}, ${hour(at)}`);
const Fact = ({ n, v, more, t }: { n: ReactNode; v?: ReactNode; more?: ReactNode; t?: string }): JSX.Element => (
  <div className={`s-fact ${t ?? ''}`}>
    <span>
      {n}
      {more ? <small>{more}</small> : null}
    </span>
    <b>{v}</b>
  </div>
);
/** Every step of a trade in the order in which it happened, and their sum: the same figure as everywhere else. */
function Steps({
  id,
  market,
  from,
  to,
  m,
  sum,
  last,
  open,
}: {
  id?: string;
  market: MarketId;
  from: number;
  to: number;
  m: Market | null;
  sum: Dec;
  last: string;
  /** It goes on: the last figure is one more part of it, not the sum. */ open?: boolean;
}): JSX.Element {
  const plug = usePlug(),
    live = plug.deal?.(market, id ?? null),
    deal = useKnown(live),
    own = deal?.is === (open ? 'open' : 'closed') ? deal : null,
    // The all-activity read carries the funding between orders. A funding-only page ends after 100 payments.
    activity = useKnown(plug.money?.activity({ what: 'all', market, from, to: to + 1 })),
    complete = activity && !activity.more && !activity.gaps.length && !activity.coming,
    all = activity?.lines ?? [],
    paid = all.filter((l) => l.what === 'funding' && l.at > from && l.at <= to),
    funding = paid.filter((l) => !l.pending),
    waits = paid.length > funding.length,
    came = own ? own.funding : complete ? summed(funding) : null;
  // A reversal belongs to both trades. Only the trade itself knows how much of its size, result and fee belongs here.
  const rest = plug.deal
    ? (own?.steps ?? []).flatMap((o) => {
        if (o.what !== 'order' || !o.did) return [];
        const entry = o.did === 'opened' || o.did === 'added';
        return [
          {
            id: o.id,
            at: o.at,
            word: o.by === 'liquidation' ? 'Liquidated' : o.side === 'buy' ? 'Bought' : 'Sold',
            more: `${many(o.size, 8)} at ${priced(m, o.price)}`,
            effect: entry ? neg(o.fee) : o.brings,
            end: o.did === 'closed',
          },
        ];
      })
    : all
        .filter((l) => l.what !== 'funding' && l.at >= from && l.at <= to)
        .reverse()
        .map((l) => {
          const word = plain(l.words).replace(/^\S+ (?:(?:long|short) |(?=bought$|sold$))/, '');
          return {
            id: l.id,
            at: l.at,
            word: word.charAt(0).toUpperCase() + word.slice(1),
            more: sizeAt(m, l.more) ?? plain(l.more ?? ''),
            effect: l.effect,
            end: !open && l.at === to,
          };
        });
  /** Of a trade with many orders the first and the last stand here, and one line for all between them: the sum below is of every one. */
  const between = rest.length > 7 ? rest.slice(3, -3) : [],
    shown = between.length ? [...rest.slice(0, 3), ...rest.slice(-3)] : rest;
  const line = (l: (typeof shown)[number]): JSX.Element => (
    <Fact
      key={l.id}
      n={l.word}
      more={l.more}
      v={
        <>
          <Did of={l.effect} />
          <em>{stamp(l.at, to)}</em>
        </>
      }
    />
  );
  // The way out comes last, after what holding it cost.
  const ends = shown.filter((l) => l.end),
    before = shown.filter((l) => !l.end);
  return (
    <div className="s-steps">
      {live && !deal ? <Why what="The orders" of={[live]} /> : null}
      {before.slice(0, between.length ? 3 : undefined).map(line)}
      {between.length ? (
        <Fact
          n={`${between.length} more orders`}
          v={
            <>
              <Did of={summed(between)} />
              <em />
            </>
          }
        />
      ) : null}
      {between.length ? before.slice(3).map(line) : null}
      {paid.length || (own && (own.funding === null || !isZero(own.funding))) ? (
        <Fact
          n="Funding"
          more={waits && came !== null && !isZero(came) ? PENDING : complete && funding.length > 1 ? `${funding.length} times` : undefined}
          v={
            <>
              {waits && (came === null || isZero(came)) ? <span className="dim">{PENDING}</span> : <Did of={came} />}
              <em />
            </>
          }
        />
      ) : null}
      {ends.map(line)}
      <Fact
        {...(open ? {} : { t: 'sum' })}
        n={last}
        v={
          <>
            <span className={tone(sum)}>{cash(sum, true)}</span>
            <em />
          </>
        }
      />
    </div>
  );
}
/** The order that was pressed, as its receipt tells it. Its size, price and fee stand in the steps of the trade as well. */
function OfOrder({ line }: { line: string }): JSX.Element | null {
  const made = useRecordOf(line);
  return made ? (
    <div className="s-steps s-order">
      <OrderRows market={made.record!.market} made={made} as={Told} />
      <GuardedNow market={made.record!.market} since={made.record!.at} as={Told} />
    </div>
  ) : null;
}
const Told = ({ name, more, children }: { name: ReactNode; more?: ReactNode; children: ReactNode }): JSX.Element => (
  <Fact n={name} more={more} v={children} />
);
function OfTrade({ t, children }: { t: Trade; children: ReactNode }): JSX.Element {
  const m = useMarket(t.market),
    s = t.said,
    again = useAgain(t),
    parts: string[] = [];
  if (s) {
    if (!isZero(s.price))
      parts.push(
        `${cash(s.price, true)} because it ended ${t.ended === 'by hand' ? 'by hand' : t.ended === 'target' ? 'at take profit' : 'elsewhere'}`,
      );
    if (Math.abs(Number(s.slippage)) >= 0.01) parts.push(`${cash(s.slippage, true)} because the price slipped`);
    if (Math.abs(Number(s.funding)) >= 0.01) parts.push(`${cash(s.funding, true)} funding`);
    if (Math.abs(toPixel(s.fees)) >= 0.01) parts.push(`${cash(s.fees, true)} other fees`);
  }
  return (
    <>
      <Path c={{ market: t.market, side: t.side, entry: t.entry, exit: t.exit, from: t.openedAt, to: t.closedAt, stop: s?.stop ?? null }} />
      <Steps id={t.id} market={t.market} from={t.openedAt} to={t.closedAt} m={m} sum={t.result} last="The whole trade" />
      {s ? (
        <p className="s-said">
          Its {stopNoun(t.side)} at {priced(m, s.stop)} would have {toPixel(s.amount) < 0 ? 'cost' : 'kept'}{' '}
          <b>{cash(s.amount).replace('−', '')}</b>.{parts.length ? ` The difference: ${parts.join(', ')}.` : ''}
        </p>
      ) : s === null ? (
        <p className="s-said">It had no {stopNoun(t.side)}.</p>
      ) : null}
      {children}
      {again ? (
        <button type="button" className="s-again" onClick={again}>
          {AGAIN}
          <Sign of="go" />
        </button>
      ) : null}
      <Foot
        market={t.market}
        id={t.id}
        more={`Open for ${long(t.closedAt - t.openedAt)}, ${t.ended === 'unknown' ? '' : 'ended '}${t.ended === 'stop' ? `by its ${stopNoun(t.side)}` : t.ended === 'target' ? 'at take profit' : ENDED[t.ended]}`}
      />
    </>
  );
}
/** What stands under an open trade about its stop, where that isn't simply there. */
const andStop = (state: ReturnType<typeof coverOf>['is'], side: Side): string => {
  const guard = stopNoun(side);
  switch (state) {
    case 'part':
      return `, with a ${guard} for only a part of it`;
    case 'late':
      return `, with a ${guard} that comes after its liquidation`;
    case 'unsure':
      return `, with a ${guard} that may not hold`;
    case 'fired':
      return `, its ${guard} fired`;
    case 'none':
      return `, without a ${guard}`;
    default:
      return '';
  }
};
function OfOpen({ p, children }: { p: Position; children: ReactNode }): JSX.Element {
  const m = useMarket(p.market),
    [now] = useState(() => Date.now()),
    from = p.openedAt ?? now;
  return (
    <>
      <Path
        c={{ market: p.market, side: p.side, entry: p.entry, exit: p.mark, from, to: now, stop: p.stop?.trigger ?? null, running: true }}
      />
      <Steps market={p.market} from={from} to={now} m={m} sum={p.profit} last="The price since then" open />
      {children}
      <Foot market={p.market} id={null} more={`Open for ${long(now - from)}${andStop(coverOf(p).is, p.side)}`} />
    </>
  );
}
function Foot({
  market,
  more,
  id,
}: {
  market: MarketId;
  more: string;
  /** A trade by its own id. Null: the one that is open. */ id: string | null;
}): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    b = baseOf(plug, market);
  return (
    <footer>
      <span>{more}</span>
      {plug.deal ? (
        <button type="button" onClick={() => open('', { k: 'deal', market, id })}>
          <Sign of="chart" />
          The whole trade
        </button>
      ) : null}
      <button type="button" onClick={() => open('', coinOf(plug, market))}>
        <Face of={b} share={market.includes(':')} />
        Go to {b}
      </button>
    </footer>
  );
}

/** "504 DOGE at 0.049282" out of what the exchange wrote, "504 at 0.049281900000000001". Null: the words say something else, or nobody knows this market any more. */
function sizeAt(m: Market | null, said: string | null | undefined, coin = ''): string | null {
  const x = /^([\d.]+) at ([\d.]+)$/.exec(said ?? '');
  return x && m && `${many(x[1]!, coin ? 8 : 5)}${coin && ` ${coin}`} at ${priced(m, x[2]!)}`;
}
export function Story({ of, trade }: { of: readonly Line[]; trade: Trade | undefined }): JSX.Element {
  const plug = usePlug(),
    l = of[0]!,
    made = useRecordOf(l.id),
    m = useMarket(l.market),
    trades = useSomeRead(everyTrade(plug)),
    positions = useSomeRead(plug.positions),
    { move } = useMove(l.move);
  const inside = (): JSX.Element => {
    if (of.length > 1)
      return (
        <div className="s-steps">
          {paidOn(of).markets.map((market) => {
            const b = baseOf(plug, market),
              paid = of.filter((x) => x.market === market),
              p = positions.find((q) => q.market === market);
            return (
              <div key={market} className="s-fact">
                <span>
                  <Face of={b} share={market.includes(':')} />
                  {b}
                  {paid.length > 1 ? (
                    <small>{paid.length} times</small>
                  ) : p ? (
                    <small>
                      {p.side}, worth {cash(p.value)}
                    </small>
                  ) : null}
                </span>
                <b>
                  <Did of={summed(paid)} />
                </b>
              </div>
            );
          })}
          <p className="s-said">
            Long and short pay each other every hour, so that the price here stays close to the price everywhere else.
          </p>
        </div>
      );
    const t =
      trade ?? (l.market ? trades.find((x) => x.market === l.market && x.openedAt - 1000 <= l.at && l.at <= x.closedAt + 1000) : undefined);
    if (l.pending)
      return (
        <div className="s-steps">
          <p className="s-said">{NOT_PUBLISHED}</p>
        </div>
      );
    const order = <OfOrder line={l.id} />;
    if (t) return <OfTrade t={t}>{order}</OfTrade>;
    const p = l.market ? positions.find((x) => x.market === l.market && x.openedAt && l.at >= x.openedAt - 1000) : undefined;
    if (p) return <OfOpen p={p}>{order}</OfOpen>;
    return (
      <div className="s-steps">
        {move ? (
          <>
            <p className="s-said">{plain(move.now.words)}</p>
            {move.steps.map((s, i) => (
              <Fact
                key={i}
                t={s.state}
                n={plain(s.words)}
                v={
                  <>
                    <span />
                    <em>{s.state === 'now' ? 'now' : s.at ? stamp(s.at, l.at) : s.due}</em>
                  </>
                }
              />
            ))}
          </>
        ) : l.more && !made ? (
          <p className="s-said">{(l.market && sizeAt(m, l.more, baseOf(plug, l.market))) ?? plain(l.more)}</p>
        ) : null}
        <Fact n="On" v={`${day(l.at)}, ${hour(l.at)}`} />
        <WhatFor of={l} as={Told} />
        {/* A coin belongs to no trade: here its order tells itself, as its receipt did. */}
        {made ? (
          <OrderRows market={made.record!.market} made={made} bare as={Told} />
        ) : (
          <>
            {l.coin || l.amount ? <Fact n="Amount" v={inCoin(l) ?? listed(l.what, l.amount!)} /> : null}
            <Fact n="Fee" v={l.fee === null ? 'Not known' : !isZero(l.fee) ? booked(neg(l.fee), true) : 'Nothing'} />
          </>
        )}
        <Fact
          n={l.words.endsWith(' sold') ? 'What its price made you, after this fee' : 'What it changed in all you have'}
          v={l.effect === null ? 'Not known' : isZero(l.effect) ? 'Nothing' : listed(l.what, l.effect, true)}
        />
        {l.proof ? (
          <Fact
            n={l.proof.words}
            v={
              l.proof.link ? (
                <a href={l.proof.link} target="_blank" rel="noreferrer">
                  Look it up
                </a>
              ) : (
                `${l.proof.value.slice(0, 8)}…${l.proof.value.slice(-6)}`
              )
            }
          />
        ) : null}
      </div>
    );
  };
  return <div className="a-story">{inside()}</div>;
}
