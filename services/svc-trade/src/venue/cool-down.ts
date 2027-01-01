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
import { changedBy, inForce, keyNeverLoosens } from './daily-loss-limit.js';
import type { CoolDownKey, CoolDownRecord, CoolDownStore, CoolDownTerms } from './cool-down-store.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';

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

function coolDownLoosens(from: CoolDownTerms | null, to: CoolDownTerms | null): boolean {
  if (from === null) return false;
  if (to === null) return true;
  return to.minutes < from.minutes || (from.mode === 'blocking' && to.mode === 'advisory');
}

const coolDownChanged = changedBy<CoolDownTerms>(coolDownLoosens);
const keyNeverLoosensPause = keyNeverLoosens<CoolDownTerms>(coolDownLoosens);

function losingClose(f: UserVenueFill): boolean {
  if (f.realisedPnl === null || (isZero(f.realisedPnl) && isZero(f.settlementAdjustment ?? ZERO))) return false;
  const result = fillResultOf(f, f.feeAsset);
  return result !== null && compare(result, ZERO) < 0;
}

/** The last loss that still holds new trades back, if there is one. */
export function coolingSince(fills: readonly UserVenueFill[], minutes: number, now: Date): UserVenueFill | null {
  const from = now.getTime() - minutes * 60_000;
  const losses = fills.filter((f) => losingClose(f) && f.filledAt.getTime() > from && f.filledAt.getTime() <= now.getTime());
  return losses.sort((a, b) => b.filledAt.getTime() - a.filledAt.getTime())[0] ?? null;
}

export const endOf = (loss: UserVenueFill, minutes: number) => new Date(loss.filledAt.getTime() + minutes * 60_000);

function minutesField(raw: number): number {
  if (!Number.isInteger(raw) || raw < 1 || raw > COOL_DOWN_MAX_MINUTES)
    throw new CoolDownError(`minutes must be a whole number from 1 to ${COOL_DOWN_MAX_MINUTES}`, 'trade.cool_down_field_invalid');
  return raw;
}

function untilField(raw: string, now: Date): Date {
  const until = new Date(raw);
  const minutes = (until.getTime() - now.getTime()) / 60_000;
  if (!(minutes > 0 && minutes <= COOL_DOWN_MAX_MINUTES))
    throw new CoolDownError(`until must be a time within the next ${COOL_DOWN_MAX_MINUTES / 60} hours`, 'trade.cool_down_field_invalid');
  return until;
}

export function ordersOf(intent: VenueIntent): readonly PlaceUserOrderIntent[] {
  if (intent.kind === 'place_order') return [intent];
  if (intent.kind === 'replace_order') return [intent.order];
  if (intent.kind === 'place_orders') return intent.orders;
  return [];
}

const newRecord = (key: CoolDownKey, now: Date): CoolDownRecord => ({
  ...key,
  active: null,
  pending: null,
  heldUntil: null,
  createdAt: now,
  updatedAt: now,
});

export const holdOf = (rec: CoolDownRecord | null, now: Date): Date | null =>
  rec?.heldUntil && rec.heldUntil > now ? rec.heldUntil : null;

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

  /** No new trades until then. It can be made longer and never shorter, so asking again after a lost answer changes nothing. */
  async hold(principal: Principal, input: { owner: string; until: string }): Promise<{ until: string }> {
    const now = this.deps.now();
    const until = untilField(input.until, now);
    const { key } = await this.key(principal, input.owner);
    const saved = await this.deps.store.update(key, (current) => {
      const was = current ?? newRecord(key, now);
      return { ...was, heldUntil: was.heldUntil && was.heldUntil > until ? was.heldUntil : until, updatedAt: now };
    });
    return { until: (saved.heldUntil ?? until).toISOString() };
  }

  private async change(principal: Principal, owner: string, to: CoolDownTerms | null): Promise<CoolDownView> {
    const { venue, account, key } = await this.key(principal, owner);
    const now = this.deps.now();
    const saved = await this.deps.store.update(key, (current) => {
      keyNeverLoosensPause(principal, current, { to, now });
      return coolDownChanged(current ?? newRecord(key, now), to, now);
    });
    return this.view(venue, account, inForce(saved, now));
  }

  private async view(venue: UserVenue, account: UserVenueAccount, rec: CoolDownRecord | null): Promise<CoolDownView> {
    const active = rec?.active ?? null;
    const held = holdOf(rec, this.deps.now());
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
      held: held ? { until: held.toISOString() } : null,
    };
  }
}

export class CoolDownGuard {
  constructor(private readonly deps: { readonly store: CoolDownStore; readonly now: () => Date }) {}

  read(key: CoolDownKey): Promise<CoolDownRecord | null> {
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
    readonly prefetched?: CoolDownRecord | null;
  }): Promise<readonly CoolDownWarning[]> {
    const orders = ordersOf(intent).filter((o) => !o.reduceOnly);
    let opens = false;
    for (const o of orders) if (o.side === 'buy' || (await kindOf(o.symbol)) !== 'spot') opens = true;
    if (!opens) return [];
    const key: CoolDownKey = { userId: principal.userId, venueId: venue.venue.id, owner: account.owner };
    const rec = prefetched !== undefined ? prefetched : await this.deps.store.get(key);
    const now = this.deps.now();
    const held = holdOf(rec, now);
    if (held)
      throw new UserVenueDoorError(
        `you asked for no new trades until ${held.toISOString()}; nothing was sent, and reduce-only orders that close a position still go through`,
        'trade.trading_done',
        422,
      );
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
