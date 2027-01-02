/**
 * Background watcher for closed-app urgent notices:
 * watches linked venue accounts for ONLY the two dangers that cannot wait while the app is closed:
 *   1. A forced close that is near (`< 10%` from liquidation, told again under 5% and under 2%, rearms at `>= 15%`).
 *   2. An open trade without a protective exchange stop (missing, partial, or past liquidation).
 * A loan on coins goes the same way as a forced close: the same steps, marks and pace.
 *
 * Never emits a push to trade. Enforces strict per-user isolation, durable business-key deduplication
 * (once per trade, danger and step until cleared), and bounded Hyperliquid weight in the reserved `watch` lane:
 * - Idle accounts (no open trade): `positions` only (weight 2) every 60 minutes (0 `openOrders`, 0 `accountSummary`, 0 `candles`).
 * - Open-trade accounts: `positions` (weight 2) every 3 minutes, and every minute while a forced close is near; `openOrders` (weight 20) immediately on new/resized
 *   positions or fills/orders, then every 5 to 30 minutes, by how many accounts are open, to catch stops cancelled outside INTAFACED.
 * - `accountSummary` ONLY when a trade that shares its money, in any list of markets, actually raises an urgent danger: its loss needs what is behind it.
 * - Daily candles (`1d`, 372 bars, weight 26) cached per unique coin for 6 hours and shared across all accounts.
 */
import { logLine } from '@intafaced/feature-kit';
import { compare, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  isTestVenue,
  VenueRefusalError,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueAccountSummary,
  type UserVenueLoan,
  type UserVenueOrder,
  type UserVenuePosition,
} from '@intafaced/venue-contracts';
import { countsInDollars, dollarMarkets } from './dollar-markets.js';
import type { OwnerSignedAccount } from './prepared-action-store.js';
import {
  behind,
  centsOf,
  evaluateForcedClose,
  evaluateLoan,
  evaluateStopCover,
  evaluateUnprotected,
  liquidationDistanceRatio,
  loanSales,
  NEAR_LIQUIDATION_REARM,
  nearnessOf,
  positionsFingerprint,
  UNKNOWN_WORST_DAY,
  worstDayFromCandles,
  type LoanFinding,
  type UrgentDangerKind,
  type UrgentFinding,
  type UrgentNoticeBasis,
  type WorstDayMove,
} from './urgent-notice-math.js';
import type {
  UrgentAccount,
  UrgentMark,
  UrgentMarkRecord,
  UrgentMarkTarget,
  UrgentNoticeStore,
  UrgentRead,
} from './urgent-notice-store.js';
import { isNotOfferedError } from './venue-capabilities.js';
import { inWatchLane } from './venue-lane.js';
import { brokenSince, firing, type Broken } from './walk-away.js';
import type { Away, WalkAwayStore } from './walk-away-store.js';

export interface UrgentNoticeEvent {
  readonly alertKey: string;
  readonly userId: string;
  readonly owner: string;
  readonly subAccount: string | null;
  readonly symbol: string;
  readonly coin: string;
  readonly danger: UrgentDangerKind;
  readonly side: 'long' | 'short';
  readonly cost: string | null;
  readonly costIsMost: boolean;
  readonly basis: UrgentNoticeBasis;
  readonly distancePct: string | null;
  readonly coveredShare: string | null;
  readonly test: boolean;
  /** Told again because it got worse since: how near it is now. Missing on the first notice of a danger. */
  readonly worse?: number;
  readonly raisedAt: string;
}

const urgentAlertKey = (target: UrgentMarkTarget, crossing: number) =>
  `urgent:${target.userId}:${target.venueId}:${target.owner.toLowerCase()}:${target.subAccount ?? '-'}:${target.symbol}:${target.danger}:${crossing}`;

export interface UnwatchedEvent {
  readonly noticeKey: string;
  readonly userId: string;
  readonly since: string;
  readonly minutes: number;
  /** It is a loan that can't be seen, and no trade. */
  readonly loan?: true;
  readonly raisedAt: string;
}
/** The exchange sold of the coins behind a loan. */
export interface LoanSoldEvent {
  readonly noticeKey: string;
  readonly userId: string;
  readonly sold: readonly { readonly coin: string; readonly amount: string }[];
  /** What is owed less for it, what was owed right before it, and right after: in dollars and cents, as it is said. */
  readonly paid: string;
  readonly before: string;
  readonly owed: string;
  readonly soldAt: string;
}
/** A loan on coins is near its liquidation. */
export interface LoanNearEvent extends LoanFinding {
  readonly noticeKey: string;
  readonly userId: string;
  /** As in `UrgentNoticeEvent`. */
  readonly worse?: number;
  readonly raisedAt: string;
}
/** They walked away from their trades, and what held then doesn't any more. */
export interface AwayBrokenEvent extends Broken {
  readonly noticeKey: string;
  readonly userId: string;
  readonly leftAt: string;
  readonly raisedAt: string;
}
/** So long an account with an open trade goes unread before its person is told that nobody looks. */
export const UNWATCHED_MS = 15 * 60_000;
/** An exchange that comes and goes doesn't say it each time. */
const UNWATCHED_AGAIN_MS = 2 * 60 * 60_000;
/** It is of the whole account and of no market. */
const WHOLE_ACCOUNT = '*';
/** What a loan is remembered under beside the markets. No market has that name. */
const LOAN = '*loan';
/** Changes with every loan, payment back and sale. */
const loanPrint = (loan: UserVenueLoan): string => `loan:${loan.changes}`;
const loanIn = (fingerprint: string): string | undefined => /^loan:\d+/.exec(fingerprint)?.[0];
/** The exchange's clock and ours can differ by this much. What is told twice for it has the same name. */
const CLOCKS_MS = 60_000;

/** So long a stop that fired may close its trade before the rest counts as left open. */
const CLOSING_MS = 60_000;
const LIST_EVERY_MS = 30_000;
/** Steady-state `positions` recheck interval for accounts holding an open position (weight 2/account). */
export const ACTIVE_POS_AGAIN_MS = 3 * 60_000;
/** The same while a forced close is near: from there it can be minutes. */
export const NEAR_POS_AGAIN_MS = 60_000;
/**
 * `openOrders` of an open trade that didn't change, to see a stop that was cancelled at the exchange itself (weight 20/account). The fewer accounts are
 * open, the sooner: never more than three of these reads a minute for all of them, until half an hour is the limit.
 */
const ORDERS_AGAIN_MIN_MS = 5 * 60_000;
/** A list of orders older than this doesn't say what stands now. */
const ORDERS_OLD_MS = 60_000;
const ORDERS_AGAIN_MAX_MS = 30 * 60_000;
const ORDERS_READS_PER_MINUTE = 3;
export const ordersAgainMs = (openAccounts: number): number =>
  Math.min(ORDERS_AGAIN_MAX_MS, Math.max(ORDERS_AGAIN_MIN_MS, (openAccounts / ORDERS_READS_PER_MINUTE) * 60_000));
/** Recheck interval for accounts that ordered in the last 24h without a confirmed position yet. */
const ORDERED_LATELY_MS = 24 * 60 * 60_000;
const ORDERED_LATELY_AGAIN_MS = 5 * 60_000;
/** Recheck interval for completely idle accounts (positions only, weight 2/hour). */
export const REST_AGAIN_MS = 60 * 60_000;
/** Per-symbol 1d worst-day cache TTL (shared across all accounts). */
export const WORST_DAY_TTL_MS = 6 * 60 * 60_000;
const WORST_DAY_RETRY_MS = 10 * 60_000;
/** Short retry window after a transient candle read failure (startup warmup / queue timeout) so one hiccup cannot suppress bare trades for 10 min. */
export const WORST_DAY_ERROR_RETRY_MS = 30_000;
const DAILY_BARS_COUNT = 372;
/** Stop a pass if so many consecutive accounts fail — venue is degraded, not individual accounts. */
const DOWN_AFTER = 3;
const READ_CONCURRENCY = 4;

type SignedAccount = OwnerSignedAccount & { readonly userId: string };

export interface UrgentNoticeWatchDeps {
  readonly venue: (() => Promise<UserVenue>) | null;
  readonly accounts: (venueId: string) => Promise<readonly SignedAccount[]>;
  readonly orderedSince: (venueId: string, since: Date) => Promise<readonly (OwnerSignedAccount & { readonly at: Date })[]>;
  readonly store: UrgentNoticeStore;
  readonly publish: (notice: UrgentNoticeEvent) => Promise<void>;
  readonly loanNear?: (notice: LoanNearEvent) => Promise<void>;
  readonly loanSold?: (notice: LoanSoldEvent) => Promise<void>;
  /** Their open trades aren't what they were at the last look: a stop may have closed one. Kept before this look is, so that a crash between the two loses nothing. */
  readonly moved?: (account: UserVenueAccount, at: Date) => Promise<void>;
  /** Nobody could look at their open trades for a while. */
  readonly unwatched?: (notice: UnwatchedEvent) => Promise<void>;
  /** Who walked away, and how their trades stood then. */
  readonly away?: { readonly store: Pick<WalkAwayStore, 'away' | 'over'>; readonly broken: (notice: AwayBrokenEvent) => Promise<void> };
  readonly now: () => Date;
  /** Maximum idle (no open position) accounts checked per minute. */
  readonly restPerMinute?: number;
}

const tagOf = (a: { venueId: string; owner: string; subAccount: string | null }) =>
  `${a.venueId}:${a.owner.toLowerCase()}:${a.subAccount ?? '-'}`;

const refusedForNow = (err: unknown): boolean => err instanceof VenueRefusalError && err.refusal.retryAfterSeconds !== undefined;

interface WatchedAccount {
  readonly tag: string;
  readonly account: UserVenueAccount;
  readonly users: string[];
  readonly last: UrgentRead | null;
  readonly activityMs: number;
  readonly mayHold: boolean;
}

interface PassStats {
  read: number;
  published: number;
  failed: number;
}

interface CachedWorstDay {
  readonly move: WorstDayMove;
  readonly transientError: boolean;
  readonly expiresAtMs: number;
}

const listOf = (symbol: string): string | undefined => /^([^:]+):/.exec(symbol)?.[1];

/**
 * What the money is worth that a trade with shared margin in this market has behind it. Where each list of markets has money of its own, it is what
 * lies in that list alone. Null: nobody could read it.
 */
function moneyBehind(summary: UserVenueAccountSummary | null, symbol: string): Amount | null {
  if (summary === null || summary.whole?.known === false) return null;
  const list = listOf(symbol);
  // This is the exchange's own list, or one balance is behind all of them.
  if (list === undefined || summary.dexEquity === undefined) return summary.equity;
  return summary.dexEquity.known ? (summary.dexEquity.value.find((one) => one.dex === list)?.equity ?? null) : null;
}

const earlier = (a: Date, b: Date): Date => (a < b ? a : b);

export class UrgentNoticeWatch {
  private listed: {
    venueId: string;
    at: number;
    accounts: readonly SignedAccount[];
    ordered: ReadonlyMap<string, number>;
    away: readonly Away[];
  } | null = null;
  private lastReads: { venueId: string; byTag: Map<string, UrgentRead> } | null = null;
  private readonly movedMs = new Map<string, number>();
  private readonly failedMs = new Map<string, number>();
  private readonly worstDayCache = new Map<string, CachedWorstDay>();
  /** Accounts with a forced close near at the last look. */
  private readonly near = new Set<string>();
  /** Accounts with a loan that the exchange can't judge now, because a price is missing. */
  private readonly blind = new Set<string>();
  /** Since when a stop has been closing its trade, for whoever walked away. */
  private readonly firingSince = new Map<string, ReadonlyMap<string, number>>();
  private ordersAgain = ORDERS_AGAIN_MIN_MS;
  private rest: { credit: number; atMs: number } | null = null;

  constructor(private readonly deps: UrgentNoticeWatchDeps) {}

  /** A fill or order event arrived on this account — check it on the very next tick. */
  filled(account: UserVenueAccount): void {
    this.movedMs.set(tagOf(account), this.deps.now().getTime());
  }

  private async list(venueId: string) {
    const at = this.deps.now().getTime();
    const kept = this.listed;
    if (kept && kept.venueId === venueId && at - kept.at >= 0 && at - kept.at < LIST_EVERY_MS) return kept;
    const [accounts, orders, away] = await Promise.all([
      this.deps.accounts(venueId),
      this.deps.orderedSince(venueId, new Date(at - ORDERED_LATELY_MS)),
      this.deps.away?.store.away(venueId) ?? [],
    ]);
    this.listed = { venueId, at, accounts, away, ordered: new Map(orders.map((o) => [tagOf({ venueId, ...o }), o.at.getTime()])) };
    return this.listed;
  }

  private async readsOf(venueId: string): Promise<Map<string, UrgentRead>> {
    if (this.lastReads?.venueId !== venueId) {
      const rows = await this.deps.store.reads(venueId);
      this.lastReads = { venueId, byTag: new Map(rows.map((r) => [tagOf({ venueId, ...r }), r])) };
    }
    return this.lastReads.byTag;
  }

  private activityAt(tag: string): number {
    return Math.max(this.listed?.ordered.get(tag) ?? 0, this.movedMs.get(tag) ?? 0);
  }

  private async watched(venueId: string): Promise<WatchedAccount[]> {
    const { accounts, away } = await this.list(venueId);
    const now = this.deps.now().getTime();
    // Nothing is open yet, but something they left there can still open a trade tonight.
    const leftLately = new Set(away.filter((one) => now - one.leftAt.getTime() < ORDERED_LATELY_MS).map(tagOf));
    const reads = await this.readsOf(venueId);
    const byTag = new Map<string, WatchedAccount>();
    for (const a of accounts) {
      const account: UserVenueAccount = { venueId, owner: a.owner.toLowerCase(), subAccount: a.subAccount };
      const tag = tagOf(account);
      const existing = byTag.get(tag);
      if (existing) {
        if (!existing.users.includes(a.userId)) existing.users.push(a.userId);
        continue;
      }
      const last = reads.get(tag) ?? null;
      const activityMs = this.activityAt(tag);
      const lastPosMs = last?.positionsReadAt.getTime() ?? 0;
      const mayHold = Boolean(last?.open) || leftLately.has(tag) || (activityMs > 0 && activityMs >= lastPosMs);
      byTag.set(tag, { tag, account, users: [a.userId], last, activityMs, mayHold });
    }
    return [...byTag.values()];
  }

  private inTurn(accounts: readonly WatchedAccount[]): WatchedAccount[] {
    const turn = (w: WatchedAccount) => Math.max(w.last?.positionsReadAt.getTime() ?? 0, this.failedMs.get(w.tag) ?? 0);
    return [...accounts].sort((a, b) => turn(a) - turn(b) || b.activityMs - a.activityMs || (a.tag < b.tag ? -1 : 1));
  }

  private restNow(nowMs: number): number {
    const { restPerMinute } = this.deps;
    if (restPerMinute === undefined) return Number.POSITIVE_INFINITY;
    const earned = this.rest === null ? restPerMinute : this.rest.credit + ((nowMs - this.rest.atMs) * restPerMinute) / 60_000;
    this.rest = { credit: Math.min(restPerMinute, earned), atMs: nowMs };
    return Math.floor(this.rest.credit);
  }

  async tick(): Promise<{ accounts: number; read: number; published: number; failed: number }> {
    if (this.deps.venue === null) return { accounts: 0, read: 0, published: 0, failed: 0 };
    const nowMs = this.deps.now().getTime();
    if (this.listed && this.listed.accounts.length === 0 && nowMs - this.listed.at >= 0 && nowMs - this.listed.at < LIST_EVERY_MS) {
      return { accounts: 0, read: 0, published: 0, failed: 0 };
    }
    const venue = await this.deps.venue();
    const all = await this.watched(venue.venue.id);
    if (all.length === 0) return { accounts: 0, read: 0, published: 0, failed: 0 };

    this.ordersAgain = ordersAgainMs(all.filter((w) => w.last?.open).length);

    // Priority lane: accounts that just filled/ordered (immediate) OR hold an open trade due for recheck.
    const activeDue = this.inTurn(
      all.filter((w) => {
        if (!w.mayHold) return false;
        const lastPosMs = w.last?.positionsReadAt.getTime() ?? 0;
        const freshActivity = w.activityMs > 0 && w.activityMs >= lastPosMs;
        if (freshActivity) return true;
        return nowMs - lastPosMs >= (this.near.has(w.tag) ? NEAR_POS_AGAIN_MS : ACTIVE_POS_AGAIN_MS);
      }),
    );

    // Idle lane: no known open position, checked on paced slow cadence (5 min if ordered in last 24h, else 60 min).
    const restDue = this.inTurn(
      all.filter((w) => {
        if (w.mayHold) return false;
        const lastPosMs = w.last?.positionsReadAt.getTime() ?? 0;
        const again = nowMs - w.activityMs < ORDERED_LATELY_MS ? ORDERED_LATELY_AGAIN_MS : REST_AGAIN_MS;
        return nowMs - lastPosMs >= again;
      }),
    ).slice(0, this.restNow(nowMs));

    const pass: PassStats = { read: 0, published: 0, failed: 0 };
    await inWatchLane(() => this.readThrough(activeDue, venue, pass));
    pass.published += await this.tellUnwatched(activeDue);
    const beforeRest = pass.read;
    await this.readThrough(restDue, venue, pass);
    if (this.rest) this.rest.credit -= pass.read - beforeRest;
    return { accounts: all.length, ...pass };
  }

  /** After the looks of this pass: whoever has a trade open and was read by none of them for too long. A look that works arms it again. */
  private async tellUnwatched(due: readonly WatchedAccount[]): Promise<number> {
    const at = this.deps.now();
    let published = 0;
    for (const { account, users, tag } of due) {
      const last = (await this.readsOf(account.venueId)).get(tag);
      if (!this.deps.unwatched || !last?.open || at.getTime() - last.positionsReadAt.getTime() < UNWATCHED_MS) continue;
      for (const userId of users) {
        const target: UrgentMarkTarget = { ...account, userId, symbol: WHOLE_ACCOUNT, danger: 'unwatched' };
        const was = (await this.deps.store.marksForAccount(target)).find((one) => one.danger === 'unwatched')?.mark;
        if (was && (!was.armed || at.getTime() - was.readAt.getTime() < UNWATCHED_AGAIN_MS)) continue;
        const crossing = was?.crossing ?? 0;
        await this.deps.unwatched({
          noticeKey: urgentAlertKey(target, crossing),
          userId,
          since: last.positionsReadAt.toISOString(),
          minutes: Math.floor((at.getTime() - last.positionsReadAt.getTime()) / 60_000),
          ...(this.blind.has(tag) || /^loan:\d+$/.test(last.fingerprint) ? { loan: true } : {}),
          raisedAt: at.toISOString(),
        });
        await this.deps.store.setMark(target, { crossing, armed: false, step: 1, readAt: at });
        published++;
      }
    }
    return published;
  }

  private async readThrough(accounts: readonly WatchedAccount[], venue: UserVenue, pass: PassStats): Promise<void> {
    if (accounts.length === 0) return;
    let failedInARow = 0;

    const runOne = async (w: WatchedAccount): Promise<'ok' | 'refused' | 'failed'> => {
      pass.read++;
      try {
        pass.published += await this.readOne(venue, w);
        this.failedMs.delete(w.tag);
        return 'ok';
      } catch (err) {
        pass.failed++;
        process.stderr.write(
          logLine({ level: 'warn', msg: 'trade.urgent_notice_watch.read_failed', account: w.tag, message: String(err) }),
        );
        if (refusedForNow(err)) return 'refused';
        this.failedMs.set(w.tag, this.deps.now().getTime());
        return 'failed';
      }
    };

    // Probe the first account (and step one-by-one while recovering) so rate limits stop immediately.
    for (let i = 0; i < accounts.length;) {
      const size = i === 0 || failedInARow > 0 ? 1 : READ_CONCURRENCY;
      const batch = accounts.slice(i, i + size);
      i += batch.length;
      const outcomes = await Promise.all(batch.map(runOne));
      for (const outcome of outcomes) {
        if (outcome === 'refused') return;
        if (outcome === 'ok') {
          failedInARow = 0;
        } else {
          failedInARow++;
          if (failedInARow >= DOWN_AFTER) return;
        }
      }
    }
  }

  private async worstDayOf(
    venue: UserVenue,
    symbol: string,
    nowMs: number,
  ): Promise<{ readonly move: WorstDayMove; readonly transientError: boolean }> {
    const cacheKey = `${venue.venue.id}:${symbol}`;
    const hit = this.worstDayCache.get(cacheKey);
    if (hit && nowMs < hit.expiresAtMs) return { move: hit.move, transientError: hit.transientError };

    const readCandles = venue.candles;
    if (!readCandles) return { move: UNKNOWN_WORST_DAY, transientError: false };
    try {
      // Shared 6h cache (1 read per unique coin): always use the reserved watch lane so idle-lane discovery
      // never falls into the low-priority background queue, times out, and poisons worst-day checks for active accounts.
      const read = await inWatchLane(() => readCandles.call(venue, symbol, '1d', DAILY_BARS_COUNT));
      const move = worstDayFromCandles(read.value, nowMs);
      const ttl = move.down !== null || move.up !== null ? WORST_DAY_TTL_MS : WORST_DAY_RETRY_MS;
      this.worstDayCache.set(cacheKey, { move, transientError: false, expiresAtMs: nowMs + ttl });
      return { move, transientError: false };
    } catch (err) {
      process.stderr.write(logLine({ level: 'warn', msg: 'trade.urgent_notice_watch.worst_day_failed', symbol, message: String(err) }));
      this.worstDayCache.set(cacheKey, { move: UNKNOWN_WORST_DAY, transientError: true, expiresAtMs: nowMs + WORST_DAY_ERROR_RETRY_MS });
      return { move: UNKNOWN_WORST_DAY, transientError: true };
    }
  }

  /** What is owed on coins. Null: nothing is, or nothing is lent there. */
  private async loanOf(venue: UserVenue, account: UserVenueAccount): Promise<UserVenueLoan | null> {
    if (!venue.loan || account.subAccount !== null) return null;
    try {
      const { value } = await venue.loan(account);
      return value.owed > ZERO ? value : null;
    } catch (err) {
      if (isNotOfferedError(err)) return null;
      throw err;
    }
  }

  /** The loan isn't what it was at the last look: whatever the exchange sold for it since is told, once for each sale. Before the look is kept, so that a crash loses none. */
  private async tellSales(venue: UserVenue, { account, users, last }: WatchedAccount, loan: UserVenueLoan | null): Promise<number> {
    const { loanSold } = this.deps;
    if (!loanSold || !venue.ownMoves || !last) return 0;
    const unsure = last.open && last.fingerprint === '';
    if (!unsure && loanIn(last.fingerprint) === (loan ? loanPrint(loan) : undefined)) return 0;
    const { value } = await venue.ownMoves(account);
    const sales = loanSales(value, new Date(last.positionsReadAt.getTime() - CLOCKS_MS), loan?.owed ?? ZERO);
    for (const userId of users)
      for (const { id, at, sold, paid, before, after } of sales)
        await loanSold({
          noticeKey: `loan-sold:${userId}:${account.venueId}:${account.owner}:${id}`,
          userId,
          sold,
          paid: centsOf(paid, 'nearest'),
          before: centsOf(before, 'up'),
          owed: centsOf(after, 'up'),
          soldAt: at.toISOString(),
        });
    return sales.length * users.length;
  }

  /** Whoever of them walked away and can't rely on it any more. What looks so is read a second time: a stop that just closed its trade isn't gone. */
  private async brokenFor(
    venue: UserVenue,
    { account, users, tag }: WatchedAccount,
    positions: readonly UserVenuePosition[],
    orders: readonly UserVenueOrder[],
  ): Promise<readonly { readonly away: Away; readonly now: Broken }[]> {
    // Asked anew and not from the list, which can be half a minute old: they can have come back since.
    if (!this.deps.away || !this.listed?.away.some((one) => tagOf(one) === tag)) return [];
    const mine = (await this.deps.away.store.away(account.venueId)).filter((one) => tagOf(one) === tag && users.includes(one.userId));
    if (mine.length === 0) return [];
    const nowMs = this.deps.now().getTime();
    const before = this.firingSince.get(tag);
    const since = new Map(firing(positions, orders).map((symbol) => [symbol, before?.get(symbol) ?? nowMs]));
    if (since.size > 0) this.firingSince.set(tag, since);
    else this.firingSince.delete(tag);
    const fired = new Map([...since].map(([symbol, at]) => [symbol, nowMs - at < CLOSING_MS ? ('closing' as const) : ('stuck' as const)]));
    // Looked at again with the next pass, until it is closed or told.
    if ([...fired.values()].includes('closing')) this.movedMs.set(tag, nowMs + 1);
    const inDollars = await dollarMarkets(
      venue,
      positions.map((one) => one.symbol),
    );
    if (!mine.some((one) => brokenSince(one, positions, orders, inDollars, fired))) return [];
    const [again, resting] = [(await venue.positions(account)).value, (await venue.openOrders(account)).value];
    for (const symbol of firing(again, resting)) if (!fired.has(symbol)) fired.set(symbol, 'closing');
    return mine.flatMap((away) => {
      const now = brokenSince(away, again, resting, inDollars, fired);
      return now ? [{ away, now }] : [];
    });
  }

  private async readOne(venue: UserVenue, watched: WatchedAccount): Promise<number> {
    const { account, users, last, activityMs, tag } = watched;
    const reads = await this.readsOf(account.venueId);
    const readAt = this.deps.now();
    const nowMs = readAt.getTime();

    const [posRead, { loan, failed }] = await Promise.all([
      venue.positions(account),
      this.loanOf(venue, account).then(
        (loan) => ({ loan, failed: null }),
        (err: unknown) => ({ loan: null, failed: { err } }),
      ),
    ]);
    const openPositions = posRead.value.filter((p) => p.size > ZERO);
    // A loan that can't be read leaves the trades beside it watched. Without one the whole look failed.
    if (failed && (openPositions.length === 0 || refusedForNow(failed.err))) throw failed.err;
    const knownLoan = loanIn(last?.fingerprint ?? '');
    /** One is known to stand there, and this look didn't see it. */
    const isLoanLost = failed !== null && (knownLoan !== undefined || this.blind.has(tag));
    const loanPart = loan ? loanPrint(loan) : isLoanLost ? knownLoan : undefined;
    const fingerprint = [loanPart, positionsFingerprint(openPositions)].filter(Boolean).join('|');
    const isBlind = isLoanLost || (loan !== null && (loan.sells?.fall ?? null) === null);
    if (isBlind) this.blind.add(tag);
    else this.blind.delete(tag);

    const sales = failed ? 0 : await this.tellSales(venue, watched, loan);
    if (openPositions.length === 0 && loan === null) {
      // No open trades and no loan: rearm any previously fired marks for these users and skip openOrders/accountSummary/candles.
      this.near.delete(tag);
      await this.rearmAll(account, users, readAt);
      const nextRead: UrgentRead = {
        owner: account.owner,
        subAccount: account.subAccount,
        open: false,
        positionsReadAt: readAt,
        ordersReadAt: last?.ordersReadAt ?? null,
        fingerprint: '',
      };
      if (last?.open) await this.deps.moved?.(account, readAt);
      await this.deps.store.setRead(account.venueId, nextRead);
      reads.set(tag, nextRead);
      if ((this.movedMs.get(tag) ?? 0) <= nowMs) this.movedMs.delete(tag);
      return sales;
    }

    // Decide whether we need the heavier `openOrders` read (weight 20) on this tick:
    // YES if position set/size/side changed, if a fill/order happened since ordersReadAt, or after `ordersAgainMs`.
    const lastOrdersMs = last?.ordersReadAt?.getTime() ?? 0;
    const needsOrders =
      openPositions.length > 0 &&
      (last === null ||
        last.ordersReadAt === null ||
        fingerprint !== last.fingerprint ||
        (activityMs > 0 && activityMs >= lastOrdersMs) ||
        nowMs - lastOrdersMs >= this.ordersAgain);

    const listed = needsOrders ? await venue.openOrders(account) : null;
    // No trade tells of a stop that was taken back at the exchange itself, so an old list proves nothing about what stands now.
    const isOld = listed !== null && nowMs - listed.asOf.getTime() > ORDERS_OLD_MS;
    const ordersRead = isOld ? null : listed;
    const openOrders: readonly UserVenueOrder[] | null = ordersRead?.value ?? null;

    // Evaluate each open position; lazily fetch `accountSummary` ONLY if a trade that shares its money is in danger, and once for all of them.
    let summary: Promise<UserVenueAccountSummary | null> | null = null;
    const sharedBehind = async (pos: UserVenuePosition): Promise<Amount | null> => {
      if (pos.marginMode !== 'cross') return null;
      summary ??= (async () => {
        try {
          return venue.accountSummary ? (await venue.accountSummary(account)).value : null;
        } catch {
          return null;
        }
      })();
      const now = await summary;
      let left = moneyBehind(now, pos.symbol);
      // What an isolated trade has behind it lies in the same money, and only that trade can lose it. One in another coin took nothing from one balance.
      for (const one of openPositions) {
        if (left === null || one.marginMode !== 'isolated') continue;
        const same = now?.dexEquity ? listOf(one.symbol) === listOf(pos.symbol) : await countsInDollars(venue, one.symbol);
        if (same) left = sub(left, behind(one, null) ?? ZERO);
      }
      return left;
    };
    const inDollars = async (found: UrgentFinding | null): Promise<UrgentFinding | null> =>
      !found || found.cost === null || (await countsInDollars(venue, found.symbol))
        ? found
        : { ...found, cost: null, costIsMost: false, basis: 'unread' };

    const findings = new Map<string, { readonly forced: UrgentFinding | null; readonly unprotected: UrgentFinding | null }>();
    const nearness = new Map<string, number>();
    const safeForcedSymbols = new Set<string>();
    const coveredSymbols = new Set<string>();
    let hadTransientWorstDayMiss = false;

    for (const pos of openPositions) {
      const dist = liquidationDistanceRatio(pos);
      if (dist === null || compare(dist, NEAR_LIQUIDATION_REARM) >= 0) {
        safeForcedSymbols.add(pos.symbol);
      }

      if (dist !== null) nearness.set(pos.symbol, nearnessOf(dist));

      const forced = evaluateForcedClose(pos, null) === null ? null : await inDollars(evaluateForcedClose(pos, await sharedBehind(pos)));

      let unprotected: UrgentFinding | null = null;
      if (openOrders !== null) {
        const cover = evaluateStopCover(pos, openOrders);
        if (cover.kind === 'whole') {
          coveredSymbols.add(pos.symbol);
        } else if (forced === null) {
          // Only compute & emit unprotected when forced_close is not already speaking for this position.
          const [shared, wd] = await Promise.all([sharedBehind(pos), this.worstDayOf(venue, pos.symbol, nowMs)]);
          unprotected = await inDollars(evaluateUnprotected({ position: pos, cover, shared, worstDay: wd.move }));
          if (cover.kind === 'none' && wd.transientError && unprotected === null) {
            hadTransientWorstDayMiss = true;
          }
        }
      }

      findings.set(pos.symbol, { forced, unprotected });
    }

    const loanNear = loan && evaluateLoan(loan);
    const loanFall = loan?.sells?.fall ?? null;
    if (loanFall !== null && compare(loanFall, NEAR_LIQUIDATION_REARM) >= 0) safeForcedSymbols.add(LOAN);

    if (loanNear || (isLoanLost && this.near.has(tag)) || [...findings.values()].some((one) => one.forced !== null)) this.near.add(tag);
    else this.near.delete(tag);

    let published = sales;
    const openSymbolSet = new Set(openPositions.map((p) => p.symbol));
    if (loan || isLoanLost) openSymbolSet.add(LOAN);
    // As long as the loan can't be judged, that nobody can watch it stays told.
    if (isBlind) openSymbolSet.add(WHOLE_ACCOUNT);
    const isTest = isTestVenue(venue.venue);

    const broken = openOrders ? await this.brokenFor(venue, watched, openPositions, openOrders) : [];

    for (const userId of users) {
      const who: UrgentAccount = { userId, venueId: account.venueId, owner: account.owner, subAccount: account.subAccount };
      const existingMarks = await this.deps.store.marksForAccount(who);
      const markByKey = new Map<string, UrgentMarkRecord>(existingMarks.map((m) => [`${m.symbol}|${m.danger}`, m]));

      // Rearm marks for closed positions, safely recovered distance (>= 15%), or newly covered stops.
      for (const rec of existingMarks) {
        if (rec.mark.armed) continue;
        const closed = !openSymbolSet.has(rec.symbol);
        const clearedForced = rec.danger === 'forced_close' && safeForcedSymbols.has(rec.symbol);
        const clearedStop = rec.danger === 'unprotected' && coveredSymbols.has(rec.symbol);
        if (closed || clearedForced || clearedStop) {
          const nextMark: UrgentMark = { crossing: rec.mark.crossing + 1, armed: true, step: 1, readAt };
          await this.deps.store.setMark({ ...who, symbol: rec.symbol, danger: rec.danger }, nextMark);
          markByKey.set(`${rec.symbol}|${rec.danger}`, { ...rec, mark: nextMark });
        }
      }

      /** Once for each danger and step, until it is over. */
      const tellOnce = async (
        target: UrgentMarkTarget,
        step: number,
        publish: (key: string, worse: { readonly worse?: number }) => Promise<void>,
      ): Promise<void> => {
        const current = markByKey.get(`${target.symbol}|${target.danger}`)?.mark ?? { crossing: 0, armed: true, step: 1, readAt };
        const worse = !current.armed && step > current.step;
        if (!current.armed && !worse) return;
        // Publish BEFORE disarming mark: crash replays the exact same alertKey and svc-notify dedupes on it.
        await publish(`${urgentAlertKey(target, current.crossing)}${worse ? `:${step}` : ''}`, worse ? { worse: step } : {});
        published++;
        await this.deps.store.setMark(target, { crossing: current.crossing, armed: false, step, readAt });
      };

      const left = broken.find((one) => one.away.userId === userId);
      if (left && this.deps.away) {
        const { away, now } = left;
        const leftAt = away.leftAt.toISOString();
        // Told before it is over: a crash between the two tells it again under the same name.
        await this.deps.away.broken({
          ...now,
          noticeKey: `away:${userId}:${account.venueId}:${account.owner.toLowerCase()}:${account.subAccount ?? '-'}:${away.leftAt.getTime()}`,
          userId,
          leftAt,
          raisedAt: readAt.toISOString(),
        });
        published++;
        // The same trade without a stop isn't told a second time in other words.
        for (const symbol of now.what === 'larger' ? [] : now.symbols) {
          const was = markByKey.get(`${symbol}|unprotected`);
          if (was && !was.mark.armed) continue;
          const target: UrgentMarkTarget = { ...who, symbol, danger: 'unprotected' };
          const mark: UrgentMark = { crossing: was?.mark.crossing ?? 0, armed: false, step: 1, readAt };
          await this.deps.store.setMark(target, mark);
          markByKey.set(`${symbol}|unprotected`, { ...target, mark });
        }
        await this.deps.away.store.over(who, away.leftAt);
      }

      if (loanNear && loanFall !== null && this.deps.loanNear) {
        const { loanNear: tell } = this.deps;
        await tellOnce({ ...who, symbol: LOAN, danger: 'forced_close' }, nearnessOf(loanFall), (noticeKey, worse) =>
          tell({ noticeKey, userId, ...loanNear, ...worse, raisedAt: readAt.toISOString() }),
        );
      }

      // Publish active armed findings (forced_close takes precedence over unprotected on the same trade).
      for (const pos of openPositions) {
        const found = findings.get(pos.symbol);
        const winner = found?.forced ?? found?.unprotected ?? null;
        if (!winner) continue;

        const step = winner.bucket === 'forced_close' ? (nearness.get(pos.symbol) ?? 1) : 1;
        await tellOnce({ ...who, symbol: pos.symbol, danger: winner.bucket }, step, (alertKey, worse) =>
          this.deps.publish({
            alertKey,
            userId,
            owner: account.owner,
            subAccount: account.subAccount,
            symbol: winner.symbol,
            coin: winner.coin,
            danger: winner.danger,
            side: winner.side,
            cost: winner.cost,
            costIsMost: winner.costIsMost,
            basis: winner.basis,
            distancePct: winner.distancePct,
            coveredShare: winner.coveredShare,
            test: isTest,
            ...worse,
            raisedAt: readAt.toISOString(),
          }),
        );
      }
    }

    const nextRead: UrgentRead = {
      owner: account.owner,
      subAccount: account.subAccount,
      open: true,
      // A loan without a price or an old list of orders counts as not looked at, so that its person hears it after a while.
      positionsReadAt: (isBlind || isOld) && last?.open ? last.positionsReadAt : readAt,
      // Of when it was read, not asked for: what happened in between has it read again.
      ordersReadAt: ordersRead && !hadTransientWorstDayMiss ? earlier(ordersRead.asOf, readAt) : (last?.ordersReadAt ?? null),
      fingerprint: hadTransientWorstDayMiss ? '' : fingerprint,
    };
    // Without a fingerprint the last look doesn't say what was open.
    if (last && (!last.open || (last.fingerprint !== '' && last.fingerprint !== fingerprint))) await this.deps.moved?.(account, readAt);
    await this.deps.store.setRead(account.venueId, nextRead);
    reads.set(tag, nextRead);
    if ((this.movedMs.get(tag) ?? 0) <= nowMs) this.movedMs.delete(tag);
    return published;
  }

  private async rearmAll(account: UserVenueAccount, users: readonly string[], readAt: Date): Promise<void> {
    for (const userId of users) {
      const who: UrgentAccount = { userId, venueId: account.venueId, owner: account.owner, subAccount: account.subAccount };
      const existingMarks = await this.deps.store.marksForAccount(who);
      for (const rec of existingMarks) {
        if (rec.mark.armed) continue;
        await this.deps.store.setMark(
          { ...who, symbol: rec.symbol, danger: rec.danger },
          {
            crossing: rec.mark.crossing + 1,
            armed: true,
            step: 1,
            readAt,
          },
        );
      }
    }
  }
}
