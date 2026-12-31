import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { getAddress } from 'viem';
import type { EventBus } from '@intafaced/events';
import {
  add,
  compare,
  DECIMALS,
  div,
  formatAmount,
  max,
  min,
  mul,
  parseAmount,
  sub,
  ZERO,
  type Amount,
} from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import type { profitLockViewSchema } from '@intafaced/contracts/trade-profit-lock-procedures';
import {
  isTestVenue,
  PRACTICE_VENUE_ID,
  VenueRefusalError,
  type MaybeKnown,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
} from '@intafaced/venue-contracts';
import { settledNet } from './profit-lock-net.js';
import type { ProfitLock, ProfitLockOffer, ProfitLockStore } from './profit-lock-store.js';
import type { PreparedActionStore } from './prepared-action-store.js';
import type { UserVenueDoor } from './user-venue-door.js';
import { isNotOfferedError, isRateLimitError } from './venue-capabilities.js';

const DECIMAL_RE = /^[0-9]+(\.[0-9]+)?$/;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const HUNDRED = parseAmount('100');
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const PROFIT_LOCK_ASSET = 'USDC';

export type ProfitLockErrorCode =
  | 'trade.profit_lock_unavailable'
  | 'trade.profit_lock_request_invalid'
  | 'trade.profit_lock_field_invalid'
  | 'trade.profit_lock_address_ours'
  | 'trade.profit_lock_address_mistyped'
  | 'trade.profit_lock_no_offer';

export class ProfitLockError extends Error {
  constructor(
    message: string,
    readonly code: ProfitLockErrorCode,
    readonly field: string | null = null,
  ) {
    super(message);
    this.name = 'ProfitLockError';
  }
}

export type ProfitLockView = z.input<typeof profitLockViewSchema>;

export function startOfUtcWeek(now: Date): Date {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const sinceMonday = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - sinceMonday * 24 * 60 * 60 * 1000);
}

export function weekAt(lock: Pick<ProfitLock, 'weekFrom' | 'testAgedAt'>, now: Date): Date {
  if (now.getTime() < lock.weekFrom.getTime() + WEEK_MS) return lock.weekFrom;
  let next = Math.max(startOfUtcWeek(now).getTime(), lock.weekFrom.getTime() + WEEK_MS);
  if (lock.testAgedAt) next = Math.max(next, lock.testAgedAt.getTime());
  return new Date(next);
}

function countsFrom(lock: Pick<ProfitLock, 'testAgedAt'>, week: Date): Date {
  return lock.testAgedAt && lock.testAgedAt.getTime() > week.getTime() ? lock.testAgedAt : week;
}

export const profitLockOfferKey = (lock: Pick<ProfitLock, 'userId' | 'venueId' | 'owner'>, weekFrom: Date) =>
  `profit-lock:${lock.userId}:${lock.venueId}:${lock.owner}:${weekFrom.toISOString()}`;

const profitLockWithdrawalKey = (owner: string, weekFrom: Date) => `profit-lock:${owner}:${weekFrom.getTime()}`;

function realisedSince(fills: readonly Pick<UserVenueFill, 'realisedPnl' | 'settlementAdjustment' | 'filledAt'>[], from: Date): Amount {
  let total = ZERO;
  for (const f of fills)
    if (f.realisedPnl !== null && f.filledAt.getTime() >= from.getTime())
      total = add(total, add(f.realisedPnl, f.settlementAdjustment ?? ZERO));
  return total;
}

export function shareOf(profit: Amount, share: Amount, withdrawalDecimals: number | undefined): Amount {
  const exact = div(mul(profit, share, 'floor'), HUNDRED, 'floor');
  return withdrawalDecimals === undefined ? exact : exact - (exact % 10n ** BigInt(DECIMALS - withdrawalDecimals));
}

export function filledIn(amount: Amount, free: Amount, fee: MaybeKnown<Amount>): { amount: Amount; cut: boolean; withdrawable: Amount } {
  const withdrawable = max(fee.known ? sub(free, fee.value) : free, ZERO);
  return compare(amount, withdrawable) > 0
    ? { amount: min(amount, withdrawable), cut: true, withdrawable }
    : { amount, cut: false, withdrawable };
}

export interface ProfitLockNotices {
  publish(offer: ProfitLockOffer): Promise<void>;
}

async function withdrawAssetOf(venue: UserVenue, account: UserVenueAccount): Promise<string> {
  if (!venue.accountSummary)
    throw new VenueRefusalError({
      venueId: venue.venue.id,
      code: 'not_offered',
      detail: `${venue.venue.displayName} reports no account summary, so the asset a withdrawal draws on is not known`,
    });
  return (await venue.accountSummary(account)).value.asset;
}

export function busProfitLockNotices(bus: Pick<EventBus, 'publish'>): ProfitLockNotices {
  return {
    async publish(o) {
      await bus.publish(
        'venueProfitLockReady',
        {
          offerKey: o.offerKey,
          userId: o.userId,
          asset: o.asset,
          profit: formatAmount(o.profit),
          target: formatAmount(o.target),
          share: formatAmount(o.share),
          amount: formatAmount(o.amount),
          coldWallet: o.coldWallet,
          weekFrom: o.weekFrom.toISOString(),
          raisedAt: o.createdAt.toISOString(),
        },
        { idempotencyKey: o.offerKey },
      );
    },
  };
}

export interface ProfitLockDeps {
  readonly door: Pick<UserVenueDoor, 'venue' | 'account'>;
  readonly store: ProfitLockStore;
  readonly actions: Pick<PreparedActionStore, 'find'>;
  readonly notices: ProfitLockNotices;
  readonly ourAddresses: readonly string[];
  readonly now: () => Date;
  /** How long a week's profit that was read stands before the engine reads it again. Left out: until its next pass. A refused read is always tried again on the next pass. */
  readonly readEveryMs?: number;
}

export interface ProfitLockSetInput {
  readonly owner: string;
  readonly target: string;
  readonly share: string;
  readonly coldWallet: string;
}

function decimalField(raw: string, field: string): Amount {
  const v = raw.trim();
  if (!DECIMAL_RE.test(v))
    throw new ProfitLockError(`${field} must be a number, like 200 or 62.5`, 'trade.profit_lock_field_invalid', field);
  const amount = parseAmount(v);
  if (compare(amount, ZERO) <= 0) throw new ProfitLockError(`${field} must be above zero`, 'trade.profit_lock_field_invalid', field);
  return amount;
}

export function coldWalletOf(raw: string, owner: string, ours: readonly string[]): string {
  const v = raw.trim();
  if (!ADDRESS_RE.test(v)) {
    throw new ProfitLockError(
      'Cold wallet must be a wallet address: 0x and 40 letters or digits',
      'trade.profit_lock_field_invalid',
      'Cold wallet',
    );
  }
  const lower = v.toLowerCase();
  const mixed = v.slice(2) !== lower.slice(2) && v.slice(2) !== v.slice(2).toUpperCase();
  if (mixed && getAddress(lower) !== v) {
    throw new ProfitLockError(
      'This address looks mistyped: its capital letters do not match its checksum. Copy it again from your cold wallet',
      'trade.profit_lock_address_mistyped',
      'Cold wallet',
    );
  }
  if (ours.includes(lower)) {
    throw new ProfitLockError(
      'This is an INTAFACED address, not your own wallet. INTAFACED holds none of your money, so the share goes only to a wallet you hold',
      'trade.profit_lock_address_ours',
      'Cold wallet',
    );
  }
  if (lower === owner) {
    throw new ProfitLockError(
      'This is the wallet this venue account belongs to. Give the address of your cold wallet, another wallet of your own',
      'trade.profit_lock_field_invalid',
      'Cold wallet',
    );
  }
  return lower;
}

const log = (msg: string, fields: Record<string, unknown>) =>
  process.stderr.write(`${JSON.stringify({ level: 'warn', msg, ...fields })}\n`);

function unreadReason(err: unknown): NonNullable<ProfitLockView['week']['unread']> {
  if (isRateLimitError(err)) return 'rate_limited';
  return err instanceof VenueRefusalError && err.refusal.code !== 'venue_down' ? 'refused' : 'no_answer';
}

async function withdrawalFees(venue: UserVenue, asset: string): Promise<{ fee: MaybeKnown<Amount>; networkFee: MaybeKnown<Amount> }> {
  try {
    if (venue.withdrawalTerms) return (await venue.withdrawalTerms(asset)).value;
  } catch (err) {
    if (!isNotOfferedError(err)) throw err;
  }
  return { fee: { known: false }, networkFee: { known: false } };
}

const known = (m: MaybeKnown<Amount>) => (m.known ? { known: true as const, value: formatAmount(m.value) } : { known: false as const });

export class VenueProfitLocks {
  private readonly driving = new Set<string>();
  private readonly nextReadMs = new Map<string, number>();

  constructor(private readonly deps: ProfitLockDeps) {}

  private get ours() {
    return this.deps.ourAddresses.map((a) => a.toLowerCase());
  }

  async get(principal: Principal, owner: string): Promise<ProfitLockView> {
    const account = await this.deps.door.account(owner);
    return this.view(principal, account);
  }

  async set(principal: Principal, input: ProfitLockSetInput): Promise<ProfitLockView> {
    const account = await this.deps.door.account(input.owner);
    const target = decimalField(input.target, 'Weekly target');
    const share = decimalField(input.share, 'Share to lock');
    if (compare(share, HUNDRED) > 0) {
      throw new ProfitLockError(
        'Share to lock is a percent of the week’s profit: at most 100',
        'trade.profit_lock_field_invalid',
        'Share to lock',
      );
    }
    const coldWallet = coldWalletOf(input.coldWallet, account.owner, this.ours);
    const at = this.deps.now();
    await this.deps.store.save({
      id: randomUUID(),
      userId: principal.userId,
      venueId: account.venueId,
      owner: account.owner,
      asset: PROFIT_LOCK_ASSET,
      target,
      share,
      coldWallet,
      weekFrom: startOfUtcWeek(at),
      at,
    });
    return this.view(principal, account);
  }

  async decline(principal: Principal, owner: string, offerKey: string): Promise<ProfitLockView> {
    const account = await this.deps.door.account(owner);
    const lock = await this.deps.store.get({ userId: principal.userId, venueId: account.venueId, owner: account.owner });
    const week = lock ? weekAt(lock, this.deps.now()) : null;
    const offer = lock && week ? await this.deps.store.offer(lock.id, week) : null;
    if (!lock || !offer || offer.offerKey !== offerKey || offer.state !== 'ready' || (await this.signedNonce(principal.userId, offer))) {
      throw new ProfitLockError('There is no offer open this week to close', 'trade.profit_lock_no_offer');
    }
    await this.deps.store.decline(offerKey, this.deps.now());
    return this.view(principal, account);
  }

  private async signedNonce(userId: string, offer: ProfitLockOffer): Promise<string | null> {
    const action = await this.deps.actions.find(userId, offer.withdrawalKey);
    return action && action.signature !== null ? action.prepared.nonce : null;
  }

  async tick(): Promise<{ readonly offered: number; readonly published: number }> {
    let offered = 0;
    for (const lock of await this.deps.store.all()) {
      if (this.driving.has(lock.id) || this.deps.now().getTime() < (this.nextReadMs.get(lock.id) ?? 0)) continue;
      this.driving.add(lock.id);
      try {
        if (await this.pass(lock)) offered += 1;
        this.nextReadMs.set(lock.id, this.deps.now().getTime() + (this.deps.readEveryMs ?? 0));
      } catch (err) {
        log('trade.profit_lock.pass_failed', { lock: lock.id, message: err instanceof Error ? err.message : String(err) });
      } finally {
        this.driving.delete(lock.id);
      }
    }
    return { offered, published: await this.publishPending() };
  }

  private async week(lock: ProfitLock, at: Date): Promise<Date> {
    const week = weekAt(lock, at);
    if (week.getTime() !== lock.weekFrom.getTime()) await this.deps.store.rollWeek({ lockId: lock.id, from: lock.weekFrom, to: week, at });
    return week;
  }

  private async profit(venue: UserVenue, lock: ProfitLock, week: Date) {
    const account: UserVenueAccount = { venueId: lock.venueId, owner: lock.owner, subAccount: null };
    const from = countsFrom(lock, week);
    const until = this.deps.now();
    const fills = await venue.fills(account, from);
    const result =
      venue.venue.id === PRACTICE_VENUE_ID
        ? settledNet(fills, await venue.fundingPayments?.(account, from), {
            quoteOf: new Map((await venue.markets(null)).value.map((m) => [m.symbol, m.quoteAsset])),
            asset: lock.asset,
            from,
            until,
          })
        : { profit: realisedSince(fills.value, from), asOf: fills.asOf };
    await this.deps.store.markRead(lock.id, this.deps.now());
    return result;
  }

  private async pass(lock: ProfitLock): Promise<boolean> {
    const venue = await this.deps.door.venue();
    if (venue.venue.id !== lock.venueId) return false;
    const at = this.deps.now();
    const week = await this.week(lock, at);
    if (await this.deps.store.offer(lock.id, week)) return false;
    const { profit } = await this.profit(venue, lock, week);
    return (await this.claim(lock, { venue, week, profit, at })) !== null;
  }

  private async claim(
    lock: ProfitLock,
    { venue, week, profit, at }: { venue: UserVenue; week: Date; profit: Amount; at: Date },
  ): Promise<ProfitLockOffer | null> {
    if (compare(profit, lock.target) < 0) return null;
    const amount = shareOf(profit, lock.share, venue.venue.withdrawalDecimals);
    if (compare(amount, ZERO) <= 0) return null;
    return this.deps.store.claimOffer({
      offerKey: profitLockOfferKey(lock, week),
      lockId: lock.id,
      userId: lock.userId,
      weekFrom: week,
      asset: lock.asset,
      profit,
      target: lock.target,
      share: lock.share,
      amount,
      coldWallet: lock.coldWallet,
      withdrawalKey: profitLockWithdrawalKey(lock.owner, week),
      createdAt: at,
    });
  }

  async publishPending(): Promise<number> {
    let sent = 0;
    for (const o of await this.deps.store.unpublished(100)) {
      try {
        await this.deps.notices.publish(o);
      } catch (err) {
        log('trade.profit_lock.notice_unsent', { offerKey: o.offerKey, message: err instanceof Error ? err.message : String(err) });
        continue;
      }
      await this.deps.store.markPublished(o.offerKey, this.deps.now());
      sent += 1;
    }
    return sent;
  }

  private async view(principal: Principal, account: UserVenueAccount): Promise<ProfitLockView> {
    const venue = await this.deps.door.venue();
    const head = {
      venue: { id: venue.venue.id, name: venue.venue.displayName, test: isTestVenue(venue.venue) },
      owner: account.owner,
      asset: PROFIT_LOCK_ASSET,
    };
    const at = this.deps.now();
    const lock = await this.deps.store.get({ userId: principal.userId, venueId: account.venueId, owner: account.owner });
    if (!lock) {
      return {
        ...head,
        lockId: null,
        setting: null,
        week: { from: startOfUtcWeek(at).toISOString(), readable: true, unread: null, profit: null, asOf: null, lastReadAt: null },
        offer: null,
        withdrawal: null,
      };
    }
    const week = await this.week(lock, at);
    const from = countsFrom(lock, week);
    const setting = {
      target: formatAmount(lock.target),
      share: formatAmount(lock.share),
      coldWallet: lock.coldWallet,
      savedAt: lock.updatedAt.toISOString(),
    };
    let read: { profit: Amount; asOf: Date };
    let free: Amount;
    let terms: { fee: MaybeKnown<Amount>; networkFee: MaybeKnown<Amount> };
    let balancesAsOf: Date;
    try {
      read = await this.profit(venue, lock, week);
      const asset = await withdrawAssetOf(venue, account);
      const balances = await venue.balances(account);
      free = balances.value.find((b) => b.asset === asset)?.free ?? ZERO;
      balancesAsOf = balances.asOf;
      terms = await withdrawalFees(venue, asset);
    } catch (err) {
      log('trade.profit_lock.venue_unread', { lock: lock.id, message: err instanceof Error ? err.message : String(err) });
      const last = await this.deps.store.get({ userId: principal.userId, venueId: account.venueId, owner: account.owner });
      return {
        ...head,
        lockId: lock.id,
        setting,
        week: {
          from: from.toISOString(),
          readable: false,
          unread: unreadReason(err),
          profit: null,
          asOf: null,
          lastReadAt: last?.lastReadAt?.toISOString() ?? null,
        },
        offer: null,
        withdrawal: null,
      };
    }
    const offer = (await this.deps.store.offer(lock.id, week)) ?? (await this.claim(lock, { venue, week, profit: read.profit, at }));
    if (offer && offer.publishedAt === null) void this.publishPending().catch(() => undefined);
    const nonce = offer ? await this.signedNonce(principal.userId, offer) : null;
    const state = nonce !== null ? ('signed' as const) : (offer?.state ?? 'ready');
    const fill = offer && state === 'ready' ? filledIn(offer.amount, free, terms.fee) : null;
    return {
      ...head,
      lockId: lock.id,
      setting,
      week: {
        from: from.toISOString(),
        readable: true,
        unread: null,
        profit: formatAmount(read.profit),
        asOf: read.asOf.toISOString(),
        lastReadAt: read.asOf.toISOString(),
      },
      offer: offer
        ? {
            offerKey: offer.offerKey,
            weekFrom: offer.weekFrom.toISOString(),
            profit: formatAmount(offer.profit),
            target: formatAmount(offer.target),
            share: formatAmount(offer.share),
            amount: formatAmount(offer.amount),
            coldWallet: offer.coldWallet,
            state,
            withdrawalKey: offer.withdrawalKey,
            nonce,
            at: offer.createdAt.toISOString(),
          }
        : null,
      withdrawal: fill
        ? {
            amount: formatAmount(fill.amount),
            cut: fill.cut,
            free: formatAmount(free),
            withdrawable: formatAmount(fill.withdrawable),
            fee: known(terms.fee),
            networkFee: known(terms.networkFee),
            asOf: balancesAsOf.toISOString(),
          }
        : null,
    };
  }
}
