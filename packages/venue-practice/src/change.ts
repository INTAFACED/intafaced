import { add, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type {
  UserVenueArrival,
  UserVenueFill,
  UserVenueFundingPayment,
  UserVenueLiquidation,
  UserVenueMarginChange,
  UserVenueOrder,
  VenueMarginMode,
} from '@intafaced/venue-contracts';
import type { AccountState, FarBooks, OpenLiquidation, PlacedOrder, Position } from './account.js';
import type { Change, CoinEntry, Entry, LoanEntry, Unreached, Withdrawn } from './store.js';

export const orderKey = (o: PlacedOrder): string => String(o.order.venueClientOrderId ?? o.order.venueOrderId);

/**
 * Clones every mutable container and nested mutable record of an account state without running V8 `structuredClone` over immutable
 * `UserVenueOrder`, `Date`, and `BigInt` graphs. Every field is listed explicitly so adding a field to `AccountState` stays type-checked.
 */
function cloneAccountState(s: AccountState): AccountState {
  const positions = new Map<string, Position>();
  for (const [k, p] of s.positions) positions.set(k, { ...p });
  const orders = new Map<string, PlacedOrder>();
  for (const [k, o] of s.orders) {
    orders.set(k, {
      ...o,
      parent: o.parent ? { ...o.parent } : null,
      ...(o.triggerHistory ? { triggerHistory: o.triggerHistory.slice() } : {}),
      ...(o.amountHistory ? { amountHistory: o.amountHistory.slice() } : {}),
    });
  }
  const settings = new Map<string, { x: number; mode: VenueMarginMode }>();
  for (const [k, v] of s.settings) settings.set(k, { ...v });
  const liquidating = new Map<string, OpenLiquidation>();
  for (const [k, l] of s.liquidating) liquidating.set(k, { ...l, parts: l.parts.slice() });
  return {
    no: s.no,
    owner: s.owner,
    createdAt: s.createdAt,
    cash: s.cash,
    booked: s.booked,
    granted: s.granted,
    putIn: s.putIn,
    coins: new Map(s.coins),
    ...(s.loan ? { loan: { ...s.loan, pledged: new Map(s.loan.pledged) } } : {}),
    used: s.used,
    seq: s.seq,
    positions,
    ...(s.spreadClosedThrough ? { spreadClosedThrough: new Map(s.spreadClosedThrough) } : {}),
    orders,
    settings,
    builderApprovals: new Map(s.builderApprovals),
    referredBy: s.referredBy,
    agents: new Map(s.agents),
    retiredAgents: new Set(s.retiredAgents),
    owed: s.owed.slice(),
    sinceOwed: s.sinceOwed.slice(),
    volume: new Map(s.volume),
    liquidating,
    cancelsAt: s.cancelsAt,
    lastFired: s.lastFired,
  };
}

export interface Taken {
  readonly symbol: string;
  readonly key: string;
  readonly size: Amount;
}

/** One change of one account, worked out on a copy. Nothing is true until the store has written the whole of it. */
export class AccountChange {
  private readonly before: AccountState;
  state: AccountState;
  entries: Entry[] = [];
  coinEntries: CoinEntry[] = [];
  /** What was added to the debt of this account, or taken off it. */
  loanEntries: LoanEntry[] = [];
  arrivals: UserVenueArrival[] = [];
  withdrawals: Withdrawn[] = [];
  ownMoves: Change['ownMoves'][number][] = [];
  opens: Change['opens'] = null;
  fills: UserVenueFill[] = [];
  fundings: UserVenueFundingPayment[] = [];
  /** What of a late payment no longer reached the account, from which moment on. */
  unreached: Unreached[] = [];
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
  /** What a large order at the market finds behind the nearest steps, read before this change began. */
  far: FarBooks = new Map();

  constructor(
    before: AccountState,
    readonly now: Date,
  ) {
    this.before = before;
    this.state = cloneAccountState(before);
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

  /** The debt's side of a movement. It never goes below nothing. */
  owe(ref: string, amount: Amount): void {
    const { loan } = this.state;
    if (!loan) throw new Error(`practice account ${this.state.no} has no loan`);
    loan.owed = add(loan.owed, amount);
    if (loan.owed < ZERO) throw new Error(`practice account ${this.state.no} would pay back more than it owes`);
    this.loanEntries.push({ ref, amount });
  }

  next(): number {
    this.state.seq += 1;
    return this.state.seq;
  }

  update(o: PlacedOrder, order: Partial<UserVenueOrder>): void {
    if (order.amount !== undefined && order.amount !== o.order.amount) {
      const base =
        o.amountHistory && o.amountHistory.length > 0 ? o.amountHistory : [{ atMs: o.placedAt.getTime(), amount: o.order.amount }];
      o.amountHistory = [...base, { atMs: this.now.getTime(), amount: order.amount }];
    }
    o.order = { ...o.order, ...order };
    this.touched.add(orderKey(o));
  }

  end(o: PlacedOrder): void {
    o.endedAt = this.now;
    this.state.orders.delete(orderKey(o));
    this.ended.set(orderKey(o), o);
  }

  private get isClean(): boolean {
    return (
      !this.dirty &&
      this.action === null &&
      this.entries.length === 0 &&
      this.coinEntries.length === 0 &&
      this.loanEntries.length === 0 &&
      this.arrivals.length === 0 &&
      this.withdrawals.length === 0 &&
      this.ownMoves.length === 0 &&
      this.opens === null &&
      this.fills.length === 0 &&
      this.fundings.length === 0 &&
      this.marginChanges.length === 0 &&
      this.taken.length === 0 &&
      this.liquidations.size === 0 &&
      this.builderEarned.size === 0 &&
      this.touched.size === 0 &&
      this.ended.size === 0 &&
      this.joined.size === 0
    );
  }

  /**
   * Does all of `work`, or none of it, when called at the start of a fresh `AccountChange` (before anything outside `countFunding` has
   * touched `this.state`). Avoids a second upfront clone on the happy path while restoring cleanly from `before` on error.
   */
  attemptFromStart<T>(work: () => T): T {
    if (!this.isClean) return this.attempt(work);
    try {
      return work();
    } catch (error) {
      this.state = cloneAccountState(this.before);
      this.entries.length = 0;
      this.coinEntries.length = 0;
      this.loanEntries.length = 0;
      this.arrivals.length = 0;
      this.withdrawals.length = 0;
      this.ownMoves.length = 0;
      this.opens = null;
      this.fills.length = 0;
      this.fundings.length = 0;
      this.unreached.length = 0;
      this.marginChanges.length = 0;
      this.taken.length = 0;
      this.liquidations.clear();
      this.builderEarned.clear();
      this.touched.clear();
      this.ended.clear();
      this.joined.clear();
      this.action = null;
      this.dirty = false;
      throw error;
    }
  }

  /** Does all of `work`, or none of it. */
  attempt<T>(work: () => T): T {
    const { entries, coinEntries, loanEntries, arrivals, withdrawals, ownMoves, fills, fundings, unreached, marginChanges, taken } = this;
    const lists: unknown[][] = [
      entries,
      coinEntries,
      loanEntries,
      arrivals,
      withdrawals,
      ownMoves,
      fills,
      fundings,
      unreached,
      marginChanges,
      taken,
    ];
    const lengths = lists.map((list) => list.length);
    const kept = {
      state: cloneAccountState(this.state),
      liquidations: new Map(this.liquidations),
      builderEarned: new Map(this.builderEarned),
      touched: new Set(this.touched),
      ended: new Map(this.ended),
      joined: new Map(this.joined),
      dirty: this.dirty,
      opens: this.opens,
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
    return (
      this.dirty ||
      this.action !== null ||
      this.entries.length > 0 ||
      this.loanEntries.length > 0 ||
      this.touched.size > 0 ||
      this.ended.size > 0
    );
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
      loanEntries: this.loanEntries,
      arrivals: this.arrivals,
      withdrawals: this.withdrawals,
      ownMoves: this.ownMoves,
      opens: this.opens,
      orders,
      fills: this.fills,
      fundings: this.fundings,
      unreached: this.unreached,
      liquidations: [...this.liquidations.values()],
      marginChanges: this.marginChanges,
      builderEarned: this.builderEarned,
      action: this.action,
      point,
      at: this.now,
    };
  }
}
