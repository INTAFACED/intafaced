/** One coin, share or metal: where its price stands between your own things, what of it is yours, and how it moves. */
import { ownedOf } from '../../base/owned-of.ts';
import { useCoinThere } from './beside.tsx';
import { trailShown } from '../../base/trail-same.ts';
import { useWalletHas } from '../from-wallet/form.ts';
import { waitsWell, walletSays } from '../from-wallet/words.ts';
import { makes } from './cents.ts';
import { PENDING } from './pending.ts';
import { NY_CLOSE, dayIn } from '../../base/day.ts';
import { alertStateLabel, alertStateShort, hasPlace, isOpen, followsName } from '../../base/alerts.ts';
import { coverOf, lateSays, several, shareCovered } from '../../base/cover.ts';
import { boughtGain } from '../../base/made.ts';
import { inCents, madeInCents } from '../../base/total.ts';
import { coinsWithStops, positionsWithExits } from '../../base/held.ts';
import { currentStop } from '../../base/held-now.ts';
import { stillGoes } from '../../base/fired.ts';
import { noStopStatus, stopCap, stopNoun } from '../../base/stop-words.ts';
import { add, cmp, neg } from '../../base/dec.ts';
import { dearestFirst, stopEntry } from '../../base/distance.ts';
import { waitingSize } from '../../base/waiting-size.ts';
import { type JSX } from 'react';
import { atLiquidation } from '../../base/at-price.ts';
import { atExit } from '../../base/exits.ts';
import { short } from '../../base/format.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Dec, Exit, Live, MarketId, Owned, Position } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Mark } from './chart.tsx';
import {
  Away,
  Face,
  Left,
  Moved,
  Price,
  Sign,
  day,
  everyTrade,
  useKnown,
  useMarket,
  usePlug,
  waitingOrder,
  when,
  useSomeRead,
} from './kit.tsx';
import { Fact, Part, Row, Words, useCol } from './pieces.tsx';
import { cash, many, pct, priced, tone, rough } from './figure.ts';
import { known, placePage } from './trail.ts';
import { useKept } from './kept.ts';
import { useNearest } from './nearest.ts';
import { useIdeasAt } from './ideas-at.ts';
import { SOME, Why } from './state.tsx';
import { notKnownOf, useCoinUnread } from './state-move.tsx';

const SPANS = [
  ['1D', 'Day'],
  ['1W', 'Week'],
  ['1M', 'Month'],
  ['1Y', 'Year'],
] as const;
export const spans = SPANS;
/** Before what a long makes of the funding: which way that money goes, so that no figure stands beside the opposite word. `carry` is what it pays. */
export const longOf = (carry: Dec): string => `A long of $1,000 ${cmp(carry, '0') < 0 ? 'gets' : 'pays'}`;
/** Everything of yours that has a price, for the chart. */
const NONE: Live<readonly Owned[]> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
/** What the line of its stop is called: "Stop, 6% of it" where that is all it closes. */
const stopWord = (p: Position, line = false): string => {
  const c = currentStop(p);
  if (c.is === 'unread' && p.stop && p.guardsRead === 'old') return `Last ${stopNoun(p.side)}, not checked`;
  if (several(p) && (c.is === 'part' || c.is === 'whole'))
    return c.is === 'whole' ? `First ${stopNoun(p.side)}` : `First ${stopNoun(p.side)}, ${shareCovered(c, p.size)} in all`;
  switch (c.is) {
    case 'late':
      return lateSays(p);
    case 'unsure':
      return `${stopCap(p.side)}, ${c.why === 'server' ? 'on our server' : 'may not hold'}`;
    case 'part':
      return line ? `${stopCap(p.side)}, ${shareCovered(c, p.size)} of it` : `${stopCap(p.side)} for a part`;
    case 'fired':
      return `${stopCap(p.side)} fired`;
    case 'unread':
      return `${stopCap(p.side)} not read`;
    case 'none':
      return noStopStatus(p.side);
    case 'whole':
      return stopCap(p.side) + (p.stop?.trail ? `, follows by ${trailShown(p.stop.trail)}` : '');
  }
};
/** What its result is counted from, as `atExit` chose it. Nothing where no result stands beside it. */
const countedFrom = (e: Exit | null | undefined): string => (e?.ahead ? ', from now' : atExit(e) ? ', from entry' : '');
function coinStop(coin: Owned): string {
  if (coin.stopsRead !== 'known') return coin.stop && coin.stopsRead === 'old' ? 'Last stop loss, not checked' : 'Stop loss not read';
  if (!coin.stop) return noStopStatus('coin');
  const c = coverOf({ size: coin.size, stop: coin.stop, guardsRead: coin.stopsRead });
  return c.is === 'part' ? `Stop loss, ${shareCovered(c, coin.size)} of it` : 'Stop loss';
}
export function useMarks(a: Asset | null): readonly Mark[] {
  const plug = usePlug();
  useLive(plug.orders);
  const marks = (x: Position) =>
    [
      x.market,
      x.entry,
      x.stop?.trigger,
      x.stop?.trail?.away,
      x.stop?.covers,
      x.stop?.bare,
      x.size,
      x.target?.trigger,
      x.targetFired?.left,
      x.guards?.flatMap((g) => (g.kind === 'target' ? [g.trigger] : [])).join('/'),
      x.guardsRead,
      several(x),
    ].join('|');
  const coinMark = (x: Owned) => [x.market, x.stop?.trigger, x.stop?.covers, x.stopsRead, x.size].join('|');
  usePart(plug.positions, (p) => p.map(marks).join());
  usePart(plug.owned ?? NONE, (all) => all.map(coinMark).join());
  const alerts = useKnown(plug.daily?.alerts);
  const owned = coinsWithStops(plug.owned?.read()),
    orders = known(plug.orders.read()),
    positions = positionsWithExits(plug.positions.read()),
    here = (market: string) => a?.markets.includes(market),
    waiting = (orders ?? [])
      .filter((o) => here(o.market))
      .map((o) => [o.id, o.price, o.trigger, o.kind, o.side, o.role, o.size, typeof o.filled, waitingSize(o)].join('|'))
      .join(),
    watching = (alerts?.list ?? [])
      .filter((x) => here(x.market))
      .map((x) => [x.id, x.price, x.state, x.on].join('|'))
      .join(),
    held = (positions ?? []).map(marks).join(),
    coins = (owned ?? []).map(coinMark).join();
  const wallet = useKnown(plug.fromWallet?.items)?.filter((x) => a?.symbol === x.coin && x.price && waitsWell(x)) ?? [],
    fromWallet = wallet.map((x) => [x.id, x.price, x.side].join('|')).join();
  return useKept([waiting, held, coins, a?.id, a?.symbol, a?.markets.join(), watching, fromWallet], () => {
    if (!a) return [];
    const p = positions?.find((x) => a.markets.includes(x.market)),
      out: Mark[] = [];
    if (p) {
      out.push({ price: p.entry, word: 'Entry', kind: 'entry' });
      if (p.stop) out.push({ price: p.stop.trigger, word: stopWord(p, true), kind: 'stop', of: p.market });
      if (p.target) out.push({ price: p.target.trigger, word: 'Take profit', kind: 'target', of: p.market });
      // Each of several stands at its own price.
      for (const g of p.guards ?? [])
        if (p.target && g.kind === 'target' && g.state === 'armed' && g.trigger !== p.target.trigger)
          out.push({ price: g.trigger, word: 'Take profit', kind: 'target', of: p.market });
    }
    // Its target is a sale that waits, and that is drawn with the orders.
    const coin = owned?.find((x) => a.markets.includes(x.market));
    if (coin?.stop)
      out.push({ price: coin.stop.trigger, word: coinStop(coin) + (p ? `, ${a.symbol} you own` : ''), kind: 'stop', of: coin.market });
    for (const o of orders ?? [])
      if (a.markets.includes(o.market) && o.role !== 'stop' && o.role !== 'target' && (o.trigger ?? o.price))
        out.push({ price: (o.trigger ?? o.price)!, word: waitingOrder(o), kind: o.side });
    for (const x of wallet) out.push({ price: x.price!, word: `${x.side === 'buy' ? 'Buy' : 'Sell'}, your wallet`, kind: x.side });
    for (const x of alerts?.list ?? [])
      if (a.markets.includes(x.market) && hasPlace(x) && !x.on)
        out.push({ price: x.price, word: isOpen(x) ? `Alert, ${alertStateShort(x)}` : 'Alert', kind: 'alert' });
    return out;
  });
}
/** What an idea of theirs does with this coin, without them. A press opens that idea. */
function CoinIdeas({ a }: { a: Asset }): JSX.Element | null {
  const { all, unread, open } = useIdeasAt(a.markets);
  if (!all.length && !unread) return null;
  return (
    <>
      <Part name={all.length > 1 ? 'Your ideas trade it' : all.length ? 'Your idea trades it' : 'Your ideas'} />
      {all.map((x) => (
        <Row
          key={x.id}
          id={`idea:${x.id}`}
          {...(open ? { press: () => open(x.id) } : {})}
          face={<Sign of="chart" />}
          name={
            <>
              {x.name}
              <small className="under">{x.says}</small>
            </>
          }
        />
      ))}
      {unread ? <Words>{unread}</Words> : null}
    </>
  );
}
const PLACE = {
  wallet: 'your wallet',
  trading: 'trading',
  spending: 'spending',
  savings: 'savings',
  protected: 'protected money',
  ideas: 'your ideas and copies',
  orders: 'your wallet for orders',
} as const;
export function Yours({ a, rows }: { a: Asset; rows: number }): JSX.Element {
  const plug = usePlug(),
    // Somebody nobody knows yet has nothing here, and no line is needed to say so.
    stranger = useKnown(plug.who)?.as === 'visitor',
    mine = ownedOf(useSomeRead(plug.holdings), a.symbol).all,
    there = useCoinThere(a.symbol),
    inOwn = walletSays(useWalletHas(a.symbol), a.symbol, !!a.own),
    p = positionsWithExits(useLive(plug.positions))?.find((x) => a.markets.includes(x.market)),
    owes = !!useKnown(p && plug.money?.activity({ what: 'funding', market: p.market }))?.lines.some((l) => l.pending),
    m = useMarket(p?.market ?? a.main),
    own = useMarket(a.main),
    coin = coinsWithStops(useLive(plug.owned ?? NONE))?.find((x) => x.asset === a.symbol),
    coinIs = useMarket(coin?.market),
    cover = p && currentStop(p),
    stop = cover?.is === 'unread' ? null : p?.stop,
    end = p ? atLiquidation(plug.whatIf, p) : null;
  const unread = useCoinUnread(a.symbol);
  const orders = (useKnown(plug.orders) ?? []).filter((o) => a.markets.includes(o.market) && o.role !== 'stop' && o.role !== 'target'),
    alerts = (useKnown(plug.daily?.alerts)?.list ?? []).filter((x) => a.markets.includes(x.market) && hasPlace(x));
  const waits = useNearest(
    p?.market ?? a.main,
    dearestFirst(orders).map((o) => ({ id: o.id, at: o.trigger ?? o.price, o })),
  );
  const trades = (useKnown(everyTrade(plug)) ?? []).filter((t) => a.markets.includes(t.market)),
    did = useKnown(plug.daily?.did?.(a.id)),
    sold = !!did && (!!did.sold || !!did.unread?.includes('coins'));
  const used =
    (mine.length || there.length ? 1 + mine.length * 2 + there.length : 0) +
    (coin ? 2 : 0) +
    (p ? 10 : 0) +
    (orders.length ? 1 + waits.shown.length + (waits.left ? 1 : 0) : 0) +
    (alerts.length ? 1 + alerts.length : 0) +
    (did ? 4 : 0) +
    (sold ? 1 : 0);
  return (
    <>
      {mine.length || there.length ? (
        <>
          <Part name={unread ? SOME : 'You own'} a="amount" b="worth" c="24h" />
          {mine.map((h) => (
            <Row
              key={`${h.where}${h.onItsWay ?? ''}`}
              id={`own:${h.where}${h.onItsWay ? ':on its way' : ''}`}
              to={placePage(h.where)}
              name={h.onItsWay ? 'On its way' : `In ${PLACE[h.where]}`}
              a={<span data-own>{many(h.amount)}</span>}
              b={cash(inCents(h))}
              c={<span className={tone(h.change24h, 4)}>{pct(h.change24h)}</span>}
            />
          ))}
          {there.map((x) => (
            <Row
              key={x.id}
              id={`own:${x.id}`}
              to={{ k: 'worth' }}
              name={x.name}
              a={<span data-own>{many(x.amount)}</span>}
              b={cash(x.cents)}
              c=""
            />
          ))}
          {mine.map((h) =>
            h.bought ? (
              <Fact
                key={h.where}
                name={`Bought at ${priced(m, h.bought.price)}`}
                b={<span className={tone(boughtGain(h))}>{cash(boughtGain(h), true)}</span>}
                c=""
              />
            ) : h.day ? (
              <Fact
                key={h.where}
                name={mine.length > 1 ? `Made you in 24h in ${PLACE[h.where]}` : 'Made you in 24h'}
                b={<span className={tone(h.day)}>{cash(h.day, true)}</span>}
                c=""
              />
            ) : null,
          )}
          {coin
            ? (['stop', 'target'] as const).map((what) => {
                const unread = what === 'stop' && coin.stopsRead !== 'known',
                  e = unread ? null : coin[what],
                  brings = atExit(e) ?? e?.open ?? null,
                  word = what === 'stop' ? 'Stop' : 'Take profit';
                return (
                  <Row
                    key={what}
                    id={`own:${what}`}
                    to={{ k: 'exit', id: a.id, market: coin.market, what }}
                    warn={what === 'stop' && !e}
                    name={what === 'stop' ? coinStop(coin) : e ? word : 'No take profit'}
                    a={
                      e
                        ? priced(coinIs, e.trigger)
                        : unread && coin.stopsRead === 'old' && coin.stop
                          ? priced(coinIs, coin.stop.trigger)
                          : ''
                    }
                    b={e ? <span className={tone(brings)}>{brings ? makes(brings) : ''}</span> : unread ? '' : 'Set one'}
                    c={e ? <Away id={coin.market} to={e.trigger} /> : ''}
                  />
                );
              })
            : null}
          {coin?.failed ? (
            <Fact name={`Its stop loss at ${priced(coinIs, coin.failed.stop)} was reached and didn’t sell`} b="" c="">
              {undefined}
            </Fact>
          ) : null}
        </>
      ) : null}
      {p ? (
        <>
          <Part
            name={
              <>
                Position
                <span className={p.side === 'long' ? 'up' : 'down'} style={{ marginLeft: 6, fontWeight: 500 }}>
                  {p.side} {p.leverage}×
                </span>
              </>
            }
          />
          <Fact
            name="Unrealized PnL"
            c={<span className={tone(p.share, 3)}>{pct(p.share, 1)}</span>}
            b={<span className={tone(madeInCents(p))}>{cash(madeInCents(p), true)}</span>}
          >
            {undefined}
          </Fact>
          <Fact name="Size · Value" b={cash(p.value)} c="">{`${many(p.size)} ${a.symbol}`}</Fact>
          {p.carry ? (
            <Fact
              name="Next funding"
              b={<span className={tone(p.carry.amount)}>{cash(p.carry.amount, true)}</span>}
              c={<Left to={p.carry.next} />}
            />
          ) : null}
          {p.paid ? (
            <Fact
              name="Fees · Funding"
              b={<span className="down">{cash(neg(add(p.paid.fees, p.paid.funding)), true)}</span>}
              c={owes ? <span className="dim">{PENDING}</span> : ''}
            />
          ) : null}
          <Part name="Price levels" a="price" b="PnL" c="distance" />
          <Line name="Entry" market={p.market} at={p.entry} />
          <Row
            id="do:stop"
            to={{ k: 'exit', id: a.id, market: p.market, what: 'stop' }}
            warn={cover?.is !== 'whole'}
            name={stopWord(p) + (stop && cover?.is !== 'late' ? countedFrom(stop) : '')}
            a={
              stop
                ? priced(m, stop.trigger)
                : p.guardsRead === 'old' && p.stop
                  ? priced(m, p.stop.trigger)
                  : p.fired
                    ? stillGoes({ side: p.side, fired: p.fired }, a.symbol, (x) => many(x, 8))
                    : ''
            }
            b={
              stop && cover?.is !== 'late' ? (
                <span className={tone(atExit(stop))}>{makes(atExit(stop))}</span>
              ) : cover?.is === 'none' ? (
                'Set one'
              ) : (
                ''
              )
            }
            c={stop ? <Away id={p.market} to={stop.trigger} /> : ''}
          />
          {p.targetFired && p.target ? (
            <Fact name="Take profit fired" b="" c="">
              {stillGoes({ side: p.side, fired: p.targetFired }, a.symbol, (x) => many(x, 8))}
            </Fact>
          ) : null}
          <Row
            id="do:target"
            to={{ k: 'exit', id: a.id, market: p.market, what: 'target' }}
            name={
              p.target
                ? `Take profit${countedFrom(p.target)}`
                : p.targetFired
                  ? 'Take profit fired'
                  : p.guardsRead === 'known'
                    ? 'No take profit'
                    : 'Take profit not read'
            }
            a={
              p.target
                ? priced(m, p.target.trigger)
                : p.targetFired
                  ? stillGoes({ side: p.side, fired: p.targetFired }, a.symbol, (x) => many(x, 8))
                  : ''
            }
            b={
              p.target ? (
                <span className={tone(atExit(p.target))}>{makes(atExit(p.target))}</span>
              ) : p.guardsRead === 'known' && !p.targetFired ? (
                'Set one'
              ) : (
                ''
              )
            }
            c={p.target ? <Away id={p.market} to={p.target.trigger} /> : ''}
          />
          {p.liquidation ? (
            <Line
              name={!end || end.first ? 'Liquidation' : cmp(p.taken ?? '0', '0') !== 0 ? 'Liquidation, in all' : 'Liquidation, from entry'}
              market={p.market}
              at={p.liquidation}
              b={end?.first ? <>after its {stopNoun(p.side)}</> : <span className={tone(end?.makes)}>{makes(end?.makes)}</span>}
            />
          ) : (
            <Fact name="Liquidation">{p.noLiquidation ? 'No price reaches it' : 'Not known'}</Fact>
          )}
          {plug.deal ? (
            <Row id="deal" to={{ k: 'deal', market: p.market, id: null }} face={<Sign of="line" />} name="Trade history" />
          ) : null}
        </>
      ) : null}
      {orders.length ? (
        <>
          <Part name="Your orders" a="at" b="" c="away" />
          {waits.shown.map(({ o }) => (
            <Row
              key={o.id}
              id={`order:${o.id}`}
              to={{ k: 'order', id: o.id }}
              name={`${o.side === 'buy' ? 'Buy' : 'Sell'} ${many(o.size)}`}
              more={
                stopEntry(o)
                  ? 'Stop entry'
                  : typeof o.filled !== 'string'
                    ? `${many(o.filled.remaining)} left · Fill unknown`
                    : cmp(o.filled, '0') > 0
                      ? `${many(o.filled)} done`
                      : ''
              }
              a={priced(m, o.trigger ?? o.price)}
              b=""
              c={(o.trigger ?? o.price) ? <Away id={o.market} to={(o.trigger ?? o.price)!} /> : ''}
            />
          ))}
          {waits.left ? <Row id="orders:all" press={waits.open} name={`${many(String(waits.left))} more, further away`} /> : null}
        </>
      ) : null}
      <CoinIdeas a={a} />
      {alerts.length ? (
        <>
          <Part name="Alerts" a="at" b="" c="away" />
          {alerts.map((x) => (
            <Row
              key={x.id}
              id={`tell:${x.id}`}
              to={{ k: 'alert', id: a.id, market: x.market }}
              face={<Sign of="bell" />}
              name={x.on ? followsName(x.on) : x.note ? `“${x.note}”` : 'At this price'}
              {...(isOpen(x) ? { more: alertStateLabel(x) } : {})}
              {...(x.on ? {} : { a: priced(m ?? own, x.price) })}
              b=""
              c={x.on ? '' : <Away id={x.market} to={x.price} />}
            />
          ))}
        </>
      ) : null}
      {did && (did.trades || sold) ? <Part name="Realized PnL" b="USD" /> : null}
      {did && sold ? (
        <Fact
          name="Spot PnL after fees"
          b={did.sold ? <span className={tone(did.sold)}>{cash(did.sold, true)}</span> : <span className="old">not known</span>}
          c=""
        />
      ) : null}
      {did && did.trades ? (
        <>
          <Fact name={`${did.trades} ended, ${did.won} won`} b={<span className={tone(did.closed)}>{cash(did.closed, true)}</span>} c="" />
          <Fact
            name="Best and worst"
            b={<span className={tone(did.best)}>{cash(did.best, true)}</span>}
            c={<span className={tone(did.worst)}>{did.worst ? rough(did.worst) : ''}</span>}
          />
        </>
      ) : null}
      {trades.length && rows - used > 3 ? (
        <>
          <Part name="Closed trades" b="brought" c="on" />
          {trades.slice(0, Math.max(0, rows - used - 1)).map((t) => (
            <Row
              key={t.id}
              id={`closed:${t.id}`}
              {...(plug.deal ? { to: { k: 'deal', market: t.market, id: t.id } as const } : {})}
              name={
                <>
                  {t.side === 'long' ? 'Long' : 'Short'} {many(t.size, 4)}
                  <small>
                    {t.ended === 'by hand' || t.ended === 'unknown'
                      ? ''
                      : t.ended === 'stop'
                        ? 'stop'
                        : t.ended === 'target'
                          ? 'take profit'
                          : 'liquidated'}
                  </small>
                </>
              }
              b={<span className={tone(t.result)}>{cash(t.result, true)}</span>}
              c={when(t.closedAt)}
            />
          ))}
        </>
      ) : null}
      {!mine.length && !there.length && !p && !orders.length && !stranger ? (
        <>
          <Part name="Yours" />
          <Why
            what="What you have of it"
            of={[plug.holdings, plug.positions, plug.orders]}
            none={
              unread
                ? notKnownOf(unread)
                : (inOwn ??
                  `You have no ${a.name ?? a.symbol}.${a.own ? ` Buy some${a.future ? ', or trade its price' : ''}.` : a.future ? ' You can trade its price.' : ''}`)
            }
          />
        </>
      ) : null}
    </>
  );
}
const Line = ({ name, market, at, b }: { name: string; market: MarketId; at: Dec; b?: JSX.Element }): JSX.Element => {
  const m = useMarket(market);
  return (
    <div className="row bare fact">
      <span className="name">{name}</span>
      <span className="n a">{priced(m, at)}</span>
      <span className="n b">{b ?? ''}</span>
      <span className="n c">
        <Away id={market} to={at} />
      </span>
    </div>
  );
};

const About = ({ a }: { a: Asset }): JSX.Element | null =>
  a.about ? (
    <>
      <Part name="What it is" />
      <Words>
        {a.about[0]} {a.about[1]}
      </Words>
    </>
  ) : null;
export function Moves({
  a,
  full,
  bare,
  said,
}: {
  a: Asset;
  full?: boolean;
  bare?: boolean;
  /** The page says its figures itself; only what moves like it is left. */ said?: boolean;
}): JSX.Element {
  const plug = usePlug(),
    { rows } = useCol(),
    tall = rows > 56 || !!full,
    m = useMarket(a.main),
    r = useKnown(plug.daily?.board)?.rows[a.id],
    facts = useKnown(plug.daily?.facts?.(a.id));
  const one = (name: string, v: Dec | null | undefined): JSX.Element | null =>
    v === null || v === undefined ? null : <Fact name={name} b="" c={<span className={tone(v, 4)}>{pct(v)}</span>} />;
  return (
    <>
      {said ? null : (
        <>
          <Part name="How it moves" />
          {one('Past week', r?.week)}
          {one('Past month', r?.month)}
          {one('Past 90 days', r?.quarter)}
          {r?.usual ? (
            <Fact
              name={
                r.times && Number(r.times) >= 1.5
                  ? `A usual day. ${dayIn(r).closed === null ? 'The last 24h' : NY_CLOSE.replace('s', 'S')}: ${Number(r.times).toFixed(1)}×`
                  : 'A usual day'
              }
              b=""
              c={`±${pct(r.usual, 1, false)}`}
            />
          ) : null}
          {r?.top ? (
            <Fact
              name={`Highest ever, ${day(r.top.at)} ${new Date(r.top.at).getFullYear()}`}
              b={priced(m, r.top.price)}
              c={<span className="down">{pct(r.top.below, 0)}</span>}
            />
          ) : null}
          {r?.volume ? <Fact name="24h volume" b={<span data-open>${short(r.volume)}</span>} c="" /> : null}
          {r?.carry ? (
            <Fact open name={`${longOf(r.carry)} a day`} b={<span className={tone(neg(r.carry))}>{cash(neg(r.carry), true)}</span>} c="" />
          ) : null}
        </>
      )}
      {facts?.alike.length ? (
        <>
          <Part name="Moves like it" b="price" c="24h" />
          {facts.alike.slice(0, tall ? Math.max(12, Math.min(20, rows - (bare ? 48 : 60))) : 6).map((x) => (
            <Row
              key={x.asset.id}
              id={`like:${x.asset.id}`}
              to={{ k: 'coin', id: x.asset.id }}
              face={<Face of={x.asset.symbol} share={x.asset.group === 'stock'} />}
              name={x.asset.name ?? x.asset.symbol}
              b={<Price id={x.asset.main} />}
              c={<Moved id={x.asset.main} />}
            />
          ))}
        </>
      ) : null}
      {bare ? null : <About a={a} />}
    </>
  );
}
