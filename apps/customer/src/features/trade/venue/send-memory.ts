import type { ApiClient } from '../../../shared/api';
import { parseAmount } from '../../../shared/money';
import { clockTime } from '../../../shared/time';
import type { VenueApi, VenueIntent, VenueOrder } from '../venue-api';
import { findOutAll, type Found } from './find-out';
import type { ActionResult } from './send-action';
import { HoldsUnread, holdBook, inMarket, natureOf, type Box, type Held, type HoldBook, type Proof } from './unanswered';

type Refusal = Extract<ActionResult, { kind: 'refused' }>;
export type MemoryWords = 'Order unanswered' | 'Order arrived' | 'Order sent elsewhere' | 'Orders unreadable';

export const ORDER_NOT_SENT: ReadonlySet<string> = new Set([
  'trade.venue_order_unanswered',
  'trade.venue_order_arrived',
  'trade.venue_order_sent_elsewhere',
  'trade.venue_orders_unreadable',
]);

export interface Leaving {
  readonly intent: VenueIntent;
  readonly key: string;
  readonly proof: Proof;
  /** It closes the whole position: it can never do more than that, so nothing unanswered stands in its way. */
  readonly whole: boolean;
}

/** What today's desk asks the shared memory before it sends an order, and tells it while the order is on its way. */
export interface SendMemory {
  /** Asked before anything is prepared. A refusal says why this order may not go out now. */
  readonly before: (intent: VenueIntent, key: string) => Promise<Refusal | null>;
  /** Writes the order down, sends it, and forgets it when the answer is definite. */
  readonly leaving: (order: Leaving, send: () => Promise<ActionResult>) => Promise<ActionResult>;
  /** The answer to this one is known after all. */
  readonly answered: (key: string) => void;
}

/** Null where nobody is signed in: then there is no service to ask, and nothing can be sent. */
export interface Remembering {
  readonly owner: string | null;
  readonly api: Pick<ApiClient, 'call'>;
  readonly venue: Pick<VenueApi, 'orderByClientId' | 'ordersByClientIdOn' | 'openOrders'>;
  readonly say: (words: MemoryWords, about: { market: string; time: string }) => string;
}

const ASK_MS = 8_000;
const WAITING: Found = { is: 'waiting' };
/** Somebody has just pressed: an exchange that says nothing for this long hasn't answered. */
const inTime = (asked: Promise<Found>): Promise<Found> =>
  Promise.race([asked.catch(() => WAITING), new Promise<Found>((resolve) => setTimeout(() => resolve(WAITING), ASK_MS))]);

/** An order that rested nowhere and filled nothing changed nothing. */
const didNothing = (order: VenueOrder | null): boolean =>
  order !== null && order.status !== 'open' && !order.trigger && parseAmount(order.filled) === 0n;

/**
 * The memory both fronts share, as today's desk uses it. An order of the same kind in the same market waits until the lost
 * one is answered for; the lost one itself may always be sent again under its own key. A browser that keeps nothing gets
 * the desk as it was: there the new front sends nothing at all.
 */
export function deskMemory(now: () => Remembering | null, box?: Box): SendMemory {
  const refusal = (code: string, words: MemoryWords, market: string, since = Date.now()): Refusal => {
    return { kind: 'refused', code, message: now()?.say(words, { market, time: clockTime(since) }) ?? '', beforeWallet: true };
  };
  const unanswered = ({ market, since }: Held) => refusal('trade.venue_order_unanswered', 'Order unanswered', market, since);
  const arrived = ({ market, since }: Pick<Held, 'market' | 'since'>) =>
    refusal('trade.venue_order_arrived', 'Order arrived', market, since);
  const unreadable = (market: string) => refusal('trade.venue_orders_unreadable', 'Orders unreadable', market);

  /** Null: this browser keeps nothing. */
  const bookOf = (owner: string | null | undefined): HoldBook | null => {
    try {
      const book = owner ? holdBook(owner, box) : null;
      book?.told();
      return book;
    } catch {
      return null;
    }
  };
  /** Without locks nobody can say whether another tab is sending, so only what is known to be lost is looked at. */
  const inTurn = <T>(owner: string, market: string, alone: boolean, run: (free: boolean) => Promise<T>): Promise<T> => {
    const { locks } = navigator;
    return locks ? inMarket({ locks, owner, market, alone }, run) : run(!alone);
  };
  /** What fails here leaves the order on the list, where it is asked about again: it can hold one back, never send one twice. */
  const change = (run: () => void) => {
    try {
      run();
    } catch {}
  };

  return {
    async before(intent, key) {
      const asking = now();
      const owner = asking?.owner;
      const book = bookOf(owner);
      const about = natureOf(intent);
      if (!asking || !owner || !book || !about) return null;
      const { api, venue } = asking;
      const { market, does } = about;
      const others = () => book.list().filter((one) => one.market === market && one.does === does && one.review !== key);
      try {
        if (others().length > 0) {
          const refused = await inTurn(owner, market, true, async (free) => {
            for (const held of others()) {
              if (!free && !held.lost) continue;
              const found = await inTime(findOutAll({ venue, api, owner }, held));
              if (found.is === 'waiting') return unanswered(held);
              const reached = found.is === 'reached' && !didNothing(found.order);
              book.settle(held, 'desk', { reached, words: '' });
              if (reached) return arrived(held);
            }
            return null;
          });
          if (refused) return refused;
        }
        const late = book.unsaid('desk', { market, does, review: key });
        return late && arrived(late);
      } catch (error) {
        return error instanceof HoldsUnread ? unreadable(market) : null;
      }
    },

    async leaving({ intent, key, proof, whole }, send) {
      const owner = now()?.owner;
      const book = bookOf(owner);
      const about = natureOf(intent);
      if (!owner || !book || !about) return send();
      const { market, does } = about;
      return inTurn(owner, market, false, async (free) => {
        if (!free && !whole) return refusal('trade.venue_order_sent_elsewhere', 'Order sent elsewhere', market);
        const held: Held = { review: key, market, does, since: Date.now(), words: '', sent: [proof], asked: [], lost: false };
        let before: Held | null = null;
        try {
          for (const one of book.list()) {
            if (one.review === key) before = one;
            else if (!whole && one.market === market && one.does === does && one.lost) return unanswered(one);
          }
          book.next(market);
          if (!before) book.put(held);
        } catch (error) {
          if (error instanceof HoldsUnread && !whole) return unreadable(market);
        }
        const lost = () => change(() => book.put({ ...(before ?? held), lost: true }));
        try {
          const answer = await send();
          if (answer.kind === 'unknown') lost();
          // A refusal of the second try says nothing about the first.
          else if (answer.kind === 'outcome' || !before) change(() => book.drop(key));
          return answer;
        } catch (error) {
          lost();
          throw error;
        }
      });
    },

    answered(key) {
      const book = bookOf(now()?.owner);
      if (book) change(() => book.drop(key));
    },
  };
}

/** The desk itself has shown this order: the other front still says it once. */
export function shownOnDesk(owner: string, clientOrderId: string): void {
  try {
    const book = holdBook(owner);
    const id = clientOrderId.toLowerCase();
    for (const held of book.list())
      if (held.sent.some((proof) => proof.by === 'order' && proof.id.toLowerCase() === id))
        book.settle(held, 'desk', { reached: true, words: '' });
  } catch {
    // Nothing is kept here, or it can't be read. The memory says so when an order is sent.
  }
}
