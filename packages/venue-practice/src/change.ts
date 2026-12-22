import { add, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type {
  UserVenueFill,
  UserVenueFundingPayment,
  UserVenueLiquidation,
  UserVenueMarginChange,
  UserVenueOrder,
} from '@intafaced/venue-contracts';
import type { AccountState, PlacedOrder } from './account.js';
import type { Change, Entry } from './store.js';

export const orderKey = (o: PlacedOrder): string => String(o.order.venueClientOrderId ?? o.order.venueOrderId);

export interface Taken {
  readonly symbol: string;
  readonly key: string;
  readonly size: Amount;
}

/** One change of one account, worked out on a copy. Nothing is true until the store has written the whole of it. */
export class AccountChange {
  state: AccountState;
  entries: Entry[] = [];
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
    const { entries, fills, fundings, marginChanges, taken } = this;
    const lengths = [entries.length, fills.length, fundings.length, marginChanges.length, taken.length] as const;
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
      entries.length = lengths[0];
      fills.length = lengths[1];
      fundings.length = lengths[2];
      marginChanges.length = lengths[3];
      taken.length = lengths[4];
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
