/**
 * All the orders that wait at a price in one market, moved by the same step in one press.
 *
 * Each goes by itself and by the rules of changing one order: the old one goes, the exchange shows that it is gone and that nothing more of
 * it filled, and only then the new one is placed, with the stop and the target it had. So there is never more than one of them on its way,
 * and one that filled, went, changed or can't stand at its new price stays as it is, is named, and holds up no other.
 */
import { priceStepOf, type VenueAccountSummary, type VenueOrder } from '../../../features/trade/plain';
import { moveSays } from '../../base/reviews';
import type { Draft, Problem } from '../../plug';
import { add, compare, dec, str, sub, times, ZERO } from './amounts';
import { judge, orderIn, planChange, withoutIt } from './change';
import { freeFor, positionIn, type Facts } from './facts';
import { exitsOf, kindOf, orderFill } from './guards';
import { no, type Moving, type Planned, type Step } from './plan';
import { blank, standing, wholeAtStops, WRONG_SIDE } from './rules';
import { toStep } from './so-far';
import { coinOf, shown, type Refusal } from './words';

type Move = Extract<Draft, { do: 'move orders' }>;
type Moves = NonNullable<ReturnType<typeof blank>['moves']>;
const ONE = dec('1')!;

/** The bids first, and on each side the one that the price meets first. */
const waiting = ({ market, side }: Move, f: Facts): VenueOrder[] =>
  f.orders
    .filter((o) => o.symbol === market && o.type === 'limit' && !o.trigger && !o.waitsForEntry && (side === undefined || o.side === side))
    .sort((a, b) => {
      if (a.side !== b.side) return a.side === 'buy' ? -1 : 1;
      const first = compare(dec(a.price) ?? ZERO, dec(b.price) ?? ZERO);
      return a.side === 'buy' ? -first : first;
    });

const left = (o: VenueOrder): string => str(sub(dec(o.amount) ?? ZERO, dec(o.filled) ?? ZERO));
const exitAt = (f: Facts, o: VenueOrder, role: 'stop' | 'target'): string | undefined =>
  exitsOf(f, o.venueClientOrderId ?? '').find((one) => kindOf(one.trigger!.role) === role)?.trigger?.price;

/** Never worse for the person than the step they asked for: a bid is rounded down, an ask up. */
function target({ by }: Move, order: VenueOrder, f: Facts): string | null {
  const [price, amount] = [dec(order.price) ?? ZERO, dec(by.amount) ?? ZERO];
  const to = by.in === 'share' ? times(price, add(ONE, amount)) : add(price, amount);
  if (to <= ZERO) return null;
  const at = toStep(to, f.market, order.side === 'sell');
  return at > ZERO ? str(at) : null;
}

/** Why one stays where it is, after its price: "44,310 stays: …". */
function whyNot({ refused, words }: Refusal, order: VenueOrder, to: string): string {
  switch (refused) {
    case 'next.no_change':
      return 'the step is smaller than the smallest price step';
    case 'next.fills_at_once':
      return `at ${shown(to)} it would fill at once`;
    case 'next.order_not_ours':
      return "it wasn't placed here";
    case 'next.stop_not_together':
      return (dec(order.filled) ?? ZERO) > ZERO ? 'part of it has filled, and moving it would take the stop off that part' : bare(words);
    case WRONG_SIDE:
      return `${shown(to)} is on the wrong side of its own stop or target`;
    default:
      return bare(words);
  }
}
const bare = (words: string): string => words.replace(/\.$/, '').replace(/^(?=[A-Z][a-z' ])./, (one) => one.toLowerCase());

/** The account once this one has moved, for judging the next: the money it takes is taken. */
function after(f: Facts, order: VenueOrder, to: string, preview: ReturnType<typeof blank>): Facts {
  const { free } = preview.after;
  const summary = f.summary && free !== null && !order.reduceOnly ? ({ ...f.summary, free } as VenueAccountSummary) : f.summary;
  // A purchase of a coin keeps its whole price aside, an order for a future its margin.
  const locked = f.market.kind === 'spot' && order.side === 'buy' ? preview.value : preview.margin;
  // It goes out anew, with what is left of it.
  const orders = f.orders.map((one) => (one === order ? { ...one, price: to, amount: left(order), locked: locked ?? one.locked } : one));
  const dollars = f.market.kind === 'spot' && order.side === 'buy' ? dec(free) : null;
  return { ...f, orders, summary, ...(f.coins && dollars !== null ? { coins: { ...f.coins, dollars } } : {}) };
}

/** What an order alone loses or makes at its own stop, bought or sold at this price. */
function atItsStop(f: Facts, order: VenueOrder, price: string): string | null {
  const judged = judge(
    order,
    { price, left: left(order), stop: exitAt(f, order, 'stop'), target: exitAt(f, order, 'target') },
    withoutIt(f, order),
  );
  if ('refused' in judged) return null;
  return (positionIn(f) ? judged.preview.ownIfStop : judged.preview.ifStop) ?? null;
}

/** What all of it loses or makes at the stops once every one of these has filled. Null: one has no stop, or a figure is missing. */
function ifAllFill(f: Facts, going: readonly { order: VenueOrder; price: string }[]): string | null {
  const held = positionIn(f);
  const way = held ? (held.side === 'long' ? 'buy' : 'sell') : going[0]!.order.side;
  if (going.some(({ order }) => order.side !== way || order.reduceOnly || !exitAt(f, order, 'stop'))) return null;
  const parts = [held ? wholeAtStops(f) : ZERO, ...going.map(({ order, price }) => dec(atItsStop(f, order, price)))];
  return parts.some((one) => one === null) ? null : str(parts.reduce<bigint>((sum, one) => add(sum, one!), ZERO));
}

/** `turned`: the ones that our service or the exchange doesn't take at their new price, and why. */
export function planMoves(draft: Move, f: Facts, turned: ReadonlyMap<string, string> = new Map()): Planned {
  const coin = coinOf(f.market.symbol);
  const by = dec(draft.by.amount);
  if (by === null || by === ZERO) return no('next.no_change', 'By how much?');
  const orders = waiting(draft, f);
  const kind = draft.side === 'buy' ? 'bid' : draft.side === 'sell' ? 'ask' : 'order';
  if (orders.length === 0) return no('next.no_such_order', `No ${coin} ${kind} waits at a price.`);

  const going: { order: VenueOrder; price: string; steps: Step[] }[] = [];
  const stays: string[] = [];
  let then = f;
  for (const order of orders) {
    const id = order.venueClientOrderId;
    const to = target(draft, order, f);
    const stay = (why: string) => void stays.push(`${shown(order.price)} stays: ${why}.`);
    if (to === null) {
      stay('there is no price that low');
      continue;
    }
    if (!id) {
      stay("it wasn't placed here");
      continue;
    }
    const refused = turned.get(id);
    if (refused !== undefined) {
      stay(bare(refused));
      continue;
    }
    const planned = planChange({ do: 'change order', orderId: id, price: to }, then);
    if (!planned.ok) {
      stay(whyNot(planned.refusal, order, to));
      continue;
    }
    const now = orderIn(then, id)!;
    const moves = movingOf(order, to, f);
    going.push({ order, price: to, steps: planned.plan.steps.map((step) => ({ ...step, moves })) });
    then = after(then, now, to, planned.plan.preview);
  }
  if (going.length === 0) return no('next.nothing_moves', `Nothing moves. ${stays[0]!}`);

  const problems: Problem[] = stays.length > 0 ? [{ field: 'price', weight: 'warns', words: stays.join(' ') }] : [];
  const late = behindStop(f, going);
  if (late) problems.push(late);
  const moves: Moves = going.map(({ order, price }) => ({
    order: order.venueClientOrderId!,
    side: order.side,
    size: left(order),
    from: order.price,
    to: price,
  }));
  const ifStop = ifAllFill(f, going);
  const ifStopNow =
    ifStop === null
      ? null
      : ifAllFill(
          f,
          going.map(({ order }) => ({ order, price: order.price })),
        );
  const now = blank(f);
  return {
    ok: true,
    plan: {
      market: f.market.symbol,
      preview: {
        ...now,
        problems,
        moves,
        ifStop,
        ifStopNow,
        liquidation: { before: now.liquidation.before, after: now.liquidation.before },
        after: { ...now.after, free: freeFor(then), marginUsed: blank(then).before.marginUsed },
      },
      words: moveSays({
        moves,
        market: { base: coin, priceStep: (at) => priceStepOf(f.market, at) },
        ifStop,
        ifStopNow,
        bare: going.filter(({ order }) => !order.reduceOnly && !exitAt(f, order, 'stop')).length,
      }),
      steps: going.flatMap((one) => one.steps),
      spends: going.some(({ order }) => !order.reduceOnly),
      closes: false,
      // Each is looked at by itself, right before its old one goes.
      again: () => null,
    },
  };
}

/** A bid that goes behind the stop of the position it adds to would fill after that stop, and open a new position. */
function behindStop(f: Facts, going: readonly { order: VenueOrder; price: string }[]): Problem | null {
  const held = positionIn(f);
  const stop = held && standing(held, f.orders, 'stop_loss').parts[0]?.at;
  if (!stop) return null;
  const long = held.side === 'long';
  const past = (price: string) => (long ? dec(price)! <= dec(stop)! : dec(price)! >= dec(stop)!);
  const late = going.filter(
    ({ order, price }) => !order.reduceOnly && (order.side === 'buy') === long && past(price) && !past(order.price),
  );
  if (late.length === 0) return null;
  const one = late.length === 1;
  return {
    field: 'price',
    weight: 'warns',
    words: `${late.map(({ price }) => shown(price)).join(' and ')} ${one ? 'is' : 'are'} behind your stop at ${shown(stop)}. ${one ? 'It' : 'They'} would open a new position after your stop closed this one.`,
  };
}

function movingOf(order: VenueOrder, to: string, f: Facts): Moving {
  const id = order.venueClientOrderId!;
  const size = left(order);
  const what = `${order.side} ${shown(size)} ${coinOf(order.symbol)} at`;
  return {
    id,
    name: `${what} ${shown(order.price)}`,
    to: shown(to),
    fresh: `${what} ${shown(to)}`,
    filled: orderFill(order),
    terms: [order.side, size, to, order.reduceOnly].join(' '),
    still: (now) => {
      const there = orderIn(now, id);
      if (!there) return { refused: 'next.no_such_order', words: 'it is no longer open' };
      if (order.fillUnverified !== there.fillUnverified || (order.fillUnverified && dec(order.remaining) !== dec(there.remaining)))
        return { refused: 'next.account_changed', words: 'the order changed, so it stays' };
      if (!order.fillUnverified && compare(dec(there.filled) ?? ZERO, dec(order.filled) ?? ZERO) !== 0)
        return { refused: 'next.filled_meanwhile', words: 'part of it filled before it moved, so the rest stays' };
      const same = (['price', 'amount'] as const).every((what) => compare(dec(there[what]) ?? ZERO, dec(order[what]) ?? ZERO) === 0);
      const exits = (at: Facts, o: VenueOrder) => (['stop', 'target'] as const).map((role) => exitAt(at, o, role) ?? '').join();
      if (!same || exits(now, there) !== exits(f, order))
        return { refused: 'next.account_changed', words: 'it was changed since your review, so it stays' };
      const planned = planChange({ do: 'change order', orderId: id, price: to }, now);
      return planned.ok ? null : { refused: planned.refusal.refused, words: `it stays, because ${whyNot(planned.refusal, there, to)}` };
    },
  };
}
