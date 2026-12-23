import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import { maintenanceMarginOf } from '@intafaced/venue-contracts';
import { SCALE, type Amount } from '@intafaced/money-math';
import { useResource, type Resource } from '../../../../shared/resource';
import { authoredRefusal, type ApiResult } from '../../../../shared/api';
import { parseAmount } from '../../../../shared/money';
import { useVenueRead } from '../../venue/shared-read';
import { useVenueApi, type VenueAccount } from '../../venue/VenueKit';
import type { OrderIntent, VenueApi, VenueMarket, VenueOrder, VenuePosition, VenuePreview } from '../../venue-api';
import { moneyOf, withOrder, type PastDays, type ReplayAccount, type ReplayHeld, type ReplayOrder, type Replayed } from './account-replay';
import { replayInWorker } from './account-replay-run';
import { isStopOf } from './stop-cover';
import { wholeTiersOf } from './venue-calculator-logic';

/** Later than this the line stays away: an order never waits for it. */
export const LINE_WITHIN_MS = 2_000;
const DAY_MS = 86_400_000;
export const DAYS_REPLAYED = 400;
/** Each of those days is a start, so one more close stands before them, and today's bar isn't whole yet. */
const DAYS_ASKED = DAYS_REPLAYED + 2;
/** A move smaller than one part in this many counts as nothing changed, or the line would flicker with every price. */
const STEADY = 200n;

type Read = Pick<VenueApi, 'accountSummary' | 'candles'>;
const MARKETS_MS = 5_000;

export interface OrderAsked {
  readonly intent: Pick<OrderIntent, 'symbol' | 'side' | 'reduceOnly'>;
  /** The whole order, also when it goes out in parts. */
  readonly amount: string;
  readonly terms: Pick<NonNullable<VenuePreview['perpetual']>, 'marginMode' | 'leverageBps'>;
}

interface AccountRead {
  readonly positions: readonly VenuePosition[];
  readonly openOrders: readonly VenueOrder[];
  readonly markets: readonly VenueMarket[];
}

export interface AccountLasts {
  readonly now: Replayed;
  readonly after: Replayed;
}

const size = (x: Amount): Amount => (x < 0n ? -x : x);

/** Only a stop that rests at the exchange counts, and one with a limit price may stay unfilled. */
function stopsOf(position: VenuePosition, openOrders: readonly VenueOrder[]): ReplayHeld['stops'] {
  const mark = parseAmount(position.markPrice);
  return openOrders
    .filter((o) => isStopOf(position, o) && o.type === 'market')
    .map((o) => ({ price: parseAmount(o.trigger!.price), size: parseAmount(o.remaining) }))
    .filter((stop) => stop.size > 0n && (position.side === 'long' ? stop.price < mark : stop.price > mark));
}

/** The account as the exchange reports it, or null while a part of it isn't known. */
export function accountOf(read: AccountRead, crossAvailable: string): ReplayAccount | null {
  let shared = parseAmount(crossAvailable);
  const held: ReplayHeld[] = [];
  for (const position of read.positions) {
    const amount = parseAmount(position.size);
    if (amount === 0n) continue;
    const market = read.markets.find((m) => m.symbol === position.symbol);
    const tiers = market ? wholeTiersOf(market) : null;
    const mark = parseAmount(position.markPrice);
    if (tiers === null || mark <= 0n) return null;
    const own = position.marginMode === 'isolated' ? parseAmount(position.margin) + parseAmount(position.unrealisedPnl) : null;
    if (own === null) shared += maintenanceMarginOf(tiers, (size(amount) * mark) / SCALE);
    held.push({
      symbol: position.symbol,
      size: position.side === 'long' ? size(amount) : -size(amount),
      mark,
      own,
      stops: stopsOf(position, read.openOrders),
      tiers,
    });
  }
  return { shared, held };
}

/** The whole days up to the last one that has ended. A day without prices ends a market's past. */
export function pastDays({ asOf, value }: { readonly asOf: string; readonly value: readonly VenueCandle[] }): PastDays {
  const byDay = new Map(value.map((bar) => [Date.parse(bar.openAt) / DAY_MS, bar]));
  const past = { high: [] as Amount[], low: [] as Amount[], close: [] as Amount[] };
  for (let day = Math.floor(Date.parse(asOf) / DAY_MS) - 1; past.close.length < DAYS_ASKED - 1; day -= 1) {
    const bar = byDay.get(day);
    const low = bar ? parseAmount(bar.lowPrice) : 0n;
    if (!bar || low <= 0n) break;
    past.high.push(parseAmount(bar.highPrice));
    past.low.push(low);
    past.close.push(parseAmount(bar.closePrice));
  }
  return { high: past.high.reverse(), low: past.low.reverse(), close: past.close.reverse() };
}

const today = (): number => Math.floor(Date.now() / DAY_MS);
let keptDays: { readonly day: number; readonly of: Map<string, Promise<PastDays | null>> } = { day: 0, of: new Map() };

/** Days that have ended don't change, so each market is read once a day, and a slow answer still serves the next review. */
function daysOf(venue: Read, symbol: string): Promise<PastDays | null> {
  if (keptDays.day !== today()) keptDays = { day: today(), of: new Map() };
  const { of } = keptDays;
  const kept = of.get(symbol);
  if (kept) return kept;
  const read = venue.candles(symbol, '1d', DAYS_ASKED).then(
    (answer) => (answer.ok ? pastDays(answer.data) : null),
    () => null,
  );
  of.set(symbol, read);
  void read.then((days) => days === null && of.delete(symbol));
  return read;
}

interface Kept {
  readonly key: string;
  readonly account: ReplayAccount;
  readonly marks: Map<string, Amount>;
}
let kept: Kept | null = null;
export function forgetAccountLasts(): void {
  kept = null;
  keptDays = { day: 0, of: new Map() };
}

const near = (a: Amount, b: Amount): boolean => size(a - b) * STEADY <= size(a);

/** While only prices moved, and by little, every review counts from the same account, so its number stands still. */
function steady(key: string, account: ReplayAccount): Kept {
  const same =
    kept?.key === key &&
    near(moneyOf(kept.account), moneyOf(account)) &&
    account.held.every((h) => near(kept!.marks.get(h.symbol) ?? 0n, h.mark));
  if (!same || !kept) kept = { key, account, marks: new Map(account.held.map((h) => [h.symbol, h.mark])) };
  return kept;
}

function markOf({ marks }: Kept, market: VenueMarket): Amount | null {
  const now = market.mark.known ? parseAmount(market.mark.value) : 0n;
  const before = marks.get(market.symbol);
  if (before !== undefined && (now === 0n || near(before, now))) return before;
  if (now <= 0n) return null;
  marks.set(market.symbol, now);
  return now;
}

const accountKey = (owner: string, { positions, openOrders }: Omit<AccountRead, 'markets'>): string =>
  JSON.stringify([
    owner,
    positions.map((p) => [
      p.symbol,
      p.side,
      p.size,
      p.marginMode,
      p.leverageBps,
      stopsOf(p, openOrders).map((s) => [String(s.price), String(s.size)]),
    ]),
  ]);

const NOT_KNOWN = authoredRefusal('error', { key: 'loadFailed' });

async function readLasts(
  venue: Read,
  owner: string,
  read: AccountRead,
  { intent, amount, terms }: OrderAsked,
  signal: AbortSignal,
): Promise<ApiResult<AccountLasts>> {
  const symbols = [...new Set([...read.positions.map((p) => p.symbol), intent.symbol])];
  const [summary, ...days] = await Promise.all([venue.accountSummary(owner, signal), ...symbols.map((symbol) => daysOf(venue, symbol))]);
  if (signal.aborted || !summary.ok || !summary.data.value.crossAvailable?.known) return NOT_KNOWN;
  const market = read.markets.find((m) => m.symbol === intent.symbol);
  const tiers = market ? wholeTiersOf(market) : null;
  const fresh = accountOf(read, summary.data.value.crossAvailable.value);
  const past = new Map<string, PastDays>();
  symbols.forEach((symbol, i) => days[i] && past.set(symbol, days[i]));
  if (!market || tiers === null || fresh === null || past.size < symbols.length) return NOT_KNOWN;
  const from = steady(accountKey(owner, read), fresh);
  const mark = markOf(from, market);
  const money = moneyOf(from.account);
  if (mark === null || money <= 0n) return NOT_KNOWN;
  const order: ReplayOrder = {
    symbol: intent.symbol,
    side: intent.side,
    amount: parseAmount(amount),
    reduceOnly: intent.reduceOnly,
    mark,
    tiers,
    marginMode: terms.marginMode,
    leverageBps: terms.leverageBps,
  };
  const [now, after] = await Promise.all([
    replayInWorker({ account: from.account, money, days: past }, signal),
    replayInWorker({ account: withOrder(from.account, order), money, days: past }, signal),
  ]);
  return { ok: true, data: { now, after } };
}

async function inTime<T>(signal: AbortSignal, work: (signal: AbortSignal) => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
  const late = new AbortController();
  const stop = () => late.abort();
  const timer = setTimeout(stop, LINE_WITHIN_MS);
  signal.addEventListener('abort', stop, { once: true });
  const over = new Promise<ApiResult<T>>((resolve) => late.signal.addEventListener('abort', () => resolve(NOT_KNOWN), { once: true }));
  try {
    return await Promise.race([work(late.signal).catch(() => NOT_KNOWN), over]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

/**
 * How long the account would have lasted in the past, now and with this order. It fails when that can't be known or takes too long.
 */
export function useAccountLasts(
  owner: string,
  account: Pick<VenueAccount, 'positions' | 'openOrders'>,
  order: OrderAsked,
): Resource<AccountLasts> {
  const venue = useVenueApi();
  const positions = account.positions.data?.value;
  const openOrders = account.openOrders.data?.value;
  const listed = useVenueRead((signal) => venue.markets(signal), 'venue-markets', MARKETS_MS);
  const markets = listed.data?.value;
  const read = positions && openOrders && markets ? { positions, openOrders, markets } : null;
  const { intent, amount, terms } = order;
  const asked = [intent.symbol, intent.side, amount, intent.reduceOnly, terms.marginMode, terms.leverageBps];
  const { resource } = useResource<AccountLasts>(
    (signal) => (read ? inTime(signal, (late) => readLasts(venue, owner, read, order, late)) : Promise.resolve(NOT_KNOWN)),
    read ? `account-lasts:${accountKey(owner, read)}:${JSON.stringify(asked)}` : 'account-lasts:off',
  );
  return read ? resource : { status: 'loading' };
}
