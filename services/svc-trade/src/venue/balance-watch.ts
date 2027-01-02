import { logLine } from '@intafaced/feature-kit';
import { add, formatAmount, isNegative, isZero, mul, neg, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Payload } from '@intafaced/events';
import type {
  UserVenue,
  UserVenueAccount,
  UserVenueArrival,
  UserVenueBalance,
  UserVenueBalanceGlance,
  UserVenueFill,
  UserVenueMarket,
} from '@intafaced/venue-contracts';
import type { BalanceWatchCursor, BalanceWatchStore, MovedAccount } from './balance-watch-store.js';
import type { AccountPace } from './account-pace.js';
import type { OwnerSignedAccount } from './prepared-action-store.js';
import { accountTag, fillNotices, type VenueFillNotice } from './fill-notices.js';
import type { PieceOf } from './spread-fills.js';
import { isNotOfferedError, isRateLimitError } from './venue-capabilities.js';

const BALANCE_WATCH_FILL_OVERLAP_MS = 10 * 60_000;

export type VenueBalanceChange = Omit<Payload<'venueBalanceChanged'>, 'userId'>;

interface VenueRecord {
  readonly id: string;
  readonly source: 'deposit' | 'transfer_in' | 'trade';
  readonly sourceId: string;
  readonly at: Date;
  readonly deltas: ReadonlyMap<string, Amount>;
}

function arrivalRecord(arrival: UserVenueArrival): VenueRecord {
  return {
    id: `arrival:${arrival.arrivalId}`,
    source: arrival.kind,
    sourceId: arrival.arrivalId,
    at: arrival.arrivedAt,
    deltas: new Map([[arrival.asset, arrival.amount]]),
  };
}

function fillRecord(fill: UserVenueFill, market: UserVenueMarket | undefined): VenueRecord | null {
  if (!market || market.kind !== 'spot') return null;
  const deltas = new Map<string, Amount>();
  const move = (asset: string, by: Amount) => deltas.set(asset, add(deltas.get(asset) ?? ZERO, by));
  const notional = mul(fill.price, fill.amount, 'ceil');
  move(market.baseAsset, fill.side === 'buy' ? fill.amount : neg(fill.amount));
  move(market.quoteAsset, fill.side === 'buy' ? neg(notional) : notional);
  move(fill.feeAsset, neg(add(fill.venueFee, fill.builderFee)));
  return { id: `fill:${fill.fillId}`, source: 'trade', sourceId: fill.fillId, at: fill.filledAt, deltas };
}

function perpetualFills(fills: readonly UserVenueFill[], markets: readonly UserVenueMarket[]): readonly UserVenueFill[] {
  const perpetual = new Set(markets.filter((m) => m.kind === 'perpetual').map((m) => m.symbol));
  return fills.filter((fill) => perpetual.has(fill.symbol));
}

export interface BalanceReading {
  readonly balances: readonly UserVenueBalance[];
  readonly arrivals: readonly UserVenueArrival[] | null;
  readonly fills: readonly UserVenueFill[];
  readonly markets: readonly UserVenueMarket[];
}

export interface BalanceStep {
  readonly changes: readonly VenueBalanceChange[];
  readonly next: { totals: Map<string, Amount>; unreported: Map<string, number>; fillsSince: Date };
  readonly newlySeen: readonly string[];
}

function balanceStep(input: {
  account: UserVenueAccount;
  cursor: BalanceWatchCursor | null;
  reading: BalanceReading;
  now: Date;
}): BalanceStep {
  const { account, cursor, reading, now } = input;
  const current = new Map(reading.balances.map((b) => [b.asset, b.total]));
  const fillsSince = new Date(now.getTime() - BALANCE_WATCH_FILL_OVERLAP_MS);
  const markets = new Map(reading.markets.map((m) => [m.symbol, m]));
  const recordIds = [...(reading.arrivals ?? []).map((a) => `arrival:${a.arrivalId}`), ...reading.fills.map((f) => `fill:${f.fillId}`)];
  if (cursor === null) {
    return { changes: [], next: { totals: current, unreported: new Map(), fillsSince }, newlySeen: recordIds };
  }

  const fresh: VenueRecord[] = [];
  for (const arrival of reading.arrivals ?? []) {
    // External: a credit older than the last read is already in its totals, even when the venue only now lists it.
    if (cursor.seen.has(`arrival:${arrival.arrivalId}`) || arrival.arrivedAt < cursor.fillsSince) continue;
    fresh.push(arrivalRecord(arrival));
  }
  for (const fill of reading.fills) {
    if (cursor.seen.has(`fill:${fill.fillId}`)) continue;
    const record = fillRecord(fill, markets.get(fill.symbol));
    if (record) fresh.push(record);
  }
  fresh.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));

  const tag = accountTag(account);
  const changes: VenueBalanceChange[] = [];
  const totals = new Map<string, Amount>();
  const unreported = new Map(cursor.unreported);
  const assets = [...new Set([...cursor.totals.keys(), ...current.keys()])].sort();
  for (const asset of assets) {
    const before = cursor.totals.get(asset) ?? ZERO;
    const after = current.get(asset) ?? ZERO;
    totals.set(asset, after);
    const named = fresh.flatMap((r) => {
      const delta = r.deltas.get(asset) ?? ZERO;
      return isZero(delta) ? [] : [{ record: r, delta }];
    });
    const explained = named.reduce((total, n) => add(total, n.delta), ZERO);
    const residual = sub(sub(after, before), explained);
    const nextUnreported = (cursor.unreported.get(asset) ?? 0) + 1;
    const other = (change: Amount): VenueBalanceChange => ({
      changeId: `other:${tag}:${asset}:${nextUnreported}`,
      venueId: account.venueId,
      owner: account.owner.toLowerCase(),
      subAccount: account.subAccount,
      asset,
      source: 'other',
      sourceId: null,
      change: formatAmount(change),
      total: formatAmount(after),
      ts: now.toISOString(),
    });
    const steps: { record: VenueRecord | null; delta: Amount }[] = [...named];
    if (!isZero(residual)) {
      if (isNegative(residual)) steps.unshift({ record: null, delta: residual });
      else steps.push({ record: null, delta: residual });
    }
    let running = before;
    const out: VenueBalanceChange[] = [];
    let placeable = true;
    for (const step of steps) {
      running = add(running, step.delta);
      if (isNegative(running)) placeable = false;
      if (step.record === null) {
        out.push({ ...other(step.delta), total: formatAmount(running) });
        continue;
      }
      const r = step.record;
      out.push({
        changeId: `${r.source}:${tag}:${r.sourceId}:${asset}`,
        venueId: account.venueId,
        owner: account.owner.toLowerCase(),
        subAccount: account.subAccount,
        asset,
        source: r.source,
        sourceId: r.sourceId,
        change: formatAmount(step.delta),
        total: formatAmount(running),
        ts: r.at.toISOString(),
      });
    }
    if (!placeable) {
      changes.push(other(sub(after, before)));
      unreported.set(asset, nextUnreported);
      continue;
    }
    changes.push(...out);
    if (!isZero(residual)) unreported.set(asset, nextUnreported);
  }
  const newlySeen = recordIds.filter((id) => !cursor.seen.has(id));
  return { changes, next: { totals, unreported, fillsSince: maxDate(cursor.fillsSince, fillsSince) }, newlySeen };
}

const maxDate = (a: Date, b: Date) => (a.getTime() >= b.getTime() ? a : b);

type Total = Pick<UserVenueBalance, 'asset' | 'total'>;

function sameTotals(before: ReadonlyMap<string, Amount>, balances: readonly Total[]): boolean {
  const now = new Map(balances.map((b) => [b.asset, b.total]));
  for (const asset of new Set([...before.keys(), ...now.keys()]))
    if ((before.get(asset) ?? ZERO) !== (now.get(asset) ?? ZERO)) return false;
  return true;
}

/** What only a real move changes: a fill, an arrival, a fee, funding or a transfer, and never a price. Null: the venue doesn't say. */
function settledFigures({ spot, perps }: UserVenueBalanceGlance): string | null {
  if (perps.settled === null) return null;
  const held = spot.filter((b) => !isZero(b.total)).map((b) => `${b.asset}=${formatAmount(b.total)}`);
  return [...held.sort(), `settled=${formatAmount(perps.settled)}`].join(' ');
}

async function readGlance(
  venue: UserVenue,
  account: UserVenueAccount,
  noGlanceVenues: Set<string>,
): Promise<UserVenueBalanceGlance | null> {
  if (!venue.balanceGlance || noGlanceVenues.has(venue.venue.id)) return null;
  try {
    return (await venue.balanceGlance(account)).value;
  } catch (err) {
    if (!isNotOfferedError(err)) throw err;
    noGlanceVenues.add(venue.venue.id);
    return null;
  }
}

async function readArrivals(
  venue: UserVenue,
  account: UserVenueAccount,
  noArrivalsVenues: Set<string>,
): Promise<readonly UserVenueArrival[] | null> {
  if (!venue.arrivals || noArrivalsVenues.has(venue.venue.id)) return null;
  try {
    return (await venue.arrivals(account)).value;
  } catch (err) {
    if (isNotOfferedError(err)) {
      noArrivalsVenues.add(venue.venue.id);
      return null;
    }
    throw err;
  }
}

const BALANCE_WATCH_RATE_LIMIT_BASE_MS = 30_000;
/** External: Hyperliquid counts by the minute, so a longer pause wins nothing, and a stop that fired would stay untold meanwhile. */
const BALANCE_WATCH_RATE_LIMIT_MAX_MS = 2 * 60_000;
const pauseMs = (times: number): number => Math.min(BALANCE_WATCH_RATE_LIMIT_BASE_MS * 2 ** (times - 1), BALANCE_WATCH_RATE_LIMIT_MAX_MS);

/**
 * The venue, or our own count of what it allows, refused one of the long lists of an account: its fills, arrivals or orders. That says nothing about
 * the small reads that show whether somebody's balance moved, so this account waits and the round goes on.
 */
class ListRefused extends Error {
  constructor(cause: unknown) {
    super(String(cause), { cause });
  }
}
async function longList<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (err) {
    throw isRateLimitError(err) ? new ListRefused(err) : err;
  }
}

export const BALANCE_WATCH_DEFAULT_ACCOUNTS_PER_MINUTE = 120;

const BALANCE_WATCH_LIST_EVERY_MS = 30_000;
const BALANCE_WATCH_DESK_MIN_INTERVAL_MS = 10_000;
const BALANCE_WATCH_DESK_MAX_PER_TICK = 20;
const BALANCE_WATCH_DESK_LOOKUP_CONCURRENCY = 8;

async function mapBounded<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];
  const results: R[] = Array.from({ length: items.length });
  const entries = items.entries();
  let failed = false;
  const worker = async () => {
    for (const [index, item] of entries) {
      if (failed) return;
      try {
        results[index] = await fn(item);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

/**
 * What moved a balance is asked once more after this long: the venue can list it a moment later, and our own server answers
 * with a list of fills up to 45 seconds old (`BOX_HISTORY_KEEP_MS` in packages/venue-hyperliquid/src/budget.ts).
 */
const BALANCE_WATCH_LISTED_WITHIN_MS = 45_000;

/** An account whose trades changed is asked for its fills until the venue lists one: again after this long, then twice as long each time. */
const MOVED_AGAIN_MS = 20_000;
const MOVED_AGAIN_MAX_MS = 10 * 60_000;
/** So long after the change was seen a list without any fill may still be too early. */
const MOVED_LISTED_WITHIN_MS = 60_000;

type WatchedAccount = OwnerSignedAccount & { readonly userId: string };

export interface VenueBalanceWatchDeps {
  readonly venue: () => Promise<UserVenue>;
  readonly accounts: (venueId: string) => Promise<readonly WatchedAccount[]>;
  readonly onDesk?: {
    readonly users: () => ReadonlyMap<string, number>;
    readonly accountsOf: (venueId: string, userId: string) => Promise<readonly OwnerSignedAccount[]>;
  };
  readonly store: BalanceWatchStore;
  readonly publish: (userId: string, change: VenueBalanceChange) => Promise<void>;
  readonly publishFill?: (userId: string, fill: VenueFillNotice) => Promise<void>;
  /** Which of the fills since then are pieces of one order over time. */
  readonly pieces?: (account: UserVenueAccount, since: Date) => Promise<ReadonlyMap<string, PieceOf>>;
  readonly now: () => Date;
  readonly pace?: AccountPace;
  readonly deskMinIntervalMs?: number;
  readonly deskMaxPerTick?: number;
}

export class VenueBalanceWatch {
  private listed: {
    venueId: string;
    at: number;
    accounts: readonly WatchedAccount[];
    byUser: ReadonlyMap<string, readonly OwnerSignedAccount[]>;
  } | null = null;
  private readonly deskAccounts = new Map<
    string,
    { venueId: string; at: number; lastCall: number; accounts: readonly OwnerSignedAccount[] }
  >();
  private readonly deskLastReadMs = new Map<string, number>();
  private deskCredit = BALANCE_WATCH_DESK_MAX_PER_TICK;
  private deskCreditAtMs: number | null = null;
  private readonly noArrivalsVenues = new Set<string>();
  private readonly noGlanceVenues = new Set<string>();
  /** The figures the account's fills and arrivals were last read for: since when they stand, and when that read was. */
  private readonly explained = new Map<string, { readonly figures: string; readonly sinceMs: number; readonly readMs: number }>();
  private readonly movedAsked = new Map<string, { readonly atMs: number; readonly times: number }>();
  private rateLimitStreak = 0;
  private backoffUntilMs = 0;
  private deskBackoffUntilMs = 0;
  /** Accounts that wait because one of their long lists was refused. */
  private readonly listRefused = new Map<string, { readonly untilMs: number; readonly times: number }>();

  constructor(private readonly deps: VenueBalanceWatchDeps) {}

  private noteRateLimit(): void {
    this.rateLimitStreak += 1;
    const now = this.deps.now().getTime();
    this.backoffUntilMs = now + pauseMs(this.rateLimitStreak);
    this.deskBackoffUntilMs = now + BALANCE_WATCH_RATE_LIMIT_BASE_MS;
  }

  private noteListRefused(tag: string): void {
    const times = (this.listRefused.get(tag)?.times ?? 0) + 1;
    this.listRefused.set(tag, { untilMs: this.deps.now().getTime() + pauseMs(times), times });
    // A list that was refused was never read, so this pause is the only one that counts.
    this.movedAsked.delete(tag);
  }

  private waitsForList(tag: string, nowMs: number): boolean {
    return nowMs < (this.listRefused.get(tag)?.untilMs ?? 0);
  }

  private async everyone(venueId: string): Promise<{
    readonly accounts: readonly WatchedAccount[];
    readonly byUser: ReadonlyMap<string, readonly OwnerSignedAccount[]>;
  }> {
    const at = this.deps.now().getTime();
    const kept = this.listed;
    if (this.deps.onDesk && kept && kept.venueId === venueId && at - kept.at >= 0 && at - kept.at < BALANCE_WATCH_LIST_EVERY_MS)
      return kept;
    const accounts = await this.deps.accounts(venueId);
    const byUser = new Map<string, OwnerSignedAccount[]>();
    for (const a of accounts) {
      let list = byUser.get(a.userId);
      if (!list) {
        list = [];
        byUser.set(a.userId, list);
      }
      list.push({ owner: a.owner, subAccount: a.subAccount });
    }
    this.listed = { venueId, at, accounts, byUser };
    return this.listed;
  }

  async tick(): Promise<{ accounts: number; read: number; published: number; failed: number }> {
    const startedAt = this.deps.now().getTime();
    const held = startedAt < this.backoffUntilMs;
    if (held && (startedAt < this.deskBackoffUntilMs || !this.deps.onDesk?.users().size))
      return { accounts: 0, read: 0, published: 0, failed: 0 };
    if (
      this.deps.onDesk &&
      !this.deps.onDesk.users().size &&
      this.listed &&
      this.listed.accounts.length === 0 &&
      startedAt - this.listed.at >= 0 &&
      startedAt - this.listed.at < BALANCE_WATCH_LIST_EVERY_MS
    ) {
      return { accounts: 0, read: 0, published: 0, failed: 0 };
    }
    const venue = await this.deps.venue();
    const venueId = venue.venue.id;
    const group = (list: readonly WatchedAccount[]) => {
      const owners = new Map<string, { account: UserVenueAccount; users: string[] }>();
      for (const a of list) {
        const account: UserVenueAccount = { venueId, owner: a.owner.toLowerCase(), subAccount: a.subAccount };
        const k = accountTag(account);
        const entry = owners.get(k) ?? { account, users: [] };
        if (!entry.users.includes(a.userId)) entry.users.push(a.userId);
        owners.set(k, entry);
      }
      return owners;
    };
    const listed = held ? null : await this.everyone(venueId);
    const freshListed =
      listed ??
      (this.listed &&
      this.listed.venueId === venueId &&
      startedAt - this.listed.at >= 0 &&
      startedAt - this.listed.at < BALANCE_WATCH_LIST_EVERY_MS
        ? this.listed
        : null);
    const deskList: WatchedAccount[] = [];
    if (this.deps.onDesk) {
      const onDesk = this.deps.onDesk;
      const users = onDesk.users();
      for (const userId of this.deskAccounts.keys()) if (!users.has(userId)) this.deskAccounts.delete(userId);
      const sortedUsers = [...users].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
      const toFetch: { userId: string; lastCall: number }[] = [];
      for (const [userId, lastCall] of sortedUsers) {
        const fromListed = freshListed?.byUser.get(userId);
        if (fromListed && fromListed.length > 0) continue;
        const kept = this.deskAccounts.get(userId);
        const stale = !kept || kept.venueId !== venueId || startedAt < kept.at || startedAt - kept.at >= BALANCE_WATCH_LIST_EVERY_MS;
        const retryEmpty = kept !== undefined && kept.accounts.length === 0 && lastCall > kept.lastCall;
        if (stale || retryEmpty) toFetch.push({ userId, lastCall });
      }
      if (toFetch.length > 0) {
        const fetched = await mapBounded(toFetch, BALANCE_WATCH_DESK_LOOKUP_CONCURRENCY, async ({ userId, lastCall }) => ({
          userId,
          lastCall,
          at: this.deps.now().getTime(),
          accounts: await onDesk.accountsOf(venueId, userId),
        }));
        for (const entry of fetched) {
          this.deskAccounts.set(entry.userId, { venueId, at: entry.at, lastCall: entry.lastCall, accounts: entry.accounts });
        }
      }
      for (const [userId] of sortedUsers) {
        const fromListed = freshListed?.byUser.get(userId);
        const accounts = fromListed && fromListed.length > 0 ? fromListed : (this.deskAccounts.get(userId)?.accounts ?? []);
        for (const a of accounts) deskList.push({ userId, ...a });
      }
    }
    const desk = group(deskList);
    const owners = group([...(listed?.accounts ?? []), ...deskList]);
    for (const [k, entry] of desk) desk.set(k, owners.get(k) ?? entry);
    const deskMinIntervalMs = this.deps.deskMinIntervalMs ?? BALANCE_WATCH_DESK_MIN_INTERVAL_MS;
    const deskMaxPerTick = this.deps.deskMaxPerTick ?? BALANCE_WATCH_DESK_MAX_PER_TICK;
    for (const [tag, readAtMs] of this.deskLastReadMs) {
      if (!desk.has(tag) && (startedAt < readAtMs || startedAt - readAtMs >= deskMinIntervalMs)) {
        this.deskLastReadMs.delete(tag);
      }
    }
    const deskEligible = [...desk.entries()]
      .filter(([tag]) => {
        if (this.waitsForList(tag, startedAt)) return false;
        const lastReadMs = this.deskLastReadMs.get(tag);
        return lastReadMs === undefined || startedAt < lastReadMs || startedAt - lastReadMs >= deskMinIntervalMs;
      })
      .sort(([k1], [k2]) => {
        const t1 = this.deskLastReadMs.get(k1) ?? Number.NEGATIVE_INFINITY;
        const t2 = this.deskLastReadMs.get(k2) ?? Number.NEGATIVE_INFINITY;
        return t1 - t2 || (k1 < k2 ? -1 : 1);
      });
    let deskLimit = deskMaxPerTick;
    if (this.deps.pace && deskEligible.length > 0) {
      if (this.deskCreditAtMs === null) {
        this.deskCredit = deskMaxPerTick;
      } else {
        const elapsed = Math.max(0, startedAt - this.deskCreditAtMs);
        this.deskCredit = Math.min(deskMaxPerTick, this.deskCredit + (elapsed * BALANCE_WATCH_DEFAULT_ACCOUNTS_PER_MINUTE) / 60_000);
      }
      this.deskCreditAtMs = startedAt;
      deskLimit = Math.min(deskMaxPerTick, Math.floor(this.deskCredit));
    }
    const deskDue = deskEligible.slice(0, deskLimit).map(([, entry]) => entry);
    const deskDueTags = new Set(deskDue.map((e) => accountTag(e.account)));
    const waiting = new Map<string, MovedAccount>();
    if (listed) for (const one of await this.deps.store.waiting(venueId)) waiting.set(accountTag({ venueId, ...one }), one);
    const movedDue = [...waiting.keys()].flatMap((k) => {
      const entry = owners.get(k);
      return entry && !desk.has(k) && !this.waitsForList(k, startedAt) && this.movedIsDue(k, startedAt) ? [entry] : [];
    });
    const first = this.deps.pace ? this.deps.pace.takeFirst(movedDue) : movedDue;
    const firstTags = new Set(first.map((e) => accountTag(e.account)));
    const rest = [...owners.entries()]
      .filter(([k]) => !desk.has(k) && !firstTags.has(k) && !this.waitsForList(k, startedAt))
      .map(([, e]) => e);
    const paced = this.deps.pace ? this.deps.pace.take(rest, (e) => accountTag(e.account)).due : rest;
    const due = [...deskDue, ...first, ...paced];
    if (due.length === 0) return { accounts: owners.size, read: 0, published: 0, failed: 0 };
    let marketsPromise: Promise<readonly UserVenueMarket[]> | null = null;
    const loadMarkets = () => (marketsPromise ??= venue.markets(null).then((r) => r.value));
    let published = 0;
    let failed = 0;
    let read = 0;
    let rateLimited = false;
    for (const { account, users } of due) {
      const tag = accountTag(account);
      const isDesk = deskDueTags.has(tag);
      if (isDesk && this.deps.pace) this.deskCredit = Math.max(0, this.deskCredit - 1);
      read++;
      try {
        const moved = waiting.get(tag);
        published +=
          moved && firstTags.has(tag)
            ? await this.tellMoved({ venue, account, users, loadMarkets, moved })
            : await this.readOne({ venue, account, users, loadMarkets, moved });
        if (isDesk) this.deskLastReadMs.set(tag, this.deps.now().getTime());
        this.listRefused.delete(tag);
      } catch (err) {
        failed++;
        process.stderr.write(logLine({ level: 'warn', msg: 'trade.venue_balance_watch.read_failed', account: tag, message: String(err) }));
        if (err instanceof ListRefused) this.noteListRefused(tag);
        else if (isRateLimitError(err)) {
          // Something was read before it: the venue's allowance is used up for now, and it isn't refusing every look.
          if (read > failed) this.rateLimitStreak = 0;
          this.noteRateLimit();
          rateLimited = true;
          break;
        }
      }
    }
    if (!rateLimited && read > failed) {
      this.rateLimitStreak = 0;
      this.backoffUntilMs = 0;
      this.deskBackoffUntilMs = 0;
    }
    return { accounts: owners.size, read, published, failed };
  }

  private async readOne(input: {
    venue: UserVenue;
    account: UserVenueAccount;
    users: readonly string[];
    loadMarkets: () => Promise<readonly UserVenueMarket[]>;
    moved?: MovedAccount | undefined;
  }) {
    const { venue, account, users, loadMarkets, moved } = input;
    const now = this.deps.now();
    const cursor = await this.deps.store.read(account);
    const since = cursor ? cursor.fillsSince : new Date(now.getTime() - BALANCE_WATCH_FILL_OVERLAP_MS);
    const glance = await readGlance(venue, account, this.noGlanceVenues);
    const figures = glance && settledFigures(glance);
    const askAgain = this.toAskAgain(account, figures, now);
    if (cursor && glance && !askAgain && sameTotals(cursor.totals, [...glance.spot, glance.perps])) return 0;
    const balances = (await venue.balances(account)).value;
    // External: A fill read weighs ten balance reads on Hyperliquid.
    if (cursor && !askAgain && sameTotals(cursor.totals, balances)) return 0;
    if (cursor && !askAgain && figures !== null && this.explained.get(accountTag(account))?.figures === figures) {
      // Only a price moved: there is no fill and no arrival to look for.
      const step = balanceStep({ account, cursor, reading: { balances, arrivals: null, fills: [], markets: [] }, now });
      for (const change of step.changes) for (const userId of users) await this.deps.publish(userId, change);
      await this.deps.store.write(account, step.next, step.newlySeen);
      return step.changes.length * users.length;
    }
    const [arrivals, fills, markets] = await Promise.all([
      longList(readArrivals(venue, account, this.noArrivalsVenues)),
      longList(venue.fills(account, since)),
      loadMarkets(),
    ]);
    const notices = cursor ? await this.noticesOf({ venue, account, cursor, fills: fills.value, markets, now }) : [];
    if (notices === 'not_listed_yet') {
      // The venue lists the order within a minute, and the next round can be many minutes away.
      if (!moved) await this.deps.store.moved(account, now);
      return 0;
    }
    const step = balanceStep({ account, cursor, reading: { balances, arrivals, fills: fills.value, markets }, now });
    for (const change of step.changes) for (const userId of users) await this.deps.publish(userId, change);
    for (const notice of notices) for (const userId of users) await this.deps.publishFill?.(userId, notice);
    await this.deps.store.write(account, step.next, step.newlySeen);
    if (moved && perpetualFills(fills.value, markets).length > 0) await this.deps.store.told(account, [], moved.movedAt);
    this.explainedNow(account, figures, now);
    return step.changes.length * users.length;
  }

  private async noticesOf(input: {
    venue: UserVenue;
    account: UserVenueAccount;
    cursor: BalanceWatchCursor;
    fills: readonly UserVenueFill[];
    markets: readonly UserVenueMarket[];
    now: Date;
  }): Promise<readonly VenueFillNotice[] | 'not_listed_yet'> {
    const { account, cursor, fills } = input;
    if (!this.deps.publishFill) return [];
    const named = fills.some((fill) => fill.venueClientOrderId !== null && !cursor.seen.has(`fill:${fill.fillId}`));
    const pieces = (named && (await this.deps.pieces?.(account, cursor.fillsSince))) || new Map<string, PieceOf>();
    return await longList(fillNotices({ ...input, seen: cursor.seen, pieces }));
  }

  private movedIsDue(tag: string, nowMs: number): boolean {
    const asked = this.movedAsked.get(tag);
    if (!asked || nowMs < asked.atMs) return true;
    return nowMs - asked.atMs >= Math.min(MOVED_AGAIN_MS * 2 ** (asked.times - 1), MOVED_AGAIN_MAX_MS);
  }

  /**
   * The venue said that this account's open trades changed. Only the fills are asked for, and what closed a trade: about half of what a whole look weighs.
   * The change alone tells nobody anything; the fill does. Its money waits for the round, so neither the totals nor the time they stand for move here.
   */
  private async tellMoved(input: {
    venue: UserVenue;
    account: UserVenueAccount;
    users: readonly string[];
    loadMarkets: () => Promise<readonly UserVenueMarket[]>;
    moved: MovedAccount;
  }): Promise<number> {
    const { venue, account, users, loadMarkets, moved } = input;
    const now = this.deps.now();
    const tag = accountTag(account);
    this.movedAsked.set(tag, { atMs: now.getTime(), times: (this.movedAsked.get(tag)?.times ?? 0) + 1 });
    const cursor = await this.deps.store.read(account);
    if (!cursor) return 0;
    const [read, markets] = await Promise.all([
      longList(venue.fills(account, cursor.fillsSince, undefined, { fresh: true })),
      loadMarkets(),
    ]);
    const fills = perpetualFills(read.value, markets);
    if (fills.length === 0 && now.getTime() - moved.movedAt.getTime() < MOVED_LISTED_WITHIN_MS) return 0;
    const notices = await this.noticesOf({ venue, account, cursor, fills, markets, now });
    if (notices === 'not_listed_yet') return 0;
    for (const notice of notices) for (const userId of users) await this.deps.publishFill?.(userId, notice);
    const fresh = fills.map((fill) => `fill:${fill.fillId}`).filter((id) => !cursor.seen.has(id));
    await this.deps.store.told(account, fresh, moved.movedAt);
    this.movedAsked.delete(tag);
    return notices.length * users.length;
  }

  /** The same figures were explained by a read so early that it can have missed what moved them. */
  private toAskAgain(account: UserVenueAccount, figures: string | null, now: Date): boolean {
    const last = this.explained.get(accountTag(account));
    if (figures === null || last?.figures !== figures) return false;
    const listedBy = last.sinceMs + BALANCE_WATCH_LISTED_WITHIN_MS;
    return last.readMs < listedBy && now.getTime() >= listedBy;
  }

  private explainedNow(account: UserVenueAccount, figures: string | null, now: Date): void {
    const tag = accountTag(account);
    const last = this.explained.get(tag);
    const readMs = now.getTime();
    if (figures === null) this.explained.delete(tag);
    else this.explained.set(tag, { figures, sinceMs: last?.figures === figures ? last.sinceMs : readMs, readMs });
  }
}
