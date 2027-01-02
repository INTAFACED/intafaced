import { logLine } from '@intafaced/feature-kit';
import { compare, div, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { WorkItem } from '@intafaced/contracts/home-work-items';
import {
  isTestVenue,
  VenueRefusalError,
  type AsOf,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueAccountSummary,
} from '@intafaced/venue-contracts';
import { marginUseOf } from './desk-snapshot.js';
import type { MarginRead, MarginUseAccount, MarginUseMark, MarginUseStore } from './margin-use-store.js';
import type { OwnerSignedAccount } from './prepared-action-store.js';
import { inWatchLane } from './venue-lane.js';

export const MARGIN_USE_LEVELS_UNSET = 'trade.margin_use_levels_unset' as const;

export class MarginUseLevelsUnsetError extends Error {
  readonly code = MARGIN_USE_LEVELS_UNSET;
  constructor() {
    super('The margin-use warning levels are not set (TRADE_MARGIN_USE_WARN_LEVELS): no margin-use warning is judged');
    this.name = 'MarginUseLevelsUnsetError';
  }
}

export const MARGIN_USE_UNREAD = 'trade.margin_use_unread' as const;

/** An account may hold a position and nobody could read its margin for `LATE_MS`: no warning can be judged for it, and it is said so. */
export class MarginUseUnreadError extends Error {
  readonly code = MARGIN_USE_UNREAD;
  constructor(readonly since: Date) {
    super(`The margin use of an account could not be read since ${since.toISOString()}, so no margin-use warning is judged for it`);
    this.name = 'MarginUseUnreadError';
  }
}

const LEVEL_RE = /^[0-9]+(\.[0-9]+)?$/;
const HUNDRED = parseAmount('100');

export function marginUseLevels(raw: string): Amount[] {
  if (raw.trim() === '') throw new MarginUseLevelsUnsetError();
  const levels = raw.split(',').map((part) => {
    const v = part.trim();
    if (!LEVEL_RE.test(v)) throw new Error(`TRADE_MARGIN_USE_WARN_LEVELS: "${v}" is not a margin-use level in percent, like 80`);
    const level = parseAmount(v);
    if (compare(level, ZERO) <= 0 || compare(level, HUNDRED) > 0)
      throw new Error(`TRADE_MARGIN_USE_WARN_LEVELS: the margin-use level ${v} must be above 0 and at most 100`);
    return level;
  });
  return [...new Map(levels.map((l) => [formatAmount(l), l])).values()].sort(compare);
}

export interface MarginUseWarning {
  readonly alertKey: string;
  readonly userId: string;
  readonly owner: string;
  readonly subAccount: string | null;
  readonly level: string;
  readonly marginUse: string;
  readonly marginUsed: string;
  readonly accountValue: string;
  readonly asset: string;
  readonly test: boolean;
  readonly raisedAt: string;
}

const marginUseKey = (a: MarginUseAccount, level: Amount, crossing: number) =>
  `margin-use:${a.userId}:${a.venueId}:${a.owner.toLowerCase()}:${a.subAccount ?? '-'}:${formatAmount(level)}:${crossing}`;

const LIST_EVERY_MS = 30_000;
const LATE_MS = 5 * 60_000;
const SAID_EVERY_MS = 60_000;
/** An order can rest before it opens a position, so an account that ordered lately is looked at more often than the rest. */
const ORDERED_LATELY_MS = 24 * 60 * 60_000;
const ORDERED_LATELY_AGAIN_MS = 5 * 60_000;
const REST_AGAIN_MS = 60 * 60_000;
/** So many accounts failed one after another: it is the venue and not the account. */
const DOWN_AFTER = 3;
const MARK_CACHE_MAX = 20_000;
const READ_CONCURRENCY = 4;

const markCacheKey = (a: MarginUseAccount, level: Amount) =>
  `${a.userId}|${a.venueId}|${a.owner.toLowerCase()}|${a.subAccount ?? '-'}|${formatAmount(level)}`;

type SignedAccount = OwnerSignedAccount & { readonly userId: string };

export interface MarginUseWatchDeps {
  readonly venue: (() => Promise<UserVenue>) | null;
  readonly accounts: (venueId: string) => Promise<readonly SignedAccount[]>;
  readonly orderedSince: (venueId: string, since: Date) => Promise<readonly (OwnerSignedAccount & { readonly at: Date })[]>;
  readonly store: MarginUseStore;
  readonly keepForMarginHistory: (account: UserVenueAccount, read: AsOf<UserVenueAccountSummary>) => Promise<void>;
  readonly publish: (warning: MarginUseWarning) => Promise<void>;
  readonly levels: readonly Amount[] | null;
  readonly now: () => Date;
  /** How many accounts without a known position are looked at in a minute. Left out: every one that is due. */
  readonly restPerMinute?: number;
}

const tagOf = (a: { venueId: string; owner: string; subAccount: string | null }) =>
  `${a.venueId}:${a.owner.toLowerCase()}:${a.subAccount ?? '-'}`;

interface Watched {
  readonly tag: string;
  readonly account: UserVenueAccount;
  readonly users: string[];
  readonly unreadSinceMs: number | null;
  readonly lastReadMs: number;
  readonly orderedMs: number;
}

interface Pass {
  read: number;
  published: number;
  failed: number;
}

/** The venue named when to ask again, so the next account would be refused too. */
const refusedForNow = (err: unknown): boolean => err instanceof VenueRefusalError && err.refusal.retryAfterSeconds !== undefined;

export class MarginUseWatch {
  private listed: { venueId: string; at: number; accounts: readonly SignedAccount[]; ordered: ReadonlyMap<string, number> } | null = null;
  private lastReads: { venueId: string; byTag: Map<string, MarginRead> } | null = null;
  private readonly markCache = new Map<string, MarginUseMark | null>();
  private readonly filledMs = new Map<string, number>();
  private readonly failedMs = new Map<string, number>();
  private rest: { credit: number; atMs: number } | null = null;
  private said: { atMs: number; read: number; failed: number } = { atMs: 0, read: 0, failed: 0 };

  constructor(private readonly deps: MarginUseWatchDeps) {}

  private cachedMark(key: string): { readonly hit: true; readonly value: MarginUseMark | null } | { readonly hit: false } {
    if (!this.markCache.has(key)) return { hit: false };
    const value = this.markCache.get(key) ?? null;
    this.markCache.delete(key);
    this.markCache.set(key, value);
    return { hit: true, value };
  }

  private rememberMark(key: string, value: MarginUseMark | null): void {
    this.markCache.delete(key);
    this.markCache.set(key, value);
    if (this.markCache.size > MARK_CACHE_MAX) {
      const oldest = this.markCache.keys().next().value;
      if (oldest !== undefined) this.markCache.delete(oldest);
    }
  }

  /** A fill was seen on this account: it may hold a position from now on, whoever sent the order and whenever. */
  filled(account: UserVenueAccount): void {
    this.filledMs.set(tagOf(account), this.deps.now().getTime());
  }

  private async list(venueId: string) {
    const at = this.deps.now().getTime();
    const kept = this.listed;
    if (kept && kept.venueId === venueId && at - kept.at >= 0 && at - kept.at < LIST_EVERY_MS) return kept;
    const [accounts, orders] = await Promise.all([
      this.deps.accounts(venueId),
      this.deps.orderedSince(venueId, new Date(at - ORDERED_LATELY_MS)),
    ]);
    this.listed = { venueId, at, accounts, ordered: new Map(orders.map((o) => [tagOf({ venueId, ...o }), o.at.getTime()])) };
    return this.listed;
  }

  private async readsOf(venueId: string): Promise<Map<string, MarginRead>> {
    if (this.lastReads?.venueId !== venueId) {
      const rows = await this.deps.store.reads(venueId);
      this.lastReads = { venueId, byTag: new Map(rows.map((r) => [tagOf({ venueId, ...r }), r])) };
    }
    return this.lastReads.byTag;
  }

  private orderedAt(tag: string): number {
    return Math.max(this.listed?.ordered.get(tag) ?? 0, this.filledMs.get(tag) ?? 0);
  }

  /** Since when a position may stand on this account that nobody has read. Null: the last read found none, and nothing was ordered since. */
  private unreadSince(account: Pick<UserVenueAccount, 'venueId' | 'owner' | 'subAccount'>): number | null {
    const tag = tagOf(account);
    const last = this.lastReads?.byTag.get(tag);
    const lastReadMs = last?.readAt.getTime() ?? 0;
    if (last?.open) return lastReadMs;
    const orderedMs = this.orderedAt(tag);
    return orderedMs > 0 && orderedMs >= lastReadMs ? orderedMs : null;
  }

  private async watched(venueId: string): Promise<Watched[]> {
    const { accounts } = await this.list(venueId);
    const reads = await this.readsOf(venueId);
    const byTag = new Map<string, Watched>();
    for (const a of accounts) {
      const account: UserVenueAccount = { venueId, owner: a.owner.toLowerCase(), subAccount: a.subAccount };
      const tag = tagOf(account);
      const known = byTag.get(tag);
      if (known) {
        if (!known.users.includes(a.userId)) known.users.push(a.userId);
        continue;
      }
      const lastReadMs = reads.get(tag)?.readAt.getTime() ?? 0;
      byTag.set(tag, {
        tag,
        account,
        users: [a.userId],
        unreadSinceMs: this.unreadSince(account),
        lastReadMs,
        orderedMs: this.orderedAt(tag),
      });
    }
    return [...byTag.values()];
  }

  /** The one waiting longest first. An account that failed on its own goes behind the others, so it can't hold them up. */
  private inTurn(accounts: readonly Watched[]): Watched[] {
    const turn = (w: Watched) => Math.max(w.lastReadMs, this.failedMs.get(w.tag) ?? 0);
    return [...accounts].sort((a, b) => turn(a) - turn(b) || b.orderedMs - a.orderedMs || (a.tag < b.tag ? -1 : 1));
  }

  private restNow(nowMs: number): number {
    const { restPerMinute } = this.deps;
    if (restPerMinute === undefined) return Number.POSITIVE_INFINITY;
    const earned = this.rest === null ? restPerMinute : this.rest.credit + ((nowMs - this.rest.atMs) * restPerMinute) / 60_000;
    this.rest = { credit: Math.min(restPerMinute, earned), atMs: nowMs };
    return Math.floor(this.rest.credit);
  }

  async tick(): Promise<{ accounts: number; read: number; published: number; failed: number }> {
    const levels = this.deps.levels;
    if (levels === null || levels.length === 0 || this.deps.venue === null) return { accounts: 0, read: 0, published: 0, failed: 0 };
    const nowMs = this.deps.now().getTime();
    if (this.listed && this.listed.accounts.length === 0 && nowMs - this.listed.at >= 0 && nowMs - this.listed.at < LIST_EVERY_MS) {
      return { accounts: 0, read: 0, published: 0, failed: 0 };
    }
    const venue = await this.deps.venue();
    const summaryOf = venue.accountSummary?.bind(venue);
    if (!summaryOf) return { accounts: 0, read: 0, published: 0, failed: 0 };
    const all = await this.watched(venue.venue.id);
    if (all.length === 0) return { accounts: 0, read: 0, published: 0, failed: 0 };
    const mayHold = this.inTurn(all.filter((w) => w.unreadSinceMs !== null));
    const again = (w: Watched) => (nowMs - w.orderedMs < ORDERED_LATELY_MS ? ORDERED_LATELY_AGAIN_MS : REST_AGAIN_MS);
    const rest = this.inTurn(all.filter((w) => w.unreadSinceMs === null && nowMs - w.lastReadMs >= again(w))).slice(0, this.restNow(nowMs));
    const pass: Pass = { read: 0, published: 0, failed: 0 };
    await inWatchLane(() => this.readThrough(mayHold, { venue, summaryOf, levels }, pass));
    const before = pass.read;
    await this.readThrough(rest, { venue, summaryOf, levels }, pass);
    if (this.rest) this.rest.credit -= pass.read - before;
    this.say(mayHold, pass);
    return { accounts: all.length, ...pass };
  }

  private async readThrough(
    accounts: readonly Watched[],
    at: { venue: UserVenue; summaryOf: NonNullable<UserVenue['accountSummary']>; levels: readonly Amount[] },
    pass: Pass,
  ): Promise<void> {
    if (accounts.length === 0) return;
    let failedInARow = 0;
    const runOne = async ({ tag, account, users }: Watched): Promise<'ok' | 'refused' | 'failed'> => {
      pass.read++;
      try {
        pass.published += await this.readOne({ ...at, account, users });
        this.failedMs.delete(tag);
        return 'ok';
      } catch (err) {
        pass.failed++;
        process.stderr.write(logLine({ level: 'warn', msg: 'trade.margin_use_watch.read_failed', account: tag, message: String(err) }));
        // It keeps its turn: the next pass, seconds from now, begins with it.
        if (refusedForNow(err)) return 'refused';
        this.failedMs.set(tag, this.deps.now().getTime());
        return 'failed';
      }
    };

    // Probe the first account (and step sequentially while recovering from failures) so a rate-limited or down venue stops at once.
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

  /** One line a minute: how long the accounts that may hold a position have waited, as a warning once that is too long to judge one. */
  private say(mayHold: readonly Watched[], pass: Pass): void {
    this.said.read += pass.read;
    this.said.failed += pass.failed;
    const nowMs = this.deps.now().getTime();
    if (mayHold.length === 0 || nowMs - this.said.atMs < SAID_EVERY_MS) return;
    const waited = mayHold.map((w) => nowMs - (this.unreadSince(w.account) ?? nowMs));
    const late = waited.filter((ms) => ms >= LATE_MS).length;
    const line = {
      mayHold: mayHold.length,
      read: this.said.read,
      failed: this.said.failed,
      longestSeconds: Math.round(Math.max(...waited) / 1000),
    };
    process.stderr.write(logLine({ level: late > 0 ? 'warn' : 'info', msg: 'trade.margin_use_watch.minute', ...line, late }));
    this.said = { atMs: nowMs, read: 0, failed: 0 };
  }

  private async readOne(input: {
    venue: UserVenue;
    summaryOf: NonNullable<UserVenue['accountSummary']>;
    account: UserVenueAccount;
    users: readonly string[];
    levels: readonly Amount[];
  }): Promise<number> {
    const { venue, summaryOf, account, users, levels } = input;
    const tag = tagOf(account);
    const reads = await this.readsOf(account.venueId);
    const readAt = this.deps.now();
    const keep = async (open: boolean) => {
      const read: MarginRead = { owner: account.owner, subAccount: account.subAccount, open, readAt };
      await this.deps.store.setRead(account.venueId, read);
      reads.set(tag, read);
      if ((this.filledMs.get(tag) ?? 0) < readAt.getTime()) this.filledMs.delete(tag);
    };
    // The whole summary weighs far more at the venue than the positions alone, so an account pays for it once it holds one.
    const holds = async () => (await venue.positions(account)).value.length > 0;
    if (!reads.get(tag)?.open && !(await holds())) {
      await this.judge({ venue, account, users, levels, summary: null });
      await keep(false);
      return 0;
    }
    const read = await summaryOf(account);
    const [, published] = await Promise.all([
      this.deps.keepForMarginHistory(account, read),
      this.judge({ venue, account, users, levels, summary: read.value }),
    ]);
    await keep(compare(read.value.usedMargin, ZERO) > 0 || (await holds()));
    return published;
  }

  /** `summary` null: no position is open, so no margin is in use. */
  private async judge(input: {
    venue: UserVenue;
    account: UserVenueAccount;
    users: readonly string[];
    levels: readonly Amount[];
    summary: UserVenueAccountSummary | null;
  }): Promise<number> {
    const { venue, account, users, levels, summary } = input;
    // When whole account equity is not known (e.g. portfolio margin), summary.equity is only the main perp slice.
    const use = summary === null ? '0' : summary.whole?.known === false ? null : marginUseOf(summary.usedMargin, summary.equity);
    if (use === null) return 0;
    const marginUse = parseAmount(use);
    const at = this.deps.now();

    const toLoad: { who: MarginUseAccount; level: Amount; key: string }[] = [];
    const marksByKey = new Map<string, MarginUseMark | null>();
    for (const userId of users) {
      const who: MarginUseAccount = { userId, venueId: account.venueId, owner: account.owner, subAccount: account.subAccount };
      for (const level of levels) {
        const key = markCacheKey(who, level);
        const cached = this.cachedMark(key);
        if (cached.hit) marksByKey.set(key, cached.value);
        else toLoad.push({ who, level, key });
      }
    }
    if (toLoad.length > 0) {
      const loaded = await Promise.all(toLoad.map(async ({ who, level, key }) => ({ key, mark: await this.deps.store.mark(who, level) })));
      for (const { key, mark } of loaded) {
        this.rememberMark(key, mark);
        marksByKey.set(key, mark);
      }
    }

    let published = 0;
    for (const userId of users) {
      const who: MarginUseAccount = { userId, venueId: account.venueId, owner: account.owner, subAccount: account.subAccount };
      const past: { level: Amount; key: string; mark: MarginUseMark; stored: MarginUseMark | null }[] = [];
      const toRearm: { level: Amount; key: string; next: MarginUseMark }[] = [];
      for (const level of levels) {
        const key = markCacheKey(who, level);
        const stored = marksByKey.get(key) ?? null;
        const mark = stored ?? { crossing: 0, armed: true, marginUse, readAt: at };
        if (summary === null || compare(marginUse, level) < 0) {
          if (!mark.armed) {
            toRearm.push({ level, key, next: { crossing: mark.crossing + 1, armed: true, marginUse, readAt: at } });
          }
          continue;
        }
        past.push({ level, key, mark, stored });
      }
      if (toRearm.length > 0) {
        await Promise.all(
          toRearm.map(async ({ level, key, next }) => {
            await this.deps.store.setMark(who, level, next);
            this.rememberMark(key, next);
          }),
        );
      }
      // One reading is one warning: what jumped past two levels at once is told by the higher one. The marks follow it, so a warning that failed comes again.
      const told = past.findLast((p) => p.mark.armed);
      if (summary !== null && told) {
        await this.deps.publish({
          alertKey: marginUseKey(who, told.level, told.mark.crossing),
          userId,
          owner: account.owner,
          subAccount: account.subAccount,
          level: formatAmount(told.level),
          marginUse: use,
          marginUsed: formatAmount(summary.usedMargin),
          accountValue: formatAmount(summary.equity),
          asset: summary.asset,
          test: isTestVenue(venue.venue),
          raisedAt: at.toISOString(),
        });
        published++;
      }
      const toWrite = past.filter(({ stored }) => stored === null || stored.armed || stored.marginUse !== marginUse);
      if (toWrite.length > 0) {
        await Promise.all(
          toWrite.map(async ({ level, key, mark }) => {
            const next: MarginUseMark = { crossing: mark.crossing, armed: false, marginUse, readAt: at };
            await this.deps.store.setMark(who, level, next);
            this.rememberMark(key, next);
          }),
        );
      }
    }
    return published;
  }

  /** The person's account whose margin nobody could read for too long, though it may hold a position; null when each was read in time. */
  private lateSince(userId: string): Date | null {
    const nowMs = this.deps.now().getTime();
    const { venueId, accounts } = this.listed ?? { venueId: '', accounts: [] };
    const waiting = accounts.flatMap((a) => {
      const sinceMs = a.userId === userId ? this.unreadSince({ venueId, ...a }) : null;
      return sinceMs !== null && nowMs - sinceMs >= LATE_MS ? [sinceMs] : [];
    });
    return waiting.length === 0 ? null : new Date(Math.min(...waiting));
  }

  async workItems(userId: string): Promise<WorkItem[]> {
    const levels = this.deps.levels;
    if (levels === null || levels.length === 0) throw new MarginUseLevelsUnsetError();
    const known = new Set(levels.map(formatAmount));
    const items = new Map<string, WorkItem>();
    for (const p of await this.deps.store.past(userId)) {
      if (!known.has(formatAmount(p.level))) continue;
      const id = `margin_use:${tagOf(p)}`;
      items.set(id, {
        id,
        kind: 'margin_use',
        source: 'trade',
        severity: 'warning',
        titleKey: 'trade.margin_use.high',
        link: '/trade/positions',
        ratio: formatAmount(div(p.marginUse, HUNDRED, 'floor')),
      });
    }
    const late = items.size === 0 ? this.lateSince(userId) : null;
    if (late) throw new MarginUseUnreadError(late);
    return [...items.values()];
  }
}
