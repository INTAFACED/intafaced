import { compare, div, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { WorkItem } from '@intafaced/contracts/home-work-items';
import { isTestVenue, type AsOf, type UserVenue, type UserVenueAccount, type UserVenueAccountSummary } from '@intafaced/venue-contracts';
import type { AccountPace } from './account-pace.js';
import { marginUseOf } from './desk-snapshot.js';
import type { MarginUseAccount, MarginUseStore } from './margin-use-store.js';
import type { OwnerSignedAccount } from './prepared-action-store.js';

/**
 * THE MARGIN-USE WARNING, ON BY DEFAULT: for every venue account a person's own wallet signed for through our
 * door (`ownerSignedAccountsAll`), cross and isolated alike, with nothing for the person to turn on, the venue's margin use
 * (its used margin over the account's equity, in percent: the reading the Telegram desk warns on) is judged against the
 * owner's levels (TRADE_MARGIN_USE_WARN_LEVELS). Each crossing of a level sends one warning to the person's in-app inbox
 * (`venueMarginUseWarned`, filed by svc-notify), and Home's work list carries a `margin_use` item while the account was
 * last read at or past the lowest level. Blank levels: nothing is judged and Home's read refuses
 * `trade.margin_use_levels_unset`. A venue that reports no account value (or none above zero) is not judged: an unknown
 * margin use neither fires nor re-arms a level.
 *
 * Nothing moves: no venue action is prepared or signed, and the ledger posts nothing.
 *
 * Crash points: a crossing is published under its business key
 * `margin-use:<user>:<venue>:<owner>:<sub-account or ->:<level>:<crossing>` before its mark is disarmed; a watch that stops
 * between the two publishes the same key again on its next reading, and the consumer files it once. A level re-arms when
 * the margin use is read below it again, and its next crossing has the next number.
 */

export const MARGIN_USE_LEVELS_UNSET = 'trade.margin_use_levels_unset' as const;

export class MarginUseLevelsUnsetError extends Error {
  readonly code = MARGIN_USE_LEVELS_UNSET;
  constructor() {
    super('The margin-use warning levels are not set (TRADE_MARGIN_USE_WARN_LEVELS): no margin-use warning is judged');
    this.name = 'MarginUseLevelsUnsetError';
  }
}

const LEVEL_RE = /^[0-9]+(\.[0-9]+)?$/;
const HUNDRED = parseAmount('100');

/** The owner's levels in percent, lowest first: `80,90`. Blank throws `MarginUseLevelsUnsetError`; a malformed one throws. */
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

/** One crossing as it is published (`venueMarginUseWarned`). */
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

/** The business key of one crossing: the person, the account, the level and its crossing number, never a random id. */
const marginUseKey = (a: MarginUseAccount, level: Amount, crossing: number) =>
  `margin-use:${a.userId}:${a.venueId}:${a.owner.toLowerCase()}:${a.subAccount ?? '-'}:${formatAmount(level)}:${crossing}`;

/** How long the full list of linked accounts is kept before it is read again. */
const LIST_EVERY_MS = 30_000;

type WatchedAccount = OwnerSignedAccount & { readonly userId: string };

export interface MarginUseWatchDeps {
  /** The connected venue; null when the door is off (Home's read still answers from the marks). */
  readonly venue: (() => Promise<UserVenue>) | null;
  /** Every person's accounts on this venue their own wallet signed for. */
  readonly accounts: (venueId: string) => Promise<readonly WatchedAccount[]>;
  readonly store: MarginUseStore;
  readonly keepForMarginHistory: (account: UserVenueAccount, read: AsOf<UserVenueAccountSummary>) => Promise<void>;
  /** Publish one crossing; throws when the bus did not take it (its mark stays armed, and it is sent again). */
  readonly publish: (warning: MarginUseWarning) => Promise<void>;
  /** The owner's levels, lowest first; null when blank. */
  readonly levels: readonly Amount[] | null;
  readonly now: () => Date;
  /** How many accounts a tick may read, a minute's worth at a time. Omitted: every account on every tick. */
  readonly pace?: AccountPace;
}

const tagOf = (a: { venueId: string; owner: string; subAccount: string | null }) =>
  `${a.venueId}:${a.owner.toLowerCase()}:${a.subAccount ?? '-'}`;

export class MarginUseWatch {
  private listed: { venueId: string; at: number; accounts: readonly WatchedAccount[] } | null = null;

  constructor(private readonly deps: MarginUseWatchDeps) {}

  private async everyone(venueId: string): Promise<readonly WatchedAccount[]> {
    const at = this.deps.now().getTime();
    const kept = this.listed;
    if (kept && kept.venueId === venueId && at - kept.at >= 0 && at - kept.at < LIST_EVERY_MS) return kept.accounts;
    const accounts = await this.deps.accounts(venueId);
    this.listed = { venueId, at, accounts };
    return accounts;
  }

  /** One reading of every linked account (or, with a pace, of those due); an account whose reading fails is read again later. */
  async tick(): Promise<{ accounts: number; read: number; published: number; failed: number }> {
    const levels = this.deps.levels;
    if (levels === null || levels.length === 0 || this.deps.venue === null) return { accounts: 0, read: 0, published: 0, failed: 0 };
    const venue = await this.deps.venue();
    const summaryOf = venue.accountSummary?.bind(venue);
    if (!summaryOf) return { accounts: 0, read: 0, published: 0, failed: 0 };
    const venueId = venue.venue.id;
    const byAccount = new Map<string, { account: UserVenueAccount; users: string[] }>();
    for (const a of await this.everyone(venueId)) {
      const account: UserVenueAccount = { venueId, owner: a.owner.toLowerCase(), subAccount: a.subAccount };
      const entry = byAccount.get(tagOf(account)) ?? { account, users: [] };
      if (!entry.users.includes(a.userId)) entry.users.push(a.userId);
      byAccount.set(tagOf(account), entry);
    }
    const all = [...byAccount.values()];
    const due = this.deps.pace ? this.deps.pace.take(all, (e) => tagOf(e.account)).due : all;
    let published = 0;
    let failed = 0;
    for (const { account, users } of due) {
      try {
        published += await this.readOne({ venue, summaryOf, account, users, levels });
      } catch (err) {
        failed++;
        process.stderr.write(
          `${JSON.stringify({ level: 'warn', msg: 'trade.margin_use_watch.read_failed', account: tagOf(account), message: String(err) })}\n`,
        );
      }
    }
    return { accounts: all.length, read: due.length, published, failed };
  }

  private async readOne(input: {
    venue: UserVenue;
    summaryOf: NonNullable<UserVenue['accountSummary']>;
    account: UserVenueAccount;
    users: readonly string[];
    levels: readonly Amount[];
  }) {
    const { venue, summaryOf, account, users, levels } = input;
    const read = await summaryOf(account);
    await this.deps.keepForMarginHistory(account, read);
    const summary = read.value;
    const use = marginUseOf(summary.usedMargin, summary.equity);
    if (use === null) return 0;
    const marginUse = parseAmount(use);
    const at = this.deps.now();
    let published = 0;
    for (const userId of users) {
      const who: MarginUseAccount = { userId, venueId: account.venueId, owner: account.owner, subAccount: account.subAccount };
      for (const level of levels) {
        const mark = (await this.deps.store.mark(who, level)) ?? { crossing: 0, armed: true, marginUse, readAt: at };
        const past = compare(marginUse, level) >= 0;
        if (!past) {
          if (!mark.armed) await this.deps.store.setMark(who, level, { crossing: mark.crossing + 1, armed: true, marginUse, readAt: at });
          continue;
        }
        if (mark.armed) {
          await this.deps.publish({
            alertKey: marginUseKey(who, level, mark.crossing),
            userId,
            owner: account.owner,
            subAccount: account.subAccount,
            level: formatAmount(level),
            marginUse: use,
            marginUsed: formatAmount(summary.usedMargin),
            accountValue: formatAmount(summary.equity),
            asset: summary.asset,
            test: isTestVenue(venue.venue),
            raisedAt: at.toISOString(),
          });
          published++;
        }
        await this.deps.store.setMark(who, level, { crossing: mark.crossing, armed: false, marginUse, readAt: at });
      }
    }
    return published;
  }

  /**
   * Home's `margin_use` items for the person: one per linked account last read at or past a level, with the venue's
   * margin use as its ratio (1 is 100%). Blank levels refuse `trade.margin_use_levels_unset`.
   */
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
    return [...items.values()];
  }
}
