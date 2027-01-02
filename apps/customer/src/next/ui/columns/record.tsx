/**
 * One order, told line by line from the exchange's own record: what was asked for, what filled of it and when, what it cost and made, and what a
 * stop covers now. The receipt, a line of what happened and the phone say exactly this; only `as`, how a line is drawn, differs.
 */
import { nearest } from '../../base/cents.ts';
import type { ComponentType, JSX, ReactNode } from 'react';
import { bareOf, forAll, several } from '../../base/cover.ts';
import { useLive } from '../../base/use-live.ts';
import { positionsWithExits } from '../../base/held.ts';
import { currentStop } from '../../base/held-now.ts';
import { firedWay, stillGoes } from '../../base/fired.ts';
import { stopNoun } from '../../base/stop-words.ts';
import { cmp, isZero, mul, places, round, sub } from '../../base/dec.ts';
import { money } from '../../base/format.ts';
import type { Dec, Draft, Exit, Market, MarketId, OrderRecord, Time } from '../../plug.ts';
import { everyTrade, long, useKnown, useMarket, usePlug } from './kit.tsx';
import { cash, many, priced, tone } from './figure.ts';
import { arrived } from './cents.ts';
import { booked } from './cents-of.ts';
import { timeWords } from './locale.ts';
import { closed, countsWords, endedBy, whyOf, worthOf, type Made } from './made.ts';
import { baseOf } from './trail.ts';

type As = ComponentType<{ name: ReactNode; children: ReactNode }>;

const quantity = (size: Dec): string => money(size, { places: places(size) });

/** A fill average can fall between market steps. Keep enough places to reproduce the receipt's worth to the cent. */
function filledAt(m: Market | null, price: Dec, size: Dec): string {
  if (!m) return priced(m, price);
  const worth = (p: Dec) => nearest(mul(p, size, 'half-up'));
  const paid = worth(price),
    last = places(price);
  let digits = places(m.priceStep(price));
  while (digits < last && worth(round(price, digits, 'half-up')) !== paid) digits++;
  return money(price, { places: digits });
}

const askedWords = (a: NonNullable<OrderRecord['asked']>, b: string, m: Market | null): string => {
  // The exchange writes an exit on the whole trade, whatever its size becomes, with size 0.
  const much = cmp(a.size, '0') > 0 ? `${quantity(a.size)} ${b}` : 'all of it';
  if (a.trigger) return `${much} once it reaches ${priced(m, a.trigger)}`;
  return a.price ? `${much} at ${priced(m, a.price)} or better` : `${much} at market`;
};
const OVER = { cancelled: 'was cancelled', refused: 'was turned down', expired: 'ran out of time', failed: 'didn’t go through' } as const;
/** The heading of one that filled nothing. Null: something did, or nobody can say. */
export const idleTitle = (r: OrderRecord | null): string | null =>
  !r || r.did || !r.state || r.state === 'filled' ? null : r.state === 'waits' ? 'It waits for your price' : `It ${OVER[r.state]}`;

/** A coin that was bought to own: what arrived is the coin, and the dollars are what was paid for it. */
const owned = (r: OrderRecord): boolean => r.side === 'buy' && !!r.arrives;
/** The one large figure of an order: what a close made, what a sale brought, how much of a coin was bought, else what it was worth. Null: it is still being read. */
export function figureOf(made: Made): JSX.Element | null {
  const r = made.record!;
  if (closed(r)) return made.amount ? <span className={tone(made.amount)}>{cash(made.amount, true)}</span> : null;
  if (r.arrives?.asset === 'USDC') return <>{arrived(r.arrives)}</>;
  if (owned(r)) return <>{`${quantity(r.size)} ${r.arrives!.asset}`}</>;
  const worth = worthOf(r.size, r.price);
  return worth ? <>{cash(worth)}</> : null;
}
/** When, and what the figure counts. */
export const underOf = (made: Made, at: string): string => `${at}${made.amount && closed(made.record!) ? ` · ${countsWords(made)}` : ''}`;

/** `got` and `closes`: what the page that sent it knows, which stands until the exchange's list has the order. */
export function OrderRows({
  market,
  made,
  got,
  closes = made.record !== null && closed(made.record),
  bare = false,
  as: One,
}: {
  market: MarketId;
  made: Made;
  got?: { size: Dec; price: Dec | null };
  closes?: boolean;
  /** No large figure stands above it, so what a sale brought is said here. */ bare?: boolean;
  as: As;
}): JSX.Element {
  const plug = usePlug(),
    m = useMarket(market),
    b = baseOf(plug, market),
    r = made.record,
    trade = endedBy(r, market, useKnown(closes && r?.did === 'closed' && got ? everyTrade(plug) : undefined)),
    /** Under the figure of the whole trade, what it is made of. Its last fee alone and what its last part made would be two more sums beside it. */ why =
      made.whole ? whyOf(trade) : [],
    size = r?.size ?? got?.size ?? '0',
    price = r?.price ?? got?.price ?? null,
    some = cmp(size, '0') > 0,
    /** What the exchange cut off never waited, so only what it stands at can still fill. */ all = r?.cutTo ?? r?.asked?.size,
    part = some && !!all && cmp(all, size) > 0,
    rests = r?.state === 'waits',
    worth = worthOf(size, price),
    /** The size stands above as the outcome, so here only its price does. */ own = !!r && owned(r) && some && !part,
    reading = <span className="old">Checking…</span>;
  return (
    <>
      {why.map((x) => (
        <One key={x.name} name={x.name}>
          <span className={tone(x.value)}>{x.says}</span>
        </One>
      ))}
      {trade ? <One name="Entry">{priced(m, trade.entry)}</One> : null}
      {r?.asked ? <One name="Requested">{askedWords(r.asked, b, m)}</One> : made.reads ? <One name="Requested">{reading}</One> : null}
      {r?.cutTo ? <One name="Cut by the exchange">{`to ${quantity(r.cutTo)} ${b}, as no more was open`}</One> : null}
      {own && price ? (
        <One name="Fill price">{filledAt(m, price, size)}</One>
      ) : (
        <One name="Filled">
          {some
            ? `${quantity(size)} ${part ? `of ${quantity(all)} ` : ''}${b}${price ? ` at ${filledAt(m, price, size)}` : ''}`
            : rests
              ? 'Pending'
              : !r && !got
                ? 'Unknown'
                : 'None'}
        </One>
      )}
      {r && r.fills.length > 1 && r.at - r.from >= 1000 ? (
        <One name={`In ${r.fills.length} parts`}>{`${timeWords(r.from)} to ${timeWords(r.at)}`}</One>
      ) : null}
      {r?.remaining !== undefined ? (
        <One name="Remaining">
          {quantity(r.remaining)} {b}
        </One>
      ) : part && r?.state && r.state !== 'filled' ? (
        <One name={`Remaining ${quantity(sub(all, size))} ${b}`}>{r.state === 'waits' ? 'Open' : OVER[r.state]}</One>
      ) : null}
      {r?.why ? <One name="Why">{r.why}</One> : null}
      {worth && closes ? <One name="Value">{cash(worth)}</One> : null}
      {/* A fee in the coin is inside what was paid. Any other comes on top, and then this is only the worth. */}
      {worth && r && owned(r) ? (
        <One name={r.fee.asset === r.arrives?.asset && market.endsWith('-USDC') ? 'You paid' : 'Value'}>{cash(worth)}</One>
      ) : null}
      {why.length ? null : r?.did ? (
        <One name={r.did === 'closed' ? 'Closing fee' : 'Fee'}>
          {r.fee.asset === 'USDC' ? booked(r.fee.amount) : `${quantity(r.fee.amount)} ${r.fee.asset}`}
        </One>
      ) : some && made.reads ? (
        <One name="Fee">{reading}</One>
      ) : null}
      {r?.arrives && (bare || r.arrives.asset !== 'USDC') ? (
        <One name={r.fee.asset === r.arrives.asset ? 'You got, after the fee' : 'You got'}>{arrived(r.arrives)}</One>
      ) : null}
      {trade ? <One name="Time held">{long(trade.closedAt - trade.openedAt)}</One> : null}
      {made.alone && !why.length ? <One name="Close PnL after fee">{cash(made.alone, true)}</One> : null}
      {closes && !made.amount ? <One name="Realized PnL">{reading}</One> : null}
    </>
  );
}

/** The stop that went out with an order, until the list has its trade: left out here, it looks like a trade without one. */
export const stopSent = (draft: Draft): boolean => draft.do === 'open' && draft.stop !== undefined && draft.stop !== 'none';
export const GuardSoon = ({ as: One }: { as: As }): JSX.Element => (
  <One name="Stop loss covers">
    <span className="old">Checking…</span>
  </One>
);
/** How much of the trade that is open now a stop closes, and where. `since`: only if it is still the trade of that moment. `over`: what stands above it. */
export function GuardedNow({
  market,
  since,
  over,
  as: One,
}: {
  market: MarketId;
  since?: Time;
  over?: ReactNode;
  as: As;
}): JSX.Element | null {
  const plug = usePlug(),
    m = useMarket(market),
    b = baseOf(plug, market),
    p = positionsWithExits(useLive(plug.positions))?.find((x) => x.market === market);
  if (!p || (since !== undefined && (p.openedAt === null || since < p.openedAt))) return null;
  const stop = currentStop(p),
    covers = (exit: Exit, what: 'stop' | 'target'): ReactNode => {
      if (what === 'stop' ? stop.is === 'late' : exit.covers !== undefined && isZero(exit.covers))
        return <span className="warn">None · Liquidation comes first</span>;
      const at = `${several(p, what) ? 'first at' : 'at'} ${priced(m, exit.trigger)}`;
      if (what === 'stop' && stop.is === 'unsure') return <span className="warn">{`Not certain, ${at}`}</span>;
      if (forAll(exit)) return what === 'stop' ? `all ${size(p.size)}, ${at}` : `all of it, ${at}`;
      const much = `${many(sub(p.size, bareOf(exit, p.size)), 8)} of ${many(p.size, 8)} ${b}, ${at}`;
      return what === 'stop' ? <span className="warn">{much}</span> : much;
    };
  const fired = p.fired,
    [did, goes] = firedWay(p.side),
    from = fired?.trigger ? `the ${stopNoun(p.side)} at ${priced(m, fired.trigger)}` : `its ${stopNoun(p.side)}es`,
    size = (x: Dec): string => `${many(x, 8)} ${b}`;
  return (
    <>
      {over}
      <One name="Stop loss covers">
        {stop.is === 'unread' ? (
          p.guardsRead === 'old' && p.stop ? (
            `Unknown · Last seen at ${priced(m, p.stop.trigger)}`
          ) : (
            'Unknown'
          )
        ) : p.stop ? (
          covers(p.stop, 'stop')
        ) : stop.is === 'fired' ? (
          <span className="warn">Unconfirmed · {stopNoun(p.side)} triggered</span>
        ) : (
          <span className="warn">None · No {stopNoun(p.side)}</span>
        )}
      </One>
      {fired ? (
        <>
          <One name={`${did[0]!.toUpperCase()}${did.slice(1)} so far`}>
            {fired.done === null ? 'Not known' : isZero(fired.done) ? `nothing yet, by ${from}` : `${size(fired.done)}, by ${from}`}
          </One>
          <One name={`Still ${goes}`}>
            <span className="warn">{size(fired.left)}, at whatever price it gets</span>
          </One>
        </>
      ) : null}
      {p.targetFired ? <One name="Take profit fired">{stillGoes({ side: p.side, fired: p.targetFired }, b, (x) => many(x, 8))}</One> : null}
      {p.target && p.guardsRead === 'known' ? <One name="Take profit">{covers(p.target, 'target')}</One> : null}
    </>
  );
}
