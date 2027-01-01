/**
 * What a person confirmed, written down before anything goes out: each move under a key of its own in this browser. It outlives a
 * reload, every tab reads the same, and it is the only thing that can go on, under the key and with the figures it was made with.
 */
import { z } from 'zod';

const entrySchema = z.object({
  /** The move's id, which is also the review it was confirmed in: one review is one move. */
  id: z.string().min(1),
  /**
   * `withdraw`: the exchange pays it out. `deposit`: the wallet pays it in. `send`: the wallet pays somebody. `fill`: the wallet pays it
   * into Spending. `payout`: Spending pays it to the wallet.
   */
  kind: z.enum(['withdraw', 'deposit', 'send', 'fill', 'payout']),
  /** Somebody's address. Null: it stays with this person. */
  to: z.string().nullable().default(null),
  /** It goes into Spending, at this address of the person's own. */
  into: z.string().nullable().default(null),
  /** Out of Spending, and from the wallet on to trading: it becomes a `deposit` as soon as it lies in the wallet. */
  onward: z.boolean().default(false),
  /** The first half of its way is behind it: out of Spending into the wallet, or out of the wallet onto the network. */
  passed: z.object({ at: z.number(), tx: z.string() }).nullable().default(null),
  /** What the wallet signed first. Out of Spending a lost answer is asked for again with the very same; over Circle it is the permission to take the money. */
  signature: z.string().nullable().default(null),
  /** Over Circle: the second until which that permission can be used. */
  until: z.number().nullable().default(null),
  owner: z.string().min(1),
  /** Which of the accounts behind that address it was about, where the exchange says it. A copy takes the place of the one before it. */
  account: z.string().nullable().default(null),
  /** As the exchange names it, and as a person does. */
  asset: z.string(),
  coin: z.string(),
  /** What leaves in all, every fee included. */
  amount: z.string(),
  fee: z.string(),
  /** What the wallet signs for: `amount` less what is taken beside it. */
  signed: z.string(),
  /** How long it normally takes, in seconds. */
  takes: z.number().nullable(),
  network: z.string().nullable(),
  /** A withdrawal: the way out that was read, with the most it may cost. */
  way: z
    .object({
      id: z.string(),
      networkFee: z.string(),
      beside: z.string(),
      route: z.object({ chainId: z.number(), networkFee: z.string(), openingFee: z.string() }).nullable(),
    })
    .nullable(),
  /** What the wallet pays: which coin on which network, and to which address. No token: the network's own coin. */
  door: z.object({ chainId: z.number(), token: z.string().nullable(), decimals: z.number(), address: z.string() }).nullable(),
  /** What the network was expected to take for that. `most`: the wallet we made signs for no more, as the review said. */
  gas: z.object({ coin: z.string(), fee: z.string(), most: z.string().optional() }).nullable(),
  /** It waits at the network, and may go for more: at most so much, which then is its `most`. */
  raise: z.object({ most: z.string() }).nullable().default(null),
  /** When more was offered for it last. */
  raisedAt: z.number().nullable().default(null),
  /** What our service knows it by. It never changes, so whatever is sent twice under it leaves once. */
  key: z.string().min(1),
  at: z.number(),
  /**
   * `confirm`: waits for the proof that it is them. `sign`: waits for the wallet. `going`: it may be out, and this page is on it.
   * `asking`: the answer got lost. `left`: the exchange or the network took it. `over`: nothing left, or it came back.
   */
  is: z.enum(['confirm', 'sign', 'going', 'asking', 'left', 'over']),
  /** They type a code, because no passkey can confirm it here. */
  code: z.boolean(),
  approval: z.string().nullable(),
  confirmedAt: z.number().nullable(),
  sentAt: z.number().nullable(),
  endedAt: z.number().nullable(),
  /** A withdrawal: its number at the exchange. */
  nonce: z.string().nullable(),
  /** What the wallet pays: how many transactions the wallet had made before this one, and its own. */
  count: z.number().nullable(),
  tx: z.string().nullable(),
  /** What the wallet was asked for under that number, to the letter: only by this can anybody say what became of it. */
  call: z.object({ chainId: z.number(), to: z.string(), value: z.string(), data: z.string() }).nullable().default(null),
  /** Dollars of the wallet we made, which our service hands in: the id that People pay knows it by. Then it has no number of the wallet, and no fee. */
  by: z.string().nullable().default(null),
  /** Why it is over, or what the last try said. */
  why: z.string().nullable(),
  /** It left and came back, which is another thing than never having left. */
  back: z.boolean(),
  /**
   * How a payment out of the wallet ended, as the one place says it that answers for a wallet's numbers. Only `never`, `unseen` and `turned down` let anybody
   * hear that the money is in the wallet. `once`: a later row is the same payment. `not known`: nobody can say it any more.
   */
  ended: z.enum(['never', 'unseen', 'turned down', 'replaced', 'once', 'not known']).nullable().default(null),
  /** It was given up without knowing: the network knew of nothing and the wallet may still be asking, or nobody can be asked. It stays after a sign-out. */
  doubt: z.boolean(),
});
export type Entry = z.infer<typeof entrySchema>;
/**
 * Whether a move is one of the account that stands behind its address now. What left or came to the one before is told where that one stands: the
 * copy in its place never sent it, and would wait for it for ever.
 */
export const ofAccount = (one: Pick<Entry, 'kind' | 'account'>, stands: string | null): boolean =>
  (one.kind !== 'withdraw' && one.kind !== 'deposit') || one.account === null || stands === null || one.account === stands;

/** What was written down is there and can't be read: nobody knows what is out, so nothing may be sent. */
export class BookUnread extends Error {}

export type Box = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
/** Finished ones stay so long that somebody can look them up, or until they sign out (`live/left-behind.ts`); the exchange keeps them for good. */
const KEPT = 60;

export function bookOf(owner: string, box: Box = localStorage) {
  const start = `if.next.money.${owner.toLowerCase()}.`;
  const watchers = new Set<() => void>();
  let seen: { text: string; rows: readonly Entry[] | null } | null = null;

  const texts = (): string[] => {
    const keys: string[] = [];
    for (let i = 0; i < box.length; i += 1) {
      const key = box.key(i);
      if (key?.startsWith(start)) keys.push(key);
    }
    return keys.sort().flatMap((key) => box.getItem(key) ?? []);
  };
  const parsed = (text: string): Entry | null => {
    try {
      return entrySchema.safeParse(JSON.parse(text)).data ?? null;
    } catch {
      return null;
    }
  };
  /** Every move, the newest first. Null: one of them can't be read. The same object as long as nothing changed. */
  const read = (): readonly Entry[] | null => {
    const all = texts();
    const text = all.join('\n');
    if (seen?.text === text) return seen.rows;
    const rows = all.map(parsed);
    const whole = rows.every((one): one is Entry => one !== null);
    seen = { text, rows: whole ? rows.sort((a, b) => b.at - a.at) : null };
    return seen.rows;
  };
  const list = (): readonly Entry[] => {
    const rows = read();
    if (rows === null) throw new BookUnread('a move that was written down cannot be read');
    return rows;
  };
  const tell = () => {
    for (const watcher of watchers) watcher();
  };
  const other = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(start)) tell();
  };
  const of = (id: string): Entry | null => list().find((one) => one.id === id) ?? null;
  const put = (one: Entry) => {
    box.setItem(start + one.id, JSON.stringify(one));
    const done = list().filter((each) => each.is === 'left' || each.is === 'over');
    for (const old of done.slice(KEPT)) box.removeItem(start + old.id);
    tell();
  };
  return {
    read,
    list,
    of,
    put,
    /** Changes what is written down of one move. With `from`, only while it still stands there: somebody else may have moved it on. */
    change(id: string, next: Partial<Omit<Entry, 'id' | 'key' | 'owner'>>, from?: Entry['is']): void {
      const was = of(id);
      if (!was) throw new BookUnread('a move that was written down is gone');
      if (from === undefined || was.is === from) put({ ...was, ...next });
    },
    watch(onChange: () => void) {
      watchers.add(onChange);
      if (watchers.size === 1 && typeof window !== 'undefined') window.addEventListener('storage', other);
      return () => {
        watchers.delete(onChange);
        if (watchers.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', other);
      };
    },
  };
}
export type Book = ReturnType<typeof bookOf>;

/** A wallet that never answered about a deposit can still be holding the question: this long nobody says that it didn't leave. */
export const WALLET_MS = 10 * 60_000;
/** Nobody can say yet whether it left. */
export const open = (one: Entry): boolean => one.is === 'going' || one.is === 'asking';
/** Spending may have taken it from its book already, and only wants to hear once more who asks. */
export const begun = (one: Entry): boolean => one.kind === 'payout' && one.is === 'confirm' && one.sentAt !== null;
