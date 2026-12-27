import { add, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type {
  UserVenueArrival,
  UserVenueFill,
  UserVenueFundingPayment,
  UserVenueHistoryPoint,
  UserVenueLiquidation,
  UserVenueMarginChange,
  UserVenueWithdrawal,
  VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import type { AccountState, OwedFunding, PlacedOrder } from './account.js';
import { thaw } from './codec.js';

/** What every store of practice accounts keeps, whether in a file or in one browser. */

export interface Entry {
  readonly kind: 'start' | 'fill' | 'funding' | 'covered' | 'forfeit' | 'coin' | 'deposit' | 'withdrawal' | 'returned' | 'copy';
  /** The business key of this movement. The same key on the same account is refused, so nothing is ever booked twice. */
  readonly ref: string;
  readonly amount: Amount;
}

/** What one movement did to a coin. The dollars it cost or brought are an `Entry` under the same key. */
export interface CoinEntry {
  readonly coin: string;
  readonly ref: string;
  readonly amount: Amount;
}

export type Withdrawn = UserVenueWithdrawal & { readonly requestedAt: Date; readonly destination: string };

/** What of a late payment no longer reached the account, from which moment on. */
export interface Unreached {
  readonly fromMs: number;
  readonly amount: Amount;
}

export interface Change {
  readonly state: AccountState;
  readonly entries: readonly Entry[];
  readonly coinEntries: readonly CoinEntry[];
  readonly arrivals: readonly UserVenueArrival[];
  readonly withdrawals: readonly Withdrawn[];
  readonly orders: readonly PlacedOrder[];
  readonly fills: readonly UserVenueFill[];
  readonly fundings: readonly UserVenueFundingPayment[];
  readonly unreached: readonly Unreached[];
  readonly liquidations: readonly UserVenueLiquidation[];
  readonly marginChanges: readonly UserVenueMarginChange[];
  readonly builderEarned: ReadonlyMap<string, Amount>;
  readonly action: { readonly nonce: string; readonly digest: string; readonly outcome: VenueSubmitOutcome } | null;
  readonly point: { readonly value: Amount; readonly pnl: Amount } | null;
  readonly at: Date;
}

/** Coins by name. A coin that came and went whole is not there. */
export function coinSums(
  rows: Iterable<{ readonly coin: string; readonly amount: Amount }>,
  from: Iterable<[string, Amount]> = [],
): Map<string, Amount> {
  const sums = new Map(from);
  for (const { coin, amount } of rows) sums.set(coin, add(sums.get(coin) ?? ZERO, amount));
  for (const [coin, amount] of sums) if (amount === ZERO) sums.delete(coin);
  return sums;
}
export const sameCoins = (a: ReadonlyMap<string, Amount>, b: ReadonlyMap<string, Amount>): boolean =>
  a.size === b.size && [...a].every(([coin, amount]) => b.get(coin) === amount);
/** An account written before a person could own coins here has none, and nothing was put into it. */
type KeptOwed = Pick<OwedFunding, 'symbol' | 'hour' | 'size' | 'price'> & Partial<OwedFunding>;
type KeptState = Omit<AccountState, 'orders' | 'owed'> & { readonly owed: readonly KeptOwed[] };
export function stateOf(body: string): Omit<AccountState, 'orders'> {
  const kept: KeptState = {
    coins: new Map(),
    putIn: ZERO,
    used: false,
    sinceOwed: [],
    ...thaw<Omit<KeptState, 'coins' | 'putIn' | 'used' | 'sinceOwed'>>(body),
  };
  // An hour that was written down before its terms were kept with it gets those of now, which is what it was paid by then.
  const own = (symbol: string): OwedFunding['own'] => {
    const p = kept.settings.get(symbol)?.mode === 'isolated' ? kept.positions.get(symbol) : undefined;
    return p ? { size: p.size, margin: p.margin, cost: p.cost, mark: null } : null;
  };
  const owed = kept.owed.map((o): OwedFunding => ({ expected: null, own: own(o.symbol), after: 0, ...o }));
  return { ...kept, owed };
}

export const isLive = (o: PlacedOrder): boolean => o.order.status === 'open' || o.order.status === 'partially_filled';

export type KeptPoint = UserVenueHistoryPoint & { readonly pnl: Amount };
export interface PointRow {
  readonly no: number;
  readonly at: number;
  readonly value: Amount;
  readonly pnl: Amount;
}

/** In minutes. Each goes into a day without a rest, so that none reaches over midnight (UTC). */
const STRETCHES = [5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440];
/** Of these moments the last one of each stretch of the clock, in at most `most` stretches or in days. */
export function lastOfEach(times: readonly number[], most: number): readonly number[] {
  if (times.length <= most) return times;
  // a point at midnight itself closes the day before it
  const lastOf = (minutes: number) => {
    const stretch = (at: number | undefined) => (at === undefined ? null : Math.ceil(at / (minutes * 60_000)));
    return times.filter((at, i) => i === 0 || stretch(at) !== stretch(times[i + 1]));
  };
  let kept: readonly number[] = [];
  for (const minutes of STRETCHES) {
    kept = lastOf(minutes);
    if (kept.length <= most) break;
  }
  return kept;
}
