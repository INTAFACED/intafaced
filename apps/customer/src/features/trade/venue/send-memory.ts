import type { ApiClient } from '../../../shared/api';
import { clockTime, dayDate, dayIn } from '../../../shared/time';
import { parseAmount } from '../../../shared/money';
import { accountTurn } from '../../../shared/account-stands';
import type { AsOf, VenueApi, VenueIntent, VenuePosition } from '../venue-api';
import { didNothing, findOutAll, type Found } from './find-out';
import type { ActionResult } from './send-action';
import { HoldsUnread, holdBook, inMarket, natureOf, type Box, type Held, type HoldBook, type Proof, type SentOrder } from './unanswered';

type Refusal = Extract<ActionResult, { kind: 'refused' }>;
export type MemoryWords = 'Order unanswered' | 'Order arrived' | 'Order sent elsewhere' | 'Orders unreadable';

export const ORDER_NOT_SENT: ReadonlySet<string> = new Set([
  'trade.venue_order_unanswered',
  'trade.venue_order_arrived',
  'trade.venue_order_sent_elsewhere',
  'trade.venue_orders_unreadable',
]);

export interface Leaving {
  /** Null: it is no order at all. It sets, moves or takes back a stop, which can never open anything twice. */
  readonly intent: VenueIntent | SentOrder | null;
  readonly key: string;
  /** It closes the whole position: it can never do more than that, so nothing unanswered stands in its way. */
  readonly whole?: boolean | undefined;
  readonly venueId?: string | undefined;
}

/**
 * Leave to sign and send one action: the memory was asked, and nothing sent before stands in its way. Signing and sending
 * take nothing else, and only a memory gives it, so no way of sending an order can forget to ask.
 */
class LeaveToSend {
  protected readonly given = true;
  constructor(readonly action: Leaving) {}
}
export type { LeaveToSend };
export const isLeave = (answer: LeaveToSend | Refusal): answer is LeaveToSend => answer instanceof LeaveToSend;

/** What a front asks the shared memory before it signs an order, and tells it while the order is on its way. */
export interface SendMemory {
  /** Asked before anything is signed. A refusal says why this order may not go out now. */
  readonly before: (action: Leaving) => Promise<LeaveToSend | Refusal>;
  /** Writes the order down, sends it, and forgets it when the answer is definite. */
  readonly leaving: (leave: LeaveToSend, proof: Proof, send: () => Promise<ActionResult>) => Promise<ActionResult>;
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
/** Longer than our service is ever given to answer: what was sent before that belongs to a page that is gone. */
const ON_ITS_WAY_MS = 20_000;
/** It has no answer and isn't simply on its way. Asking about one that is would take it back from its own page. */
const unansweredNow = ({ lost, since }: Held): boolean => lost || Date.now() - since > ON_ITS_WAY_MS;
/** An order from another day says which one: it is kept through a reload, and through the night. */
const sentAt = (since: number): string =>
  dayIn(since) === dayIn(Date.now()) ? clockTime(since) : `${dayDate(since)}, ${clockTime(since)}`;
const WAITING: Found = { is: 'waiting' };
/** Somebody has just pressed: an exchange that says nothing for this long hasn't answered. */
const inTime = (asked: Promise<Found>): Promise<Found> =>
  Promise.race([asked.catch(() => WAITING), new Promise<Found>((resolve) => setTimeout(() => resolve(WAITING), ASK_MS))]);

/**
 * The memory both fronts share, as today's desk uses it. An order of the same kind in the same market waits until the lost
 * one is answered for; the lost one itself may always be sent again under its own key. A browser that keeps nothing gets
 * the desk as it was: there the new front sends nothing at all.
 */
export function deskMemory(now: () => Remembering | null, box?: Box): SendMemory {
  const refusal = (code: string, words: MemoryWords, market: string, since = Date.now()): Refusal => {
    return { kind: 'refused', code, message: now()?.say(words, { market, time: sentAt(since) }) ?? '', beforeWallet: true };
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
    async before(action) {
      const { intent, key, whole } = action;
      const leave = new LeaveToSend(action);
      const asking = now();
      const owner = asking?.owner;
      const book = bookOf(owner);
      const about = natureOf(intent);
      if (!asking || !owner || !book || !about || whole) return leave;
      const { api, venue } = asking;
      const { market, does } = about;
      const others = () => book.list().filter((one) => one.market === market && one.does === does && one.review !== key);
      try {
        if (others().length > 0) {
          const refused = await inTurn(owner, market, true, async (free) => {
            for (const held of others()) {
              if (!free && !unansweredNow(held)) continue;
              const turn = accountTurn(owner);
              const found = await inTime(findOutAll({ venue, api, owner }, held));
              // Another account came to stand there: that one never sent it, and whatever was found out may be about either.
              if (book.isHere(held) === false) continue;
              if (found.is === 'waiting' || book.isHere(held) === null || accountTurn(owner) !== turn) return unanswered(held);
              const reached = found.is === 'reached' && !didNothing(found.order);
              book.settle(held, 'desk', { reached, words: '' });
              if (reached && !held.gone) return arrived(held);
            }
            return null;
          });
          if (refused) return refused;
        }
        const late = book.unsaid('desk', { market, does, review: key });
        return late ? arrived(late) : leave;
      } catch (error) {
        return error instanceof HoldsUnread ? unreadable(market) : leave;
      }
    },

    async leaving({ action: { intent, key, whole } }, proof, send) {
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
            else if (!whole && one.market === market && one.does === does && unansweredNow(one)) return unanswered(one);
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

/** For what is no order, such as allowing a fee: an order gets no leave here. */
export const noOrders = (words: string): SendMemory => ({
  before: (action) => Promise.resolve(natureOf(action.intent) ? notAsked(words) : new LeaveToSend(action)),
  leaving: (_leave, _proof, send) => send(),
  answered: () => undefined,
});
const notAsked = (message: string): Refusal => ({ kind: 'refused', code: 'trade.venue_order_not_asked', message, beforeWallet: true });

/**
 * A plan of several steps asks the shared memory once. It holds its market in every tab from that answer until the last
 * step is answered, and writes each step down itself, because it knows best what the exchange shows of it. So an order gets
 * leave only while the plan that asked holds its market, and what isn't written down never leaves.
 */
export interface PlanInTurn {
  readonly holds: (market: string) => boolean;
  readonly wroteDown: (key: string) => boolean;
  readonly words: string;
}
export const planMemory = ({ holds, wroteDown, words }: PlanInTurn): SendMemory => ({
  before(action) {
    const about = natureOf(action.intent);
    return Promise.resolve(about && !holds(about.market) ? notAsked(words) : new LeaveToSend(action));
  },
  leaving: ({ action }, { key }, send) => (wroteDown(key) || wroteDown(action.key) ? send() : Promise.resolve(notAsked(words))),
  answered: () => undefined,
});

/** The venue listed every position this owner has open. A close that was sent for another one is no reason to look at these first. */
export function closesOfGone(owner: string, { asOf, value }: AsOf<readonly VenuePosition[]>): void {
  try {
    const open = value.filter((one) => parseAmount(one.size) > 0n).map((one) => one.symbol);
    holdBook(owner).onlyOpenIn(new Set(open), Date.parse(asOf));
  } catch {
    // Nothing is kept here, or it can't be read. Then the close is asked about before the next one, as it was.
  }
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
