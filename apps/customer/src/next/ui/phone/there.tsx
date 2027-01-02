/**
 * A price somebody points at on the chart of a coin, and what it means for them: everything they have and their trade as they would be there, and
 * what they can do at it. Who has no trade there touched the place where they'd be wrong: that sizes one. Every sum is the engine's, asked the way the desk asks.
 */
import { useEffect, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import { atThat } from '../../base/at-price.ts';
import { abs, add, cmp, div, mul, sub, toStep } from '../../base/dec.ts';
import { coinIn, entry, guarding, ifMoved, resting, withWaits } from '../../base/if-moved.ts';
import { FIRST_LEVER, FIRST_RISK, riskOf } from '../../base/risk.ts';
import { metNoun } from '../../base/stop-words.ts';
import { countedIn, hasApart, hereOf } from '../../base/total.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Dec, Draft, Live, MarketId, Order, Owned, Position, Side } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { plain, useKnown, useMarket, usePlug } from '../columns/kit.tsx';
import { cash, many, pct, priced, tone } from '../columns/figure.ts';
import { useUnread } from '../columns/state.tsx';
import { known } from '../columns/trail.ts';
import { atPoint, endWords, growing, onTheWay } from '../desk/chart/point.ts';
import { makes } from './cents.ts';
import { useOften } from './often.ts';
import { useOpens, type Any } from './opens.ts';
import { tick } from './touch.ts';

const NONE: Live<readonly Owned[]> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
/** The price that is pointed at. It lies beside the page, so that a finger on the chart draws only what stands on it. */
export interface Spot {
  read(): Dec | null;
  set(to: Dec | null): void;
  watch(f: () => void): () => void;
}
export function makeSpot(): Spot {
  const all = new Set<() => void>();
  let at: Dec | null = null;
  return {
    read: () => at,
    set: (to) => {
      if (to === at) return;
      at = to;
      for (const f of all) f();
    },
    watch: (f) => {
      all.add(f);
      return () => {
        all.delete(f);
      };
    },
  };
}
export const useSpot = (of: Spot): Dec | null => useSyncExternalStore(of.watch, of.read);

interface Where {
  a: Asset;
  /** Where their trade lies, or else where one would. Null: it can only be owned. */ market: MarketId | null;
}
/** Everything the card, the loupe and the bar say about one price. */
function useThere({ a, market }: Where, price: Dec) {
  const plug = usePlug(),
    id = market ?? a.main,
    m = useMarket(id),
    quote = useLive(plug.quote(id)),
    mark = known(quote)?.mark ?? null,
    account = useKnown(plug.account),
    unread = useUnread().length > 0,
    positions = useLive(plug.positions),
    trades = known(positions),
    current = positions.is === 'known' && quote.is === 'known',
    held = countedIn(useKnown(plug.holdings) ?? []).filter((x) => x.asset === a.symbol && x.value !== null),
    guards = guarding(useKnown(plug.owned ?? NONE)),
    listed = useKnown(plug.markets),
    orders: readonly Order[] = useKnown(plug.orders) ?? [],
    row: Position | null = trades?.find((x) => x.market === market) ?? null;
  const move = mark ? sub(div(price, mark, 'half-up'), '1') : null;
  // What waits on the coin itself fills on the way as well. A buy of a coin that isn't theirs yet counts only where it does.
  const coins = withWaits(
    held,
    resting(orders),
    guards,
    (each) => {
      const asset = coinIn(listed?.find((x) => x.id === each));
      return asset === a.symbol ? asset : null;
    },
    () => mark,
  ).filter(
    (x) =>
      cmp(x.amount ?? '0', '0') > 0 || (mark && cmp(price, mark) < 0 && x.waits?.some((w) => w.what === 'buy' && cmp(w.price, price) >= 0)),
  );
  // An order that waits where they have no trade opens one, once the price is that far.
  const waits =
    market && trades && !row && orders.some((x) => x.market === market && entry(x)) && listed?.find((x) => x.id === market)?.kind !== 'spot'
      ? [{ market, mark }]
      : [];
  // The trade is asked for at exactly this price, so that a finger on the line of a stop means that stop.
  const asked =
    move && (row || coins.length || waits.length)
      ? ifMoved(
          (prices) => plug.whatIf(market && (row || waits.length) ? { ...prices, [market]: price } : prices),
          row ? [row] : [],
          coins,
          move,
          waits,
          price,
        )
      : null;
  const opens = asked?.opened[0] ?? null,
    there = row || coins.length || opens ? asked : null;
  const mine = row ? (there?.ends.find((x) => x.market === row.market) ?? null) : null,
    way = mark && row ? onTheWay(orders, row.market, mark, price) : [],
    // Never `totalOf`: without the other places that is trading alone. And with a place unread `everything` can be a part as well (#19365).
    all = unread ? null : hereOf(account);
  const side: Side = mark && cmp(price, mark) > 0 ? 'short' : 'long',
    risk = riskOf(account, FIRST_RISK),
    stop = m ? toStep(price, m.priceStep(price), 'half-up') : price;
  const draft: Draft | null =
    current && !row && market && m && mark && risk && cmp(stop, mark) !== 0
      ? {
          do: 'open',
          market,
          side,
          kind: 'market',
          size: { in: 'risk', amount: risk },
          leverage: String(Math.min(m.maxLeverage || 1, FIRST_LEVER)),
          stop,
          target: 'none',
        }
      : null;
  return {
    m,
    mark,
    move,
    row,
    coins,
    there,
    mine,
    opens,
    way,
    /** Everything they have there. Null: a part of it isn't known. */ worth: all && there?.change != null ? add(all, there.change) : null,
    /** Another wallet of theirs isn't in it. */ apart: hasApart(account),
    current,
    does: current && row && mark && mine?.ends !== 'liquidation' ? atPoint(plug, row, price, mark, growing(way, row)) : null,
    side,
    risk,
    stop,
    fresh: draft ? plug.preview(draft) : null,
  };
}

/** Over the thumb while the line moves: the one figure that counts there. */
export function ThereSays({ a, market, spot }: Where & { spot: Spot }): ReactNode {
  const at = useSpot(spot);
  return at ? <Says a={a} market={market} at={at} /> : null;
}
function Says({ a, market, at }: Where & { at: Dec }): JSX.Element {
  const x = useThere({ a, market }, at),
    m = useMarket(a.main);
  if (x.there?.change != null)
    return (
      <>
        <b className={tone(x.there.change)}>{cash(x.there.change, true)}</b>
        {x.worth ? ` · ${cash(x.worth)}` : ''}
      </>
    );
  if (x.fresh?.size && x.risk)
    return (
      <>
        <b className={x.side === 'long' ? 'up' : 'down'}>{x.side === 'long' ? 'Long' : 'Short'}</b> {many(x.fresh.size, 5)}{' '}
        {m?.base ?? a.symbol}
      </>
    );
  return <>{pct(x.move, 1)} from now</>;
}

export function There({ a, market, spot }: Where & { spot: Spot }): JSX.Element {
  const plug = usePlug(),
    at = useSpot(spot),
    points = at !== null,
    quote = usePart(plug.quote(market ?? a.main), () => true),
    trades = usePart(plug.positions, (rows) => rows.some((x) => x.market === market));
  // The market's rules are read while the page opens, and its book from the first touch on, so that a touch is answered at once. Looking ahead never acts.
  useEffect(() => {
    if (market)
      plug.preview({
        do: 'open',
        market,
        side: 'long',
        size: { in: 'quote', amount: '100' },
        kind: 'market',
        leverage: '1',
        stop: 'none',
        target: 'none',
      });
  }, [plug, market]);
  useEffect(() => (market && points ? plug.book(market).watch(() => {}) : undefined), [plug, market, points]);
  if (at) return <Card a={a} market={market} at={at} shut={() => spot.set(null)} />;
  return (
    <p className="t-ask">
      {market && quote.is === 'known' && trades.is === 'known' && !trades.value
        ? 'Tap a stop price to calculate size.'
        : 'Tap a price to see estimated PnL.'}
    </p>
  );
}
function Card({ a, market, at, shut }: Where & { at: Dec; shut(): void }): JSX.Element {
  const x = useThere({ a, market }, at),
    { row, mine, there, mark, m } = x,
    main = useMarket(a.main),
    often = useOften(a.name ?? a.symbol, market ?? a.main, x.side, mark, row ? null : at),
    /** Not what is missing before anything can be sent: that is said where it is sent. */ refused = x.fresh?.problems.find(
      (p) => p.weight === 'stops' && !p.next,
    ),
    fired = mine?.ends ?? null,
    room = row?.liquidation && !fired ? div(abs(sub(at, row.liquidation)), at, 'half-up') : null,
    has = x.coins.reduce<Dec>((n, one) => add(n, one.amount ?? '0'), '0'),
    own = mine ? atThat(mine) : null;
  return (
    <section className="c-there" aria-live="polite">
      <header>
        <span>
          At <b>{priced(main, at)}</b>
        </span>
        <i className={tone(x.move)}>{pct(x.move)}</i>
        <button type="button" className="t-shut" aria-label="Take the line away" onClick={shut}>
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </header>
      {there ? (
        <>
          <div className="t-big">
            <span>
              <small>{x.apart ? 'The open wallet would have' : 'Everything you’d have'}</small>
              <strong>{x.worth ? cash(x.worth) : '–'}</strong>
            </span>
            <b className={tone(there.change)}>{cash(there.change, true)}</b>
          </div>
          {row ? (
            <div className="fct">
              <span>Your {row.side}, since you got in</span>
              <b className={tone(own)}>{cash(own, true)}</b>
            </div>
          ) : null}
          {x.coins.length ? (
            <div className="fct">
              <span>{cmp(has, '0') > 0 ? `Your ${many(has, 5)} ${a.symbol}, from now` : `The ${a.symbol} you’d buy on the way`}</span>
              <b className={tone(there.coins)}>{cash(there.coins, true)}</b>
            </div>
          ) : null}
          {room ? (
            <div className={`fct${cmp(room, '0.03') < 0 ? ' warn' : ''}`}>
              <span>To liquidation from there</span>
              <b>{pct(room, 1, false)}</b>
            </div>
          ) : null}
        </>
      ) : x.fresh ? (
        <>
          <div className="fct">
            <span>If you’re wrong there, {pct(FIRST_RISK, 0, false)} of what you trade with</span>
            <b className="down">{makes(x.risk && mul(x.risk, '-1', 'half-up'))}</b>
          </div>
          <div className="fct">
            <span>So your {x.side} is</span>
            <b>{x.fresh.size ? `${many(x.fresh.size, 6)} ${a.symbol} · ${cash(x.fresh.value)}` : '–'}</b>
          </div>
        </>
      ) : null}
      {fired ? (
        <p className={fired === 'target' ? 'up' : 'warn'}>
          {fired === 'liquidation'
            ? `Liquidated on the way, at ${priced(m, mine!.price ?? row!.liquidation)}. This is the least it costs${there?.worst ? `, at worst ${cash(there.worst, true)}` : ''}.`
            : `Your ${metNoun(fired, row?.side)} closes it on the way, at ${priced(m, fired === 'stop' ? row!.stop?.trigger : row!.target?.trigger)}.`}
        </p>
      ) : null}
      {there?.unsure ? <p className="warn">A liquidation on the way can’t be ruled out.</p> : null}
      {x.way.length ? (
        <p>
          {x.way.length === 1
            ? `Your ${x.way[0]!.side} at ${priced(m, x.way[0]!.price)} fills on the way.`
            : `${x.way.length} of your orders fill on the way.`}
        </p>
      ) : null}
      {x.opens ? (
        <p className={x.opens.profit === null ? 'warn' : ''}>
          {x.opens.profit === null
            ? 'The open order here isn’t counted.'
            : x.opens.ends === 'liquidation'
              ? `Your open order fills on the way and is liquidated at ${priced(m, x.opens.met.at(-1)!.price)}. This is the minimum loss${there?.worst ? `, at worst ${cash(there.worst, true)}` : ''}.`
              : `Your open order fills on the way${x.opens.ends ? `, and its ${metNoun(x.opens.ends)} closes it` : ''}.`}
        </p>
      ) : null}
      {there?.own.flatMap((one) =>
        one.met.map((w, i) => (
          <p key={`${w.what}:${w.price}:${i}`} className={w.what === 'stop' ? 'warn' : ''}>
            {w.what === 'buy'
              ? `Your buy of ${many(w.size, 5)} ${a.symbol} at ${priced(main, w.price)} fills on the way.`
              : `Your ${w.what === 'stop' ? metNoun('stop', 'coin') : 'sale'} at ${priced(main, w.price)} sells ${one.ends ? 'your' : many(w.size, 5)} ${a.symbol} on the way.`}
          </p>
        )),
      )}
      {x.does?.more ? (
        <p className="warn">
          With a stop there, your waiting {row!.side === 'long' ? 'buys' : 'sells'} add {makes(x.does.more)}.
        </p>
      ) : null}
      {!there && refused ? <p className="warn">{plain(refused.words)}</p> : null}
      {often ? <p>{often.words}</p> : null}
    </section>
  );
}

/** The bar under the thumb while a price is pointed at: what can be done at it. Every press opens its form or its review. */
export function ThereActs({
  a,
  market,
  at,
  spot,
  or,
}: Where & { at: number; spot: Spot; /** The usual presses. */ or: ReactNode }): ReactNode {
  const price = useSpot(spot);
  return price ? <Acts a={a} market={market} at={at} price={price} or={or} /> : or;
}
function Acts({ a, market, at, price, or }: Where & { at: number; price: Dec; or: ReactNode }): ReactNode {
  const open = useOpens(),
    breaks = useKnown(usePlug().stopEntries) === true,
    x = useThere({ a, market }, price),
    m = useMarket(a.main);
  const all: { word: string; says?: ReactNode; page: Any; main?: true }[] = [];
  if (x.does?.all)
    all.push({
      word: endWords(x.does),
      says: <i className={tone(x.does.all.makes)}>{makes(x.does.all.makes)}</i>,
      page: { k: 'sure', draft: x.does.all.draft },
      main: true,
    });
  if (x.does?.half)
    all.push({
      word: 'Take half',
      says: <i className={tone(x.does.half.makes)}>{makes(x.does.half.makes)}</i>,
      page: { k: 'sure', draft: x.does.half.draft },
    });
  if (x.current && !x.row && market && x.mark && cmp(x.stop, x.mark) !== 0)
    all.push({
      word: `${x.side === 'long' ? 'Long' : 'Short'}, wrong here`,
      ...(x.fresh?.size ? { says: `${many(x.fresh.size, 5)} ${a.symbol}, ${makes(x.risk && mul(x.risk, '-1', 'half-up'))}` } : {}),
      page: { k: 'trade', id: a.id, market, side: x.side, stop: x.stop, risk: '' },
      main: true,
    });
  if (x.current && breaks && !x.row && market && x.mark && cmp(price, x.mark) !== 0) {
    const side = cmp(price, x.mark) > 0 ? 'long' : 'short';
    all.push({
      word: 'Stop entry',
      says: side === 'long' ? 'buys if it rises there' : 'sells if it falls there',
      page: { k: 'trade', id: a.id, market, side, when: x.stop },
    });
  }
  if (!x.mark) return or;
  all.push({ word: 'Alert', says: priced(m, price), page: { k: 'alert', id: a.id, market: a.main, at: price } });
  return (
    <>
      {all.map(({ word, says, page, main }) => (
        <button
          key={word}
          type="button"
          className={`act${main ? ' main' : ''}`}
          onClick={() => {
            tick(4);
            open(page, at);
          }}
        >
          <span>{word}</span>
          {says ? <small>{says}</small> : null}
        </button>
      ))}
    </>
  );
}
