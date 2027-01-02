/** What "Can I walk away?" rests on, from the reads the rest of this front already makes. The exchange isn't asked for the account twice. */
import { venueBookReadSchema } from '@intafaced/contracts/trade-venue-door';
import { add, dec, SCALE, str, times, ZERO } from '../../../data/decimal';
import { createTradingSessionApi } from '../../../features/protocol/plain';
import { VENUE_POLL_MS } from '../../../features/trade/venue/poll';
import type { VenueAccountSummary, VenueBalance, VenuePosition } from '../../../features/trade/venue-api';
import { spreadsIn } from '../../base/spread';
import type { Known, Spread } from '../../plug';
import {
  balances,
  covers,
  heldPositions,
  mode,
  openOrders,
  orderId,
  orNull,
  own,
  ownListing,
  placed,
  summary,
  tier,
  worthNow,
} from '../account';
import { quote } from '../market';
import { ideaAccounts } from '../money/ideas';
import { answered, api, read, venue, venueStatus } from '../services';
import { has, perKey, type Answer, type Get } from '../store';
import { overTime, piecesIn } from '../orders/over-time';
import { spreads } from '../orders/spreads';
import type { Pieces } from '../orders/still-trades';
import type { Around } from './dangers';
import { untold, type Own } from './walk';

const MINUTE = 60_000;
/** As many lines as our service gives. */
const BOOK_LINES = 50;

type Read<T> = { readonly ok: true; readonly data: T } | { readonly ok: false };
interface Keyed {
  readonly agentAddress: string;
}
/** The keys INTAFACED holds for this person, and those of their own browsers. One that can't be read counts as somebody else's. */
export const ownKeys = (
  stops: Read<Keyed>,
  coins: Read<Keyed>,
  session: Read<{ readonly current: Keyed | null; readonly elsewhere?: readonly Partial<Keyed>[] }>,
): readonly string[] =>
  [
    stops.ok && stops.data,
    coins.ok && coins.data,
    ...(session.ok ? [session.data.current, ...(session.data.elsewhere ?? [])] : []),
  ].flatMap((one) => (one && one.agentAddress ? one.agentAddress.toLowerCase() : []));
type Program = NonNullable<Own['programs']>[number];
/**
 * Who may trade the account, and which of them are ours. Ours are asked for once the exchange has answered: read beside it, or a minute apart, the key that
 * somebody new had just allowed us stood in the first list and not yet in the second, and their own yes was called a program that nobody knows.
 */
export async function marked<P extends { readonly address: string }>(
  there: readonly P[],
  ours: () => Promise<readonly string[]>,
): Promise<readonly (P & { readonly ours?: true })[]> {
  if (there.length === 0) return there;
  const keys = new Set(await ours());
  return there.map((one) => (keys.has(one.address.toLowerCase()) ? { ...one, ours: true as const } : one));
}
const programs = own<readonly (Program & { readonly ours?: true })[]>(
  (one) => `next-programs:${one}`,
  async (from, one, signal) => {
    const there = await from.agents(one, signal);
    if (!there.ok) return there;
    const value = await marked(there.data.value, async () =>
      ownKeys(
        ...(await Promise.all([
          from.protectionAgent(one, signal),
          from.spotAgent(one, signal),
          createTradingSessionApi(api.read()).session(one),
        ])),
      ),
    );
    return { ok: true, data: { value, asOf: there.data.asOf } };
  },
  MINUTE,
);
/** The sub-accounts that hold money or a position, in small letters. One that can't be read makes all of it unknown. */
const subAccounts = own<readonly string[]>(
  (one) => `next-sub-accounts-used:${one}`,
  async (from, one, signal) => {
    const listed = await from.subAccounts(one, signal);
    if (!listed.ok) return listed;
    const checks = await Promise.all(
      listed.data.value.map(async ({ subAccount }) => {
        const [money, held] = await Promise.all([from.balances(one, signal, subAccount), from.positions(one, signal, { subAccount })]);
        return { subAccount, money, held };
      }),
    );
    const used: string[] = [];
    for (const { subAccount, money, held } of checks) {
      if (!money.ok) return money;
      if (!held.ok) return held;
      if (held.data.value.length > 0 || money.data.value.some(({ total }) => (dec(total) ?? ZERO) !== ZERO))
        used.push(subAccount.toLowerCase());
    }
    return { ok: true, data: { value: used, asOf: listed.data.asOf } };
  },
  MINUTE,
);
/** The book of a market that is held, for how much of the position it would take. */
const heldBook = perKey((market) =>
  read(`next-held-book:${market}`, (signal) => venue.read().book(market, BOOK_LINES, signal), 2 * MINUTE, undefined, VENUE_POLL_MS),
);

/** The same joined in steps of four leading figures, and of three, each of which reaches much further. Asked for only where the lines before don't hold the position. */
const joinedBook = (name: string, figures: '4' | '3') =>
  perKey((symbol) =>
    read(
      `${name}:${symbol}`,
      (signal) => api.read().rest('/venue/book', venueBookReadSchema, { query: { symbol, figures }, signal }),
      2 * MINUTE,
      undefined,
      VENUE_POLL_MS,
    ),
  );
const WIDER = [joinedBook('next-held-book-wide', '4'), joinedBook('next-held-book-widest', '3')];
type Lines = readonly { readonly price: string; readonly amount: string }[];
const inAll = (lines: Lines) => lines.reduce((sum, { amount }) => add(sum, dec(amount) ?? ZERO), ZERO);
/** The nearest lines, and behind the last of them the joined ones. The first of those may hold a part of what is there already, so it is left out. */
export function reaching(near: Lines, far: Lines, side: 'bids' | 'asks'): Lines {
  const last = dec(near.at(-1)?.price ?? null);
  if (last === null) return near;
  const behind = far.filter(({ price }) => (side === 'bids' ? (dec(price) ?? last) < last : (dec(price) ?? last) > last));
  return [...near, ...behind.slice(1)];
}
function bookFor(get: Get, { symbol, side, size }: Pick<VenuePosition, 'symbol' | 'side' | 'size'>) {
  const near = answered(get(heldBook(symbol)));
  if (!has(near)) return near;
  const against = side === 'long' ? 'bids' : 'asks';
  let lines: Lines = near.value[against];
  for (const wider of WIDER) {
    if (inAll(lines) >= (dec(size) ?? ZERO)) break;
    const far = answered(get(wider(symbol)));
    if (loading(far)) return far;
    if (!has(far)) break;
    lines = reaching(lines, far.value[against], against);
  }
  return lines === near.value[against] ? near : { ...near, value: { ...near.value, [against]: lines } };
}

const loading = (one: Answer<unknown>): boolean => !has(one) && one.missing === 'loading';
const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);

/**
 * What an account that shares its money is worth. The balance beside it holds the open results at some exchanges and not at others, so it
 * counts only where the exchange names no such figure.
 */
export function sharedDollars(
  now: Answer<VenueAccountSummary>,
  rows: Answer<readonly Pick<VenueBalance, 'asset' | 'total'>[]>,
): Own['dollars'] {
  if (!has(now)) return null;
  const worth = worthNow(now.value);
  if (worth !== null) return { total: worth, at: now.at };
  return has(rows) ? { total: rows.value.find(({ asset }) => asset === 'USDC')?.total ?? '0', at: rows.at } : null;
}

/** What is borrowed there. A practice exchange that lends nothing leaves it out. Null: it couldn't be read. */
const owedThere = (rows: Answer<readonly Pick<VenueBalance, 'asset' | 'owed'>[]>): string | null =>
  has(rows) ? (rows.value.find(({ asset }) => asset === 'USDC')?.owed ?? '0') : null;

const NO_SPREADS: Known<readonly Spread[]> = { is: 'known', value: [], at: 0 };
/**
 * Everything that goes on trading by itself: what the exchange works off, and the person's own spreads, which our service does. Null: one of the two lists
 * couldn't be read, and then nobody knows that nothing runs. A spread they paused sends nothing more until they say so.
 */
export function workedOff(there: Pieces, ours: Known<readonly Spread[]>): Own['sliced'] {
  const { rows, doubt } = spreadsIn(ours);
  if (!there || (doubt !== undefined && rows.length === 0)) return null;
  return [...there, ...rows.filter(({ spread }) => !spread.paused || spread.status !== 'active')];
}

/**
 * Null while a part of it is on its way for the first time. Without the list of markets nothing can be judged either: an answer from an empty
 * one said "ETH isn’t a market I know" to somebody who holds ETH. The fee of a market can hang on the person's own, which comes by itself.
 */
export function reading(get: Get, { closed, silent, now }: Pick<Around, 'closed' | 'silent' | 'now'>): Own | null {
  const [positions, orders, listed, how] = [heldPositions(get), openOrders(get), get(ownListing), mode(get)];
  const [keys, subs, dated] = [programs(get), subAccounts(get), placed(get)];
  const [money, sums, ideas, pieces] = [balances(get), summary(get), get(ideaAccounts), get(overTime)];
  const [{ up }, rates] = [get(venueStatus), tier(get)];
  const local = up?.spreads === true ? get(spreads.orders) : NO_SPREADS;
  const stands = covers(get);
  // all asked before the first of them is looked at: one that only asks once the others have come makes the person wait twice
  const books = new Map((has(positions) ? positions.value : []).map((one) => [one.symbol, bookFor(get, one)]));
  if ([positions, orders, how, keys, subs, ideas, dated].some(loading) || !has(positions) || !has(orders) || !has(listed)) return null;
  if (stands.coming) return null;
  const open = positions.value.filter((one) => (dec(one.size) ?? ZERO) > ZERO);
  const feeComes = (market: string) => listed.value.some((one) => one.symbol === market && !one.takerFeeBps.known);
  if (loading(rates) && open.some((one) => feeComes(one.symbol))) return null;
  const shares = has(how) && how.value.mode === 'unified';
  if (pieces.is === 'loading' || local.is === 'loading' || loading(sums) || (shares && loading(money)) || [...books.values()].some(loading))
    return null;
  const cross = has(sums) && sums.value.crossAvailable?.known ? dec(sums.value.crossAvailable.value) : null;
  const needs = has(sums) ? dec(sums.value.maintenanceMargin) : null;
  const parts = [positions, orders, ...(shares && has(money) ? [money] : []), ...(has(sums) ? [sums] : [])];
  const indexByMarket = new Map(open.map((one) => [one.symbol, valueOf(get(quote(one.symbol)))?.index ?? null]));
  return {
    now,
    at: parts.some((one) => one.late) ? null : Math.min(...parts.map((one) => one.at)),
    positions: open,
    orders: orders.value,
    covers: stands.by,
    placedAt: new Map((orNull(dated) ?? []).map((one) => [orderId(one.order), Date.parse(one.placedAt)])),
    markets: listed.value,
    pricedAt: listed.late ? null : listed.at,
    index: (market) => indexByMarket.get(market) ?? valueOf(quote(market).read())?.index ?? null,
    book: (market) => {
      const one = books.get(market);
      if (!one || !has(one)) return null;
      const plain = (rows: readonly { price: string; amount: string }[]) => rows.map(({ price, amount }) => ({ price, size: amount }));
      return { bids: plain(one.value.bids), asks: plain(one.value.asks), at: one.at };
    },
    how: has(how) ? { mode: how.value.mode } : null,
    crossEquity: cross === null || needs === null ? null : str(add(cross, needs)),
    dollars: shares ? sharedDollars(sums, money) : null,
    programs: orNull(keys),
    ours: new Set((orNull(keys) ?? []).flatMap((one) => (one.ours ? [one.address.toLowerCase()] : []))),
    // What lies with their ideas is counted and judged by its name (`live/also.ts`), so it is no account that nobody knows.
    subAccountsInUse: has(subs) && has(ideas) ? subs.value.filter((one) => !ideas.value.includes(one)).length : null,
    ...untold(up?.venue.practice === true, listed.value, owedThere(money)),
    sliced: workedOff(piecesIn(pieces), local),
    partTargets: up?.severalTargets === true,
    silent,
    closed,
  };
}

/**
 * Lightweight account snapshot for sizing shared-money stops on Home/desk/phone using only already-subscribed feeds.
 * Never polls order books, trading keys, sub-accounts, or order history; only used for stop-price math, never to certify "You can go".
 */
export function lightReading(get: Get, { closed, silent, now }: Pick<Around, 'closed' | 'silent' | 'now'>): Own | null {
  const [positions, orders, listed, how] = [heldPositions(get), openOrders(get), get(ownListing), mode(get)];
  const [money, sums] = [balances(get), summary(get)];
  if ([positions, orders, how].some(loading) || !has(positions) || !has(orders) || !has(listed)) return null;
  const open = positions.value.filter((one) => (dec(one.size) ?? ZERO) > ZERO);
  if (open.length === 0) return null;
  const shares = has(how) && how.value.mode === 'unified';
  if (loading(sums) || (shares && loading(money))) return null;
  const cross = has(sums) && sums.value.crossAvailable?.known ? dec(sums.value.crossAvailable.value) : null;
  const needs = has(sums) ? dec(sums.value.maintenanceMargin) : null;
  const parts = [positions, orders, ...(shares && has(money) ? [money] : []), ...(has(sums) ? [sums] : [])];
  const indexByMarket = new Map(open.map((one) => [one.symbol, valueOf(get(quote(one.symbol)))?.index ?? null]));
  const onePot = get(venueStatus).up?.venue.practice === true;
  return {
    now,
    at: parts.some((one) => one.late) ? null : Math.min(...parts.map((one) => one.at)),
    positions: open,
    orders: orders.value,
    // Only prices are worked out from this reading, and no sentence.
    covers: new Map(),
    placedAt: new Map(),
    markets: listed.value,
    pricedAt: listed.late ? null : listed.at,
    index: (market) => indexByMarket.get(market) ?? valueOf(quote(market).read())?.index ?? null,
    book: (market) => {
      const pos = open.find((one) => one.symbol === market);
      const listedMarket = listed.value.find((one) => one.symbol === market);
      const markStr = listedMarket?.mark.known ? listedMarket.mark.value : (pos?.markPrice ?? null);
      if (!pos || !markStr) return null;
      const ample = str(times(dec(pos.size) ?? ZERO, 100n * SCALE));
      return { bids: [{ price: markStr, size: ample }], asks: [{ price: markStr, size: ample }], at: listed.at };
    },
    how: has(how) ? { mode: how.value.mode } : null,
    crossEquity: cross === null || needs === null ? null : str(add(cross, needs)),
    dollars: shares ? sharedDollars(sums, money) : null,
    programs: [],
    ours: new Set(),
    subAccountsInUse: 0,
    loans: owedThere(money),
    onePot,
    partTargets: get(venueStatus).up?.severalTargets === true,
    full: [],
    sliced: [],
    silent,
    closed,
  };
}
