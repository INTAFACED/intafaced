import { add, compare, mul, sub as minus, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  fillResultOf,
  VenueRefusalError,
  type AccountCopyMade,
  type AsOf,
  type FillResultInput,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueAccountCopy,
  type UserVenueFill,
  type UserVenueFundingPayment,
  type UserVenuePosition,
  type VenueCandle,
} from '@intafaced/venue-contracts';
import type { HeldPosition } from './closed-desk-day.js';

export function dailyLossOf(fills: readonly FillResultInput[], asset: string): Amount | null {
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

/** What funding paid an account, below zero where the account paid it. */
export function paidIn(funding: readonly Pick<UserVenueFundingPayment, 'amount' | 'asset'>[], asset: string): Amount {
  const other = funding.find((paid) => coinOf(paid.asset) !== coinOf(asset));
  if (other) throw new DayUnreadError('uncountable', `funding today was paid in ${other.asset}, not ${asset}`);
  return funding.reduce((sum, paid) => add(sum, paid.amount), ZERO);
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

/** What is missing is the price from when the day began. Nothing but that price can bring the day back. */
export class DayStartUnread extends DayUnreadError {
  constructor(symbol: string) {
    super('unread', `${symbol} has no price from when the day began`);
    this.name = 'DayStartUnread';
  }
}

type DayFill = FillResultInput & Pick<UserVenueFill, 'side' | 'amount' | 'filledAt' | 'positionBefore'>;
export type DayPosition = Pick<UserVenuePosition, 'symbol' | 'side' | 'size' | 'markPrice' | 'unrealisedPnl'>;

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

function openResult(positions: readonly DayPosition[], carried: ReadonlyMap<string, Amount>): Amount {
  let result = ZERO;
  for (const p of positions)
    result = add(result, carried.has(p.symbol) ? signed(mul(p.size, p.markPrice, 'half-up'), p.side === 'long') : p.unrealisedPnl);
  return result;
}

/** For the same committed practice account on the same day, only the open part can move. Keep no fill history. */
function atMarks(fixed: Amount, carried: ReadonlyMap<string, Amount>) {
  const resultAt = (positions: readonly DayPosition[]) => add(fixed, openResult(positions, carried));
  return { resultAt, lossAt: (positions: readonly DayPosition[]) => lossOf(resultAt(positions)) };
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
    // A carried position counts from midnight. Only the price result is replaced: collateral settled today still counts.
    const one = fillResultOf(atStart.has(f.symbol) ? { ...f, realisedPnl: null } : f, asset);
    if (one === null) throw new DayUnreadError('uncountable', `a fill today paid its fee in an asset with no ${asset} price here`);
    result = add(result, one);
    if (atStart.has(f.symbol) && isPerp(f)) result = minus(result, signed(mul(f.amount, f.price, 'half-up'), f.side === 'buy'));
  }
  result = add(result, paidIn(funding, asset));
  result = add(result, openResult(positions, atStart));
  for (const [symbol, size] of atStart) {
    const price = priceAtStart.get(symbol);
    if (price === undefined) throw new DayStartUnread(symbol);
    const worth = mul(compare(size, ZERO) < 0 ? minus(ZERO, size) : size, price, 'half-up');
    result = minus(result, signed(worth, compare(size, ZERO) > 0));
  }
  return result;
}

const READS = 3;
const AGAIN_MS = 400;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
/** The candles that end where a day, or a copy, begins. */
const STEP_MS = { '1m': MINUTE_MS, '1h': 60 * MINUTE_MS } as const;
type Step = keyof typeof STEP_MS;
type StartPrice = { readonly price: Amount; readonly until?: number };

async function readStart(venue: UserVenue, symbol: string, { at, step }: { at: Date; step: Step }): Promise<StartPrice> {
  if (!venue.candles) throw new DayStartUnread(symbol);
  const first = await venue.candles(symbol, step, { limit: 1, openBefore: at });
  const last = first.value.at(-1);
  const width = STEP_MS[step];
  const end = at.getTime();
  if (last?.openAt.getTime() === end - width) return { price: last.closePrice };
  // Give the venue a minute to publish the closing candle before believing a gap.
  if (!venue.trades || (last && last.openAt.getTime() > end - width) || first.asOf.getTime() < end + MINUTE_MS)
    throw new DayStartUnread(symbol);

  const { value: trades } = await venue.trades(symbol, 10).catch((error: unknown) => {
    if (error instanceof VenueRefusalError && error.refusal.code === 'not_offered') throw new DayStartUnread(symbol);
    throw error;
  });
  const newest = Math.max(...trades.map((t) => t.tradedAt.getTime()));
  if (!Number.isFinite(newest)) throw new DayStartUnread(symbol);
  if (newest < end) {
    const openBefore = new Date((Math.floor(newest / width) + 1) * width);
    const candle = last ?? (await venue.candles(symbol, step, { limit: 1, openBefore })).value.at(-1);
    if (!candle) throw new DayStartUnread(symbol);
    const open = candle.openAt.getTime();
    if (!(open <= newest && newest < open + width && open + width <= end)) throw new DayStartUnread(symbol);
    if (!trades.some((t) => t.tradedAt.getTime() === newest && t.price === candle.closePrice)) throw new DayStartUnread(symbol);
    // Both lists could be late. Check them again before trusting this close for the rest of the day.
    return { price: candle.closePrice, until: Date.now() + 10 * MINUTE_MS };
  }

  // Only one answer spanning the boundary can tell us which candle really came last before it.
  if (!last) throw new DayStartUnread(symbol);
  const since = last.openAt;
  const limit = Math.floor((Math.max(first.asOf.getTime(), newest) - since.getTime()) / width) + 1;
  const wide = await venue.candles(symbol, step, { since, limit });
  let before: VenueCandle | undefined;
  let after = false;
  for (const row of wide.value) {
    if (row.openAt >= at) after = true;
    else if (!before || row.openAt > before.openAt) before = row;
  }
  if (!after || !before || before.openAt < since) throw new DayStartUnread(symbol);
  const closed = before.openAt.getTime() + width;
  if (closed > end || trades.some((t) => t.tradedAt.getTime() >= closed && t.tradedAt < at)) throw new DayStartUnread(symbol);
  return { price: before.closePrice };
}

/** Null: nobody can copy an account there. Only play money can be a copy, so no other venue is asked. */
async function copyThere(venue: UserVenue, account: UserVenueAccount): Promise<AsOf<UserVenueAccountCopy> | null> {
  if (!venue.venue.practice) return null;
  try {
    return (await venue.accountCopy?.(account)) ?? null;
  } catch (error) {
    if (error instanceof VenueRefusalError && error.refusal.code === 'not_offered') return null;
    throw error;
  }
}
/** Each of them says which account it was read from, where it can be another one a moment later. */
const ofOneAccount = (names: readonly (string | undefined)[]): boolean => new Set(names.filter((name) => name !== undefined)).size <= 1;

/** What the day counts from: its first second, or the moment a copy was made in it. What a copied position did before that, somebody else did. */
function beginsAt(since: Date, copy: AccountCopyMade | null): { readonly from: Date; readonly made: AccountCopyMade | null } {
  return copy && copy.copiedAt.getTime() > since.getTime() ? { from: copy.copiedAt, made: copy } : { from: since, made: null };
}

/** Counts an account's day from the venue's own record, and says from when (`from`). Throws `DayUnreadError`, or what the venue said, when any part of it is missing. */
export class DayCounter {
  private readonly starts = new Map<string, StartPrice>();

  constructor(private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {}

  async count(
    venue: UserVenue,
    account: UserVenueAccount,
    {
      asset,
      since,
      practicePositions,
      fresh = false,
    }: {
      readonly asset: string;
      readonly since: Date;
      readonly practicePositions?: AsOf<readonly UserVenuePosition[]>;
      /** Asks for the fills anew, where the answer of a moment ago could lack the last one. */
      readonly fresh?: boolean;
    },
  ) {
    for (let read = 1; ; read += 1) {
      const [positions, fills, funding, copied] = await Promise.all([
        practicePositions ?? venue.positions(account),
        practicePositions || fresh ? venue.fills(account, since, false, { fresh: true }) : venue.fills(account, since),
        venue.fundingPayments ? venue.fundingPayments(account, since) : null,
        copyThere(venue, account),
      ]);
      if (funding === null) throw new DayUnreadError('uncountable', `${venue.venue.displayName} doesn't say what funding was paid`);
      const isOne = ofOneAccount([positions.account, fills.account, funding.account, copied?.value.stands]);
      const atStart = isOne ? heldAtStart(positions.value, fills.value) : null;
      if (atStart === null) {
        if (practicePositions || read === READS) throw new DayUnreadError('unread', 'the account changed while it was read');
        await this.sleep(AGAIN_MS);
        continue;
      }
      if (practicePositions && (fills.asOf < positions.asOf || funding.asOf < positions.asOf || (copied && copied.asOf < positions.asOf)))
        throw new DayUnreadError('unread', 'the account history predates the practice positions');
      const { from, made } = beginsAt(since, copied?.value.copy ?? null);
      const day = { asset, positions: positions.value, fills: fills.value, funding: funding.value };
      const result =
        made?.openResult === undefined
          ? dayResultOf({ ...day, atStart, priceAtStart: await this.pricesAt(venue, atStart.keys(), { from, step: made ? '1m' : '1h' }) })
          : minus(dayResultOf({ ...day, atStart: new Map(), priceAtStart: new Map() }), made.openResult);
      // The sum is as old as the oldest part of it.
      const asOf = new Date(Math.min(...[positions, fills, funding, ...(copied ? [copied] : [])].map((part) => part.asOf.getTime())));
      // `alone`: no other account of theirs is in the sum.
      const dayRead = {
        result,
        loss: lossOf(result),
        asOf,
        from,
        positions: positions.value,
        paid: paidIn(funding.value, asset),
        alone: true,
      };
      const carried = made?.openResult === undefined ? atStart : new Map<string, Amount>();
      return {
        ...dayRead,
        ...(practicePositions && atMarks(minus(result, openResult(positions.value, carried)), carried)),
      };
    }
  }

  /** What positions that were held when the day began, and not traded since, made without their funding. Fills aren't read for it. */
  async carriedOver(
    venue: UserVenue,
    positions: readonly HeldPosition[],
    { asset, since }: { readonly asset: string; readonly since: Date },
  ) {
    const held = positions.map((p) => ({ ...p, unrealisedPnl: ZERO }));
    const atStart = heldAtStart(held, []) ?? new Map<string, Amount>();
    const priceAtStart = await this.pricesAt(venue, atStart.keys(), { from: since, step: '1h' });
    return dayResultOf({ asset, positions: held, fills: [], funding: [], atStart, priceAtStart });
  }

  private async pricesAt(venue: UserVenue, symbols: Iterable<string>, { from, step }: { from: Date; step: Step }) {
    // Only a candle that is over keeps its last price.
    const at = new Date(Math.floor(from.getTime() / MINUTE_MS) * MINUTE_MS);
    const each = [...symbols].map(async (symbol) => [symbol, await this.priceAt(venue, symbol, { at, step })] as const);
    return new Map(await Promise.all(each));
  }

  private async priceAt(venue: UserVenue, symbol: string, { at, step }: { at: Date; step: Step }): Promise<Amount> {
    const day = `${at.getTime()}:${venue.venue.id}:`;
    const kept = this.starts.get(day + symbol);
    if (kept && (kept.until === undefined || Date.now() < kept.until)) return kept.price;
    const start = await readStart(venue, symbol, { at, step });
    for (const key of this.starts.keys()) if (Number(key.slice(0, key.indexOf(':'))) < at.getTime() - DAY_MS) this.starts.delete(key);
    this.starts.set(day + symbol, start);
    return start.price;
  }
}
