import { add, compare, mul, sub as minus, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  fillResultOf,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueFundingPayment,
  type UserVenuePosition,
} from '@intafaced/venue-contracts';

export function dailyLossOf(
  fills: readonly Pick<UserVenueFill, 'symbol' | 'price' | 'venueFee' | 'builderFee' | 'feeAsset' | 'realisedPnl'>[],
  asset: string,
): Amount | null {
  let result = ZERO;
  for (const f of fills) {
    const one = fillResultOf(f, asset);
    if (one === null) return null;
    result = add(result, one);
  }
  return lossOf(result);
}

const lossOf = (result: Amount): Amount => (compare(result, ZERO) < 0 ? minus(ZERO, result) : ZERO);

export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function nextUtcDay(startOfDay: Date): Date {
  return new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
}

/** Why a day couldn't be counted: `uncountable` stays so today, `unread` may answer in a moment. */
export class DayUnreadError extends Error {
  constructor(
    readonly why: 'uncountable' | 'unread',
    message: string,
  ) {
    super(message);
    this.name = 'DayUnreadError';
  }
}

type DayFill = Pick<
  UserVenueFill,
  'symbol' | 'side' | 'price' | 'amount' | 'venueFee' | 'builderFee' | 'feeAsset' | 'realisedPnl' | 'filledAt' | 'positionBefore'
>;
type DayPosition = Pick<UserVenuePosition, 'symbol' | 'side' | 'size' | 'markPrice' | 'unrealisedPnl'>;

/** External: Hyperliquid names the money on its perpetuals side after that side (`USDC-PERP`, also what funding is paid in). It is the same coin. */
const coinOf = (asset: string): string => asset.replace(/-PERP$/, '');

const signed = (amount: Amount, up: boolean): Amount => (up ? amount : minus(ZERO, amount));
const isPerp = (f: DayFill) => f.positionBefore !== undefined || f.realisedPnl !== null;

/** What each position was when the day began: today's fills taken off what is held now. Null: the fills and the positions are of two moments. */
export function heldAtStart(positions: readonly DayPosition[], fills: readonly DayFill[]): ReadonlyMap<string, Amount> | null {
  const held = new Map(positions.map((p) => [p.symbol, signed(p.size, p.side === 'long')]));
  const byMarket = new Map<string, DayFill[]>();
  for (const f of fills) if (isPerp(f)) byMarket.set(f.symbol, [...(byMarket.get(f.symbol) ?? []), f]);
  for (const [symbol, rows] of byMarket) {
    const before = rows.reduce((q, f) => minus(q, signed(f.amount, f.side === 'buy')), held.get(symbol) ?? ZERO);
    // One order can fill in many parts within a millisecond, and nothing says which came first.
    const first = Math.min(...rows.map((f) => f.filledAt.getTime()));
    const told = rows.filter((f) => f.filledAt.getTime() === first && f.positionBefore !== undefined);
    if (told.length > 0 && !told.some((f) => f.positionBefore === before)) return null;
    held.set(symbol, before);
  }
  return new Map([...held].filter(([, size]) => size !== ZERO));
}

/**
 * What trading made since the day began: closed trades, fees, funding, and what open positions moved since then. What a position had
 * already lost the day before isn't today's loss, so one held over the turn of the day counts from its price at that moment. A deposit
 * or a withdrawal is none of these.
 */
export function dayResultOf(day: {
  readonly asset: string;
  readonly positions: readonly DayPosition[];
  readonly fills: readonly DayFill[];
  readonly funding: readonly Pick<UserVenueFundingPayment, 'amount' | 'asset'>[];
  readonly atStart: ReadonlyMap<string, Amount>;
  readonly priceAtStart: ReadonlyMap<string, Amount>;
}): Amount {
  const { asset, positions, fills, funding, atStart, priceAtStart } = day;
  let result = ZERO;
  for (const f of fills) {
    const one = fillResultOf(atStart.has(f.symbol) ? { ...f, realisedPnl: null } : f, asset);
    if (one === null) throw new DayUnreadError('uncountable', `a fill today paid its fee in an asset with no ${asset} price here`);
    result = add(result, one);
    if (atStart.has(f.symbol) && isPerp(f)) result = minus(result, signed(mul(f.amount, f.price, 'half-up'), f.side === 'buy'));
  }
  for (const paid of funding) {
    if (coinOf(paid.asset) !== coinOf(asset))
      throw new DayUnreadError('uncountable', `funding today was paid in ${paid.asset}, not ${asset}`);
    result = add(result, paid.amount);
  }
  for (const p of positions)
    result = add(result, atStart.has(p.symbol) ? signed(mul(p.size, p.markPrice, 'half-up'), p.side === 'long') : p.unrealisedPnl);
  for (const [symbol, size] of atStart) {
    const price = priceAtStart.get(symbol);
    if (price === undefined) throw new DayUnreadError('unread', `${symbol} has no price from when the day began`);
    const worth = mul(compare(size, ZERO) < 0 ? minus(ZERO, size) : size, price, 'half-up');
    result = minus(result, signed(worth, compare(size, ZERO) > 0));
  }
  return result;
}

const READS = 3;
const AGAIN_MS = 400;

/** Counts an account's day from the venue's own record. Throws `DayUnreadError`, or what the venue said, when any part of it is missing. */
export class DayCounter {
  /** The last price before a day began never changes again. */
  private readonly starts = new Map<string, Amount>();

  constructor(private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {}

  async count(venue: UserVenue, account: UserVenueAccount, { asset, since }: { readonly asset: string; readonly since: Date }) {
    for (let read = 1; ; read += 1) {
      const [positions, fills, funding] = await Promise.all([
        venue.positions(account),
        venue.fills(account, since),
        venue.fundingPayments ? venue.fundingPayments(account, since) : null,
      ]);
      if (funding === null) throw new DayUnreadError('uncountable', `${venue.venue.displayName} doesn't say what funding was paid`);
      const atStart = heldAtStart(positions.value, fills.value);
      if (atStart === null) {
        if (read === READS) throw new DayUnreadError('unread', 'an order was filling while the account was read');
        await this.sleep(AGAIN_MS);
        continue;
      }
      const priceAtStart = new Map(
        await Promise.all([...atStart.keys()].map(async (symbol) => [symbol, await this.priceAt(venue, symbol, since)] as const)),
      );
      const result = dayResultOf({
        asset,
        positions: positions.value,
        fills: fills.value,
        funding: funding.value,
        atStart,
        priceAtStart,
      });
      const asOf = new Date(Math.min(positions.asOf.getTime(), fills.asOf.getTime()));
      return { result, loss: lossOf(result), asOf };
    }
  }

  private async priceAt(venue: UserVenue, symbol: string, at: Date): Promise<Amount> {
    const day = `${at.getTime()}:${venue.venue.id}:`;
    const kept = this.starts.get(day + symbol);
    if (kept !== undefined) return kept;
    const last = (await venue.candles?.(symbol, '1h', { limit: 1, openBefore: at }))?.value.at(-1);
    if (!last) throw new DayUnreadError('unread', `${symbol} has no price from when the day began`);
    for (const key of this.starts.keys()) if (Number(key.slice(0, key.indexOf(':'))) < at.getTime()) this.starts.delete(key);
    this.starts.set(day + symbol, last.closePrice);
    return last.closePrice;
  }
}
