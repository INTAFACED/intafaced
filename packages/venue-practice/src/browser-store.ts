import { add, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type {
  UserVenueArrival,
  UserVenueDeposit,
  UserVenueFill,
  UserVenueFundingPayment,
  UserVenueLiquidation,
  UserVenueMarginChange,
  UserVenueOrderRecord,
  VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { moneyIn, newAccount, type AccountState, type PlacedOrder } from './account.js';
import type { LentBook } from './books.js';
import { orderKey } from './change.js';
import { freeze, thaw } from './codec.js';
import { KeptLists } from './kept-lists.js';
import type { ListedCoin } from './market.js';
import {
  coinSums,
  isLive,
  lastOfEach,
  sameCoins,
  stateOf,
  type Change,
  type KeptPoint,
  type PointRow,
  type Unreached,
  type Withdrawn,
} from './rows.js';
import type { PracticeStore } from './store.js';

/** What the engine needs of whatever keeps its accounts: the file of our own service, or one browser. */
export type AccountStore = Omit<
  Pick<PracticeStore, keyof PracticeStore>,
  'path' | 'copyTo' | 'close' | 'keepListing' | 'payments' | 'firstPoint' | 'point'
>;

/** Where a browser keeps the accounts it holds, as one text. */
export interface Keeps {
  read(): string | null;
  write(text: string): void;
}

interface Done {
  readonly digest: string;
  readonly at: number;
  readonly outcome: VenueSubmitOutcome;
  /** What the desk calls it. A page that was opened again knows nothing else of what it sent. */
  readonly key?: string;
}
/** One account with everything that ever happened on it. Never changed in place: a change makes the next one, and it stands whole or not at all. */
interface Book {
  readonly no: number;
  readonly owner: string;
  readonly state: string;
  readonly booked: Amount;
  readonly coins: ReadonlyMap<string, Amount>;
  readonly entries: ReadonlyMap<string, { readonly amount: Amount; readonly at: number }>;
  readonly coinRefs: ReadonlySet<string>;
  readonly orders: ReadonlyMap<string, PlacedOrder>;
  readonly fills: readonly UserVenueFill[];
  readonly fundings: ReadonlyMap<string, UserVenueFundingPayment>;
  readonly liquidations: ReadonlyMap<string, UserVenueLiquidation>;
  readonly marginChanges: ReadonlyMap<string, UserVenueMarginChange>;
  readonly actions: ReadonlyMap<string, Done>;
  readonly arrivals: ReadonlyMap<string, UserVenueArrival>;
  readonly withdrawals: ReadonlyMap<string, Withdrawn>;
  readonly points: ReadonlyMap<number, { readonly value: Amount; readonly pnl: Amount }>;
}
interface Kept {
  readonly epoch: string;
  readonly books: readonly Book[];
  readonly builders: ReadonlyMap<string, Amount>;
}

/** Somebody did something on it. Until then it is the same account in every tab, whoever opened it. */
const isUsed = (book: Book): boolean => book.actions.size + book.orders.size + book.arrivals.size + book.withdrawals.size > 0;
const NO_COPY = 'no account is copied here';
const bodyOf = ({ orders: _kept, ...rest }: AccountState): string => freeze(rest);
/** A key that stands there already is refused, so nothing is ever booked twice. */
function put<K, V>(rows: ReadonlyMap<K, V>, added: Iterable<readonly [K, V]>, what: string): ReadonlyMap<K, V> {
  const next = new Map(rows);
  for (const [key, value] of added) {
    if (next.has(key)) throw new Error(`${what} ${String(key)} is there already: the change was not written`);
    next.set(key, value);
  }
  return next;
}
const over = <K, V>(rows: ReadonlyMap<K, V>, added: Iterable<readonly [K, V]>): ReadonlyMap<K, V> => new Map([...rows, ...added]);
const byTime =
  <T>(at: (row: T) => Date, id: (row: T) => string) =>
  (a: T, b: T): number =>
    at(a).getTime() - at(b).getTime() || (id(a) < id(b) ? -1 : 1);
function addToPoints(points: Book['points'], { fromMs, amount }: Unreached, untilMs: number): Book['points'] {
  const later = [...points].filter(([at]) => at >= fromMs && at < untilMs);
  return over(
    points,
    later.map(([at, p]) => [at, { value: add(p.value, amount), pnl: add(p.pnl, amount) }] as const),
  );
}

/**
 * The accounts of one browser. The same rules as the file of our service: every dollar is an entry with its own key, an account that doesn't add up is
 * never written, and a change is there whole or not at all. It has no copies of public accounts, and no money comes or goes.
 */
export class BrowserStore implements AccountStore {
  readonly epoch: string;
  readonly orderLists = new KeptLists<UserVenueOrderRecord>();
  private books: ReadonlyMap<number, Book>;
  private builders: ReadonlyMap<string, Amount>;
  private isKept: boolean;
  private readonly names = new Map<string, string>();

  /** Throws when what was kept can't be read or doesn't add up: whoever opens it decides what to say then, and nothing is written over. */
  constructor(private readonly keeps: Keeps | null = null) {
    const text = keeps?.read() ?? null;
    const kept = text === null ? null : thaw<Kept>(text);
    this.isKept = kept !== null;
    this.epoch = kept?.epoch ?? globalThis.crypto.randomUUID().slice(0, 8);
    this.books = new Map(kept?.books.map((one) => [one.no, one]));
    this.builders = kept?.builders ?? new Map();
    this.load();
  }

  /** A page that is only looked at opens an account too, and it may not be the one that writes. So the first thing somebody does is what is kept. */
  private keep(books: ReadonlyMap<number, Book>, builders = this.builders): void {
    if (this.isKept || [...books.values()].some(isUsed)) {
      this.keeps?.write(freeze({ epoch: this.epoch, books: [...books.values()], builders } satisfies Kept));
      this.isKept = true;
    }
    this.books = books;
    this.builders = builders;
  }
  private book(no: number): Book {
    const one = this.books.get(no);
    if (!one) throw new Error(`practice account ${no} was never opened`);
    return one;
  }

  listing(): readonly ListedCoin[] {
    return [];
  }
  lent(): readonly LentBook[] {
    return [];
  }
  keepLent(): void {}

  load(): AccountState[] {
    return [...this.books.values()].map((book) => {
      const state: AccountState = { ...stateOf(book.state), orders: new Map() };
      for (const o of [...book.orders.values()].filter(isLive).sort((a, b) => a.seq - b.seq)) state.orders.set(orderKey(o), o);
      const entries = [...book.entries.values()].reduce((sum, one) => add(sum, one.amount), ZERO);
      if (entries !== state.booked || moneyIn(state) !== state.booked || book.booked !== state.booked)
        throw new Error(`practice account ${book.no} does not add up: its entries and its money differ`);
      if (!sameCoins(book.coins, state.coins))
        throw new Error(`practice account ${book.no} does not add up: its entries and its coins differ`);
      return state;
    });
  }
  nextNo(): number {
    return Math.max(0, ...this.books.keys()) + 1;
  }
  open(owner: string, at: Date): AccountState {
    if ([...this.books.values()].some((one) => one.owner === owner)) throw new Error('this account is open already');
    const state = newAccount(this.nextNo(), owner, at);
    const none = new Map<never, never>();
    this.keep(
      new Map(this.books).set(state.no, {
        no: state.no,
        owner,
        state: bodyOf(state),
        booked: ZERO,
        coins: none,
        entries: none,
        coinRefs: new Set(),
        orders: none,
        fills: [],
        fundings: none,
        liquidations: none,
        marginChanges: none,
        actions: none,
        arrivals: none,
        withdrawals: none,
        points: none,
      }),
    );
    return state;
  }

  commit(change: Change): void {
    this.commitAll([change]);
  }
  commitAll(changes: readonly Change[]): void {
    if (changes.length === 0) return;
    const books = new Map(this.books);
    const builders = new Map(this.builders);
    for (const change of changes) {
      books.set(change.state.no, this.written(this.book(change.state.no), change));
      for (const [builder, amount] of change.builderEarned) builders.set(builder, add(builders.get(builder) ?? ZERO, amount));
    }
    this.keep(books, builders);
    for (const { state } of changes) this.orderLists.forget(state.no);
  }
  private written(was: Book, change: Change): Book {
    const { state } = change;
    const at = change.at.getTime();
    const booked = change.entries.reduce((sum, e) => add(sum, e.amount), was.booked);
    const coins = coinSums(change.coinEntries, was.coins);
    if (booked !== state.booked || moneyIn(state) !== state.booked || !sameCoins(coins, state.coins))
      throw new Error(`practice account ${was.no} does not add up: the change was not written`);
    const refs = put(
      new Map([...was.coinRefs].map((ref) => [ref, true])),
      change.coinEntries.map((e) => [e.ref, true] as const),
      'coin entry',
    );
    let points = was.points;
    for (const f of change.fundings) points = addToPoints(points, { fromMs: f.periodAt.getTime(), amount: f.amount }, at);
    if (change.fundings.length > 0) for (const gone of change.unreached) points = addToPoints(points, gone, at);
    if (change.point) points = over(points, [[at, change.point]]);
    return {
      no: was.no,
      owner: was.owner,
      state: bodyOf(state),
      booked,
      coins,
      entries: put(
        was.entries,
        change.entries.map((e) => [e.ref, { amount: e.amount, at }] as const),
        'entry',
      ),
      coinRefs: new Set(refs.keys()),
      orders: over(
        was.orders,
        change.orders.map((o) => [orderKey(o), thaw<PlacedOrder>(freeze(o))] as const),
      ),
      fills: change.fills.length > 0 ? [...was.fills, ...change.fills.map((f) => Object.freeze({ ...f }))] : was.fills,
      fundings: put(
        was.fundings,
        change.fundings.map((f) => [f.paymentId, f] as const),
        'funding',
      ),
      liquidations: over(
        was.liquidations,
        change.liquidations.map((l) => [l.liquidationId, l] as const),
      ),
      marginChanges: put(
        was.marginChanges,
        change.marginChanges.map((c) => [c.nonce, c] as const),
        'margin change',
      ),
      actions: change.action ? put(was.actions, [[change.action.nonce, this.done(change.action, at)]], 'action') : was.actions,
      arrivals: put(
        was.arrivals,
        change.arrivals.map((a) => [a.arrivalId, a] as const),
        'arrival',
      ),
      withdrawals: over(
        was.withdrawals,
        change.withdrawals.map((w) => [w.nonce, w] as const),
      ),
      points,
    };
  }

  private done({ nonce, digest, outcome }: NonNullable<Change['action']>, at: number): Done {
    const key = this.names.get(nonce);
    return { digest, at, outcome, ...(key === undefined ? {} : { key }) };
  }
  /** Says what the desk calls an action before it is sent, so that its name is kept in the same write as what it did. */
  name(nonce: string, key: string): void {
    this.names.set(nonce, key);
  }
  /** What an action of that name did. Null: none was ever done here. */
  outcomeOf(key: string): VenueSubmitOutcome | null {
    for (const book of this.books.values()) for (const one of book.actions.values()) if (one.key === key) return one.outcome;
    return null;
  }
  action(no: number, nonce: string): { digest: string; outcome: VenueSubmitOutcome } | null {
    const one = this.books.get(no)?.actions.get(nonce);
    return one ? { digest: one.digest, outcome: one.outcome } : null;
  }
  forgetActionsBefore(before: number): void {
    const books = [...this.books.values()].map((one) => ({ ...one, actions: new Map([...one.actions].filter(([, a]) => a.at >= before)) }));
    if (books.some((one) => one.actions.size !== this.book(one.no).actions.size)) this.keep(new Map(books.map((one) => [one.no, one])));
  }
  order(no: number, cloid: string): PlacedOrder | null {
    return this.books.get(no)?.orders.get(cloid) ?? null;
  }
  allOrders(no: number): readonly PlacedOrder[] {
    return [...(this.books.get(no)?.orders.values() ?? [])].sort((a, b) => a.placedAt.getTime() - b.placedAt.getTime() || a.seq - b.seq);
  }
  orderHistory(no: number, most: number): UserVenueOrderRecord[] {
    return this.allOrders(no)
      .toReversed()
      .slice(0, most)
      .map(({ order, placedAt }) => ({ order, placedAt }));
  }
  fills(no: number, since: number): readonly UserVenueFill[] {
    return (this.books.get(no)?.fills ?? []).filter((f) => f.filledAt.getTime() >= since);
  }
  fundings(no: number, since: number): readonly UserVenueFundingPayment[] {
    return [...(this.books.get(no)?.fundings.values() ?? [])]
      .filter((f) => f.periodAt.getTime() >= since)
      .sort(
        byTime(
          (f) => f.periodAt,
          (f) => f.paymentId,
        ),
      );
  }
  liquidations(no: number, since: number): readonly UserVenueLiquidation[] {
    return [...(this.books.get(no)?.liquidations.values() ?? [])]
      .filter((l) => l.startedAt.getTime() >= since)
      .sort(
        byTime(
          (l) => l.startedAt,
          (l) => l.liquidationId,
        ),
      );
  }
  bookedBefore(no: number, beforeMs: number): Amount {
    return [...(this.books.get(no)?.entries.values() ?? [])].reduce((sum, e) => (e.at < beforeMs ? add(sum, e.amount) : sum), ZERO);
  }
  marginChange(no: number, nonce: string): UserVenueMarginChange | null {
    return this.books.get(no)?.marginChanges.get(nonce) ?? null;
  }
  builderEarned(builder: string): Amount {
    return this.builders.get(builder) ?? ZERO;
  }
  hasPast(no: number): boolean {
    const one = this.books.get(no);
    return one !== undefined && one.orders.size + one.arrivals.size + one.withdrawals.size > 0;
  }
  hasPlacedOrder(owner: string): boolean {
    return [...this.books.values()].some(
      (one) => one.owner === owner && [...one.orders.values()].some((o) => o.order.origin !== 'liquidation'),
    );
  }
  knows(address: string): boolean {
    return [...this.books.values()].some((one) => one.owner === address);
  }

  line(no: number, since: number, most: number): KeptPoint[] {
    const all = [...(this.books.get(no)?.points ?? [])].sort(([a], [b]) => a - b);
    const from = all.findLast(([at]) => at < since)?.[0] ?? since;
    const kept = new Set(
      lastOfEach(
        all.flatMap(([at]) => (at >= from ? [at] : [])),
        most,
      ),
    );
    return all.flatMap(([at, p]) => (kept.has(at) ? [{ at: new Date(at), ...p }] : []));
  }
  points(rows: readonly PointRow[]): void {
    if (rows.length === 0) return;
    const books = new Map(this.books);
    for (const { no, at, value, pnl } of rows) {
      const one = books.get(no);
      if (one) books.set(no, { ...one, points: over(one.points, [[at, { value, pnl }]]) });
    }
    this.keep(books);
  }
  pointsAt(at: number, all: ReadonlyMap<number, { readonly value: Amount; readonly pnl: Amount }>): void {
    this.points([...all].map(([no, p]) => ({ no, at, ...p })));
  }

  // Money comes and goes only on the exchange of our service, and only there a public account is copied.
  arrivals(no: number): UserVenueArrival[] {
    return [...(this.books.get(no)?.arrivals.values() ?? [])];
  }
  arrived(owner: string, id: string): boolean {
    return [...this.books.values()].some((one) => one.owner === owner && one.arrivals.has(id));
  }
  arrivedElsewhere(): string[] {
    return [];
  }
  withdrawals(no: number): Withdrawn[] {
    return [...(this.books.get(no)?.withdrawals.values() ?? [])];
  }
  withdrawal(no: number, nonce: string): Withdrawn | null {
    return this.books.get(no)?.withdrawals.get(nonce) ?? null;
  }
  pendingWithdrawals(): { readonly no: number; readonly withdrawal: Withdrawn }[] {
    return [];
  }
  moving(): boolean {
    return false;
  }
  chainDeposit(): UserVenueDeposit | null {
    return null;
  }
  keepChainDeposit(): void {
    throw new Error('no money comes in from a chain here');
  }
  depositsDue(): { readonly no: number; readonly deposit: UserVenueDeposit }[] {
    return [];
  }
  chainDeposits(): UserVenueDeposit[] {
    return [];
  }
  replace(): void {
    throw new Error(NO_COPY);
  }
  bringBack(): void {
    throw new Error(NO_COPY);
  }
  aside(): AccountState {
    throw new Error(NO_COPY);
  }
  copyOf(): null {
    return null;
  }
  keepChart(): void {
    throw new Error(NO_COPY);
  }
  copyChart(): undefined {
    return undefined;
  }
  forgetAddress(): void {}
  withoutPast(): never[] {
    return [];
  }
  withoutOlder(): never[] {
    return [];
  }
  keepPast(): void {
    throw new Error(NO_COPY);
  }
  keepOlder(): void {
    throw new Error(NO_COPY);
  }
  pastOf(): null {
    return null;
  }
  pastFills(): readonly UserVenueFill[] {
    return [];
  }
  pastFundings(): readonly UserVenueFundingPayment[] {
    return [];
  }
  pastMoves(): never[] {
    return [];
  }
}
