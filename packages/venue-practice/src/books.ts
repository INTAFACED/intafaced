import type { AddressReader } from '@intafaced/address-reader';
import type { AccountFound, BorrowedBook } from '@intafaced/venue-contracts';
import { abs, mul, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { CopySource } from './copy.js';

export type BookReads = Pick<AddressReader, 'account' | 'coins' | 'traders'>;

/** One that was offered, and until when it can still be asked about. */
export interface LentBook {
  readonly id: string;
  readonly address: string;
  readonly untilMs: number;
}

export interface Weighed {
  readonly saves: Amount;
  /** It only held on in them: what its trades lost is what the account lost, so one sum says it all. */
  readonly heldOn: boolean;
}

export interface BooksDeps {
  /** Those of before a restart: our service began anew, and somebody is still looking at one of them. */
  readonly lent: readonly LentBook[];
  readonly keepLent: (all: readonly LentBook[]) => void;
  readonly now: () => number;
  /** Somebody of ours: they have an account here, or it is an address that one of them pasted. */
  readonly ours: (address: string) => boolean;
  readonly look: (source: CopySource) => AccountFound | null;
  /** What closing everything would have saved in the ten minutes that cost it most. Null: it has none, or nobody can say now. Found once, it is there at once for whoever asks. */
  readonly saves: (address: string) => Promise<Weighed | null>;
  readonly warn: (message: string) => void;
}

const BOOKS = 3;
/** Of so many the costliest ten minutes are looked for, one after the other, and the three that have the most to tell are lent. */
const WEIGHED = 5;
const KEPT_MS = 30 * 60_000;
/** Whoever borrowed one looks at it for longer than it is offered, and asks more about the same one. */
const GIVEN_MS = 2 * 3_600_000;
/** After a round that found too few. */
const AGAIN_MS = 60_000;
const LOOKED_AT_MOST = 60;
/** So many more are looked at for one whose trades matter and stand still, once there are enough that would do. */
const BETTER_MOST = 15;
const AT_ONCE = 2;
/** Whoever trades one of these now may be anybody. Together they are what most books here are made of. */
const WHERE = ['HYPE', 'SOL', 'XRP', 'DOGE', 'SUI', 'LINK', 'AAVE', 'xyz:NVDA', 'xyz:TSLA', 'xyz:GOLD'] as const;
const SMALLEST = parseAmount('2000');
const LARGEST = parseAmount('1000000');

/** A book a person can take in at a glance and that comes over whole: a few trades in different markets, and no machine's hundred orders. */
export const suits = ({ positions, orders, here, steady, leftInAll }: AccountFound): boolean =>
  steady &&
  leftInAll === 0 &&
  positions.length >= 3 &&
  positions.length <= 10 &&
  orders.length <= 20 &&
  here >= SMALLEST &&
  here <= LARGEST;

/** What its open trades are worth together. */
const atStake = ({ positions }: AccountFound): bigint => positions.reduce((all, { value }) => all + value, 0n);
/** Its trades are what the account is about: three of them are more than a crumb, and together they are at least half of what it is worth. */
const matters = (one: AccountFound): boolean =>
  one.positions.filter(({ value }) => value * 200n >= one.here).length >= 3 && atStake(one) * 2n >= one.here;

/**
 * Nobody quotes at the price on it. The price passes an order that waits a hair away every minute, and each time all that is said about "if it falls"
 * jumps by the size of that order. So none that would add to a trade stands within one percent of what the trade is worth now.
 */
const calm = ({ positions, orders }: AccountFound): boolean =>
  !positions.some(({ symbol, side, size, value }) =>
    orders.some(
      (o) =>
        o.symbol === symbol &&
        o.trigger === null &&
        o.side === (side === 'long' ? 'buy' : 'sell') &&
        abs(mul(o.price, size) - value) * 100n < value,
    ),
  );

const larger = (a: bigint, b: bigint): number => (a < b ? 1 : a > b ? -1 : 0);
const withoutStop = ({ positions, orders }: AccountFound): number =>
  positions.filter(({ symbol }) => !orders.some((o) => o.symbol === symbol && o.kind === 'stop')).length;

/**
 * Two or three real books from the public chain, for whoever has no address of their own. They are picked among those who trade right now,
 * only while somebody asks for them. Whose they are is known here and in our file for some hours, told to nobody, and none is ever one of our own people.
 */
export class BorrowedBooks {
  private books: { readonly book: BorrowedBook; readonly address: string }[] = [];
  private readonly given: Map<string, LentBook>;
  private pickedAt = Number.NEGATIVE_INFINITY;
  private picking = false;
  private named = 0;
  private readonly since: number;

  constructor(
    private readonly reads: BookReads,
    private readonly deps: BooksDeps,
  ) {
    this.since = deps.now();
    this.given = new Map(deps.lent.map((one) => [one.id, one]));
  }

  /** What there is now. The first who asks waits for them a little, and asks again. */
  list(): readonly BorrowedBook[] {
    const now = this.deps.now();
    const age = now - this.pickedAt;
    if (!this.picking && age > (this.books.length < BOOKS ? AGAIN_MS : KEPT_MS)) void this.pick();
    const over = [...this.given.values()].filter(({ untilMs }) => untilMs < now);
    for (const { id } of over) this.given.delete(id);
    const fresh = this.books.filter(({ book }) => !this.given.has(book.id));
    for (const { book, address } of fresh) this.given.set(book.id, { id: book.id, address, untilMs: now + KEPT_MS + GIVEN_MS });
    if (over.length > 0 || fresh.length > 0) this.deps.keepLent([...this.given.values()]);
    return this.books.map(({ book }) => book);
  }

  addressOf(id: string): string | null {
    const one = this.given.get(id);
    return !one || one.untilMs < this.deps.now() || this.deps.ours(one.address) ? null : one.address;
  }

  /** It can't be copied any more: its owner closed everything, or it is one of ours by now. */
  drop(id: string): void {
    this.books = this.books.filter(({ book }) => book.id !== id);
    if (this.given.delete(id)) this.deps.keepLent([...this.given.values()]);
  }

  private async pick(): Promise<void> {
    this.picking = true;
    try {
      const [coins, traders] = await Promise.all([this.reads.coins(), this.reads.traders(WHERE)]);
      const found: ((typeof this.books)[number] & { readonly good: boolean; readonly stake: bigint })[] = [];
      // The first in the list is the one the app offers: what may happen to it is worth looking at only where a lot is open.
      const best = (many: number) => [...found].sort((a, b) => Number(b.good) - Number(a.good) || larger(a.stake, b.stake)).slice(0, many);
      // Nobody waits for the end of the round while there is nothing to offer.
      const none = this.books.length === 0;
      let better = BETTER_MOST;
      const enough = () => found.filter(({ good }) => good).length >= WEIGHED || (found.length >= WEIGHED && better-- <= 0);
      // Those that were lent until now are looked at again first: a good one stays for as long as it is one, and the choice gets better with each round.
      const before = [...this.books.map(({ address }) => address), ...[...this.given.values()].reverse().map(({ address }) => address)];
      const left = [...new Set([...before, ...traders])].filter((address) => !this.deps.ours(address)).slice(0, LOOKED_AT_MOST);
      const lookOn = async (): Promise<void> => {
        for (let address = left.shift(); address !== undefined && !enough(); address = left.shift()) {
          const real = await this.reads.account(address, { turn: 'past' }).catch(() => null);
          const one = real && this.deps.look({ address, shown: false, real, coins, volume: null, record: null });
          if (!one || !suits(one)) continue;
          const markets = one.positions.map(({ symbol }) => symbol);
          // Whoever looks at it already is offered another one, so it keeps the number it has.
          const id = [...this.given.values()].find((one) => one.address === address)?.id ?? `${this.since}-${++this.named}`;
          const book = { id, worth: one.here, trades: markets.length, markets, noStop: withoutStop(one) };
          found.push({ address, book, good: matters(one) && calm(one), stake: atStake(one) });
          if (none) this.books = best(BOOKS);
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, lookOn));
      // What it did in its costliest ten minutes is what a visitor is asked about next, and one that has none leads nowhere.
      const saves = new Map<(typeof found)[number], Weighed | null>();
      const candidates = best(WEIGHED);
      const tells = (one: (typeof found)[number]): number => {
        const it = saves.get(one);
        if (it === undefined) return 1;
        if (!it || it.saves <= 0n) return 0;
        // Less than a hundredth of what it is worth is nothing to look back for, however clean it is.
        if (it.saves * 100n < one.book.worth) return 2;
        return !it.heldOn ? 3 : one.good ? 5 : 4;
      };
      const much = (one: (typeof found)[number]): bigint => saves.get(one)?.saves ?? 0n;
      for (const one of candidates) {
        saves.set(one, await this.deps.saves(one.address).catch(() => null));
        // Until the last one is weighed those of before stand there. Where none did, what is known already counts at once.
        if (none || saves.size === candidates.length)
          this.books = [...candidates].sort((a, b) => tells(b) - tells(a) || larger(much(a), much(b))).slice(0, BOOKS);
      }
    } catch (error) {
      this.deps.warn(`no borrowed book was picked: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.pickedAt = this.deps.now();
    this.picking = false;
  }
}
