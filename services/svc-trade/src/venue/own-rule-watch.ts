import { logLine } from '@intafaced/feature-kit';
import { createHash } from 'node:crypto';
import type { Principal } from '@intafaced/auth';
import type { PayloadOf } from '@intafaced/events';
import { add, compare, div, formatAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  cancelsTakenTogether,
  VenueRefusalError,
  type AsOf,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueOrder,
  type UserVenuePosition,
  type VenueSignature,
} from '@intafaced/venue-contracts';
import {
  afterPayments,
  carriedOn,
  lookOf,
  lossIn,
  nothingTraded,
  openResult,
  resultAt,
  sameHolding,
  standsAt,
  wentThrough,
  type AccountLook,
  type CountedDay,
  type Marks,
} from './closed-desk-day.js';
import { coolingSince, endOf } from './cool-down.js';
import type { CoolDownStore } from './cool-down-store.js';
import { DayCounter, DayUnreadError, nextUtcDay, paidIn, startOfUtcDay } from './daily-loss.js';
import { inForce, reachedOn } from './daily-loss-limit.js';
import type { DailyLossKey, DailyLossLimitStore, DailyLossRecord } from './daily-loss-limit-store.js';
import type { OwnerSignedAccount } from './prepared-action-store.js';
import { engineActor, restsStill, signForEngine } from './protections.js';
import type { ServerAgentKeys } from './server-agent-keys.js';
import type { SubmitAnswer, UserVenueDoor } from './user-venue-door.js';
import { isNotOfferedError } from './venue-capabilities.js';
import { inOrderLane } from './venue-lane.js';

/**
 * What everybody together may ask of the venue in a minute, where one is a look at an account (weight 4 on Hyperliquid). It is less than four
 * counts a minute took before. With the price list it stays inside the share our own jobs have there (`BOX_WEIGHT_BUDGET`), which never
 * reaches what is kept for orders and for the margin watch.
 */
const ASKS_PER_MINUTE = 60;
const LOOK = 1;
const ORDERS = 5;
/** What funding paid since the day began. */
const PAYMENTS = 5;
const COUNT = 15;
const PAUSE = 10;
/** What each rank leaves over, so that there is room at once for whoever reaches a limit. */
const LEAVES: Readonly<Record<Turn['rank'], number>> = { 1: 0, 2: 8, 3: 16, 4: 16 };
/** A look this often finds what no price tells, such as an order that filled while nobody saw the price pass it. */
const LOOK_EVERY_MS = 5 * 60_000;
/** The same for one whose limit or whose waiting order is near. */
const NEAR_EVERY_MS = 60_000;
/** One with nothing that could open something: only the day itself is kept. */
const IDLE_EVERY_MS = 15 * 60_000;
/** A counted day is counted anew after this, whatever the looks say. */
const COUNTED_KEEPS_MS = 4 * 60 * 60_000;
/** The venue's server answers with a list of payments up to 45 seconds old (`BOX_HISTORY_KEEP_MS`). After this nothing is missing from it. */
const LISTED_WITHIN_MS = 60_000;
const ORDERED_EVERY_MS = 30_000;
/** One list for everybody. It weighs nothing while the venue pushes its prices, and 20 each time while it doesn't. */
const MARKS_EVERY_MS = 20_000;
/** Practice has a local book. Share each existing worker turn across a bounded part of the queue. */
const PRACTICE_PER_TURN = 4;
const COUNT_EVERY_MS = 60_000;
const CLEAR_EVERY_MS = 5 * 60_000;
const SHUT_EVERY_MS = 30 * 60_000;
const AGAIN_MS = 10_000;
/** Somebody may give the permission at any moment. */
const UNALLOWED_EVERY_MS = 60_000;
/** How often one order is asked to go before a person has to look at it. */
const MOST_TRIES = 5;
/** So long an order may wait for an answer to its cancel before its person is told that it still stands. */
const STANDS_MS = 5 * 60_000;

export interface OwnRuleWatchDeps {
  readonly door: Pick<UserVenueDoor, 'venue' | 'placedOrderKeys' | 'storedByPrefix' | 'prepare' | 'submit'>;
  readonly limits: Pick<DailyLossLimitStore, 'blocking' | 'noteReached' | 'get' | 'countedDay' | 'keepCounted'>;
  readonly coolDowns: Pick<CoolDownStore, 'holding' | 'pausing'>;
  /** The accounts an order was signed for here since then, each with when the last one was. */
  readonly orderedSince: (venueId: string, since: Date) => Promise<readonly (OwnerSignedAccount & { readonly at: Date })[]>;
  readonly keys: Pick<ServerAgentKeys, 'signingKeyFor'>;
  /** Somebody may be away, and an order of theirs that should be gone still waits. */
  readonly tellStays: (notice: PayloadOf<'venueOrderStays'>) => Promise<void>;
  readonly now: () => Date;
  readonly days?: DayCounter | undefined;
}

type Positions = Awaited<ReturnType<UserVenue['positions']>>;

function sameBooking(before: Positions, after: Positions): boolean {
  return before.account === after.account && before.practiceRevision === after.practiceRevision && after.asOf >= before.asOf;
}

function currentFigures(venue: UserVenue, read: Positions, now: Date): boolean {
  const oldest = now.getTime() - (venue.venue.figureStaleAfterMs ?? COUNT_EVERY_MS);
  return (
    read.asOf.getTime() >= oldest && read.reportedAt !== null && (read.reportedAt === undefined || read.reportedAt.getTime() >= oldest)
  );
}

interface PracticeDay {
  readonly account: string;
  readonly revision: number;
  readonly counted: number;
  readonly asset: string;
  readonly lossAt: (positions: readonly UserVenuePosition[]) => Amount;
}

interface Watched {
  readonly key: DailyLossKey;
  readonly limit: DailyLossRecord | null;
  /** Since when nothing new may open. Null: it still may. */
  readonly shut: string | null;
  readonly until: Date;
  /** How long a loss holds new trades back. Only its last closes say whether one does now. */
  readonly pause?: number;
}

/** What is known of one account between two counts of its day. */
interface ClosedDay {
  readonly since: number;
  readonly look: AccountLook;
  readonly lookedAt: number;
  readonly marks: Marks;
  readonly result: Amount;
  /** When its fills and payments were read. Null: not yet today, so `result` only says whom to count first. */
  readonly countedAt: number | null;
  /** Since when no money moved and nothing was traded. */
  readonly quietSince: number;
  /** Money moved or something was traded, and nothing that was read since explains it. */
  readonly changed: boolean;
  /** Since when nothing was traded. Funding may have been paid. */
  readonly untradedSince: number;
  /** The last day whose sum had everything in it that moved money until then. Null: none, so only a count will do. */
  readonly base: CountedDay | null;
  /** Nothing else of theirs is in the sum, so a look at this account shows all that can change it. */
  readonly alone: boolean;
  /** What rests there, and how many of these would open something and were placed here. Null: never read. */
  readonly rests: { readonly orders: readonly UserVenueOrder[]; readonly opening: number; readonly readAt: number } | null;
}

/** What came of asking the waiting orders of an account to go. `stays`: one is still there, and its person was told. */
type Found = 'cancelled' | 'nothing' | 'not allowed' | 'stays';

const whoOf = ({ userId, owner }: DailyLossKey): string => `${userId}|${owner}`;

/** So near that a payment nobody listed yet could be what is missing. */
const isNear = (loss: Amount, limit: Amount): boolean => loss * 100n >= limit * 95n;

/** It has nothing open, so it is counted anew only because that was long ago. */
const isRoutine = ({ countedAt, changed, base, alone }: ClosedDay): boolean => countedAt !== null && !changed && base !== null && alone;

/** Its fills and payments are to be read again. */
function toCount({ countedAt, changed, quietSince, alone, look, base }: ClosedDay, at: number): boolean {
  if (countedAt === null) return true;
  const age = at - countedAt;
  // No look shows what changes such a day, so it is counted as often as there is room.
  if (!alone || look.cash === null) return age >= COUNT_EVERY_MS;
  return age >= COUNTED_KEEPS_MS || ((changed || base === null) && at - quietSince >= LISTED_WITHIN_MS);
}

/** An order of theirs, placed here, that should go. */
interface Going {
  readonly owner: string;
  readonly symbol: string;
  readonly clientOrderKey: string;
  /** It came with a copied account, so nobody signed it here: it goes by the exchange's own name for it. */
  readonly copied?: string;
  readonly order: UserVenueOrder;
}

interface Turn {
  readonly id: string;
  /** 1: may have reached a limit, or an order may have filled. 2: a look in turn. 3: a day to count. 4: nothing waits that could open something. */
  readonly rank: 1 | 2 | 3 | 4;
  /** Within a rank: counted longest ago first, and then whoever is nearest the limit. */
  readonly counted: number;
  readonly used: Amount;
  readonly work: () => Promise<number>;
}

/**
 * The orders that wait to open or add something. A sale of coins that somebody owns, and an order that fits into the position it goes
 * against, are ways out: those stay, as every stop and target does.
 */
export function waitingEntries(
  orders: readonly UserVenueOrder[],
  positions: readonly Pick<UserVenuePosition, 'symbol' | 'side' | 'size'>[],
  isSpot: (symbol: string) => boolean,
): readonly UserVenueOrder[] {
  return orders.filter((o) => {
    if (o.reduceOnly || o.waitsForEntry || !restsStill(o)) return false;
    if (isSpot(o.symbol)) return o.side === 'buy';
    const held = positions.find((p) => p.symbol === o.symbol);
    const against = held !== undefined && (held.side === 'long' ? 'sell' : 'buy') === o.side;
    return !against || compare(o.remaining, held.size) > 0;
  });
}

/**
 * Keeps the rules that somebody gave themselves while no desk of theirs is open. The door turns every new order down, but one that rests
 * at the venue would still fill: so a limit that stops new trades is counted here too, and once it is reached, or somebody asked for no new
 * trades, their own orders that wait to open something are cancelled under the permission they gave our engine.
 */
export class OwnRuleWatch {
  private readonly days: DayCounter;
  private readonly next = new Map<string, number>();
  private readonly closed = new Map<string, ClosedDay>();
  /** When somebody last signed an order here, by account. */
  private readonly ordered = new Map<string, number>();
  private orderedAskedAt: number | null = null;
  /** What was asked of the venue in the last minute. */
  private asked: { readonly at: number; readonly asks: number }[] = [];
  /** Of an account where nothing new may open: when it was asked last, and what came of it. */
  private readonly shutLooks = new Map<string, { readonly at: number; readonly found: Found }>();
  /** Orders that should be gone: since when each is asked to go, and the day their person was told that they still stand. */
  private readonly standing = new Map<string, { readonly since: Map<string, number>; toldOn: number | null }>();
  private noGlance = false;
  private prices: { readonly marks: Marks; readonly at: number } | null = null;
  private readonly practice = new Map<string, PracticeDay>();
  /** What was booked on practice when no loss held new trades back. */
  private readonly noLoss = new Map<string, string>();
  private after = '';

  constructor(private readonly deps: OwnRuleWatchDeps) {
    this.days = deps.days ?? new DayCounter();
  }

  async tick(): Promise<void> {
    const venue = await this.deps.door.venue();
    const now = this.deps.now();
    const accounts = await this.accounts(venue.venue.id, now);
    for (const kept of [this.next, this.closed, this.practice, this.noLoss])
      for (const id of kept.keys()) if (!accounts.has(id)) kept.delete(id);
    const whos = new Set([...accounts.values()].map((one) => whoOf(one.key)));
    for (const who of this.standing.keys()) if (!whos.has(who)) this.standing.delete(who);
    const due = [...accounts].filter(([id]) => now.getTime() >= (this.next.get(id) ?? 0));
    if (venue.venue.practice) {
      due.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const start = Math.max(
        0,
        due.findIndex(([id]) => id > this.after),
      );
      const turn = [...due.slice(start), ...due.slice(0, start)].slice(0, PRACTICE_PER_TURN);
      this.after = turn.at(-1)?.[0] ?? this.after;
      await Promise.all(
        turn.map(([id, one]) =>
          this.look(id, () =>
            one.pause !== undefined
              ? this.pause(venue, id, one)
              : one.shut === null
                ? this.practiceCount(venue, id, one)
                : this.clear(venue, one.key, { until: one.until }),
          ),
        ),
      );
      return;
    }
    const shut = new Set([...accounts.values()].flatMap((one) => (one.shut === null ? [] : [whoOf(one.key)])));
    for (const who of this.shutLooks.keys()) if (!shut.has(who)) this.shutLooks.delete(who);
    await this.takeTurns(venue, due, now);
  }

  /**
   * Whose turn it is. One price list for everybody says who may have reached a limit, or whose order may have filled, and those go first. The
   * others have their look in turn, and what is left of the minute counts days.
   */
  private async takeTurns(venue: UserVenue, due: readonly (readonly [string, Watched])[], now: Date): Promise<void> {
    if (due.length === 0) return;
    const at = now.getTime();
    const marks = await this.marks(venue, at);
    await this.noteOrdered(venue.venue.id, at);
    const first = due.filter(([id, one]) => one.shut === null && one.pause === undefined && !this.closed.has(id));
    let goesOn = true;
    const take = async (id: string, rank: Turn['rank'], work: () => Promise<number>) => {
      if (goesOn && this.room() > LEAVES[rank]) goesOn = await this.look(id, work);
    };
    // A first look at each says whose day to count first.
    for (const [id, one] of first) await take(id, 2, () => this.visit(venue, id, one, marks));
    const turns = due.flatMap(([id, one]) => this.turnOf(venue, id, one, { at, marks }) ?? []);
    turns.sort((a, b) => a.rank - b.rank || a.counted - b.counted || compare(b.used, a.used));
    for (const { id, rank, work } of turns) await take(id, rank, work);
  }

  private room(): number {
    const from = this.deps.now().getTime() - 60_000;
    this.asked = this.asked.filter((one) => one.at > from);
    return this.asked.reduce((left, one) => left - one.asks, ASKS_PER_MINUTE);
  }

  private asks(asks: number): void {
    this.asked.push({ at: this.deps.now().getTime(), asks });
  }

  private turnOf(venue: UserVenue, id: string, one: Watched, { at, marks }: { at: number; marks: Marks }): Turn | null {
    if (one.shut !== null) {
      const rank = this.rankOfShut(one.key, at);
      // Whoever has reached a limit is helped before the next one is counted.
      return rank && { id, rank, counted: -1, used: ZERO, work: () => this.clear(venue, one.key) };
    }
    if (one.pause !== undefined)
      // Every minute, before the days nobody hurries for, and whoever waited longest first.
      return { id, rank: 3, counted: 1 + (this.next.get(id) ?? 0) / 1e14, used: ZERO, work: () => this.pause(venue, id, one) };
    const limit = one.limit?.active?.limit;
    const kept = this.closed.get(id);
    if (limit === undefined || !kept) return null;
    const since = startOfUtcDay(new Date(at)).getTime();
    // A new day begins with nothing lost, at the prices of the last look.
    const day = kept.since === since ? kept : { ...kept, since, result: ZERO, countedAt: null };
    if (day !== kept) this.closed.set(id, day);
    const loss = lossIn(resultAt(day, marks));
    const age = at - day.lookedAt;
    const { rests } = day;
    const idle = rests?.opening === 0 && !this.orderedSinceRead(one.key, rests.readAt);
    const reached = compare(loss, limit) >= 0;
    const passed = !idle && rests !== null && wentThrough(rests.orders, day.marks, marks);
    const near = isNear(loss, limit) || (!idle && rests !== null && standsAt(rests.orders, marks));
    const rank =
      reached || passed
        ? 1
        : !idle && (near ? age >= NEAR_EVERY_MS : (day.countedAt !== null || rests === null) && age >= LOOK_EVERY_MS)
          ? 2
          : rests === null || toCount(day, at)
            ? 3
            : idle && age >= IDLE_EVERY_MS
              ? 3
              : null;
    if (rank === null) return null;
    return {
      id,
      rank: idle ? 4 : rank,
      // What rests there is read first, because then a price tells when an order may have filled. Who traded today may have lost something that
      // no look shows, and is counted before the others.
      counted:
        rank === 2
          ? day.lookedAt
          : rank === 1 || rests === null
            ? 0
            : isRoutine(day)
              ? at // Its sum is known, so whoever waits for one goes before it.
              : (day.countedAt ?? ((this.ordered.get(one.key.owner.toLowerCase()) ?? 0) >= since ? 1 : 2)),
      used: div(loss, limit === ZERO ? 1n : limit, 'floor'),
      work: () => this.visit(venue, id, one, marks, rank === 3),
    };
  }

  /** What waits there goes at once. Where nothing did, nothing can until another order is signed here. */
  private rankOfShut(key: DailyLossKey, at: number): Turn['rank'] | null {
    const last = this.shutLooks.get(whoOf(key));
    if (!last) return 1;
    const age = at - last.at;
    if (last.found === 'cancelled') return age >= COUNT_EVERY_MS ? 2 : null;
    if (last.found === 'stays') return age >= STANDS_MS ? 3 : null;
    if (last.found === 'not allowed') return age >= UNALLOWED_EVERY_MS ? 3 : null;
    return this.orderedSinceRead(key, last.at) ? 1 : age >= SHUT_EVERY_MS ? 4 : null;
  }

  /** One list for all. Without it nobody goes first, and the looks in turn still find everything. */
  private async marks(venue: UserVenue, at: number): Promise<Marks> {
    if (this.prices && at - this.prices.at < MARKS_EVERY_MS) return this.prices.marks;
    const rows = await venue.perpetualPrices?.().catch(() => null);
    const marks = new Map((rows?.value ?? []).map((p) => [p.symbol, p.markPrice]));
    this.prices = { marks, at };
    return marks;
  }

  private async noteOrdered(venueId: string, at: number): Promise<void> {
    if (this.orderedAskedAt !== null && at - this.orderedAskedAt < ORDERED_EVERY_MS) return;
    const since = this.orderedAskedAt === null ? startOfUtcDay(new Date(at)) : new Date(this.orderedAskedAt - ORDERED_EVERY_MS);
    for (const row of await this.deps.orderedSince(venueId, since))
      if (row.subAccount === null) this.ordered.set(row.owner.toLowerCase(), row.at.getTime());
    this.orderedAskedAt = at;
  }

  /** An order is signed a moment before the venue has it, so one from just before the read can be missing from it too. */
  private orderedSinceRead({ owner }: DailyLossKey, readAt: number): boolean {
    return (this.ordered.get(owner.toLowerCase()) ?? 0) + ORDERED_EVERY_MS > readAt;
  }

  /** An account that shuts gets a name of its own, so that it is looked at right away. */
  private async accounts(venueId: string, now: Date): Promise<Map<string, Watched>> {
    const since = startOfUtcDay(now);
    const [limits, holds, pauses] = await Promise.all([
      this.deps.limits.blocking(venueId, now),
      this.deps.coolDowns.holding(venueId, now),
      this.deps.coolDowns.pausing(venueId, now),
    ]);
    const tomorrow = nextUtcDay(since);
    const held = new Map(holds.map((one) => [`${one.userId}|${one.owner}`, one.until]));
    const all = new Map<string, Watched>();
    for (const row of limits) {
      const who = `${row.userId}|${row.owner}`;
      const limit = inForce(row, now);
      const hold = held.get(who);
      const shut = (hold ?? reachedOn(limit, since))?.toISOString() ?? null;
      held.delete(who);
      all.set(`${who}|${shut ?? ''}`, { key: { userId: row.userId, venueId, owner: row.owner }, limit, shut, until: hold ?? tomorrow });
    }
    for (const { userId, owner, until } of holds)
      if (held.has(`${userId}|${owner}`))
        all.set(`${userId}|${owner}|${until.toISOString()}`, {
          key: { userId, venueId, owner },
          limit: null,
          shut: until.toISOString(),
          until,
        });
    for (const { userId, owner, minutes } of pauses)
      all.set(`${userId}|${owner}|pause`, { key: { userId, venueId, owner }, limit: null, shut: null, until: tomorrow, pause: minutes });
    return all;
  }

  /** False: the venue takes no more of our reads for now, so the rest waits for the next turn of the worker. */
  private async look(id: string, work: () => Promise<number>): Promise<boolean> {
    const at = this.deps.now().getTime();
    this.next.set(id, at + AGAIN_MS);
    try {
      this.next.set(id, at + (await work()));
      return true;
    } catch (err) {
      process.stderr.write(
        logLine({ level: 'warn', msg: 'trade.own_rule_watch.failed', message: err instanceof Error ? err.message : String(err) }),
      );
      // A venue that turned one down for now turns the next one down too. What is wrong with one account holds up nobody else.
      return !(err instanceof VenueRefusalError && err.refusal.retryAfterSeconds !== undefined);
    }
  }

  /**
   * One look at an account, and a count of its day where the look can't explain it. A day that can't be read reaches nothing here: the door
   * turns new orders down meanwhile.
   */
  private async visit(venue: UserVenue, id: string, { key, limit }: Watched, marks: Marks, inTurn = false): Promise<number> {
    if (!limit?.active) return COUNT_EVERY_MS;
    const most = limit.active.limit;
    const now = this.deps.now();
    const at = now.getTime();
    const since = startOfUtcDay(now);
    const account: UserVenueAccount = { venueId: key.venueId, owner: key.owner, subAccount: null };
    this.asks(LOOK);
    const [positions, glance] = await Promise.all([venue.positions(account), this.glance(venue, account)]);
    const look = lookOf(positions.value, glance, limit.asset);
    const before = this.closed.get(id);
    if (!before) {
      // Counted before this service began. What moved since then shows in the look, however long nobody looked.
      const base = await this.deps.limits.countedDay(key);
      const fits = base !== null && base.asset === limit.asset && nothingTraded(base.look, look);
      const goesOn = fits && base.since === since.getTime();
      this.closed.set(id, {
        since: since.getTime(),
        look,
        lookedAt: at,
        marks,
        result: goesOn ? carriedOn(base, look) : openResult(positions.value),
        countedAt: goesOn ? base.countedAt : null,
        quietSince: at,
        changed: goesOn && base.look.cash !== look.cash,
        untradedSince: at,
        base: fits ? base : null,
        alone: true,
        rests: null,
      });
      return 0;
    }
    const same = before.since === since.getTime() && nothingTraded(before.look, look);
    const still = same && before.look.cash === look.cash;
    let day: ClosedDay = {
      ...before,
      since: since.getTime(),
      look,
      lookedAt: at,
      marks,
      // Never counted, and another holding: what is open now says more than what was.
      result: same ? carriedOn(before, look) : before.countedAt === null ? openResult(positions.value) : before.result,
      quietSince: still ? before.quietSince : at,
      changed: before.changed || !still,
      untradedSince: same ? before.untradedSince : at,
    };
    const loss = lossIn(day.result);
    // No money moved since everything that did was read: this is the sum that a count would give.
    const exact = still && !day.changed && day.alone && day.countedAt !== null && day.base?.since === day.since;
    // A price that passed an order is a reason to look. A day is counted for it only if something was traded.
    const count = !same || (inTurn && toCount(day, at)) || (!exact && isNear(loss, most));
    const { rests } = day;
    const paidFor =
      count && (rests !== null || isNear(loss, most)) && !isRoutine(day) ? await this.afterPayments(venue, account, day) : null;
    const known = rests !== null && !this.orderedSinceRead(key, rests.readAt);
    // Near the limit the day is counted at once. Its orders are read before they are cancelled anyway.
    const hurry = count && isNear(loss, most);
    if (!hurry && (!known || (count && !paidFor && at - rests.readAt >= NEAR_EVERY_MS))) {
      day = { ...day, rests: await this.rests(venue, key, account) };
      this.closed.set(id, { ...before, rests: day.rests });
      // Now it's known who has something that could fill, so each waits for a turn of its own to be counted.
      if (!rests && same) return 0;
    }
    if (paidFor) {
      day = { ...day, base: paidFor, result: paidFor.result, countedAt: paidFor.countedAt, changed: false };
      await this.deps.limits.keepCounted(key, paidFor);
    } else if (count) {
      this.asks(COUNT);
      const counted = await this.days.count(venue, account, { asset: limit.asset, since, fresh: true }).catch((error: unknown) => {
        if (error instanceof DayUnreadError) return error.why;
        throw error;
      });
      // A day that can't be counted would be asked for again and again, and the others wait for it.
      if (typeof counted === 'string') return counted === 'unread' ? COUNT_EVERY_MS : LOOK_EVERY_MS;
      const asSeen = sameHolding(counted.positions, look.positions);
      const seen = { ...look, positions: counted.positions };
      // What moved money a moment ago can be missing from the lists, and then nobody goes on from this sum.
      const isWhole = asSeen && counted.alone && look.cash !== null && at - day.quietSince >= LISTED_WITHIN_MS;
      const { result, paid } = counted;
      const base: CountedDay | null = isWhole ? { since: day.since, countedAt: at, asset: limit.asset, look: seen, result, paid } : null;
      day = {
        ...day,
        look: seen,
        result,
        countedAt: at,
        untradedSince: day.changed ? day.quietSince : day.untradedSince,
        changed: !asSeen,
        alone: counted.alone,
        base,
      };
      await this.deps.limits.keepCounted(key, base);
      this.closed.set(id, day);
      if (compare(counted.loss, most) < 0) return AGAIN_MS;
      await this.deps.limits.noteReached(key, now, since);
      return this.clear(venue, key);
    }
    this.closed.set(id, day);
    if ((!exact && !paidFor) || compare(lossIn(day.result), most) < 0) return AGAIN_MS;
    await this.deps.limits.noteReached(key, now, since);
    // The orders were read after the last trade and the last order signed here, so they stand as they were read, and nobody has to ask again before they go.
    const stands = day.rests && day.rests.readAt >= day.untradedSince && !this.orderedSinceRead(key, day.rests.readAt);
    return this.clear(venue, key, undefined, stands ? day.rests?.orders : undefined);
  }

  /** The day at this look without reading its fills again. Null: more than funding moved it, or nobody can tell, so it is counted whole. */
  private async afterPayments(
    venue: UserVenue,
    account: UserVenueAccount,
    { base, look, since, alone }: ClosedDay,
  ): Promise<CountedDay | null> {
    if (!base || !alone || !venue.fundingPayments || !nothingTraded(base.look, look)) return null;
    const isToday = base.since === since;
    const from = isToday ? base : { ...base, since, paid: ZERO };
    const day = { asset: base.asset, since: new Date(since) };
    try {
      let { paid } = from;
      if (base.look.cash !== look.cash) {
        this.asks(PAYMENTS);
        paid = paidIn((await venue.fundingPayments(account, day.since)).value, base.asset);
      }
      const next = afterPayments(from, look, paid);
      if (!next || isToday) return next;
      // Held since the day before: this day counts from the price it began with.
      return { ...next, result: add(await this.days.carriedOver(venue, look.positions, day), paid), countedAt: this.deps.now().getTime() };
    } catch (error) {
      // The whole count reads the same lists, and says why where one of them can't be read.
      if (error instanceof DayUnreadError) return null;
      throw error;
    }
  }

  private async glance(venue: UserVenue, account: UserVenueAccount) {
    if (!venue.balanceGlance || this.noGlance) return null;
    try {
      return (await venue.balanceGlance(account)).value;
    } catch (error) {
      if (!isNotOfferedError(error)) throw error;
      this.noGlance = true;
      return null;
    }
  }

  /** What rests there. Somebody who never placed an order here has none that we could cancel, and the venue isn't asked. */
  private async rests(venue: UserVenue, key: DailyLossKey, account: UserVenueAccount): Promise<ClosedDay['rests']> {
    const readAt = this.deps.now().getTime();
    const ours = new Set(
      (await this.deps.door.placedOrderKeys(engineActor(key.userId, 'none'), account)).map((one) => one.venueClientOrderId.toLowerCase()),
    );
    if (ours.size === 0) return { orders: [], opening: 0, readAt };
    this.asks(ORDERS);
    const [orders, markets] = await Promise.all([venue.openOrders(account), venue.markets(null)]);
    const spot = new Set(markets.value.filter((one) => one.kind === 'spot').map((one) => one.symbol));
    // A way out of today's position opens one once that is gone, so what is held now doesn't count here.
    const opening = waitingEntries(orders.value, [], (symbol) => spot.has(symbol)).filter((o) =>
      ours.has(o.venueClientOrderId?.toLowerCase() ?? ''),
    );
    return { orders: orders.value, opening: opening.length, readAt };
  }

  /** A loss starts the pause at the venue, so its fills are asked. The door turns new orders down for as long. */
  private async pause(venue: UserVenue, id: string, { key, pause: minutes = 0 }: Watched): Promise<number> {
    const again = venue.venue.practice ? 0 : COUNT_EVERY_MS;
    if (!venue.venue.practice) this.asks(PAUSE);
    const now = this.deps.now();
    const account: UserVenueAccount = { venueId: key.venueId, owner: key.owner, subAccount: null };
    // On practice a loss is booked, so without a new booking there is none: the fills are read once for each.
    const booked = venue.venue.practice ? await venue.positions(account, { fresh: true }) : null;
    const seen = booked?.practiceRevision === undefined ? null : `${booked.account ?? ''} ${booked.practiceRevision} ${minutes}`;
    if (seen !== null && this.noLoss.get(id) === seen) return again;
    const loss = coolingSince((await venue.fills(account, new Date(now.getTime() - minutes * 60_000))).value, minutes, now);
    if (!loss) {
      if (seen !== null) this.noLoss.set(id, seen);
      return again;
    }
    const until = endOf(loss, minutes);
    const wait = await this.clear(venue, key, venue.venue.practice ? { until } : undefined);
    // The next loss can come right after this pause.
    return Math.min(wait, Math.max(again, until.getTime() - this.deps.now().getTime()));
  }

  /** A zero delay means the next turn of the worker. Even a flat account can have traded in between. */
  private async practiceCount(venue: UserVenue, id: string, { key, limit }: Watched): Promise<number> {
    if (limit?.active?.mode !== 'blocking') return COUNT_EVERY_MS;
    const now = this.deps.now();
    const since = startOfUtcDay(now);
    const account = { venueId: key.venueId, owner: key.owner, subAccount: null };
    const read = await venue.positions(account, { fresh: true });
    if (read.asOf < since || !currentFigures(venue, read, this.deps.now())) return 0;
    const kept = this.practice.get(id);
    let loss: Amount;
    if (
      kept &&
      kept.account === read.account &&
      kept.revision === read.practiceRevision &&
      kept.asset === limit.asset &&
      kept.counted >= since.getTime() &&
      now.getTime() - kept.counted < COUNT_EVERY_MS
    ) {
      loss = kept.lossAt(read.value);
    } else {
      const day = await this.days.count(venue, account, { asset: limit.asset, since, practicePositions: read }).catch((error: unknown) => {
        if (error instanceof DayUnreadError && error.why === 'unread') return null;
        throw error;
      });
      // Where a day counts for the whole person, a price on another account of theirs can be a little older than the ones here.
      const oldest = this.deps.days ? now.getTime() - COUNT_EVERY_MS : read.asOf.getTime();
      if (!day || day.asOf.getTime() < oldest) return 0;
      loss = day.loss;
      if (day.lossAt && read.account !== undefined && read.practiceRevision !== undefined)
        this.practice.set(id, {
          account: read.account,
          revision: read.practiceRevision,
          asset: limit.asset,
          counted: now.getTime(),
          lossAt: day.lossAt,
        });
    }
    if (compare(loss, limit.active.limit) < 0) return 0;
    // A copy or a booking during the read can mix two histories. Recheck before making a reached limit stick for the day.
    const [latest, rule] = await Promise.all([venue.positions(account, { fresh: true }), this.deps.limits.get(key)]);
    const at = this.deps.now();
    const active = rule && inForce(rule, at).active;
    if (
      at >= nextUtcDay(since) ||
      !sameBooking(read, latest) ||
      !currentFigures(venue, read, at) ||
      !currentFigures(venue, latest, at) ||
      active?.mode !== 'blocking' ||
      rule?.asset !== limit.asset ||
      active.limit !== limit.active.limit
    )
      return 0;
    await this.deps.limits.noteReached(key, at, since);
    return this.clear(venue, key, { until: nextUtcDay(since), before: latest });
  }

  /** When to look again: soon while something still waits, and now and then once nothing does. */
  private async clear(
    venue: UserVenue,
    key: DailyLossKey,
    practice?: { readonly until: Date; readonly before?: Positions },
    /** What rests there, where nothing was traded since it was read. */
    resting?: readonly UserVenueOrder[],
  ): Promise<number> {
    const account: UserVenueAccount = { venueId: key.venueId, owner: key.owner, subAccount: null };
    const at = this.deps.now().getTime();
    const found = (what: Found) => practice || this.shutLooks.set(whoOf(key), { at, found: what });
    this.shutLooks.delete(whoOf(key));
    if (!practice && !resting) this.asks(ORDERS);
    // Bracket the waiting orders with the same booking so a reduction is judged against the position it belongs to.
    const before = practice && (practice.before ?? (await venue.positions(account, { fresh: true })));
    const waitingOrders: Promise<AsOf<readonly UserVenueOrder[]>> = resting
      ? Promise.resolve({ value: resting, asOf: this.deps.now(), venueId: key.venueId })
      : venue.openOrders(account);
    const [orders, held, markets] = await Promise.all([
      waitingOrders,
      before ? waitingOrders.then(() => venue.positions(account, { fresh: true })) : venue.positions(account),
      // What an account pays there weighs as much as its orders, and nobody asks for it here.
      venue.markets(null),
    ]);
    if (before && (!sameBooking(before, held) || orders.account !== held.account || orders.asOf < before.asOf)) return 0;
    const spot = new Set(markets.value.filter((one) => one.kind === 'spot').map((one) => one.symbol));
    const waiting = waitingEntries(orders.value, held.value, (symbol) => spot.has(symbol));
    if (waiting.length === 0) {
      found('nothing');
      this.standing.delete(whoOf(key));
      return CLEAR_EVERY_MS;
    }
    const actor = engineActor(key.userId, 'none');
    const ours = new Map(
      (await this.deps.door.placedOrderKeys(actor, account)).map((one) => [one.venueClientOrderId.toLowerCase(), one.clientOrderKey]),
    );
    // On practice there is no other place where an order could have come from. At a real exchange one that wasn't placed here is left alone.
    const allTheirs = venue.venue.practice === true;
    const mine = waiting.flatMap((o): Going[] => {
      const name = o.venueClientOrderId?.toLowerCase();
      if (name === undefined) return [];
      const clientOrderKey = ours.get(name);
      const going = { owner: key.owner, symbol: o.symbol, order: o };
      if (clientOrderKey !== undefined) return [{ ...going, clientOrderKey }];
      return allTheirs ? [{ ...going, clientOrderKey: `copied:${name}`, copied: name }] : [];
    });
    if (mine.length === 0) {
      found('nothing');
      this.standing.delete(whoOf(key));
      return CLEAR_EVERY_MS;
    }
    const signing = await this.deps.keys.signingKeyFor({ ...key, kind: 'protections' }, { venue, allowStoppedForCancel: true });
    if (!signing) {
      // What was read before may be gone by now. Only orders that were just read are told of.
      if (resting) return AGAIN_MS;
      found('not allowed');
      await this.tellStays(key, mine);
      return UNALLOWED_EVERY_MS;
    }
    const since = this.askedToGo(key, mine, at);
    const gone = new Set<string>();
    const left: Going[] = [];
    const stays: Going[] = [];
    let failed: unknown = null;
    const taken = practice ? 1 : cancelsTakenTogether(venue.venue);
    for (let from = 0; taken > 1 && from < mine.length; from += taken) {
      const some = mine.slice(from, from + taken);
      // What the exchange didn't take as one is asked for one by one below. A cancel that is asked twice still cancels once.
      const answer =
        some.length > 1 ? await this.cancelTogether(actor, { owner: key.owner, going: some }, signing).catch(() => null) : null;
      if (answer?.outcome.definite && answer.outcome.accepted) for (const one of some) gone.add(one.clientOrderKey);
    }
    for (const one of mine.filter(({ clientOrderKey }) => !gone.has(clientOrderKey))) {
      if (practice && this.deps.now() >= practice.until) return 0;
      try {
        const answer = await this.cancel(actor, one, signing);
        if (answer !== 'gave up' && answer.outcome.definite && answer.outcome.accepted) continue;
        left.push(one);
        if (answer === 'gave up') stays.push(one);
        else if (at - (since.get(one.clientOrderKey) ?? at) >= STANDS_MS) stays.push(one);
      } catch (error) {
        // One that can't be asked for holds up none of the others.
        failed ??= error;
        left.push(one);
        if (at - (since.get(one.clientOrderKey) ?? at) >= STANDS_MS) stays.push(one);
      }
    }
    if (left.length > 0 && stays.length === left.length && !resting) {
      await this.tellStays(key, stays);
      found('stays');
      if (failed === null) return STANDS_MS;
    }
    if (failed !== null) throw failed;
    // The venue took them all. It can show one for a moment longer, and that is no reason to cancel it again.
    if (left.length === 0) found('cancelled');
    return left.length === 0 && !practice ? COUNT_EVERY_MS : AGAIN_MS;
  }

  /** Since when each of these is asked to go. One that is gone is forgotten. */
  private askedToGo(key: DailyLossKey, orders: readonly Going[], at: number): ReadonlyMap<string, number> {
    const before = this.standing.get(whoOf(key));
    const since = new Map(orders.map((one) => [one.clientOrderKey, before?.since.get(one.clientOrderKey) ?? at]));
    this.standing.set(whoOf(key), { since, toldOn: before?.toldOn ?? null });
    return since;
  }

  /**
   * Once a day for as long as they stand. Told before it is written down, and a service that stopped in between tells it again under the same
   * name, so the person still reads it once.
   */
  private async tellStays(key: DailyLossKey, orders: readonly Going[]): Promise<void> {
    const [first] = orders;
    if (!first) return;
    const now = this.deps.now();
    const today = startOfUtcDay(now);
    this.askedToGo(key, orders, now.getTime());
    const standing = this.standing.get(whoOf(key));
    if (!standing || standing.toldOn === today.getTime()) return;
    const names = orders.map((one) => one.clientOrderKey).sort();
    const print = createHash('sha256')
      .update(JSON.stringify([key.venueId, key.owner, ...names]))
      .digest('hex')
      .slice(0, 32);
    try {
      await this.deps.tellStays({
        noticeKey: `order-stays:${key.userId}:${today.toISOString().slice(0, 10)}:${print}`,
        userId: key.userId,
        symbol: first.symbol,
        side: first.order.side,
        amount: formatAmount(first.order.remaining),
        price: formatAmount(first.order.trigger?.price ?? first.order.price),
        orders: orders.length,
        raisedAt: now.toISOString(),
      });
      standing.toldOn = today.getTime();
    } catch (error) {
      process.stderr.write(
        logLine({
          level: 'warn',
          msg: 'trade.own_rule_watch.tell_failed',
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  private async cancel(
    actor: Principal,
    { owner, symbol, clientOrderKey, copied }: Going,
    { signer, key }: NonNullable<Awaited<ReturnType<ServerAgentKeys['signingKeyFor']>>>,
  ): Promise<SubmitAnswer | 'gave up'> {
    const { door } = this.deps;
    const prefix = `own-rule-cancel:${clientOrderKey}:`;
    const tries = await door.storedByPrefix(actor, prefix);
    const lost = tries.find((one) => one.signature && !one.lastOutcome?.definite);
    // The same signed cancel goes out again: a second one could only say what the first already did.
    if (lost?.signature) return this.send(actor, lost.businessKey, lost.signature);
    if (tries.length >= MOST_TRIES) return 'gave up';
    const { actionKey, prepared } = await door.prepare(
      actor,
      {
        owner,
        actionKey: `${prefix}${tries.length + 1}`,
        signer: { role: 'agent', address: key.agentAddress },
        intent: copied
          ? { kind: 'cancel_orders', orders: [{ symbol, venueClientOrderId: copied }] }
          : { kind: 'cancel_order', symbol, clientOrderKey },
      },
      { protectionEngine: true },
    );
    return this.send(actor, actionKey, await signForEngine(signer, prepared));
  }

  /** All of them in one action, so that somebody's twentieth order waits no longer than their first. Null: this was tried already. */
  private async cancelTogether(
    actor: Principal,
    { owner, going }: { readonly owner: string; readonly going: readonly Going[] },
    { signer, key }: NonNullable<Awaited<ReturnType<ServerAgentKeys['signingKeyFor']>>>,
  ): Promise<SubmitAnswer | null> {
    const { door } = this.deps;
    const orders = going.flatMap(({ symbol, order }) =>
      order.venueClientOrderId ? [{ symbol, venueClientOrderId: order.venueClientOrderId.toLowerCase() }] : [],
    );
    const names = orders.map((o) => o.venueClientOrderId).sort();
    const businessKey = `own-rule-cancels:${createHash('sha256').update(names.join()).digest('hex').slice(0, 32)}`;
    const [tried] = await door.storedByPrefix(actor, businessKey);
    if (tried) return tried.signature && !tried.lastOutcome?.definite ? this.send(actor, tried.businessKey, tried.signature) : null;
    const { actionKey, prepared } = await door.prepare(
      actor,
      {
        owner,
        actionKey: businessKey,
        signer: { role: 'agent', address: key.agentAddress },
        intent: { kind: 'cancel_orders', orders },
      },
      { protectionEngine: true },
    );
    return this.send(actor, actionKey, await signForEngine(signer, prepared));
  }

  private async send(actor: Principal, actionKey: string, signature: VenueSignature): Promise<SubmitAnswer> {
    return inOrderLane(() => this.deps.door.submit(actor, actionKey, signature, { protectionEngine: true }));
  }
}
