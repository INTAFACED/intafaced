import type { z } from 'zod';
import type { Principal } from '@intafaced/auth';
import { TRADE_LIMIT_MAX, type tradeLimitViewSchema } from '@intafaced/contracts/trade-limit-procedures';
import {
  isTestVenue,
  orderOriginOf,
  type PlaceUserOrderIntent,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueOrderRecord,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { changedBy, inForce } from './daily-loss-limit.js';
import { nextUtcDay, startOfUtcDay } from './daily-loss.js';
import type { TradeLimitKey, TradeLimitMode, TradeLimitRecord, TradeLimitStore, TradeLimitTerms } from './trade-limit-store.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';

// "Trade limit" (J-derivatives-35 #8): the person's own rule, off until they set it. At most `perHour` opening orders in
// any hour and `perDay` in the UTC day, as the venue's own order history lists them since the limit was turned on; one
// more warns (advisory) or is refused (blocking). A reducing order (reduce-only, a stop, a target, a spot sell) is never
// counted or held. A higher cap, a cap removed, blocking to advisory, or off waits 24 hours.

const HOUR_MS = 60 * 60 * 1000;

export type TradeLimitErrorCode = 'trade.trade_limit_unavailable' | 'trade.trade_limit_request_invalid' | 'trade.trade_limit_field_invalid';

export class TradeLimitError extends Error {
  constructor(
    message: string,
    readonly code: TradeLimitErrorCode,
  ) {
    super(message);
    this.name = 'TradeLimitError';
  }
}

export type TradeLimitView = z.input<typeof tradeLimitViewSchema>;
type Counted = NonNullable<TradeLimitView['counted']>;
type Kind = (symbol: string) => Promise<'spot' | 'perpetual'>;

export type TradeLimitWarning =
  | {
      readonly code: 'trade.trade_limit_reached';
      readonly message: string;
      readonly reached: 'hour' | 'day';
      readonly count: number;
      readonly limit: number;
      readonly clearsAt: string;
    }
  | { readonly code: 'trade.trade_limit_unreadable'; readonly message: string };

const capLoosens = (from: number | null, to: number | null) => from !== null && (to === null || to > from);

export function tradeLimitLoosens(from: TradeLimitTerms | null, to: TradeLimitTerms | null): boolean {
  if (from === null) return false;
  if (to === null) return true;
  return capLoosens(from.perHour, to.perHour) || capLoosens(from.perDay, to.perDay) || (from.mode === 'blocking' && to.mode === 'advisory');
}

const tradeLimitChanged = changedBy<TradeLimitTerms>(tradeLimitLoosens);

function capField(raw: number | null, name: string): number | null {
  if (raw === null) return null;
  if (!Number.isInteger(raw) || raw < 1 || raw > TRADE_LIMIT_MAX)
    throw new TradeLimitError(`${name} must be a whole number from 1 to ${TRADE_LIMIT_MAX}`, 'trade.trade_limit_field_invalid');
  return raw;
}

/** The new orders an intent places; an amend or replacement of a resting order places none. */
function placed(intent: VenueIntent): readonly PlaceUserOrderIntent[] {
  if (intent.kind === 'place_order') return [intent];
  if (intent.kind === 'place_orders') return intent.orders;
  return [];
}

async function opening(o: { reduceOnly: boolean; side: 'buy' | 'sell'; symbol: string }, kindOf: Kind) {
  return !o.reduceOnly && (o.side === 'buy' || (await kindOf(o.symbol)) !== 'spot');
}

/** The times of the opening orders the venue lists from `from` to `now`, oldest first. */
async function openingTimes(history: readonly UserVenueOrderRecord[], window: { from: Date; now: Date }, kindOf: Kind): Promise<number[]> {
  const times: number[] = [];
  for (const r of history) {
    const t = r.placedAt.getTime();
    if (t < window.from.getTime() || t > window.now.getTime()) continue;
    if (r.order.status === 'rejected' || orderOriginOf(r.order) !== 'user' || r.order.parentClientOrderId) continue;
    if (await opening(r.order, kindOf)) times.push(t);
  }
  return times.sort((a, b) => a - b);
}

/** When `adding` more opening orders fit under `cap` again, given the hour's `times` (oldest first); null while they fit now. */
function hourClearsAt(times: readonly number[], ask: { cap: number | null; adding: number }, now: Date): Date | null {
  const { cap, adding } = ask;
  if (cap === null || times.length + adding <= cap) return null;
  // Enough of the hour's orders must turn an hour old; past the newest, the asked orders alone pass the cap.
  const leaving = times.length + adding - cap - 1;
  return new Date((times[leaving] ?? now.getTime()) + HOUR_MS);
}

/** The count against the terms, with `ask.adding` more opening orders asked: the cap passed first and when they fit again. */
async function countOpening(
  history: readonly UserVenueOrderRecord[],
  ask: { terms: TradeLimitTerms; countsFrom: Date; now: Date; adding?: number },
  kindOf: Kind,
): Promise<Counted> {
  const { terms, countsFrom, now } = ask;
  const adding = ask.adding ?? 1;
  const since = startOfUtcDay(now);
  const resetsAt = nextUtcDay(since);
  const later = (a: Date, b: Date) => (a.getTime() > b.getTime() ? a : b);
  const hour = await openingTimes(history, { from: later(countsFrom, new Date(now.getTime() - HOUR_MS)), now }, kindOf);
  const day = await openingTimes(history, { from: later(countsFrom, since), now }, kindOf);
  const hourClears = hourClearsAt(hour, { cap: terms.perHour, adding }, now);
  const overDay = terms.perDay !== null && day.length + adding > terms.perDay;
  // Past both caps, the one that clears later is the one named.
  const reached = overDay && (!hourClears || resetsAt.getTime() >= hourClears.getTime()) ? 'day' : hourClears ? 'hour' : null;
  const clearsAt = reached === 'day' ? resetsAt : hourClears;
  return {
    asOf: now.toISOString(),
    hour: { count: hour.length, clearsAt: hourClears?.toISOString() ?? null },
    day: { count: day.length, since: since.toISOString(), resetsAt: resetsAt.toISOString() },
    reached,
    clearsAt: clearsAt?.toISOString() ?? null,
  };
}

async function historyOf(venue: UserVenue, account: UserVenueAccount): Promise<readonly UserVenueOrderRecord[]> {
  if (!venue.orderHistory) throw new Error(`${venue.venue.displayName} lists no order history`);
  return (await venue.orderHistory(account)).value;
}

export class VenueTradeLimits {
  constructor(private readonly deps: { readonly door: UserVenueDoor; readonly store: TradeLimitStore; readonly now: () => Date }) {}

  private async key(principal: Principal, owner: string) {
    let account: UserVenueAccount;
    try {
      account = await this.deps.door.account(owner);
    } catch (error) {
      if (error instanceof UserVenueDoorError && error.status < 500)
        throw new TradeLimitError(error.message, 'trade.trade_limit_request_invalid');
      throw error;
    }
    const venue = await this.deps.door.venue();
    return { venue, account, key: { userId: principal.userId, venueId: venue.venue.id, owner: account.owner } };
  }

  async get(principal: Principal, owner: string): Promise<TradeLimitView> {
    const { venue, account, key } = await this.key(principal, owner);
    const rec = await this.deps.store.get(key);
    return this.view(venue, account, rec ? inForce(rec, this.deps.now()) : null);
  }

  async set(principal: Principal, input: { owner: string; perHour: number | null; perDay: number | null; mode?: TradeLimitMode }) {
    const perHour = capField(input.perHour, 'perHour');
    const perDay = capField(input.perDay, 'perDay');
    if (perHour === null && perDay === null)
      throw new TradeLimitError('set at least one of perHour and perDay, or turn the limit off', 'trade.trade_limit_field_invalid');
    return this.change(principal, input.owner, { mode: input.mode ?? 'advisory', perHour, perDay });
  }

  async off(principal: Principal, owner: string) {
    return this.change(principal, owner, null);
  }

  private async change(principal: Principal, owner: string, to: TradeLimitTerms | null): Promise<TradeLimitView> {
    const { venue, account, key } = await this.key(principal, owner);
    const now = this.deps.now();
    const saved = await this.deps.store.update(key, (current) => {
      const was = current ? inForce(current, now) : null;
      const next = tradeLimitChanged(
        was ?? { ...key, active: null, pending: null, countsFrom: null, createdAt: now, updatedAt: now },
        to,
        now,
      );
      // Turned on from off: the count starts now, so orders placed before the person set it are never held against them.
      return was?.active ? next : { ...next, countsFrom: next.active ? now : null };
    });
    return this.view(venue, account, inForce(saved, now));
  }

  private async view(venue: UserVenue, account: UserVenueAccount, rec: TradeLimitRecord | null): Promise<TradeLimitView> {
    const active = rec?.active ?? null;
    let counted: TradeLimitView['counted'] = null;
    if (active && rec?.countsFrom) {
      const markets = new Map((await venue.markets(account)).value.map((m) => [m.symbol, m.kind]));
      const kindOf: Kind = async (s) => (markets.get(s) === 'spot' ? 'spot' : 'perpetual');
      try {
        counted = await countOpening(
          await historyOf(venue, account),
          { terms: active, countsFrom: rec.countsFrom, now: this.deps.now() },
          kindOf,
        );
      } catch {
        counted = null;
      }
    }
    return {
      venue: { id: venue.venue.id, name: venue.venue.displayName, test: isTestVenue(venue.venue) },
      owner: account.owner,
      active,
      pending: rec?.pending ? { terms: rec.pending.terms, effectiveAt: rec.pending.effectiveAt.toISOString() } : null,
      countsFrom: active ? (rec?.countsFrom?.toISOString() ?? null) : null,
      counted,
    };
  }
}

const capText = (n: number, per: 'hour' | 'day') =>
  `at most ${n} opening order${n === 1 ? '' : 's'} ${per === 'hour' ? 'an hour' : 'a day (UTC)'}`;

export class TradeLimitGuard {
  constructor(private readonly deps: { readonly store: TradeLimitStore; readonly now: () => Date }) {}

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
    readonly kindOf: Kind;
  }): Promise<readonly TradeLimitWarning[]> {
    let adding = 0;
    for (const o of placed(intent)) if (await opening(o, kindOf)) adding += 1;
    if (adding === 0) return [];
    const key: TradeLimitKey = { userId: principal.userId, venueId: venue.venue.id, owner: account.owner };
    const rec = await this.deps.store.get(key);
    const now = this.deps.now();
    const held = rec ? inForce(rec, now) : null;
    const active = held?.active ?? null;
    if (active === null || !held?.countsFrom) return [];
    let counted: Counted;
    try {
      counted = await countOpening(await historyOf(venue, account), { terms: active, countsFrom: held.countsFrom, now, adding }, kindOf);
    } catch {
      const message = `your orders could not be read from ${venue.venue.displayName} just now, so your trade limit can't be checked`;
      if (active.mode === 'blocking')
        throw new UserVenueDoorError(
          `${message}; this opening order is refused. Closing (reduce-only) orders still go through`,
          'trade.trade_limit_unreadable',
          503,
        );
      return [{ code: 'trade.trade_limit_unreadable', message }];
    }
    if (counted.reached === null || counted.clearsAt === null) return [];
    const per = counted.reached;
    const limit = (per === 'hour' ? active.perHour : active.perDay) ?? 0;
    const count = per === 'hour' ? counted.hour.count : counted.day.count;
    const said = `your trade limit allows ${capText(limit, per)}, and ${count} ${count === 1 ? 'was' : 'were'} placed ${per === 'hour' ? 'in the last hour' : 'today'}`;
    if (active.mode === 'blocking')
      throw new UserVenueDoorError(
        `${said}, so this opening order is refused until ${counted.clearsAt}; nothing was sent, and reduce-only orders that close a position still go through`,
        'trade.trade_limit_reached',
        422,
      );
    return [
      {
        code: 'trade.trade_limit_reached',
        message: `${said}; it clears at ${counted.clearsAt}`,
        reached: per,
        count,
        limit,
        clearsAt: counted.clearsAt,
      },
    ];
  }
}
