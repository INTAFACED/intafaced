import type { z } from 'zod';
import { compare, isZero, ZERO } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import type { coolDownViewSchema } from '@intafaced/contracts/trade-cool-down-procedures';
import {
  fillResultOf,
  isTestVenue,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { changedBy, inForce } from './daily-loss-limit.js';
import type { CoolDownKey, CoolDownRecord, CoolDownStore, CoolDownTerms } from './cool-down-store.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';

// "Cool down after a loss" (J-derivatives-35 #7): the person's own rule, off until they set it. For `minutes` after a
// losing close on their venue account, a new opening order warns (advisory) or is refused (blocking); a reduce-only
// close, stop, target and cancel are never held. A longer cool-down, blocking to advisory, or off waits 24 hours.

const COOL_DOWN_MAX_MINUTES = 24 * 60;

export type CoolDownErrorCode = 'trade.cool_down_unavailable' | 'trade.cool_down_request_invalid' | 'trade.cool_down_field_invalid';

export class CoolDownError extends Error {
  constructor(
    message: string,
    readonly code: CoolDownErrorCode,
  ) {
    super(message);
    this.name = 'CoolDownError';
  }
}

export type CoolDownView = z.input<typeof coolDownViewSchema>;

export type CoolDownWarning =
  | {
      readonly code: 'trade.cool_down_active';
      readonly message: string;
      readonly minutes: number;
      readonly lossFillId: string;
      readonly lossAt: string;
      readonly endsAt: string;
    }
  | { readonly code: 'trade.cool_down_unreadable'; readonly message: string; readonly minutes: number };

export function coolDownLoosens(from: CoolDownTerms | null, to: CoolDownTerms | null): boolean {
  if (from === null) return false;
  if (to === null) return true;
  return to.minutes < from.minutes || (from.mode === 'blocking' && to.mode === 'advisory');
}

export const coolDownChanged = changedBy<CoolDownTerms>(coolDownLoosens);

/** A close that lost: a fill the venue reports a realised result on, that result less its own fees below zero. */
function losingClose(f: UserVenueFill): boolean {
  if (f.realisedPnl === null || isZero(f.realisedPnl)) return false;
  const result = fillResultOf(f, f.feeAsset);
  return result !== null && compare(result, ZERO) < 0;
}

/** The newest losing close whose cool-down still runs at `now`, or null. */
export function coolingSince(fills: readonly UserVenueFill[], minutes: number, now: Date): UserVenueFill | null {
  const from = now.getTime() - minutes * 60_000;
  const losses = fills.filter((f) => losingClose(f) && f.filledAt.getTime() > from && f.filledAt.getTime() <= now.getTime());
  return losses.sort((a, b) => b.filledAt.getTime() - a.filledAt.getTime())[0] ?? null;
}

const endOf = (loss: UserVenueFill, minutes: number) => new Date(loss.filledAt.getTime() + minutes * 60_000);

function minutesField(raw: number): number {
  if (!Number.isInteger(raw) || raw < 1 || raw > COOL_DOWN_MAX_MINUTES)
    throw new CoolDownError(`minutes must be a whole number from 1 to ${COOL_DOWN_MAX_MINUTES}`, 'trade.cool_down_field_invalid');
  return raw;
}

function ordersOf(intent: VenueIntent): readonly PlaceUserOrderIntent[] {
  if (intent.kind === 'place_order') return [intent];
  if (intent.kind === 'replace_order') return [intent.order];
  if (intent.kind === 'place_orders') return intent.orders;
  return [];
}

export class VenueCoolDowns {
  constructor(private readonly deps: { readonly door: UserVenueDoor; readonly store: CoolDownStore; readonly now: () => Date }) {}

  private async key(principal: Principal, owner: string) {
    let account: UserVenueAccount;
    try {
      account = await this.deps.door.account(owner);
    } catch (error) {
      if (error instanceof UserVenueDoorError && error.status < 500)
        throw new CoolDownError(error.message, 'trade.cool_down_request_invalid');
      throw error;
    }
    const venue = await this.deps.door.venue();
    return { venue, account, key: { userId: principal.userId, venueId: venue.venue.id, owner: account.owner } };
  }

  async get(principal: Principal, owner: string): Promise<CoolDownView> {
    const { venue, account, key } = await this.key(principal, owner);
    const rec = await this.deps.store.get(key);
    return this.view(venue, account, rec ? inForce(rec, this.deps.now()) : null);
  }

  async set(principal: Principal, input: { owner: string; minutes: number; mode?: 'advisory' | 'blocking' }) {
    return this.change(principal, input.owner, { mode: input.mode ?? 'advisory', minutes: minutesField(input.minutes) });
  }

  async off(principal: Principal, owner: string) {
    return this.change(principal, owner, null);
  }

  private async change(principal: Principal, owner: string, to: CoolDownTerms | null): Promise<CoolDownView> {
    const { venue, account, key } = await this.key(principal, owner);
    const now = this.deps.now();
    const saved = await this.deps.store.update(key, (current) =>
      coolDownChanged(current ?? { ...key, active: null, pending: null, createdAt: now, updatedAt: now }, to, now),
    );
    return this.view(venue, account, inForce(saved, now));
  }

  private async view(venue: UserVenue, account: UserVenueAccount, rec: CoolDownRecord | null): Promise<CoolDownView> {
    const active = rec?.active ?? null;
    let cooling: CoolDownView['cooling'] = null;
    if (active) {
      const now = this.deps.now();
      const loss = coolingSince((await venue.fills(account, new Date(now.getTime() - active.minutes * 60_000))).value, active.minutes, now);
      cooling = loss
        ? { lossFillId: loss.fillId, lossAt: loss.filledAt.toISOString(), endsAt: endOf(loss, active.minutes).toISOString() }
        : null;
    }
    return {
      venue: { id: venue.venue.id, name: venue.venue.displayName, test: isTestVenue(venue.venue) },
      owner: account.owner,
      active,
      pending: rec?.pending ? { terms: rec.pending.terms, effectiveAt: rec.pending.effectiveAt.toISOString() } : null,
      cooling,
    };
  }
}

export class CoolDownGuard {
  constructor(private readonly deps: { readonly store: CoolDownStore; readonly now: () => Date }) {}

  async admit({
    principal,
    venue,
    account,
    intent,
    kindOf,
  }: {
    readonly principal: Principal;
    readonly venue: UserVenue;
    readonly account: UserVenueAccount;
    readonly intent: VenueIntent;
    readonly kindOf: (symbol: string) => Promise<'spot' | 'perpetual'>;
  }): Promise<readonly CoolDownWarning[]> {
    const orders = ordersOf(intent).filter((o) => !o.reduceOnly);
    let opens = false;
    for (const o of orders) if (o.side === 'buy' || (await kindOf(o.symbol)) !== 'spot') opens = true;
    if (!opens) return [];
    const key: CoolDownKey = { userId: principal.userId, venueId: venue.venue.id, owner: account.owner };
    const rec = await this.deps.store.get(key);
    const now = this.deps.now();
    const active = rec ? inForce(rec, now).active : null;
    if (active === null) return [];
    let fills: readonly UserVenueFill[];
    try {
      fills = (await venue.fills(account, new Date(now.getTime() - active.minutes * 60_000))).value;
    } catch {
      const message = `your last closes could not be read from ${venue.venue.displayName} just now, so your ${active.minutes}-minute cool-down after a loss can't be checked`;
      if (active.mode === 'blocking')
        throw new UserVenueDoorError(
          `${message}; this opening order is refused. Closing (reduce-only) orders still go through`,
          'trade.cool_down_unreadable',
          503,
        );
      return [{ code: 'trade.cool_down_unreadable', message, minutes: active.minutes }];
    }
    const loss = coolingSince(fills, active.minutes, now);
    if (!loss) return [];
    const endsAt = endOf(loss, active.minutes);
    const lost = `${loss.symbol} closed at a loss at ${loss.filledAt.toISOString()}`;
    if (active.mode === 'blocking')
      throw new UserVenueDoorError(
        `your cool-down after a loss holds new opening orders for ${active.minutes} minutes: ${lost}, so it ends at ${endsAt.toISOString()}; nothing was sent, and reduce-only orders that close a position still go through`,
        'trade.cool_down_active',
        422,
      );
    await this.deps.store.noteWarned(
      key,
      orders.map((o) => ({
        venueClientOrderId: venueClientOrderId(venue.venue.id, o.clientOrderKey),
        minutes: active.minutes,
        lossFillId: loss.fillId,
        lossAt: loss.filledAt,
        warnedAt: now,
      })),
    );
    return [
      {
        code: 'trade.cool_down_active',
        message: `inside your ${active.minutes}-minute cool-down after a loss: ${lost}; it ends at ${endsAt.toISOString()}`,
        minutes: active.minutes,
        lossFillId: loss.fillId,
        lossAt: loss.filledAt.toISOString(),
        endsAt: endsAt.toISOString(),
      },
    ];
  }
}
