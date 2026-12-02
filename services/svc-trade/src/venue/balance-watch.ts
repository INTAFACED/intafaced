import { add, formatAmount, isNegative, isZero, mul, neg, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Payload } from '@intafaced/events';
import type {
  UserVenue,
  UserVenueAccount,
  UserVenueArrival,
  UserVenueBalance,
  UserVenueFill,
  UserVenueMarket,
} from '@intafaced/venue-contracts';
import type { BalanceWatchCursor, BalanceWatchStore } from './balance-watch-store.js';
import type { AccountPace } from './account-pace.js';
import type { OwnerSignedAccount } from './prepared-action-store.js';
import { isNotOfferedError, isRateLimitError } from './venue-capabilities.js';

/**
 * THE VENUE BALANCE WATCH (J-cex-spot-15 #9): one `venueBalanceChanged` event per change in the balance of a person's own
 * venue account, with its source and the venue's new total, for `/private/stream?channel=balances` (svc-ws).
 *
 * Money (J-cex-spot-15 "Money"): INTAFACED holds none of it and the ledger posts nothing. The venue holds the balance and
 * is its record; this only reads it. The accounts read are the ones the person's own wallet signed for through our door
 * (`ownerSignedAccountsAll`), so a stream never carries an account the person has not shown is theirs.
 *
 * Each reading compares the venue's totals with the ones last reported, and names each change by the venue's own record
 * behind it: a credit from outside (`arrivals`: a deposit or a transfer in) or a spot fill (`fills`: the base and quote
 * it moved and its fee). A change the venue reports no such record for, or whose records do not add up to it (a
 * withdrawal, a perpetual's margin, funding), is published once as `other`, with the venue's total. Each event's id is a
 * business key: the venue's id for the record, the account and the asset, or the account's own count of unreported
 * changes, so a reading published twice publishes the same ids and the stream ignores the repeat.
 *
 * Crash points (whose funds are stranded? none: nothing moves): the events are published before the cursor is written;
 * a watch that stops between the two publishes the same changes again under the same ids on its next reading.
 */

/** How far back each reading reads fills again, so a fill the venue reports a little late is still named. */
const BALANCE_WATCH_FILL_OVERLAP_MS = 10 * 60_000;

export type VenueBalanceChange = Omit<Payload<'venueBalanceChanged'>, 'userId'>;

interface VenueRecord {
  readonly id: string;
  readonly source: 'deposit' | 'transfer_in' | 'trade';
  readonly sourceId: string;
  readonly at: Date;
  readonly deltas: ReadonlyMap<string, Amount>;
}

const accountTag = (a: UserVenueAccount) => `${a.venueId}:${a.owner.toLowerCase()}:${a.subAccount ?? '-'}`;

function arrivalRecord(arrival: UserVenueArrival): VenueRecord {
  return {
    id: `arrival:${arrival.arrivalId}`,
    source: arrival.kind,
    sourceId: arrival.arrivalId,
    at: arrival.arrivedAt,
    deltas: new Map([[arrival.asset, arrival.amount]]),
  };
}

/** What a spot fill moved, by asset: the base and quote it traded and the fee the venue charged. Null for any other fill. */
function fillRecord(fill: UserVenueFill, market: UserVenueMarket | undefined): VenueRecord | null {
  if (!market || market.kind !== 'spot') return null;
  const deltas = new Map<string, Amount>();
  const move = (asset: string, by: Amount) => deltas.set(asset, add(deltas.get(asset) ?? ZERO, by));
  // The venue rounds a fill's quote amount up (the TEST venue's QUOTE_ROUND); a difference of rounding lands in `other`.
  const notional = mul(fill.price, fill.amount, 'ceil');
  move(market.baseAsset, fill.side === 'buy' ? fill.amount : neg(fill.amount));
  move(market.quoteAsset, fill.side === 'buy' ? neg(notional) : notional);
  move(fill.feeAsset, neg(add(fill.venueFee, fill.builderFee)));
  return { id: `fill:${fill.fillId}`, source: 'trade', sourceId: fill.fillId, at: fill.filledAt, deltas };
}

export interface BalanceReading {
  readonly balances: readonly UserVenueBalance[];
  /** Null when the venue does not read its credits from outside. */
  readonly arrivals: readonly UserVenueArrival[] | null;
  readonly fills: readonly UserVenueFill[];
  readonly markets: readonly UserVenueMarket[];
}

export interface BalanceStep {
  readonly changes: readonly VenueBalanceChange[];
  readonly next: { totals: Map<string, Amount>; unreported: Map<string, number>; fillsSince: Date };
  readonly newlySeen: readonly string[];
}

/**
 * One reading of one account against its cursor. Pure. The first reading (no cursor) publishes nothing: it is where the
 * watch starts, and every record the venue already holds counts as seen.
 */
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
  for (const arrival of reading.arrivals ?? []) if (!cursor.seen.has(`arrival:${arrival.arrivalId}`)) fresh.push(arrivalRecord(arrival));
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
    // An unreported debit (a withdrawal) is placed first and an unreported credit last, so each total in between is one
    // the account could hold. Where even so a total would fall below zero, the records cannot be placed in the venue's
    // order and the whole change is published once, as `other`, with the venue's total.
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
  // Records seen in this reading are seen whether or not they moved a total (a perpetual's fill, a zero fee).
  const newlySeen = recordIds.filter((id) => !cursor.seen.has(id));
  return { changes, next: { totals, unreported, fillsSince: maxDate(cursor.fillsSince, fillsSince) }, newlySeen };
}

const maxDate = (a: Date, b: Date) => (a.getTime() >= b.getTime() ? a : b);

/** True when every asset's total in the reading is the one last reported (an asset absent from either counts as zero). */
function sameTotals(before: ReadonlyMap<string, Amount>, balances: readonly UserVenueBalance[]): boolean {
  const now = new Map(balances.map((b) => [b.asset, b.total]));
  for (const asset of new Set([...before.keys(), ...now.keys()]))
    if ((before.get(asset) ?? ZERO) !== (now.get(asset) ?? ZERO)) return false;
  return true;
}

/**
 * The venue's credits from outside, or null when it reads none: a venue that refuses the read `not_offered` (Hyperliquid's
 * test network) reads none, and its changes are named by fills or published as `other`. Once a venue answers `not_offered`,
 * `noArrivalsVenues` remembers it so subsequent balance changes do not re-ask that venue forever.
 */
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

/** Initial backoff after a 429 rate-limit refusal from the venue; doubles per consecutive 429 up to the cap. */
const BALANCE_WATCH_RATE_LIMIT_BASE_MS = 30_000;
const BALANCE_WATCH_RATE_LIMIT_MAX_MS = 15 * 60_000;

/**
 * How many accounts a minute the watch reads in turn when the deployment names no pace: the accounts of people
 * not on the desk now. Every account was read every second before, so the watch's CPU grew with each account made.
 */
export const BALANCE_WATCH_DEFAULT_ACCOUNTS_PER_MINUTE = 120;

/** How long the full list of watched accounts is kept before it is read again; the people on the desk are read each tick. */
const BALANCE_WATCH_LIST_EVERY_MS = 30_000;

type WatchedAccount = OwnerSignedAccount & { readonly userId: string };

export interface VenueBalanceWatchDeps {
  readonly venue: () => Promise<UserVenue>;
  /** Every person's accounts on this venue their own wallet signed for. */
  readonly accounts: (venueId: string) => Promise<readonly WatchedAccount[]>;
  /**
   * The people on the desk now (ActiveUsers) and how their accounts are read: each of their accounts is read on
   * every tick, and the full list of everyone's accounts only every BALANCE_WATCH_LIST_EVERY_MS, with the rest read in
   * turn at the pace. Omitted: the full list on every tick, as before.
   */
  readonly onDesk?: {
    /** Each person on the desk now, with the time of their last call to the door (ms). */
    readonly users: () => ReadonlyMap<string, number>;
    readonly accountsOf: (venueId: string, userId: string) => Promise<readonly OwnerSignedAccount[]>;
  };
  readonly store: BalanceWatchStore;
  /** Publish one change to one person, under its business key. */
  readonly publish: (userId: string, change: VenueBalanceChange) => Promise<void>;
  readonly now: () => Date;
  /**
   * How many accounts a tick may read, a minute's worth at a time: on a venue that limits the box by weight a
   * minute, the watch's spend stays the same however many accounts there are. Omitted: every account on every tick.
   */
  readonly pace?: AccountPace;
}

export class VenueBalanceWatch {
  private listed: { venueId: string; at: number; accounts: readonly WatchedAccount[] } | null = null;
  /** Each person on the desk's accounts, as read at `at`: read again once they have called the door since. */
  private readonly deskAccounts = new Map<string, { venueId: string; at: number; accounts: readonly OwnerSignedAccount[] }>();
  /** Venues that already answered `not_offered` for `arrivals`: asked once per venue, never on every balance change. */
  private readonly noArrivalsVenues = new Set<string>();
  /** Exponential backoff state after HTTP 429 / rate-limit errors. */
  private rateLimitStreak = 0;
  private backoffUntilMs = 0;

  constructor(private readonly deps: VenueBalanceWatchDeps) {}

  private noteRateLimit(): void {
    this.rateLimitStreak += 1;
    const waitMs = Math.min(BALANCE_WATCH_RATE_LIMIT_BASE_MS * 2 ** (this.rateLimitStreak - 1), BALANCE_WATCH_RATE_LIMIT_MAX_MS);
    this.backoffUntilMs = this.deps.now().getTime() + waitMs;
  }

  /** Everyone's accounts: read again once the kept list is BALANCE_WATCH_LIST_EVERY_MS old, or each tick without `onDesk`. */
  private async everyone(venueId: string): Promise<readonly WatchedAccount[]> {
    const at = this.deps.now().getTime();
    const kept = this.listed;
    if (this.deps.onDesk && kept && kept.venueId === venueId && at - kept.at >= 0 && at - kept.at < BALANCE_WATCH_LIST_EVERY_MS)
      return kept.accounts;
    const accounts = await this.deps.accounts(venueId);
    this.listed = { venueId, at, accounts };
    return accounts;
  }

  /**
   * One reading of every watched account, or with a pace of the accounts it hands out, and with `onDesk` of every account
   * of the people on the desk now besides. An account whose reading fails is read again on the next tick, or with a pace
   * in the next round. A 429 rate-limit refusal stops the rest of the tick and backs off exponentially.
   */
  async tick(): Promise<{ accounts: number; read: number; published: number; failed: number }> {
    if (this.deps.now().getTime() < this.backoffUntilMs) return { accounts: 0, read: 0, published: 0, failed: 0 };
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
    const deskList: WatchedAccount[] = [];
    if (this.deps.onDesk) {
      const users = this.deps.onDesk.users();
      for (const userId of this.deskAccounts.keys()) if (!users.has(userId)) this.deskAccounts.delete(userId);
      for (const [userId, lastCall] of [...users].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) {
        let kept = this.deskAccounts.get(userId);
        if (!kept || kept.venueId !== venueId || lastCall >= kept.at) {
          kept = { venueId, at: this.deps.now().getTime(), accounts: await this.deps.onDesk.accountsOf(venueId, userId) };
          this.deskAccounts.set(userId, kept);
        }
        for (const a of kept.accounts) deskList.push({ userId, ...a });
      }
    }
    const desk = group(deskList);
    const owners = group([...(await this.everyone(venueId)), ...deskList]);
    for (const [k, entry] of desk) desk.set(k, owners.get(k) ?? entry);
    const rest = [...owners.entries()].filter(([k]) => !desk.has(k)).map(([, e]) => e);
    const paced = this.deps.pace ? this.deps.pace.take(rest, (e) => accountTag(e.account)).due : rest;
    const due = [...desk.values(), ...paced];
    if (due.length === 0) return { accounts: owners.size, read: 0, published: 0, failed: 0 };
    // Load markets lazily only if at least one account actually moved (or has no cursor yet): idle ticks make zero /markets reads.
    let marketsPromise: Promise<readonly UserVenueMarket[]> | null = null;
    const loadMarkets = () => (marketsPromise ??= venue.markets(null).then((r) => r.value));
    let published = 0;
    let failed = 0;
    let read = 0;
    let rateLimited = false;
    for (const { account, users } of due) {
      read++;
      try {
        published += await this.readOne({ venue, account, users, loadMarkets });
      } catch (err) {
        failed++;
        process.stderr.write(
          `${JSON.stringify({ level: 'warn', msg: 'trade.venue_balance_watch.read_failed', account: accountTag(account), message: String(err) })}\n`,
        );
        if (isRateLimitError(err)) {
          this.noteRateLimit();
          rateLimited = true;
          break;
        }
      }
    }
    if (!rateLimited && read > failed) {
      this.rateLimitStreak = 0;
      this.backoffUntilMs = 0;
    }
    return { accounts: owners.size, read, published, failed };
  }

  private async readOne(input: {
    venue: UserVenue;
    account: UserVenueAccount;
    users: readonly string[];
    loadMarkets: () => Promise<readonly UserVenueMarket[]>;
  }) {
    const { venue, account, users, loadMarkets } = input;
    const now = this.deps.now();
    const cursor = await this.deps.store.read(account);
    const since = cursor ? cursor.fillsSince : new Date(now.getTime() - BALANCE_WATCH_FILL_OVERLAP_MS);
    const balances = (await venue.balances(account)).value;
    // Totals that did not move have no record to name: the records (a fill read weighs ten balance reads on Hyperliquid)
    // are read only for the first reading and a reading whose totals moved. A record seen later is still named by its id.
    if (cursor && sameTotals(cursor.totals, balances)) return 0;
    const [arrivals, fills, markets] = await Promise.all([
      readArrivals(venue, account, this.noArrivalsVenues),
      venue.fills(account, since),
      loadMarkets(),
    ]);
    const step = balanceStep({ account, cursor, reading: { balances, arrivals, fills: fills.value, markets }, now });
    for (const change of step.changes) for (const userId of users) await this.deps.publish(userId, change);
    await this.deps.store.write(account, step.next, step.newlySeen);
    return step.changes.length * users.length;
  }
}
