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
import { isTestVenue } from '@intafaced/venue-contracts';
import type { BalanceWatchCursor, BalanceWatchStore } from './balance-watch-store.js';
import type { AccountPace } from './account-pace.js';
import type { OwnerSignedAccount } from './prepared-action-store.js';
import { isNotOfferedError, isRateLimitError } from './venue-capabilities.js';

const BALANCE_WATCH_FILL_OVERLAP_MS = 10 * 60_000;

export type VenueBalanceChange = Omit<Payload<'venueBalanceChanged'>, 'userId'>;
export type VenueFillNotice = Omit<Payload<'venueOrderFilled'>, 'userId'>;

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

function fillNotices(input: {
  venue: UserVenue;
  account: UserVenueAccount;
  cursor: BalanceWatchCursor;
  fills: readonly UserVenueFill[];
  markets: readonly UserVenueMarket[];
}): VenueFillNotice[] {
  const { venue, account, cursor } = input;
  const kinds = new Map(input.markets.map((m) => [m.symbol, m.kind]));
  const test = isTestVenue(venue.venue);
  return [...input.fills]
    .filter((f) => !cursor.seen.has(`fill:${f.fillId}`))
    .sort((a, b) => a.filledAt.getTime() - b.filledAt.getTime() || a.fillId.localeCompare(b.fillId))
    .flatMap((f) => {
      const market = kinds.get(f.symbol);
      if (market === undefined) return [];
      return [
        {
          fillKey: `venue-fill:${accountTag(account)}:${f.fillId}`,
          venueId: account.venueId,
          owner: account.owner.toLowerCase(),
          subAccount: account.subAccount,
          symbol: f.symbol,
          market,
          side: f.side,
          price: formatAmount(f.price),
          amount: formatAmount(f.amount),
          test,
          filledAt: f.filledAt.toISOString(),
        },
      ];
    });
}

const maxDate = (a: Date, b: Date) => (a.getTime() >= b.getTime() ? a : b);

function sameTotals(before: ReadonlyMap<string, Amount>, balances: readonly UserVenueBalance[]): boolean {
  const now = new Map(balances.map((b) => [b.asset, b.total]));
  for (const asset of new Set([...before.keys(), ...now.keys()]))
    if ((before.get(asset) ?? ZERO) !== (now.get(asset) ?? ZERO)) return false;
  return true;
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
const BALANCE_WATCH_RATE_LIMIT_MAX_MS = 15 * 60_000;

export const BALANCE_WATCH_DEFAULT_ACCOUNTS_PER_MINUTE = 120;

const BALANCE_WATCH_LIST_EVERY_MS = 30_000;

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
  readonly now: () => Date;
  readonly pace?: AccountPace;
}

export class VenueBalanceWatch {
  private listed: { venueId: string; at: number; accounts: readonly WatchedAccount[] } | null = null;
  private readonly deskAccounts = new Map<string, { venueId: string; at: number; accounts: readonly OwnerSignedAccount[] }>();
  private readonly noArrivalsVenues = new Set<string>();
  private rateLimitStreak = 0;
  private backoffUntilMs = 0;

  constructor(private readonly deps: VenueBalanceWatchDeps) {}

  private noteRateLimit(): void {
    this.rateLimitStreak += 1;
    const waitMs = Math.min(BALANCE_WATCH_RATE_LIMIT_BASE_MS * 2 ** (this.rateLimitStreak - 1), BALANCE_WATCH_RATE_LIMIT_MAX_MS);
    this.backoffUntilMs = this.deps.now().getTime() + waitMs;
  }

  private async everyone(venueId: string): Promise<readonly WatchedAccount[]> {
    const at = this.deps.now().getTime();
    const kept = this.listed;
    if (this.deps.onDesk && kept && kept.venueId === venueId && at - kept.at >= 0 && at - kept.at < BALANCE_WATCH_LIST_EVERY_MS)
      return kept.accounts;
    const accounts = await this.deps.accounts(venueId);
    this.listed = { venueId, at, accounts };
    return accounts;
  }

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
    // External: A fill read weighs ten balance reads on Hyperliquid.
    if (cursor && sameTotals(cursor.totals, balances)) return 0;
    const [arrivals, fills, markets] = await Promise.all([
      readArrivals(venue, account, this.noArrivalsVenues),
      venue.fills(account, since),
      loadMarkets(),
    ]);
    const step = balanceStep({ account, cursor, reading: { balances, arrivals, fills: fills.value, markets }, now });
    for (const change of step.changes) for (const userId of users) await this.deps.publish(userId, change);
    const publishFill = this.deps.publishFill;
    if (cursor && publishFill)
      for (const notice of fillNotices({ venue, account, cursor, fills: fills.value, markets }))
        for (const userId of users) await publishFill(userId, notice);
    await this.deps.store.write(account, step.next, step.newlySeen);
    return step.changes.length * users.length;
  }
}
