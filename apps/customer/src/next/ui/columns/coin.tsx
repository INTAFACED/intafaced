/** One coin, share or metal: where its price stands between your own things, what of it is yours, and everything you can do with it. */
import { makes } from './cents.ts';
import { coverOf, isPart, shareCovered } from '../../base/cover.ts';
import { stillGoes } from '../../base/fired.ts';
import { add, cmp, neg } from '../../base/dec.ts';
import { dearestFirst } from '../../base/distance.ts';
import { memo, useContext, type JSX } from 'react';
import { atLiquidation } from '../../base/at-price.ts';
import { atExit } from '../../base/exits.ts';
import { short } from '../../base/format.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Dec, Draft, Live, MarketId, Owned, Position } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { inWallet, sendable } from './can.ts';
import { Prices, useSpan, type Mark, type Span } from './chart.tsx';
import {
  Away,
  Fact,
  Face,
  Head,
  HouseIs,
  Left,
  Moved,
  Part,
  Price,
  Row,
  Sign,
  Tabs,
  Words,
  cash,
  day,
  everyTrade,
  many,
  pct,
  priced,
  tone,
  useAsset,
  useCol,
  useKnown,
  useMarket,
  usePlug,
  when,
  rough,
} from './kit.tsx';
import { known, type Page } from './trail.ts';
import { useKept } from './kept.ts';
import { Why } from './state.tsx';

const SPANS = [
  ['1D', 'Day'],
  ['1W', 'Week'],
  ['1M', 'Month'],
  ['1Y', 'Year'],
] as const;
const GROUP: Record<Asset['group'], string> = {
  crypto: 'Coin',
  stock: 'Share',
  index: 'Index',
  metal: 'Metal',
  commodity: 'Raw material',
  currency: 'Currency',
};
export const spans = SPANS;
/** Everything of yours that has a price, for the chart. */
const NONE: Live<readonly Owned[]> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
/** What the line of its stop is called: "Stop, 6% of it" where that is all it closes. */
const stopWord = (p: Position): string => {
  const c = coverOf(p);
  return c.is === 'part' ? `Stop, ${shareCovered(c, p.size)} of it` : 'Stop';
};
export function useMarks(a: Asset | null): readonly Mark[] {
  const plug = usePlug();
  useLive(plug.orders);
  usePart(plug.positions, (p) => p.map((x) => x.market + x.entry + x.stop?.trigger + x.stop?.covers + x.target?.trigger).join());
  usePart(plug.owned ?? NONE, (all) => all.map((x) => x.market + x.stop?.trigger).join());
  const alerts = useKnown(plug.daily?.alerts);
  const owned = known(plug.owned?.read()),
    orders = known(plug.orders.read()),
    positions = known(plug.positions.read()),
    key =
      (orders ?? []).map((o) => o.id + o.price).join() +
      (positions ?? []).map((x) => x.market + x.entry + x.stop?.trigger + x.stop?.covers + x.target?.trigger).join() +
      (owned ?? []).map((x) => x.market + x.stop?.trigger).join() +
      a?.id +
      (alerts?.list.length ?? 0);
  return useKept([key], () => {
    if (!a) return [];
    const p = positions?.find((x) => a.markets.includes(x.market)),
      out: Mark[] = [];
    if (p) {
      out.push({ price: p.entry, word: 'Entry', kind: 'entry' });
      if (p.stop) out.push({ price: p.stop.trigger, word: stopWord(p), kind: 'stop', of: p.market });
      if (p.target) out.push({ price: p.target.trigger, word: 'Target', kind: 'target', of: p.market });
    }
    // Its target is a sale that waits, and that is drawn with the orders.
    const coin = owned?.find((x) => a.markets.includes(x.market));
    if (coin?.stop) out.push({ price: coin.stop.trigger, word: p ? `Stop, ${a.symbol} you own` : 'Stop', kind: 'stop', of: coin.market });
    for (const o of orders ?? [])
      if (a.markets.includes(o.market) && o.role !== 'stop' && o.role !== 'target' && o.price)
        out.push({ price: o.price, word: `${o.side === 'buy' ? 'Buy' : 'Sell'} ${many(o.size, 4)}`, kind: o.side });
    for (const x of alerts?.list ?? [])
      if (a.markets.includes(x.market) && x.state === 'watching' && !x.on) out.push({ price: x.price, word: 'Alert', kind: 'alert' });
    return out;
  });
}
/** How many lines a chart gets: about a third of a page, and on a tall screen all that the lines below don't need. */
export const tallOf = (rows: number, span: 1 | 2): number =>
  span === 2 ? Math.min(32, Math.max(10, Math.floor(rows * 0.32), rows - 38)) : Math.min(18, Math.max(8, Math.floor(rows * 0.25)));
export function Coin({ id }: { id: string }): JSX.Element {
  const a = useAsset(id),
    col = useCol(),
    m = useMarket(a?.main),
    marks = useMarks(a),
    [span, set] = useSpan('1W');
  const plug = usePlug(),
    some =
      !!known(usePart(plug.holdings, (h) => h.some((x) => x.asset === a?.symbol))) ||
      !!known(usePart(plug.positions, (p) => p.some((x) => !!a?.markets.includes(x.market))));
  if (!a)
    return (
      <>
        <Head name={id} />
        <div className="empty">Reading…</div>
      </>
    );
  // Who has nothing of it gets a larger chart and what they can do, not an empty half.
  const tall = some || col.span === 1 ? tallOf(col.rows, col.span) : Math.min(38, Math.max(10, col.rows - 24));
  const top = (
    <>
      <Tabs<Span> of={SPANS} on={span} set={set}>
        <Range a={a} />
      </Tabs>
      <Prices market={a.main} m={m} span={span} marks={marks} height={tall * 25} />
    </>
  );
  const yours = <Yours a={a} rows={col.rows - tall - 1} />,
    does = <Does a={a} />,
    moves = <Moves a={a} full={!some} />;
  return (
    <>
      <Head
        face={<Face of={a.symbol} share={a.group === 'stock'} />}
        name={a.name ?? a.symbol}
        sub={`${a.symbol} · ${GROUP[a.group]}`}
        figure={
          <span data-open>
            {m?.quote === 'USDC' ? '$' : ''}
            <Price live id={a.main} />
          </span>
        }
        more={
          <>
            <Moved live id={a.main} /> in 24h{a.own && a.own !== a.main ? ', price to trade it' : ''}
          </>
        }
      />
      {col.span === 2 ? (
        <>
          {top}
          {some ? (
            <div className="two">
              <div>{yours}</div>
              <div>
                {does}
                {moves}
              </div>
            </div>
          ) : (
            <div className="two">
              <div>
                {does}
                {yours}
                <About a={a} />
              </div>
              <div>
                <Moves a={a} full bare />
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="body">
          {top}
          {yours}
          {does}
          {moves}
        </div>
      )}
    </>
  );
}
const Range = memo(function Range({ a }: { a: Asset }): JSX.Element {
  const q = usePlug().quote(a.main),
    lo = known(usePart(q, (x) => x.low24h)),
    hi = known(usePart(q, (x) => x.high24h)),
    m = useMarket(a.main);
  return <>{lo && hi ? `${priced(m, lo)} to ${priced(m, hi)} in 24h` : ''}</>;
});
export function Yours({ a, rows }: { a: Asset; rows: number }): JSX.Element {
  const plug = usePlug(),
    // Somebody nobody knows yet has nothing here, and no line is needed to say so.
    stranger = useKnown(plug.who)?.as === 'visitor',
    mine = (useKnown(plug.holdings) ?? []).filter((h) => h.asset === a.symbol),
    p = (useKnown(plug.positions) ?? []).find((x) => a.markets.includes(x.market)),
    m = useMarket(p?.market ?? a.main),
    own = useMarket(a.main),
    coin = (useKnown(plug.owned) ?? []).find((x) => x.asset === a.symbol),
    coinIs = useMarket(coin?.market),
    end = p ? atLiquidation(plug.whatIf, p) : null;
  const orders = (useKnown(plug.orders) ?? []).filter((o) => a.markets.includes(o.market) && o.role !== 'stop' && o.role !== 'target'),
    alerts = (useKnown(plug.daily?.alerts)?.list ?? []).filter((x) => a.markets.includes(x.market) && x.state === 'watching');
  const trades = (useKnown(everyTrade(plug)) ?? []).filter((t) => a.markets.includes(t.market)),
    did = useKnown(plug.daily?.did?.(a.id)),
    sold = !!did && (!!did.sold || !!did.unread?.includes('coins'));
  const used =
    (mine.length ? 1 + mine.length * 2 : 0) +
    (coin ? 2 : 0) +
    (p ? 9 : 0) +
    (orders.length ? 1 + orders.length : 0) +
    (alerts.length ? 1 + alerts.length : 0) +
    (did ? 4 : 0) +
    (sold ? 1 : 0);
  return (
    <>
      {mine.length ? (
        <>
          <Part name="You own" a="amount" b="worth" c="24h" />
          {mine.map((h) => (
            <Row
              key={h.where}
              id={`own:${h.where}`}
              to={{ k: 'place', where: h.where }}
              name={h.where === 'wallet' ? 'In your wallet' : h.where === 'trading' ? 'In trading' : 'In spending'}
              a={<span data-own>{many(h.amount)}</span>}
              b={cash(h.value)}
              c={<span className={tone(h.change24h, 4)}>{pct(h.change24h)}</span>}
            />
          ))}
          {mine.map((h) =>
            h.bought ? (
              <Fact
                key={h.where}
                name={`Bought at ${priced(m, h.bought.price)}`}
                b={<span className={tone(h.bought.gain)}>{cash(h.bought.gain, true)}</span>}
                c=""
              />
            ) : h.day ? (
              <Fact key={h.where} name="Made you in 24h" b={<span className={tone(h.day)}>{cash(h.day, true)}</span>} c="" />
            ) : null,
          )}
          {coin
            ? (['stop', 'target'] as const).map((what) => {
                const e = coin[what],
                  brings = atExit(e) ?? e?.open ?? null,
                  word = what === 'stop' ? 'Stop' : 'Target';
                return (
                  <Row
                    key={what}
                    id={`own:${what}`}
                    to={{ k: 'exit', id: a.id, market: coin.market, what }}
                    warn={what === 'stop' && !e}
                    name={e ? word : what === 'stop' && coin.stopsRead === 'unknown' ? 'Stop not read' : `No ${what}`}
                    a={e ? priced(coinIs, e.trigger) : ''}
                    b={e ? <span className={tone(brings)}>{brings ? makes(brings) : ''}</span> : 'Set one'}
                    c={e ? <Away id={coin.market} to={e.trigger} /> : ''}
                  />
                );
              })
            : null}
          {coin?.failed ? (
            <Fact name={`Its stop at ${priced(coinIs, coin.failed.stop)} was reached and didn’t sell`} b="" c="">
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
                Your trade
                <span className={p.side === 'long' ? 'up' : 'down'} style={{ marginLeft: 6, fontWeight: 500 }}>
                  {p.side} {p.leverage}×
                </span>
              </>
            }
            a="at"
            b="from entry"
            c="from now"
          />
          <Fact
            name="So far"
            c={<span className={tone(p.share, 3)}>{pct(p.share, 1)}</span>}
            b={<span className={tone(p.profit)}>{cash(p.profit, true)}</span>}
          >
            {undefined}
          </Fact>
          <Fact name="Size and worth" b={cash(p.value)} c="">{`${many(p.size)} ${a.symbol}`}</Fact>
          <Line name="Entry" market={p.market} at={p.entry} />
          <Row
            id="do:stop"
            to={{ k: 'exit', id: a.id, market: p.market, what: 'stop' }}
            warn={coverOf(p).is !== 'whole'}
            name={
              isPart(p)
                ? 'Stop for a part'
                : p.stop
                  ? p.stop.ahead
                    ? 'Stop, from now'
                    : 'Stop'
                  : p.fired
                    ? 'Stop fired'
                    : p.guardsRead === 'known'
                      ? 'No stop'
                      : 'Stop not read'
            }
            a={p.stop ? priced(m, p.stop.trigger) : p.fired ? stillGoes({ side: p.side, fired: p.fired }, a.symbol, (x) => many(x, 8)) : ''}
            b={p.stop ? <span className={tone(atExit(p.stop))}>{cash(atExit(p.stop), true)}</span> : p.fired ? '' : 'Set one'}
            c={p.stop ? <Away id={p.market} to={p.stop.trigger} /> : ''}
          />
          <Row
            id="do:target"
            to={{ k: 'exit', id: a.id, market: p.market, what: 'target' }}
            name={p.target ? (p.target.ahead ? 'Target, from now' : 'Target') : p.guardsRead === 'known' ? 'No target' : 'Target not read'}
            a={p.target ? priced(m, p.target.trigger) : ''}
            b={p.target ? <span className={tone(atExit(p.target))}>{makes(atExit(p.target))}</span> : 'Set one'}
            c={p.target ? <Away id={p.market} to={p.target.trigger} /> : ''}
          />
          {p.liquidation ? (
            <Line
              name={end && !end.first && cmp(p.taken ?? '0', '0') !== 0 ? 'Liquidation, in all' : 'Liquidation'}
              market={p.market}
              at={p.liquidation}
              b={end?.first ? <>after its stop</> : <span className={tone(end?.makes)}>{makes(end?.makes)}</span>}
            />
          ) : (
            <Fact name="Liquidation">{p.noLiquidation ? 'No price reaches it' : 'Not known'}</Fact>
          )}
          {p.carry ? (
            <Fact
              name="Next funding"
              b={<span className={tone(p.carry.amount)}>{cash(p.carry.amount, true)}</span>}
              c={<Left to={p.carry.next} />}
            />
          ) : null}
          {p.paid ? (
            <Fact
              name="Fees and funding so far"
              b={<span className="down">{cash(neg(add(p.paid.fees, p.paid.funding)), true)}</span>}
              c=""
            />
          ) : null}
          {plug.deal ? (
            <Row id="deal" to={{ k: 'deal', market: p.market, id: null }} face={<Sign of="line" />} name="Everything that happened to it" />
          ) : null}
        </>
      ) : null}
      {orders.length ? (
        <>
          <Part name="Your orders" a="at" b="" c="away" />
          {dearestFirst(orders).map((o) => (
            <Row
              key={o.id}
              id={`order:${o.id}`}
              to={{ k: 'order', id: o.id }}
              name={`${o.side === 'buy' ? 'Buy' : 'Sell'} ${many(o.size)}`}
              more={Number(o.filled) ? `${many(o.filled)} done` : ''}
              a={priced(m, o.price ?? o.trigger)}
              b=""
              c={(o.price ?? o.trigger) ? <Away id={o.market} to={(o.price ?? o.trigger)!} /> : ''}
            />
          ))}
        </>
      ) : null}
      {alerts.length ? (
        <>
          <Part name="Tells you" a="at" b="" c="away" />
          {alerts.map((x) => (
            <Row
              key={x.id}
              id={`tell:${x.id}`}
              to={{ k: 'alert', id: a.id, market: x.market }}
              face={<Sign of="bell" />}
              name={
                x.on
                  ? x.on.what === 'move'
                    ? `At a ${pct(x.on.level, 0, false)} day`
                    : x.on.what === 'funding'
                      ? 'When holding gets dear'
                      : 'Near liquidation'
                  : x.note
                    ? `“${x.note}”`
                    : 'At this price'
              }
              {...(x.on ? {} : { a: priced(m ?? own, x.price) })}
              b=""
              c={x.on ? '' : <Away id={x.market} to={x.price} />}
            />
          ))}
        </>
      ) : null}
      {did && (did.trades || sold) ? <Part name="What it made you" b="in dollars" /> : null}
      {did && sold ? (
        <Fact
          name="What you sold, fees inside"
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
            <Fact
              key={t.id}
              name={
                <>
                  {t.side === 'long' ? 'Long' : 'Short'} {many(t.size, 4)}
                  <small>
                    {t.ended === 'by hand' || t.ended === 'unknown'
                      ? ''
                      : t.ended === 'stop'
                        ? 'stop'
                        : t.ended === 'target'
                          ? 'target'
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
      {!mine.length && !p && !orders.length && !stranger ? (
        <>
          <Part name="Yours" />
          <Why
            what="What you have of it"
            of={[plug.holdings, plug.positions, plug.orders]}
            none={`You have no ${a.name ?? a.symbol}.${a.own ? ` Buy some${a.future ? ', or trade its price' : ''}.` : a.future ? ' You can trade its price.' : ''}`}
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

/** Every line stands for something you can do. Walking over it shows beside it what it would do, before anything is pressed. */
function Does({ a }: { a: Asset }): JSX.Element {
  const plug = usePlug(),
    h = useContext(HouseIs),
    p = known(
      usePart(plug.positions, (all) => {
        const x = all.find((y) => a.markets.includes(y.market));
        return x ? `${x.market}|${x.side}` : null;
      }),
    ),
    here = known(usePart(plug.holdings, (all) => all.some((x) => x.asset === a.symbol && x.where === 'trading'))),
    wallet = known(usePart(plug.holdings, (all) => all.some((x) => x.asset === a.symbol && x.where === 'wallet')));
  const market = p?.split('|')[0],
    side = p?.split('|')[1],
    future = market ?? a.future,
    act = (id: string, face: string, name: string, page: Page, more = ''): JSX.Element => (
      <Row id={`do:${id}`} to={page} face={<Sign of={face} />} name={name} more={more} />
    );
  const sure = (draft: Draft): Page => ({ k: 'sure', draft }),
    can = (here && !!a.own) || (wallet && !!plug.money?.sale);
  useKnown(plug.money?.ways);
  return (
    <>
      <Part name="Do" />
      {a.own ? (
        <Row
          id="do:buy"
          to={{ k: 'swap', id: a.id, way: 'buy' }}
          face={<Sign of="in" />}
          name={`${here || wallet ? 'Buy more' : 'Buy'} ${a.symbol}`}
          more={a.own !== a.main ? 'to own it, at' : 'to own it'}
          b={
            a.own !== a.main ? (
              <>
                $<Price id={a.own} />
              </>
            ) : (
              ''
            )
          }
        />
      ) : null}
      {can ? act('sell', 'out', `Sell ${a.symbol}`, { k: 'swap', id: a.id, way: 'sell' }, 'for dollars') : null}
      {wallet && !can ? <Words>{inWallet(a.symbol)}</Words> : null}
      {wallet && sendable(plug).includes(a.symbol)
        ? act('send', 'person', `Send ${a.symbol}`, { k: 'people', asset: a.symbol }, 'to somebody')
        : null}
      {market ? (
        <>
          {act('half', 'line', 'Close half', sure({ do: 'close', market, share: '0.5', kind: 'market' }), `of the ${side}`)}
          {act('close', 'shut', 'Close all of it', sure({ do: 'close', market, share: '1', kind: 'market' }))}
          {act('flip', 'between', `Turn it ${side === 'long' ? 'short' : 'long'}`, sure({ do: 'flip', market }))}
        </>
      ) : null}
      {future ? (
        <>
          {act('long', 'chart', 'Long', { k: 'trade', id: a.id, market: future, side: 'long' }, 'earns when it rises')}
          {act('short', 'chart', 'Short', { k: 'trade', id: a.id, market: future, side: 'short' }, 'earns when it falls')}
        </>
      ) : null}
      {act('alert', 'bell', 'Tell me at a price', { k: 'alert', id: a.id, market: a.main })}
      <Row id="do:desk" press={() => h.desk(future ?? a.main)} face={<Sign of="chart" />} name="Open on the desk" />
    </>
  );
}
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
              name={r.times && Number(r.times) >= 1.5 ? `A usual day. The last 24h: ${Number(r.times).toFixed(1)}×` : 'A usual day'}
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
          {r?.volume ? <Fact name="Traded in a day" b={<span data-open>${short(r.volume)}</span>} c="" /> : null}
          {r?.carry ? (
            <Fact
              open
              name="A long of $1,000 costs a day"
              b={<span className={tone(`${-Number(r.carry)}`)}>{cash(String(-Number(r.carry)), true)}</span>}
              c=""
            />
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
