import type { z } from 'zod';
import { compare, formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import { onlyThePersonLoosens } from '@intafaced/contracts/trpc';
import type { dailyLossViewSchema } from '@intafaced/contracts/trade-daily-loss-procedures';
import {
  isTestVenue,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type UserVenue,
  type UserVenueAccount,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { DayCounter, DayUnreadError, nextUtcDay, startOfUtcDay } from './daily-loss.js';
import type { DailyLossKey, DailyLossLimitStore, DailyLossRecord, DailyLossTerms } from './daily-loss-limit-store.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';

export const LOOSENING_WAIT_MS = 24 * 60 * 60 * 1000;
const DECIMAL_RE = /^[0-9]+(\.[0-9]+)?$/;

export type DailyLossErrorCode = 'trade.daily_loss_unavailable' | 'trade.daily_loss_request_invalid' | 'trade.daily_loss_field_invalid';

export class DailyLossError extends Error {
  constructor(
    message: string,
    readonly code: DailyLossErrorCode,
  ) {
    super(message);
    this.name = 'DailyLossError';
  }
}

export type DailyLossView = z.input<typeof dailyLossViewSchema>;

export interface DailyLossWarning {
  readonly code: 'trade.daily_loss_limit_reached' | 'trade.daily_loss_unreadable';
  readonly message: string;
  readonly asset: string;
  readonly limit: string;
  readonly loss: string | null;
  readonly since: string;
}

export function loosens(from: DailyLossTerms | null, to: DailyLossTerms | null): boolean {
  if (from === null) return false;
  if (to === null) return true;
  return compare(to.limit, from.limit) > 0 || (from.mode === 'blocking' && to.mode === 'advisory');
}

export interface RuleRecord<T> {
  readonly active: T | null;
  readonly pending: { readonly terms: T | null; readonly effectiveAt: Date } | null;
  readonly updatedAt: Date;
}

export function inForce<R extends RuleRecord<unknown>>(rec: R, now: Date): R {
  if (!rec.pending || rec.pending.effectiveAt.getTime() > now.getTime()) return rec;
  return { ...rec, active: rec.pending.terms, pending: null };
}

export function changedBy<T>(loosen: (from: T | null, to: T | null) => boolean) {
  return <R extends RuleRecord<T>>(rec: R, to: T | null, now: Date): R => {
    const current = inForce(rec, now);
    if (loosen(current.active, to)) {
      return { ...current, pending: { terms: to, effectiveAt: new Date(now.getTime() + LOOSENING_WAIT_MS) }, updatedAt: now };
    }
    return { ...current, active: to, pending: null, updatedAt: now };
  };
}

/** A key may make a rule stricter and never looser: not than what stands, and not than what the person already chose to come. */
export function keyNeverLoosens<T>(loosen: (from: T | null, to: T | null) => boolean) {
  return (principal: Principal, rec: RuleRecord<T> | null, change: { readonly to: T | null; readonly now: Date }): void => {
    const stands = rec && inForce(rec, change.now);
    const looser = (from: T | null | undefined) => from !== undefined && loosen(from, change.to);
    onlyThePersonLoosens(principal, looser(stands?.active) || looser(stands?.pending?.terms));
  };
}

export const changed = changedBy<DailyLossTerms>(loosens);

/** The same from the next day on: what holds today holds until then. A looser one waits as long as ever, so this is no way around that wait. */
export function changedTomorrow(rec: DailyLossRecord, to: DailyLossTerms, now: Date): DailyLossRecord {
  const current = inForce(rec, now);
  if (loosens(current.active, to)) return changed(rec, to, now);
  return { ...current, pending: { terms: to, effectiveAt: nextUtcDay(startOfUtcDay(now)) }, updatedAt: now };
}

const keyNeverLoosensLoss = keyNeverLoosens<DailyLossTerms>(loosens);

function limitField(raw: string): Amount {
  const v = (raw ?? '').trim();
  if (!DECIMAL_RE.test(v)) throw new DailyLossError('limit must be a number, like 250 or 100.5', 'trade.daily_loss_field_invalid');
  const amount = parseAmount(v);
  if (compare(amount, parseAmount('0')) <= 0) throw new DailyLossError('limit must be above zero', 'trade.daily_loss_field_invalid');
  return amount;
}

const termsOut = (t: DailyLossTerms | null) => (t === null ? null : { mode: t.mode, limit: formatAmount(t.limit) });

export interface DailyLossDeps {
  readonly door: UserVenueDoor;
  readonly store: DailyLossLimitStore;
  readonly now: () => Date;
  readonly days?: DayCounter | undefined;
}

/** The day a limit that stops new trades was reached is over for new trades, also when the loss gets smaller again. */
export const reachedOn = (rec: DailyLossRecord, since: Date): Date | null =>
  rec.active?.mode === 'blocking' && rec.reachedAt && rec.reachedAt >= since ? rec.reachedAt : null;

function ordersOf(intent: VenueIntent): readonly PlaceUserOrderIntent[] {
  if (intent.kind === 'place_order') return [intent];
  if (intent.kind === 'replace_order') return [intent.order];
  if (intent.kind === 'place_orders') return intent.orders;
  return [];
}

export class VenueDailyLossLimits {
  private readonly days: DayCounter;

  constructor(private readonly deps: DailyLossDeps) {
    this.days = deps.days ?? new DayCounter();
  }

  private async assetOf(venue: UserVenue): Promise<string> {
    const assets = new Set(
      (await venue.markets(null)).value
        .filter((m) => m.kind === 'perpetual')
        .map((m) => (m.marginAccount?.known ? m.marginAccount.value.collateralAsset : m.quoteAsset)),
    );
    if (assets.size !== 1) {
      throw new DailyLossError(
        `${venue.venue.displayName} does not settle its perpetuals in one asset, so a daily loss limit can't be counted there`,
        'trade.daily_loss_request_invalid',
      );
    }
    const [asset] = [...assets];
    if (asset === undefined) throw new Error('unreachable: one asset was counted');
    return asset;
  }

  private async read(owner: string) {
    let account: UserVenueAccount;
    try {
      account = await this.deps.door.account(owner);
    } catch (error) {
      if (error instanceof UserVenueDoorError && error.status < 500)
        throw new DailyLossError(error.message, 'trade.daily_loss_request_invalid');
      throw error;
    }
    const venue = await this.deps.door.venue();
    return { account, venue };
  }

  async get(principal: Principal, owner: string, opts: { terms?: boolean } = {}): Promise<DailyLossView> {
    const { account, venue } = await this.read(owner);
    const rec = await this.deps.store.get({ userId: principal.userId, venueId: venue.venue.id, owner: account.owner });
    if (!rec && opts.terms)
      return {
        venue: { id: venue.venue.id, name: venue.venue.displayName, test: isTestVenue(venue.venue) },
        owner: account.owner,
        asset: null,
        active: null,
        pending: null,
        today: null,
      };
    const asset = rec?.asset ?? (await this.assetOf(venue));
    return this.view({ userId: principal.userId, venue, account, asset, rec: rec ? inForce(rec, this.deps.now()) : null });
  }

  async set(principal: Principal, input: { owner: string; limit: string; mode?: 'advisory' | 'blocking' }): Promise<DailyLossView> {
    const to: DailyLossTerms = { mode: input.mode ?? 'advisory', limit: limitField(input.limit) };
    return this.change(principal, { owner: input.owner, to }, changed);
  }

  async setForTomorrow(
    principal: Principal,
    input: { owner: string; limit: string; mode?: 'advisory' | 'blocking' },
  ): Promise<DailyLossView> {
    const to: DailyLossTerms = { mode: input.mode ?? 'advisory', limit: limitField(input.limit) };
    return this.change(principal, { owner: input.owner, to }, changedTomorrow);
  }

  async off(principal: Principal, owner: string): Promise<DailyLossView> {
    return this.change(principal, { owner, to: null }, changed);
  }

  private async change<T extends DailyLossTerms | null>(
    principal: Principal,
    { owner, to }: { readonly owner: string; readonly to: T },
    by: (rec: DailyLossRecord, to: T, now: Date) => DailyLossRecord,
  ): Promise<DailyLossView> {
    const { account, venue } = await this.read(owner);
    const key = { userId: principal.userId, venueId: venue.venue.id, owner: account.owner };
    const had = await this.deps.store.get(key);
    const asset = had?.asset ?? (await this.assetOf(venue));
    const now = this.deps.now();
    const saved = await this.deps.store.update(key, (current) => {
      keyNeverLoosensLoss(principal, current, { to, now });
      return by(current ?? { ...key, asset, active: null, pending: null, createdAt: now, updatedAt: now }, to, now);
    });
    return this.view({ userId: principal.userId, venue, account, asset: saved.asset, rec: inForce(saved, now) });
  }

  private async view({
    userId,
    venue,
    account,
    asset,
    rec,
  }: {
    userId: string;
    venue: UserVenue;
    account: UserVenueAccount;
    asset: string;
    rec: DailyLossRecord | null;
  }): Promise<DailyLossView> {
    const now = this.deps.now();
    const since = startOfUtcDay(now);
    const day = await this.days.count(venue, account, { asset, since }).catch(() => null);
    const loss = day?.loss ?? null;
    const active = rec?.active ?? null;
    const over = active !== null && loss !== null && compare(loss, active.limit) >= 0;
    let reachedAt = rec && reachedOn(rec, since);
    if (over && active.mode === 'blocking')
      reachedAt ??= await this.deps.store.noteReached({ userId, venueId: venue.venue.id, owner: account.owner }, now, since);
    return {
      venue: { id: venue.venue.id, name: venue.venue.displayName, test: isTestVenue(venue.venue) },
      owner: account.owner,
      asset,
      active: termsOut(active),
      pending: rec?.pending ? { terms: termsOut(rec.pending.terms), effectiveAt: rec.pending.effectiveAt.toISOString() } : null,
      today: {
        loss: loss === null ? null : formatAmount(loss),
        since: (day?.from ?? since).toISOString(),
        asOf: day?.asOf.toISOString() ?? null,
        resetsAt: nextUtcDay(since).toISOString(),
        reached: over || reachedAt !== null,
        reachedAt: reachedAt?.toISOString() ?? null,
      },
    };
  }
}

export class DailyLossGuard {
  private readonly days: DayCounter;
  private readonly whose: string;
  private readonly have: string;

  constructor(
    private readonly deps: { readonly store: DailyLossLimitStore; readonly now: () => Date; readonly days?: DayCounter | undefined },
  ) {
    this.days = deps.days ?? new DayCounter();
    [this.whose, this.have] = deps.days ? ['your accounts together', 'have'] : ['this account', 'has'];
  }

  read(key: DailyLossKey): Promise<DailyLossRecord | null> {
    return this.deps.store.get(key);
  }

  async admit({
    principal,
    venue,
    account,
    intent,
    kindOf,
    prefetched,
  }: {
    readonly principal: Principal;
    readonly venue: UserVenue;
    readonly account: UserVenueAccount;
    readonly intent: VenueIntent;
    readonly kindOf: (symbol: string) => Promise<'spot' | 'perpetual'>;
    readonly prefetched?: DailyLossRecord | null;
  }): Promise<readonly DailyLossWarning[]> {
    const orders = ordersOf(intent).filter((o) => !o.reduceOnly);
    let opens = false;
    for (const o of orders) if (o.side === 'buy' || (await kindOf(o.symbol)) !== 'spot') opens = true;
    if (!opens) return [];
    const key = { userId: principal.userId, venueId: venue.venue.id, owner: account.owner };
    const had = prefetched !== undefined ? prefetched : await this.deps.store.get(key);
    const now = this.deps.now();
    const rec = had && inForce(had, now);
    const active = rec?.active ?? null;
    if (!rec || active === null) return [];
    const since = startOfUtcDay(now);
    const limit = formatAmount(active.limit);
    const waits = `so no new opening order is placed until the day resets at ${nextUtcDay(since).toISOString()} (00:00 UTC); nothing was sent, and reduce-only orders that close a position still go through`;
    const reached = reachedOn(rec, since);
    if (reached)
      throw new UserVenueDoorError(
        `today's loss on ${this.whose} (UTC) was seen at ${reached.toISOString()} reaching your daily loss limit of ${limit} ${rec.asset}, ${waits}`,
        'trade.daily_loss_limit_reached',
        422,
      );
    let loss: Amount | null = null;
    let why = `today's loss on ${this.whose} could not be read from ${venue.venue.displayName} just now`;
    let status = 503;
    try {
      ({ loss } = await this.days.count(venue, account, { asset: rec.asset, since }));
    } catch (error) {
      if (error instanceof DayUnreadError && error.why === 'uncountable') {
        why = `today's loss on ${this.whose} can't be counted in ${rec.asset}: ${error.message}`;
        status = 422;
      }
    }
    if (loss === null) {
      const message = `${why}, so your daily loss limit of ${limit} ${rec.asset} can't be checked`;
      if (active.mode === 'blocking') {
        throw new UserVenueDoorError(
          `${message}; this opening order is refused. Closing (reduce-only) orders still go through`,
          'trade.daily_loss_unreadable',
          status,
        );
      }
      return [{ code: 'trade.daily_loss_unreadable', message, asset: rec.asset, limit, loss: null, since: since.toISOString() }];
    }
    if (compare(loss, active.limit) < 0) return [];
    const lost = formatAmount(loss);
    if (active.mode === 'blocking') {
      await this.deps.store.noteReached(key, now, since);
      throw new UserVenueDoorError(
        `${this.whose} ${this.have} lost ${lost} ${rec.asset} today (UTC), reaching your daily loss limit of ${limit} ${rec.asset}, ${waits}`,
        'trade.daily_loss_limit_reached',
        422,
      );
    }
    await this.deps.store.noteWarned(
      key,
      orders.map((o) => ({
        venueClientOrderId: venueClientOrderId(venue.venue.id, o.clientOrderKey),
        asset: rec.asset,
        limit: active.limit,
        loss,
        warnedAt: now,
      })),
    );
    return [
      {
        code: 'trade.daily_loss_limit_reached',
        message: `${this.whose} ${this.have} lost ${lost} ${rec.asset} today (UTC), reaching your daily loss limit of ${limit} ${rec.asset}`,
        asset: rec.asset,
        limit,
        loss: lost,
        since: since.toISOString(),
      },
    ];
  }
}
