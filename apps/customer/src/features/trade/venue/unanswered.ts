import { z } from 'zod';
import { accountStanding } from '../../../shared/account-stands';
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
  /** This is a step in front of an order of that kind, which was still to come. */
  before: doesSchema.optional(),
  /** The account it was sent from, where another one can come to stand behind the same address. Absent: the exchange said no such thing. */
  account: z.string().optional(),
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
  /**
   * The order itself, where it was still open when the answer came: `words` are of that moment, and whoever tells of it later looks up how it stands.
   * `unsent`: what was to follow it and never went out.
   */
  order: z
    .object({
      id: z.string(),
      side: z.enum(['buy', 'sell']),
      amount: z.string(),
      price: z.string(),
      trigger: z
        .object({ role: z.string(), price: z.string(), /** It gets in there, and ends nothing. */ enters: z.literal(true).optional() })
        .optional(),
      unsent: z.string(),
    })
    .optional(),
  /** The old stop or target that still rested beside it then, and the end of `words` that says so. */
  beside: z.object({ id: z.string(), words: z.string() }).optional(),
  /** An order of that kind surely never did anything, so `words` call for another one. */
  again: doesSchema.optional(),
  /** That other one is at the exchange since. It is told no more, or somebody sends a third, and it still counts for whoever asks what was sent. */
  over: z.boolean().optional(),
  said: z.array(z.string()),
  account: z.string().optional(),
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
  /**
   * Whether something is about the account that stands behind this address now. A copy that took its place never sent it: there it is neither told, nor
   * in the way, nor asked about, because that one's exchange would say that it never came. When its own account is back, so is this. Null: nobody
   * knows yet which one stands there.
   */
  const isHere = ({ account }: { readonly account?: string }): boolean | null => {
    const stands = accountStanding(owner);
    return account === undefined || (stands === null ? null : stands === account);
  };
  const all = (): Held[] => {
    const every: Held[] = [];
    for (let i = 0; i < box.length; i += 1) {
      const name = box.key(i);
      const kept = name?.startsWith(heldKey) ? box.getItem(name) : null;
      if (kept === null) continue;
      const held = parsed(kept, heldSchema);
      if (!held) throw new HoldsUnread('an unanswered order cannot be read');
      every.push(held);
    }
    return every.sort((a, b) => a.since - b.since);
  };
  /** The account that something was first written down for. One that stands nowhere yet is of the account of now. */
  const accountOf = ({ review, account }: Pick<Held, 'review' | 'account'>): string | undefined => {
    const was = parsed(box.getItem(`${heldKey}${review}`) ?? 'null', heldSchema);
    return account ?? (was ? was.account : accountStanding(owner)) ?? undefined;
  };
  const list = () => all().filter((one) => isHere(one) !== false);
  const ended = (): Told[] => parsed(box.getItem(toldKey) ?? '[]', z.array(toldSchema)) ?? [];
  /** One without an account is from before it was noted. Where the exchange names one now, nobody can say whose it was, so it isn't told on either. */
  const told = () =>
    ended().filter((one) => !one.over && isHere(one) === true && (one.account !== undefined || accountStanding(owner) === null));
  const tell = (next: Told[]) => box.setItem(toldKey, JSON.stringify(next.slice(0, 20)));
  const drop = (review: string) => box.removeItem(`${heldKey}${review}`);
  return {
    /** Whether a change in the browser's storage is one of this list. */
    keeps: (name: string | null): boolean => name === null || name === toldKey || name.startsWith(heldKey),
    /** What may be out for the account behind this address. While nobody knows which one stands there, all of it: it holds a market back rather than not. */
    list,
    isHere,
    /** Whether something under this name was ever kept, for whichever account. */
    knows: (key: string): boolean =>
      ended().some((one) => one.review === key) || all().some((one) => one.review === key || one.sent.some((proof) => proof.key === key)),
    of: (market: string): Held | null => list().find((one) => one.market === market) ?? null,
    /** It stays with the account it was first written down for, also when its answer is lost after another one came to stand there. */
    put: (held: Held) => box.setItem(`${heldKey}${held.review}`, JSON.stringify({ ...held, account: accountOf(held) })),
    drop,
    /** The desk's own venue was asked at `at` and showed positions in these markets only. It says nothing about a close at another one. */
    onlyOpenIn: (markets: ReadonlySet<string>, at: number) => {
      for (const held of list()) {
        const elsewhere = held.sent.some((proof) => proof.by === 'order' && proof.venue !== undefined);
        if (isHere(held) !== true || held.does !== 'close' || held.gone || elsewhere || held.since >= at || markets.has(held.market))
          continue;
        box.setItem(`${heldKey}${held.review}`, JSON.stringify({ ...held, gone: true }));
      }
    },
    told,
    /**
     * What became of it is kept before the hold goes, so that a reload in between can't lose the answer. `by`: the front that
     * says it at this moment; null when nobody asked, and then every front still says it once.
     */
    settle: (
      held: Held,
      by: Front | null,
      { reached, words, whole, order, beside, again }: Pick<Told, 'reached' | 'words' | 'whole' | 'order' | 'beside' | 'again'>,
    ) => {
      const { review, market, does, since } = held;
      const said = by ? [by] : [];
      tell([
        {
          review,
          market,
          does,
          since,
          at: Date.now(),
          words,
          reached,
          ...(whole ? { whole } : {}),
          ...(order ? { order } : {}),
          ...(beside ? { beside } : {}),
          ...(again ? { again } : {}),
          said,
          account: accountOf(held),
        },
        ...ended(),
      ]);
      drop(review);
    },
    /** An order pressed at `since` is at the exchange: whatever still calls for one like it from before that has been answered by it. */
    sentAgain: ({ market, does, since }: Pick<Held, 'market' | 'does' | 'since'>) => {
      const every = ended();
      const calls = (t: Told) => !t.over && t.market === market && t.again === does && t.since < since && isHere(t) === true;
      if (every.some(calls)) tell(every.map((t) => (calls(t) ? { ...t, over: true } : t)));
    },
    /** A lost order that did arrive, and that this front hasn't said yet. Asking for it is saying it. */
    unsaid: (front: Front, { market, does, review }: Pick<Held, 'market' | 'does' | 'review'>): Told | null => {
      const every = ended();
      const one = every.find(
        (t) =>
          isHere(t) === true &&
          t.reached &&
          t.market === market &&
          t.does === does &&
          t.review !== review &&
          !t.said.includes(front) &&
          Date.now() - t.at < SAID_FOR_MS,
      );
      if (one) tell(every.map((t) => (t === one ? { ...t, said: [...t.said, front] } : t)));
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
