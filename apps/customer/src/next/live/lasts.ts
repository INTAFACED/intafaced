/** How long the account would have lasted in the past, now and with a draft: the same count as in today's review. */
import { accountKey, inTime, readLasts, type AccountRead, type OrderAsked } from '../../features/trade/screen/futures/account-lasts-read';
import type { Replayed } from '../../features/trade/screen/futures/account-replay';
import type { VenueApi, VenueOrder } from '../../features/trade/venue-api';
import { dec, ZERO } from '../../data/decimal';
import type { Draft, Lasts, MarketId, Preview } from '../plug';

/** The account as it was read last. `crossAvailable`: what the shared money has left above what its positions must keep. */
export interface Counted extends AccountRead {
  readonly owner: string;
  readonly crossAvailable: string;
}
export interface LastsDeps {
  readonly venue: () => Pick<VenueApi, 'candles'>;
  /** Null: a part of it isn't known. */
  readonly account: () => Counted | null;
  readonly preview: (draft: Draft) => Preview;
  /** The leverage and margin that a new trade there would use. */
  readonly setting: (market: MarketId) => OrderAsked['terms'] | null;
  /** The market that somebody stands at. */
  readonly front: () => MarketId | null;
}

/** A draft that somebody is still typing isn't counted. */
const SETTLED_MS = 400;
const AGAIN_MS = 60_000;
const FAILED_MS = 10_000;
/** After this the prices are others, and an old answer is no answer. */
const OLD_MS = 180_000;
/**
 * A review is asked once for this line, so it opens this much later at most while the count is under way. The count begins while the order is typed, so
 * it is nearly always there; terms that everybody waits for never stand still for a line that is only nice to have.
 */
const HELD_MS = 300;

/** The exchange writes an exit on a whole position with size 0. */
function sized({ positions, openOrders, ...rest }: Counted): Counted {
  const whole = (order: VenueOrder): VenueOrder => {
    const held = order.reduceOnly && dec(order.remaining) === ZERO ? positions.find((one) => one.symbol === order.symbol) : undefined;
    return held ? { ...order, remaining: held.size } : order;
  };
  return { ...rest, positions, openOrders: openOrders.map(whole) };
}

const said = ({ lasts }: Replayed): Lasts['now'] =>
  lasts.is === 'day' || lasts.is === 'over' ? { days: lasts.days, over: lasts.is === 'over' } : null;
/** Null: a market that the account stands in, or would, has too short a past. */
export function toldBy({ now, after }: { readonly now: Replayed; readonly after: Replayed }): Lasts | null {
  if ([now, after].some((one) => one.leftOut.length > 0 || one.lasts.is === 'too_few_days')) return null;
  const starts = [now, after].flatMap((one) => (one.lasts.is === 'nothing_held' ? [] : [one.starts]));
  return starts.length === 0 ? null : { now: said(now), after: said(after), of: Math.min(...starts) };
}

export function createLasts({ venue, account, preview, setting, front }: LastsDeps) {
  let kept: { readonly key: string; readonly at: number; readonly lasts: Lasts | null } | null = null;
  let going: { readonly key: string; readonly stop: AbortController; readonly done: Promise<void> } | null = null;
  let settling: { readonly key: string; readonly timer: ReturnType<typeof setTimeout> } | null = null;

  const opens = (draft: Draft): draft is Extract<Draft, { do: 'open' | 'flip' }> => draft.do === 'open' || draft.do === 'flip';
  const keyOf = (draft: Draft, now: Counted) => `${accountKey(now.owner, now)}${JSON.stringify(draft)}`;
  /** Null: it isn't an order that can go, or its size isn't known. */
  function askedBy(draft: Draft, now: Counted): OrderAsked | null {
    if (!opens(draft)) return null;
    const terms = setting(draft.market);
    const { problems, size, exits, cover } = preview(draft);
    if (!terms || size === null || problems.some((one) => one.weight === 'stops')) return null;
    const flips = draft.do === 'flip';
    const side = flips ? now.positions.find((one) => one.symbol === draft.market)?.side : draft.side;
    if (!side) return null;
    const along = cover?.taken ? cover.stop : null;
    const stop = flips ? exits?.stop : draft.stop === 'none' ? along : draft.stop;
    return {
      intent: {
        symbol: draft.market,
        side: (side === 'long') === flips ? 'sell' : 'buy',
        reduceOnly: !flips && draft.closesOnly === true,
      },
      amount: size,
      terms,
      ...(stop ? { stop } : {}),
    };
  }

  /** Counts it now, unless that is done or under way. Resolves when there is an answer, or none is coming. */
  function count(draft: Draft): Promise<void> {
    const nothing = Promise.resolve();
    const read = account();
    if (!read || !opens(draft)) return nothing;
    const now = sized(read);
    const key = keyOf(draft, now);
    if (going?.key === key) return going.done;
    if (kept?.key === key && kept.lasts && Date.now() - kept.at < AGAIN_MS) return nothing;
    const order = askedBy(draft, now);
    if (!order) return nothing;
    going?.stop.abort();
    const stop = new AbortController();
    const answer = inTime(stop.signal, (signal) => readLasts(venue(), now.owner, now, now.crossAvailable, order, signal));
    const done = answer.then((one) => {
      if (going?.stop !== stop) return;
      going = null;
      kept = { key, at: Date.now(), lasts: one.ok ? toldBy(one.data) : null };
    });
    going = { key, stop, done };
    return done;
  }

  /** Most of the first count is reading the past, so that begins with the first draft in a market, before it has a size. */
  let ahead = '';
  function readAhead({ owner, positions, openOrders, markets }: Counted, market: MarketId): void {
    const key = [owner, market, ...positions.map((one) => one.symbol)].join(' ');
    if (key === ahead) return;
    ahead = key;
    const order = {
      intent: { symbol: market, side: 'buy', reduceOnly: false },
      amount: '0',
      terms: { marginMode: 'cross', leverageBps: 0 },
    } as const;
    // Stopped from the start: it keeps the days for the next count, and counts nothing itself.
    void readLasts(venue(), owner, { positions, openOrders, markets }, null, order, AbortSignal.abort()).catch(() => undefined);
  }

  /** Counts a draft that stands on a screen, once it stops changing, so that the answer is there when its review opens. */
  function soon(draft: Draft): void {
    const read = account();
    if (!read || !opens(draft)) return;
    readAhead(read, draft.market);
    const key = keyOf(draft, sized(read));
    const wait = kept?.key === key && Date.now() - kept.at < (kept.lasts ? AGAIN_MS : FAILED_MS);
    if (wait || going?.key === key || settling?.key === key) return;
    if (settling) clearTimeout(settling.timer);
    const timer = setTimeout(() => {
      settling = null;
      void count(draft);
    }, SETTLED_MS);
    settling = { key, timer };
  }

  return {
    count,
    soon,
    /**
     * The same for a figure that a screen works out. A list works one out for each of its markets, and a past for each of them used up what
     * the exchange answers in a minute, so that the review found no answer. So only the market that somebody stands at is counted ahead.
     */
    shown(draft: Draft): void {
      if ('market' in draft && draft.market === front()) soon(draft);
    },
    /** A review with the count beside it. The count never decides whether a review opens, and holds it up for a moment at most. */
    async beside<T extends object>(draft: Draft, review: Promise<T>): Promise<T> {
      const counted = count(draft).catch(() => undefined);
      const answer = await review;
      if ('refused' in answer) return answer;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([counted, new Promise((go) => (timer = setTimeout(go, HELD_MS)))]);
      clearTimeout(timer);
      return answer;
    },
    /** What is there already. */
    lasts(draft: Draft): Lasts | null {
      const read = account();
      const mine = read && opens(draft) && kept?.key === keyOf(draft, sized(read)) && Date.now() - kept.at < OLD_MS;
      return mine ? kept!.lasts : null;
    },
  };
}
