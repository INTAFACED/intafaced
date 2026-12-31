import type { Principal } from '@intafaced/auth';
import { compare, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenue, UserVenueAccount, UserVenueOrder, UserVenuePosition, VenueSignature } from '@intafaced/venue-contracts';
import { AccountPace } from './account-pace.js';
import { coolingSince, endOf } from './cool-down.js';
import type { CoolDownStore } from './cool-down-store.js';
import { DayCounter, DayUnreadError, nextUtcDay, startOfUtcDay } from './daily-loss.js';
import { inForce, reachedOn } from './daily-loss-limit.js';
import type { DailyLossKey, DailyLossLimitStore, DailyLossRecord } from './daily-loss-limit-store.js';
import { engineActor, restsStill, signForEngine } from './protections.js';
import type { ServerAgentKeys } from './server-agent-keys.js';
import type { UserVenueDoor } from './user-venue-door.js';
import { inOrderLane } from './venue-lane.js';

/**
 * Counting a day is the dearest look there is, and it shares what the venue allows with every other job of ours. So only this many accounts
 * a minute are looked at, and one with nothing open is counted again now and then. An open desk counts for itself, and the door always does.
 */
const LOOKED_AT_PER_MINUTE = 4;
/** Practice has a local book. Share each existing worker turn across a bounded part of the queue. */
const PRACTICE_PER_TURN = 4;
const COUNT_EVERY_MS = 60_000;
const FLAT_KEEPS_MS = 5 * 60_000;
const CLEAR_EVERY_MS = 5 * 60_000;
const AGAIN_MS = 10_000;
/** Somebody may give the permission at any moment. */
const UNALLOWED_EVERY_MS = 60_000;
/** How often one order is asked to go before a person has to look at it. */
const MOST_TRIES = 5;

export interface OwnRuleWatchDeps {
  readonly door: Pick<UserVenueDoor, 'venue' | 'placedOrderKeys' | 'storedByPrefix' | 'prepare' | 'submit'>;
  readonly limits: Pick<DailyLossLimitStore, 'blocking' | 'noteReached' | 'get'>;
  readonly coolDowns: Pick<CoolDownStore, 'holding' | 'pausing'>;
  readonly keys: Pick<ServerAgentKeys, 'signingKeyFor'>;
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
  private readonly pace: AccountPace;
  private readonly next = new Map<string, number>();
  /** Accounts that had nothing open when they were counted last, and when that was: without a fill their day stays as it is. */
  private readonly flat = new Map<string, number>();
  private readonly practice = new Map<string, PracticeDay>();
  /** What was booked on practice when no loss held new trades back. */
  private readonly noLoss = new Map<string, string>();
  private after = '';

  constructor(private readonly deps: OwnRuleWatchDeps) {
    this.days = deps.days ?? new DayCounter();
    this.pace = new AccountPace(LOOKED_AT_PER_MINUTE, deps.now);
  }

  async tick(): Promise<void> {
    const venue = await this.deps.door.venue();
    const now = this.deps.now();
    const accounts = await this.accounts(venue.venue.id, now);
    for (const kept of [this.next, this.flat, this.practice, this.noLoss])
      for (const id of kept.keys()) if (!accounts.has(id)) kept.delete(id);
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
              ? this.pause(venue, id, one.key, one.pause)
              : one.shut === null
                ? this.practiceCount(venue, id, one)
                : this.clear(venue, one.key, { until: one.until }),
          ),
        ),
      );
      return;
    }
    for (const [id, one] of due) if (one.shut !== null) await this.look(id, () => this.clear(venue, one.key));
    const open = due.filter(([, one]) => one.shut === null);
    for (const [id, one] of this.pace.take(open, ([id]) => id).due)
      await this.look(id, () => (one.pause === undefined ? this.count(venue, id, one) : this.pause(venue, id, one.key, one.pause)));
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

  private async look(id: string, work: () => Promise<number>): Promise<void> {
    const at = this.deps.now().getTime();
    this.next.set(id, at + AGAIN_MS);
    try {
      this.next.set(id, at + (await work()));
    } catch (err) {
      process.stderr.write(
        `${JSON.stringify({ level: 'warn', msg: 'trade.own_rule_watch.failed', message: err instanceof Error ? err.message : String(err) })}\n`,
      );
    }
  }

  /** A day that can't be read reaches nothing here: the door turns new orders down meanwhile. */
  private async count(venue: UserVenue, id: string, { key, limit }: Watched): Promise<number> {
    if (!limit?.active) return COUNT_EVERY_MS;
    const now = this.deps.now();
    const since = startOfUtcDay(now);
    const account: UserVenueAccount = { venueId: key.venueId, owner: key.owner, subAccount: null };
    const open = (await venue.positions(account)).value.length > 0;
    const counted = this.flat.get(id);
    if (!open && counted !== undefined && counted >= since.getTime() && now.getTime() - counted < FLAT_KEEPS_MS) return COUNT_EVERY_MS;
    const { loss } = await this.days.count(venue, account, { asset: limit.asset, since });
    if (open) this.flat.delete(id);
    else this.flat.set(id, now.getTime());
    if (compare(loss, limit.active.limit) < 0) return COUNT_EVERY_MS;
    await this.deps.limits.noteReached(key, now, since);
    return this.clear(venue, key);
  }

  /** A loss starts the pause at the venue, so its fills are asked. The door turns new orders down for as long. */
  private async pause(venue: UserVenue, id: string, key: DailyLossKey, minutes: number): Promise<number> {
    const again = venue.venue.practice ? 0 : COUNT_EVERY_MS;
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
  ): Promise<number> {
    const account: UserVenueAccount = { venueId: key.venueId, owner: key.owner, subAccount: null };
    // Bracket the waiting orders with the same booking so a reduction is judged against the position it belongs to.
    const before = practice && (practice.before ?? (await venue.positions(account, { fresh: true })));
    const waitingOrders = venue.openOrders(account);
    const [orders, held, markets] = await Promise.all([
      waitingOrders,
      before ? waitingOrders.then(() => venue.positions(account, { fresh: true })) : venue.positions(account),
      venue.markets(account),
    ]);
    if (before && (!sameBooking(before, held) || orders.account !== held.account || orders.asOf < before.asOf)) return 0;
    const spot = new Set(markets.value.filter((one) => one.kind === 'spot').map((one) => one.symbol));
    const waiting = waitingEntries(orders.value, held.value, (symbol) => spot.has(symbol));
    if (waiting.length === 0) return CLEAR_EVERY_MS;
    const actor = engineActor(key.userId, 'none');
    const ours = new Map(
      (await this.deps.door.placedOrderKeys(actor, account)).map((one) => [one.venueClientOrderId.toLowerCase(), one.clientOrderKey]),
    );
    const mine = waiting.flatMap((o) => {
      const clientOrderKey = ours.get(o.venueClientOrderId?.toLowerCase() ?? '');
      return clientOrderKey === undefined ? [] : [{ owner: key.owner, symbol: o.symbol, clientOrderKey }];
    });
    if (mine.length === 0) return CLEAR_EVERY_MS;
    const signing = await this.deps.keys.signingKeyFor({ ...key, kind: 'protections' }, { venue, allowStoppedForCancel: true });
    if (!signing) return UNALLOWED_EVERY_MS;
    for (const one of mine) {
      if (practice && this.deps.now() >= practice.until) return 0;
      await this.cancel(actor, one, signing);
    }
    return AGAIN_MS;
  }

  private async cancel(
    actor: Principal,
    { owner, symbol, clientOrderKey }: { readonly owner: string; readonly symbol: string; readonly clientOrderKey: string },
    { signer, key }: NonNullable<Awaited<ReturnType<ServerAgentKeys['signingKeyFor']>>>,
  ): Promise<void> {
    const { door } = this.deps;
    const prefix = `own-rule-cancel:${clientOrderKey}:`;
    const tries = await door.storedByPrefix(actor, prefix);
    const lost = tries.find((one) => one.signature && !one.lastOutcome?.definite);
    // The same signed cancel goes out again: a second one could only say what the first already did.
    if (lost?.signature) return this.send(actor, lost.businessKey, lost.signature);
    if (tries.length >= MOST_TRIES) return;
    const { actionKey, prepared } = await door.prepare(
      actor,
      {
        owner,
        actionKey: `${prefix}${tries.length + 1}`,
        signer: { role: 'agent', address: key.agentAddress },
        intent: { kind: 'cancel_order', symbol, clientOrderKey },
      },
      { protectionEngine: true },
    );
    await this.send(actor, actionKey, await signForEngine(signer, prepared));
  }

  private async send(actor: Principal, actionKey: string, signature: VenueSignature): Promise<void> {
    await inOrderLane(() => this.deps.door.submit(actor, actionKey, signature, { protectionEngine: true }));
  }
}
