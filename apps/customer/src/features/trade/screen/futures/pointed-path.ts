import { triggerFiresAbove } from '@intafaced/venue-contracts';
import { compare, dec, SCALE, str, ZERO, type Scaled } from '../../../../data/decimal';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { netAt, type FeeBasis } from './exit-figures';

/** What a position makes when it is closed at a price, with every order that fills before the market gets there. */
export interface PathResult {
  /** Null when it can't be known. A whole exit counts everything as closed at the price; a part, only what is closed by then. */
  readonly net: string | null;
  /** How much of the position that result counts as closed: this exit, and what the orders on the way close before it. */
  readonly closes: string | null;
  /** The orders that fill on the way, nearest first. */
  readonly met: readonly VenueOrder[];
  /** What this exit leaves open because of them. */
  readonly left: { readonly side: 'long' | 'short'; readonly size: string } | null;
  /** How much of the position is held when the market gets there, before anything closes at that price. */
  readonly open: string;
  /** How much of it its own stops and targets have closed by then. */
  readonly exited: string;
}

/** A stop or a target of the position, and no order of its own. */
export const isOwnExit = (order: VenueOrder): boolean => order.reduceOnly && Boolean(order.trigger);
export interface Fill {
  readonly order: VenueOrder;
  readonly at: Scaled;
  /** Null for the whole position, whatever its size is by then: the exchange writes such a stop with size 0. */
  readonly size: Scaled | null;
  readonly rests: boolean;
}
type Basis = Extract<FeeBasis, { ok: true }>;

const BPS = 10_000n;
/** Price times size, on the scale where a fee in basis points is still whole, so that nothing is rounded on the way. */
const MONEY = SCALE * BPS;
const UNIT = SCALE * MONEY;
const size = (value: Scaled) => (value < ZERO ? -value : value);
const down = (value: bigint, by: bigint) => (value % by < 0n ? value / by - 1n : value / by);
const up = (value: bigint, by: bigint) => -down(-value, by);

type Where = Omit<Fill, 'order'> | null;
/** A line of what a move would do asks some sixty prices about the same orders. Each order object never changes, so it is read once. */
const known = new WeakMap<VenueOrder, { up?: Where; down?: Where }>();
/** Where an order fills if the market goes that way, or null when it doesn't. A limit that waits for its trigger can rest further on. */
export function fillOf(order: VenueOrder, rises: boolean): Where {
  let ways = known.get(order);
  if (!ways) known.set(order, (ways = {}));
  const way = rises ? 'up' : 'down';
  const was = ways[way];
  return was === undefined ? (ways[way] = whereItFills(order, rises)) : was;
}
function whereItFills(order: VenueOrder, rises: boolean): Where {
  const remaining = dec(order.remaining);
  const limit = dec(order.price);
  if (remaining === null || (order.status !== 'open' && order.status !== 'partially_filled')) return null;
  if (remaining <= ZERO && !(remaining === ZERO && isOwnExit(order))) return null;
  const left = remaining === ZERO ? null : remaining;
  const resting = limit !== null && limit > ZERO && (order.side === 'sell') === rises ? { at: limit, size: left, rests: true } : null;
  const { trigger } = order;
  if (!trigger) return resting;
  if (trigger.state !== 'waiting') return order.type === 'limit' ? resting : null;
  const at = dec(trigger.price);
  if (at === null || triggerFiresAbove(order.side, trigger.role === 'stop_loss' ? 'stop_loss' : 'take_profit') !== rises) return null;
  const takes = order.type !== 'limit' || limit === null || (order.side === 'buy' ? limit >= at : limit <= at);
  return takes ? { at, size: left, rests: false } : resting;
}

class Walked {
  private held: bigint;
  private cost: bigint;
  private fees: bigint;
  private made = 0n;
  closed: Scaled = ZERO;

  constructor(side: 'long' | 'short', whole: Scaled, entry: Scaled, basis: Basis) {
    this.held = side === 'long' ? whole : -whole;
    this.cost = this.held * entry * MONEY;
    this.fees = basis.openingFees * UNIT;
  }

  get open(): bigint {
    return this.held;
  }

  /** Every share that doesn't divide evenly is rounded against the trader. */
  fill(side: 'buy' | 'sell', amount: Scaled, price: Scaled, bps: Scaled): void {
    const way = side === 'buy' ? 1n : -1n;
    const held = size(this.held);
    const closes = this.held !== 0n && this.held > 0n !== way > 0n ? (amount < held ? amount : held) : 0n;
    if (closes > 0n) {
      const cost = up(this.cost * closes, held);
      const fees = up(this.fees * closes, held);
      this.made += -way * closes * price * MONEY - cost - fees - closes * price * bps;
      this.cost -= cost;
      this.fees -= fees;
      this.held += way * closes;
      this.closed += closes;
    }
    const opens = amount - closes;
    this.held += way * opens;
    this.cost += way * opens * price * MONEY;
    this.fees += opens * price * bps;
  }

  get net(): string {
    return str(down(this.made, UNIT));
  }
}

interface Asked {
  readonly position: VenuePosition;
  readonly mark: string | null;
  readonly to: string;
  /** Without the order that is being moved to this price. */
  readonly orders: readonly VenueOrder[];
  readonly basis: FeeBasis | null;
  readonly size: string | null;
}

/** `rests`: the size of the exit that stands at this price. It keeps that size, so what an order adds beyond it isn't closed there. */
export function onTheWay({ rests = null, ...asked }: Asked & { readonly rests?: string | null }): PathResult {
  const own = dec(rests);
  if (own === null) return walked(asked, null, asked.position);
  return { ...walked(asked, own, asked.position), left: walked({ ...asked, size: rests }, null, asked.position).left };
}

/** What the whole position makes: each stop and target closes its own part on the way, and whatever is still open counts as closed there. */
export const wholeOnTheWay = (asked: Omit<Asked, 'size'>): PathResult =>
  walked({ ...asked, size: asked.position.size }, null, asked.position);

type Start = Pick<VenuePosition, 'symbol' | 'side' | 'size' | 'entryPrice'>;
/** What the orders of a market make on the way there while no position stands in it: the first that fills opens one, and its own stop and target come with it. */
export const openedOnTheWay = ({
  symbol,
  mark,
  ...asked
}: Omit<Asked, 'size' | 'position' | 'mark'> & { symbol: string; mark: string }): PathResult =>
  walked({ ...asked, mark, position: null, size: '0' }, null, { symbol, side: 'long', size: '0', entryPrice: mark });

/** `most`: an order that adds counts only as far as the position stays within this size. */
function walked(
  { position: held, mark, to, orders, basis, size: asked }: Omit<Asked, 'position'> & { readonly position: VenuePosition | null },
  most: Scaled | null,
  position: Start,
): PathResult {
  const [from, price, whole, entry, closes] = [dec(mark), dec(to), dec(position.size), dec(position.entryPrice), dec(asked)];
  const plain = (): PathResult => ({
    net: held && basis && asked !== null ? netAt(held, to, basis, { size: asked, before: '0' }) : null,
    closes: asked,
    met: [],
    left: null,
    open: position.size,
    exited: '0',
  });
  if (from === null || price === null || whole === null || (whole <= ZERO && held) || entry === null || compare(from, price) === 0)
    return plain();
  const rises = price > from;
  const further = (a: Scaled, b: Scaled) => (rises ? a > b : a < b);
  const here = orders.filter((order) => order.symbol === position.symbol);
  const rates = basis?.ok ? basis : { ok: true as const, openingFees: ZERO, closeFeeBps: ZERO, trade: null };
  const walk = new Walked(position.side, whole, entry, rates);
  const met: VenueOrder[] = [];
  const reached = (order: VenueOrder, since: Scaled): Fill[] => {
    const fill = fillOf(order, rises);
    return fill && !further(fill.at, price) && !further(since, fill.at) && fill.at !== from ? [{ order, ...fill }] : [];
  };
  const next = here.filter((order) => order.waitsForEntry !== true).flatMap((order) => reached(order, from));
  let guessed = false;
  let exited = ZERO;
  while (next.length > 0) {
    const nearest = next.reduce((a, b) => (further(a.at, b.at) ? b : a));
    next.splice(next.indexOf(nearest), 1);
    const { order, at, rests } = nearest;
    const open = walk.open;
    const reduces = open !== 0n && open > 0n === (order.side === 'sell');
    const room = most === null || reduces ? null : most > size(open) ? most - size(open) : ZERO;
    const upTo = order.reduceOnly ? (reduces ? size(open) : ZERO) : room;
    const amount = nearest.size === null || (upTo !== null && upTo < nearest.size) ? (upTo ?? ZERO) : nearest.size;
    if (amount === ZERO) continue;
    walk.fill(order.side, amount, at, rests ? (rates.restingFeeBps ?? rates.closeFeeBps) : rates.closeFeeBps);
    met.push(order);
    if (isOwnExit(order)) exited += amount;
    if (order.reduceOnly) continue;
    for (const exit of here) {
      if (exit.waitsForEntry !== true) continue;
      const parent = exit.parentClientOrderId?.toLowerCase();
      if (parent && parent !== order.venueClientOrderId?.toLowerCase()) continue;
      const fill = reached(exit, at);
      if (parent) next.push(...fill);
      else guessed ||= fill.length > 0;
    }
  }
  if (met.length === 0) return plain();
  const closing = position.side === 'long' ? 'sell' : 'buy';
  const stillOpen = walk.open !== 0n && walk.open > 0n === (position.side === 'long') ? size(walk.open) : ZERO;
  const takes = closes === null ? ZERO : closes < stillOpen ? closes : stillOpen;
  const last = rates.staysFeeBps ?? rates.closeFeeBps;
  if (takes > ZERO) walk.fill(closing, takes, price, last);
  const left = walk.open === 0n ? null : { side: walk.open > 0n ? ('long' as const) : ('short' as const), size: str(size(walk.open)) };
  if (closes !== null && closes >= whole && left) walk.fill(left.side === 'long' ? 'sell' : 'buy', size(walk.open), price, last);
  const closed = walk.closed < whole ? walk.closed : whole;
  const net = basis?.ok && closes !== null && !guessed ? walk.net : null;
  return { net, closes: closes === null ? null : str(closed), met, left, open: str(stillOpen), exited: str(exited) };
}
