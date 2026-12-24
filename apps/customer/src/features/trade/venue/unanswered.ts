import { z } from 'zod';
import type { OrderIntent, VenueIntent } from '../venue-api';

/** Every front of the app that sends orders. They share one memory, so an order sent in one is known in the other. */
export type Front = 'desk' | 'next';

/**
 * One thing that may have gone out, and what the exchange shows when it did: an order under this id, these orders gone, a
 * stop at this price. `key` is the name our service knows it by.
 */
export const proofSchema = z.union([
  z.object({ by: z.literal('order'), id: z.string(), key: z.string(), venue: z.string().optional() }),
  z.object({ by: z.literal('gone'), ids: z.array(z.string()), key: z.string() }),
  z.object({ by: z.literal('trigger'), id: z.string(), price: z.string(), key: z.string() }),
  z.object({ by: z.literal('answer'), key: z.string() }),
]);
export type Proof = z.infer<typeof proofSchema>;

const doesSchema = z.enum(['open', 'close', 'other']);
/** A stop or a target that was asked for and not answered: it isn't protection yet. */
const askedSchema = z.object({ kind: z.enum(['stop', 'target']), trigger: z.string(), covers: z.string(), id: z.string() });
export type Asked = z.infer<typeof askedSchema>;
const heldSchema = z.object({
  /** The review it was sent from, or its action key: one name for one press. */
  review: z.string(),
  market: z.string(),
  does: doesSchema,
  since: z.number(),
  words: z.string(),
  sent: z.array(proofSchema),
  asked: z.array(askedSchema),
  /** The answer didn't come. Until then it may simply be on its way. */
  lost: z.boolean(),
  /** A close whose position is gone since. Once it is answered for, it has nothing to say about the next one in that market. */
  gone: z.boolean().optional(),
  /** What was still to be sent after it, each as the sentence that says it wasn't. Absent: nobody wrote down whether there was anything. */
  after: z.array(z.string()).optional(),
});
export type Held = z.infer<typeof heldSchema>;
/** What became of something that had no answer, and which fronts have said so. */
const toldSchema = z.object({
  review: z.string(),
  market: z.string(),
  does: doesSchema,
  since: z.number(),
  at: z.number(),
  words: z.string(),
  reached: z.boolean(),
  /** An order itself arrived, and nothing that was asked for with it is left unsent or left over. Absent: that isn't known. */
  whole: z.boolean().optional(),
  said: z.array(z.string()),
});
export type Told = z.infer<typeof toldSchema>;

export type Box = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/** Something was kept and can't be read: nobody knows what is out, so nothing may be sent. */
export class HoldsUnread extends Error {}

const SAID_FOR_MS = 10 * 60_000;

const parsed = <T>(kept: string, shape: z.ZodType<T>): T | null => {
  try {
    return shape.safeParse(JSON.parse(kept)).data ?? null;
  } catch {
    return null;
  }
};

/**
 * What was sent and not yet answered, kept in the browser and not in the page: it outlives a reload, and every tab and both
 * fronts read the same. An order is written down before it leaves, each under a name of its own, so that two tabs that
 * write at once can't lose each other's.
 */
export function holdBook(owner: string, box: Box = localStorage) {
  const who = owner.toLowerCase();
  const heldKey = `if.venue.unanswered.${who}.`;
  const toldKey = `if.venue.settled.${who}`;
  const turnKey = (market: string) => `if.venue.turn.${who}.${market}`;
  const list = (): Held[] => {
    const all: Held[] = [];
    for (let i = 0; i < box.length; i += 1) {
      const name = box.key(i);
      const kept = name?.startsWith(heldKey) ? box.getItem(name) : null;
      if (kept === null) continue;
      const held = parsed(kept, heldSchema);
      if (!held) throw new HoldsUnread('an unanswered order cannot be read');
      all.push(held);
    }
    return all.sort((a, b) => a.since - b.since);
  };
  const told = (): Told[] => parsed(box.getItem(toldKey) ?? '[]', z.array(toldSchema)) ?? [];
  const tell = (next: Told[]) => box.setItem(toldKey, JSON.stringify(next.slice(0, 20)));
  const drop = (review: string) => box.removeItem(`${heldKey}${review}`);
  return {
    /** Whether a change in the browser's storage is one of this list. */
    keeps: (name: string | null): boolean => name === null || name === toldKey || name.startsWith(heldKey),
    list,
    of: (market: string): Held | null => list().find((one) => one.market === market) ?? null,
    put: (held: Held) => box.setItem(`${heldKey}${held.review}`, JSON.stringify(held)),
    drop,
    /** The desk's own venue was asked at `at` and showed positions in these markets only. It says nothing about a close at another one. */
    onlyOpenIn: (markets: ReadonlySet<string>, at: number) => {
      for (const held of list()) {
        const elsewhere = held.sent.some((proof) => proof.by === 'order' && proof.venue !== undefined);
        if (held.does !== 'close' || held.gone || elsewhere || held.since >= at || markets.has(held.market)) continue;
        box.setItem(`${heldKey}${held.review}`, JSON.stringify({ ...held, gone: true }));
      }
    },
    told,
    /**
     * What became of it is kept before the hold goes, so that a reload in between can't lose the answer. `by`: the front that
     * says it at this moment; null when nobody asked, and then every front still says it once.
     */
    settle: (
      { review, market, does, since }: Held,
      by: Front | null,
      { reached, words, whole }: Pick<Told, 'reached' | 'words' | 'whole'>,
    ) => {
      tell([{ review, market, does, since, at: Date.now(), words, reached, ...(whole ? { whole } : {}), said: by ? [by] : [] }, ...told()]);
      drop(review);
    },
    /** A lost order that did arrive, and that this front hasn't said yet. Asking for it is saying it. */
    unsaid: (front: Front, { market, does, review }: Pick<Held, 'market' | 'does' | 'review'>): Told | null => {
      const all = told();
      const one = all.find(
        (t) =>
          t.reached &&
          t.market === market &&
          t.does === does &&
          t.review !== review &&
          !t.said.includes(front) &&
          Date.now() - t.at < SAID_FOR_MS,
      );
      if (one) tell(all.map((t) => (t === one ? { ...t, said: [...t.said, front] } : t)));
      return one ?? null;
    },
    /** Counts what was sent in a market. A review made before the count moved is out of date in every tab. */
    turn: (market: string): number => Number(box.getItem(turnKey(market)) ?? 0),
    next: (market: string) => box.setItem(turnKey(market), String(Number(box.getItem(turnKey(market)) ?? 0) + 1)),
  };
}
export type HoldBook = ReturnType<typeof holdBook>;

type Locks = Pick<LockManager, 'request'>;
/** The turn to send in one market, in every tab of this browser. `alone`: nobody else is sending there. */
export const inMarket = <T>(
  { locks, owner, market, alone }: { locks: Locks; owner: string; market: string; alone: boolean },
  run: (free: boolean) => Promise<T>,
): Promise<T> =>
  locks.request(`if.venue.market.${owner.toLowerCase()}.${market}`, { ifAvailable: true, mode: alone ? 'exclusive' : 'shared' }, (lock) =>
    run(lock !== null),
  );

/** As much of an order as it takes to find it again. One our service made ready itself is known by no more than this. */
export type SentOrder = Pick<OrderIntent, 'kind' | 'symbol' | 'reduceOnly' | 'trigger'>;
/** A stop or a target of a position. An order that waits for its price and then opens one is none. */
export const isExit = ({ trigger, reduceOnly }: SentOrder): boolean => trigger !== undefined && reduceOnly;

/** An order that takes a position or money, and one that only makes a position smaller. Null: it is neither. */
export function natureOf(intent: VenueIntent | SentOrder | null): { market: string; does: 'open' | 'close' } | null {
  const orders = intent?.kind === 'place_orders' ? intent.orders : intent?.kind === 'place_order' ? [intent] : [];
  const acts = orders.filter((order) => !isExit(order));
  const [first] = acts;
  if (!first) return null;
  return { market: first.symbol, does: acts.every((order) => order.reduceOnly) ? 'close' : 'open' };
}
