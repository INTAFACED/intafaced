import { add, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type {
  UserVenueArrival,
  UserVenueFill,
  UserVenueFundingPayment,
  UserVenueLiquidation,
  UserVenueMarginChange,
  UserVenueOrder,
} from '@intafaced/venue-contracts';
import type { AccountState, PlacedOrder } from './account.js';
import type { Change, CoinEntry, Entry, Withdrawn } from './store.js';

export const orderKey = (o: PlacedOrder): string => `${o.order.venueClientOrderId ?? o.order.venueOrderId}${o.older ? `#${o.seq}` : ''}`;

export interface Taken {
  readonly symbol: string;
  readonly key: string;
  readonly size: Amount;
}

/** One change of one account, worked out on a copy. Nothing is true until the store has written the whole of it. */
export class AccountChange {
  state: AccountState;
  entries: Entry[] = [];
  coinEntries: CoinEntry[] = [];
  arrivals: UserVenueArrival[] = [];
  withdrawals: Withdrawn[] = [];
  fills: UserVenueFill[] = [];
  fundings: UserVenueFundingPayment[] = [];
  marginChanges: UserVenueMarginChange[] = [];
  liquidations = new Map<string, UserVenueLiquidation>();
  builderEarned = new Map<string, Amount>();
  touched = new Set<string>();
  ended = new Map<string, PlacedOrder>();
  taken: Taken[] = [];
  /** The size shown at an order's price when it joined it: those ahead of it trade first. */
  joined = new Map<string, Amount | null>();
  action: Change['action'] = null;
  dirty = false;

  constructor(
    before: AccountState,
    readonly now: Date,
  ) {
    this.state = structuredClone(before);
  }

  book(kind: Entry['kind'], ref: string, amount: Amount): void {
    if (amount === ZERO && kind !== 'fill') return;
    this.state.booked = add(this.state.booked, amount);
    this.entries.push({ kind, ref, amount });
  }

  /** Dollars that come in or go out without a futures trade: from outside, to outside, for a coin or from one. */
  put(kind: Entry['kind'], ref: string, amount: Amount): void {
    this.book(kind, ref, amount);
    this.state.cash = add(this.state.cash, amount);
    this.state.putIn = add(this.state.putIn, amount);
  }

  /** The coin's side of the same movement, under the same key. */
  hold(coin: string, ref: string, amount: Amount): void {
    const left = add(this.state.coins.get(coin) ?? ZERO, amount);
    if (left < ZERO) throw new Error(`practice account ${this.state.no} would owe ${coin}`);
    if (left === ZERO) this.state.coins.delete(coin);
    else this.state.coins.set(coin, left);
    this.coinEntries.push({ coin, ref, amount });
  }

  next(): number {
    this.state.seq += 1;
    return this.state.seq;
  }

  update(o: PlacedOrder, order: Partial<UserVenueOrder>): void {
    o.order = { ...o.order, ...order };
    this.touched.add(orderKey(o));
  }

  end(o: PlacedOrder): void {
    this.state.orders.delete(orderKey(o));
    this.ended.set(orderKey(o), o);
  }

  /** Does all of `work`, or none of it. */
  attempt<T>(work: () => T): T {
    const { entries, coinEntries, arrivals, withdrawals, fills, fundings, marginChanges, taken } = this;
    const lists: unknown[][] = [entries, coinEntries, arrivals, withdrawals, fills, fundings, marginChanges, taken];
    const lengths = lists.map((list) => list.length);
    const kept = {
      state: structuredClone(this.state),
      liquidations: new Map(this.liquidations),
      builderEarned: new Map(this.builderEarned),
      touched: new Set(this.touched),
      ended: new Map(this.ended),
      joined: new Map(this.joined),
      dirty: this.dirty,
    };
    try {
      return work();
    } catch (error) {
      Object.assign(this, kept);
      lists.forEach((list, i) => list.splice(lengths[i] ?? 0));
      throw error;
    }
  }

  get changed(): boolean {
    return this.dirty || this.action !== null || this.entries.length > 0 || this.touched.size > 0 || this.ended.size > 0;
  }

  written(point: Change['point']): Change {
    const orders = [...this.ended.values()];
    for (const key of this.touched) {
      const live = this.state.orders.get(key);
      if (live) orders.push(live);
    }
    return {
      state: this.state,
      entries: this.entries,
      coinEntries: this.coinEntries,
      arrivals: this.arrivals,
      withdrawals: this.withdrawals,
      orders,
      fills: this.fills,
      fundings: this.fundings,
      liquidations: [...this.liquidations.values()],
      marginChanges: this.marginChanges,
      builderEarned: this.builderEarned,
      action: this.action,
      point,
      at: this.now,
    };
  }
}
