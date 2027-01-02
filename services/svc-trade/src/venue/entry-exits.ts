import { logLine } from '@intafaced/feature-kit';
import { randomUUID } from 'node:crypto';
import { add, compare, formatAmount, max, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import type { EventBus } from '@intafaced/events';
import { sleep } from '@intafaced/contracts/sleep';
import type { entryExitSchema } from '@intafaced/contracts/trade-entry-exits-procedures';
import {
  actionKeyOfEntry,
  entryWithExitsOf,
  exitKeyBesideEntry,
  triggerFiresAbove,
  VenueRefusalError,
  venueClientOrderId,
  waitsToEnter,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueMarket,
  type UserVenueOrder,
  type VenueSubmitOutcome,
  type VenueTrigger,
} from '@intafaced/venue-contracts';
import type { z } from 'zod';
import { passes, passesUnsent, tryAgain, type Missed } from './door-refusal.js';
import type { EntryExit, EntryExitStore } from './entry-exit-store.js';
import { stopWorstPrice } from './close-slippage.js';
import { admitEngineOrder, engineActor, restsStill, signForEngine, type EngineGates } from './protections.js';
import type { ServerAgentKeys } from './server-agent-keys.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import { inOrderLane } from './venue-lane.js';

const ENTRY_READ_MS = 5_000;
/** While the exchange's own price stream says that nobody traded at its price, an entry can't have filled: this look only makes sure. */
const QUIET_READ_MS = 30_000;
/** So late that the look leaves with the orders: what filled has no stop until somebody looks. */
const LATE_MS = 10_000;
const ENTRY_LANDS_MS = 60_000;
/** External: Hyperliquid takes a signed action until its nonce is two days old. */
const SIGNED_LASTS_MS = 2 * 24 * 60 * 60 * 1000;
const UNAPPROVED_READ_MS = 15_000;
/** Longer than a venue client answers an order's state from its last read (2 seconds on Hyperliquid). */
const ORDER_READ_LASTS_MS = 3_000;
const FREEZE_AGAIN_MS = 400;
const FAILED_SHOWN_MS = 24 * 60 * 60 * 1000;
/** A no that passes is mostly over within a second or two. Somebody whose part still has no stop after this hears it. */
const TELL_AFTER_MS = 5_000;

export type EntryExitView = z.output<typeof entryExitSchema>;

export interface EntryExitNotices {
  /** `open`: what filled stands without this stop, and our engine still tries to set it. `not_allowed`: it may not, so the person has to act. */
  failed(exit: EntryExit, moment?: 'open' | 'not_allowed'): Promise<void>;
}

export function busEntryExitNotices(bus: Pick<EventBus, 'publish'>): EntryExitNotices {
  return {
    async failed(e, moment) {
      const exitKey = `entry-exit:${e.id}${moment ? `:${moment}` : ''}`;
      await bus.publish(
        'venueExitFailed',
        {
          exitKey,
          userId: e.userId,
          symbol: e.symbol,
          kind: e.kind,
          triggerPrice: formatAmount(e.triggerPrice),
          unprotected: formatAmount(e.unprotected),
          ...(moment === 'open' ? { stillTrying: 'to_set' as const } : {}),
        },
        { idempotencyKey: exitKey },
      );
    },
  };
}

type Kept = 'status' | 'unprotected' | 'failure' | 'createdAt';

interface RefusedPart {
  readonly trigger: boolean;
  readonly price: Amount;
  readonly why: string;
  /** The tries in a row that were refused for now. Null: the last no is a lasting one. */
  readonly missed: Missed | null;
}

interface ClosedPart {
  readonly from: Amount;
  readonly to: Amount;
}

interface Covered {
  readonly lastTriggerId: string | null;
  readonly covered: Amount;
  readonly closed: readonly ClosedPart[];
  readonly sent: number;
  readonly refused: RefusedPart | null;
}

type Protected = 'done' | 'closed' | 'unapproved';

interface VenueAt {
  readonly venue: UserVenue;
  readonly account: UserVenueAccount;
}

/** The engine's cover of the parts an entry fills in, kept before the entry leaves so that a fill always finds it. */
export interface PartsCover {
  readonly save: (prepared: PreparedVenueAction, actionKey?: string) => Promise<void>;
  readonly settle: (sent: { readonly actionKey: string; readonly outcome: VenueSubmitOutcome }) => Promise<void>;
}

export interface EntryExitsDeps extends EngineGates {
  readonly door: UserVenueDoor;
  readonly store: EntryExitStore;
  readonly watchPractice?: boolean;
  readonly keys: ServerAgentKeys;
  readonly notices: EntryExitNotices;
  readonly closeSlippageBps: number | null;
  readonly now: () => Date;
}

const entryId = ({ userId, venueId, owner, entryKey }: EntryExit) => `${userId}|${venueId}|${owner}|${entryKey}`;

export class VenueEntryExits {
  private readonly watches = new Map<string, () => void>();
  /** How each watched entry stood at its last read: one that waited for its price rests at its limit once it fired. */
  private readonly watched = new Map<string, UserVenueOrder>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly queued = new Set<string>();
  private readonly nextRead = new Map<string, number>();
  private readonly lastRead = new Map<string, number>();
  /** When the price last got to it. Some of it may have filled, until a look that is newer than what the venue client still holds says no. */
  private readonly reached = new Map<string, number>();
  /** Nobody hears its trades. The book alone doesn't tell of a part that filled. */
  private readonly deaf = new Set<string>();
  private readonly positionGone = new Set<string>();
  private readonly goneSince = new Map<string, number>();
  /** Turned away before anything was sent, so no order tells of it. */
  private readonly heldUp = new Map<string, Missed>();
  private readonly toldOpen = new Set<string>();

  constructor(private readonly deps: EntryExitsDeps) {}

  save(exit: Omit<EntryExit, 'id' | Kept>): Promise<EntryExit> {
    return this.deps.store.createOnce({
      ...exit,
      id: randomUUID(),
      status: 'waiting',
      unprotected: ZERO,
      failure: null,
      createdAt: this.deps.now(),
    });
  }

  /**
   * External: Hyperliquid stands the exits of a resting entry only once it has filled whole, so our engine covers each part that
   * fills before that, under the agent permission.
   */
  coverParts(principal: Principal, region: string): PartsCover {
    const rows = (prepared: PreparedVenueAction) => waitingExitsOf(prepared).map((exit) => ({ userId: principal.userId, region, ...exit }));
    const savedByKey = new Map<string, PreparedVenueAction>();
    const keyOf = (prepared: PreparedVenueAction, actionKey?: string): string | null =>
      actionKey ??
      (prepared.intent.kind === 'place_orders'
        ? prepared.intent.actionKey
        : prepared.intent.kind === 'place_order'
          ? prepared.intent.clientOrderKey
          : null);
    return {
      save: async (prepared, actionKey) => {
        if (prepared.intent.kind === 'place_order' && prepared.intent.exitsOnFill) await this.assertMaySet(principal.userId, prepared);
        const key = keyOf(prepared, actionKey);
        if (key !== null) savedByKey.set(key, prepared);
        for (const row of rows(prepared)) await this.save(row);
      },
      settle: async ({ actionKey, outcome }) => {
        const cached = savedByKey.get(actionKey);
        savedByKey.delete(actionKey);
        const alone = cached?.intent.kind === 'place_order';
        const uncertain = !outcome.definite || (outcome.accepted && !outcome.legs?.length && !alone);
        if (uncertain && (!cached || !this.deps.watchPractice)) return;
        const prepared = cached ?? (await this.deps.door.stored(principal, actionKey))?.prepared;
        if (!prepared) return;
        if (
          prepared.intent.kind === 'cancel_orders' ||
          prepared.intent.kind === 'cancel_order' ||
          (this.deps.watchPractice && prepared.intent.kind === 'replace_order')
        ) {
          await this.afterCancel(principal.userId, prepared);
          return;
        }
        const planned = rows(prepared);
        if (planned.length === 0) return;
        const said = outcome.definite && outcome.accepted ? outcome : null;
        const [entry, ...exits] = alone && said ? [said] : (said?.legs ?? []);
        const practice = this.deps.watchPractice && (await this.deps.door.venue()).venue.practice;
        let waiting: EntryExit | undefined;
        for (const [i, row] of planned.entries()) {
          const refused = (outcome.definite && !outcome.accepted) || entry?.accepted === false || exits[i]?.accepted === false;
          // The venue holds the exits of a group once it filled. It never heard of those of an entry that left alone.
          const stands = !alone && entry?.accepted === true && entry.order !== null && !restsStill(entry.order);
          if (refused || (stands && !practice)) {
            await this.deps.store.end((await this.save(row)).id, this.deps.now(), { status: refused ? 'cancelled' : 'set' });
          } else if (practice) waiting ??= await this.save(row);
        }
        if (waiting) await this.check(waiting);
      },
    };
  }

  /** An entry whose stop only we can set doesn't leave while we may not set it. */
  private async assertMaySet(userId: string, { account }: PreparedVenueAction): Promise<void> {
    const venue = await this.deps.door.venue();
    if ((await this.deps.keys.statusOnVenue({ userId, kind: 'protections', venue, account })).approved) return;
    throw new UserVenueDoorError(
      'this order waits for its price, and its stop is set by us once it fills: allow that first. Nothing was sent',
      'trade.entry_exits_not_allowed',
      409,
    );
  }

  /**
   * An exit cancelled alone ends its own row and leaves the other. The last fill may have raced the cancel of an entry: that entry
   * keeps its own cover even if a new one follows immediately.
   */
  private async afterCancel(userId: string, prepared: PreparedVenueAction) {
    const { intent, account } = prepared;
    const ids = new Set(intent.kind === 'replace_order' ? [intent.venueClientOrderId.toLowerCase()] : cancelledIds(prepared));
    const rows = (await this.deps.store.listForOwner({ userId, ...account }, this.deps.now())).filter((row) => row.status === 'waiting');
    const venue = await this.deps.door.venue();
    for (const row of rows) {
      const exitId = ownExitId(row);
      if (exitId === null || !ids.has(exitId)) continue;
      await this.endIfTakenOff(row, { venue, account });
    }
    if (!this.deps.watchPractice || !venue.venue.practice) return;
    for (const row of rows) {
      if (ids.delete(venueClientOrderId(row.venueId, row.entryKey).toLowerCase())) await this.check(row);
    }
  }

  async list(principal: Principal, owner: string): Promise<{ exits: EntryExitView[] }> {
    const account = await this.deps.door.account(owner);
    const failedSince = new Date(this.deps.now().getTime() - FAILED_SHOWN_MS);
    const rows = await this.deps.store.listForOwner(
      { userId: principal.userId, venueId: account.venueId, owner: account.owner },
      failedSince,
    );
    return {
      exits: rows.flatMap((r) =>
        r.status === 'waiting' || r.status === 'failed'
          ? [
              {
                id: r.id,
                symbol: r.symbol,
                kind: r.kind,
                triggerPrice: formatAmount(r.triggerPrice),
                status: r.status,
                unprotected: formatAmount(r.unprotected),
                failure: r.failure,
                venueHolds: exitKeyBesideEntry(r.entryKey, r.kind) !== null,
                entryId: venueClientOrderId(r.venueId, r.entryKey),
              },
            ]
          : [],
      ),
    };
  }

  /** How many stops and targets wait for their entry to fill. Once it does, the agent has to be allowed to set them. */
  async waitingFor(userId: string, owner: string): Promise<number> {
    const { venueId, owner: of } = await this.deps.door.account(owner);
    const rows = await this.deps.store.listForOwner({ userId, venueId, owner: of }, this.deps.now());
    return rows.filter((row) => row.status === 'waiting').length;
  }

  async tick(): Promise<void> {
    const entries = new Map<string, EntryExit[]>();
    for (const row of await this.deps.store.waiting()) {
      const key = entryId(row);
      entries.set(key, [...(entries.get(key) ?? []), row]);
    }
    for (const seen of [this.nextRead, this.lastRead]) for (const key of seen.keys()) if (!entries.has(key)) seen.delete(key);
    const waiting = new Set([...entries.values()].flat().map(({ id }) => id));
    for (const id of this.heldUp.keys()) if (!waiting.has(id)) this.heldUp.delete(id);
    for (const told of this.toldOpen) if (!waiting.has(told.split(':')[0] ?? '')) this.toldOpen.delete(told);
    for (const key of this.watches.keys()) if (!entries.has(key)) this.unwatch(key);
    for (const rows of entries.values()) if (rows[0]) await this.check(rows[0], rows);
    await this.tellFailures();
  }

  /**
   * Before a freeze ends our key. A stop that we set as its entry fills can't follow any more, so the entry goes back first, and what had filled of it
   * gets its stop at the exchange. Until then or until the time is up.
   */
  async settleForFreeze(userId: string, until: number): Promise<void> {
    const entries = new Map<string, EntryExit>();
    for (const row of await this.deps.store.waiting())
      if (row.userId === userId && row.kind === 'stop_loss') entries.set(entryId(row), row);
    await Promise.all(
      [...entries].map(async ([key, row]) => {
        while (performance.now() < until) {
          try {
            await inOrderLane(() => this.takeEntryBack(row));
            this.nextRead.delete(key);
            await this.check(row);
            if (!(await this.deps.store.waiting()).some((one) => one.kind === 'stop_loss' && entryId(one) === key)) return;
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            process.stderr.write(logLine({ level: 'warn', msg: 'trade.entry_exits.freeze_failed', entry: row.entryKey, message }));
          }
          await sleep(FREEZE_AGAIN_MS);
        }
      }),
    );
  }

  private async takeEntryBack({ userId, venueId, owner, symbol, entryKey }: EntryExit): Promise<void> {
    const venue = await this.deps.door.venue();
    if (venue.venue.id !== venueId) return;
    const entry = (await venue.orderByClientId({ venueId, owner, subAccount: null }, venueClientOrderId(venueId, entryKey))).value;
    if (!entry || !restsStill(entry)) return;
    const actor = engineActor(userId, 'none');
    const prefix = `frozen-cancel:${entryKey}:`;
    const tries = await this.deps.door.storedByPrefix(actor, prefix);
    // The same signed cancel goes out again: a second one could only say what the first already did.
    const lost = tries.find((one) => one.signature && !one.lastOutcome?.definite);
    if (tries.some((one) => one.lastOutcome?.definite && one.lastOutcome.accepted)) return;
    if (lost?.signature) {
      await this.deps.door.submit(actor, lost.businessKey, lost.signature, { protectionEngine: true });
      return;
    }
    const signing = await this.deps.keys.signingKeyFor({ userId, venueId, owner, kind: 'protections' }, { venue });
    if (!signing) return;
    const { actionKey, prepared } = await this.deps.door.prepare(
      actor,
      {
        owner,
        signer: { role: 'agent', address: signing.key.agentAddress },
        intent: { kind: 'cancel_order', symbol, clientOrderKey: entryKey },
        actionKey: `${prefix}${tries.length + 1}`,
      },
      { protectionEngine: true },
    );
    await this.deps.door.submit(actor, actionKey, await signForEngine(signing.signer, prepared), { protectionEngine: true });
  }

  /** A print can arrive while signing a stop. Read the entry again afterwards, never size two orders from the same old cover. */
  private check(first: EntryExit, snapshot?: readonly EntryExit[]): Promise<void> {
    const key = entryId(first);
    const running = this.running.get(key);
    if (running && (snapshot || this.queued.has(key))) return running;
    this.queued.add(key);
    const run = async () => {
      this.queued.delete(key);
      const now = this.deps.now().getTime();
      if (now < (this.nextRead.get(key) ?? 0)) return;
      try {
        const rows =
          snapshot ??
          (await this.deps.store.listForOwner(first, this.deps.now())).filter(
            (row) => row.status === 'waiting' && row.entryKey === first.entryKey,
          );
        if (!rows[0]) return this.unwatch(key);
        if (!(await this.pass(rows[0], rows))) this.nextRead.set(key, now + UNAPPROVED_READ_MS);
      } catch (err) {
        process.stderr.write(
          logLine({
            level: 'warn',
            msg: 'trade.entry_exits.pass_failed',
            entry: first.entryKey,
            message: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    };
    const next = (running ?? Promise.resolve()).then(run).finally(() => {
      if (this.running.get(key) === next) this.running.delete(key);
    });
    this.running.set(key, next);
    return next;
  }

  private unwatch(key: string) {
    this.watches.get(key)?.();
    this.watches.delete(key);
    this.watched.delete(key);
    this.reached.delete(key);
    this.deaf.delete(key);
  }

  /** An entry fills on trades and on book changes. Either can wake us, but only the person's own venue order says how much filled. */
  private async watch(first: EntryExit, entry: UserVenueOrder) {
    const key = entryId(first);
    if (!restsStill(entry)) return this.unwatch(key);
    this.watched.set(key, entry);
    if (this.watches.has(key)) return;
    const buy = entry.side === 'buy';
    const meets = (price: Amount) => {
      const now = this.watched.get(key) ?? entry;
      if (now.trigger && waitsToEnter(now)) return nearlyFires(now.side, now.trigger, price);
      return buy ? price <= now.price : price >= now.price;
    };
    const wake = () => {
      this.reached.set(key, this.deps.now().getTime());
      this.lookBy(key, ENTRY_READ_MS);
      void this.check(first);
    };
    // A lost stream is retried by the venue client. The engine tick reads independently throughout.
    let disconnected = false;
    const onRefusal = () => {
      disconnected = true;
    };
    const hearsNothing = () => {
      this.deaf.add(key);
      this.lookBy(key, ENTRY_READ_MS);
    };
    const [book, trades] = await Promise.all([
      this.deps.door
        .watchPublicBook(entry.symbol, 1, {
          onBook: ({ value }) => {
            const best = (buy ? value.asks : value.bids)[0];
            if (disconnected || (best && meets(best.price))) wake();
            disconnected = false;
          },
          onRefusal,
        })
        .catch(() => null),
      this.deps.door
        .watchPublicTrades(entry.symbol, {
          onTrades: (prints) => {
            this.deaf.delete(key);
            const waits = waitsToEnter(this.watched.get(key) ?? entry);
            if (prints.some((t) => (waits || t.takerSide !== entry.side) && meets(t.price))) wake();
          },
          onRefusal: () => {
            onRefusal();
            hearsNothing();
          },
        })
        .catch(() => null),
    ]);
    if (!trades) hearsNothing();
    if (!book && !trades) return;
    this.watches.set(key, () => {
      book?.();
      trades?.();
    });
  }

  /** Its trades tell us before it can fill. Not of one that waits to fire: that goes by the mark price, which no trade shows. */
  private hears(key: string): boolean {
    const entry = this.watched.get(key);
    return entry !== undefined && !waitsToEnter(entry) && this.watches.has(key) && !this.deaf.has(key);
  }

  /** No later than this after the last look. */
  private lookBy(key: string, afterMs: number): void {
    const next = this.nextRead.get(key);
    if (next !== undefined) this.nextRead.set(key, Math.min(next, (this.lastRead.get(key) ?? 0) + afterMs));
  }

  /**
   * The first look at an entry, one that its price got to, and one that is overdue go with the orders: no other job can use that room up. The rest
   * waits behind what people read.
   */
  private urgent(key: string): boolean {
    const last = this.lastRead.get(key);
    const every = this.hears(key) ? QUIET_READ_MS : ENTRY_READ_MS;
    return last === undefined || this.reached.has(key) || this.deps.now().getTime() - last >= every + LATE_MS;
  }

  private async tellFailures(): Promise<void> {
    for (const row of await this.deps.store.untoldFailures()) {
      try {
        await this.deps.notices.failed(row);
        await this.deps.store.markTold(row.id, this.deps.now());
      } catch (err) {
        this.untold(row, err);
      }
    }
  }

  /** What filled and still has no stop, once. A target that isn't set yet leaves nobody unprotected. */
  private async tellOpen(row: EntryExit, unprotected: Amount, { since }: Missed, moment: 'open' | 'not_allowed' = 'open'): Promise<void> {
    const told = `${row.id}:${moment}`;
    if (row.kind !== 'stop_loss' || this.toldOpen.has(told) || this.deps.now().getTime() - since.getTime() < TELL_AFTER_MS) return;
    try {
      await this.deps.notices.failed({ ...row, unprotected }, moment);
      this.toldOpen.add(told);
    } catch (err) {
      this.untold(row, err);
    }
  }

  private untold(row: EntryExit, err: unknown): void {
    process.stderr.write(
      logLine({
        level: 'warn',
        msg: 'trade.entry_exits.notice_unsent',
        exit: row.id,
        message: err instanceof Error ? err.message : String(err),
      }),
    );
  }

  private async pass(first: EntryExit, rows: readonly EntryExit[]): Promise<boolean> {
    const { venueId, owner, entryKey } = first;
    const venue = await this.deps.door.venue();
    if (venue.venue.id !== venueId) return true;
    const practice = this.deps.watchPractice && venue.venue.practice;
    const key = entryId(first);
    const startedAt = this.deps.now().getTime();
    if (!venue.venue.practice) this.nextRead.set(key, startedAt + ENTRY_READ_MS);
    const account: UserVenueAccount = { venueId, owner, subAccount: null };
    const urgent = this.urgent(key);
    const read = () => venue.orderByClientId(account, venueClientOrderId(venueId, entryKey));
    const entry = (await (urgent ? inOrderLane(read) : read())).value;
    this.lastRead.set(key, startedAt);
    if (startedAt - (this.reached.get(key) ?? 0) >= ORDER_READ_LASTS_MS) this.reached.delete(key);
    if (!entry) {
      const age = this.deps.now().getTime() - Math.min(...rows.map((row) => row.createdAt.getTime()));
      if (age < ENTRY_LANDS_MS) return true;
      if (await this.neverLands(rows, age))
        for (const row of rows) await this.deps.store.end(row.id, this.deps.now(), { status: 'cancelled' });
      return false;
    }
    if (practice || restsStill(entry)) await this.watch(first, entry);
    if (practice && restsStill(entry) && entry.filled === ZERO) return true;
    const at = { venue, account, entry };
    const pass = () => this.cover(first, rows, at);
    const { approved, settled } = await (urgent || entry.filled > ZERO ? inOrderLane(pass) : pass());
    const quiet = this.hears(key) && !this.reached.has(key);
    if (!venue.venue.practice && settled && quiet) this.nextRead.set(key, startedAt + QUIET_READ_MS);
    return approved;
  }

  /** `settled`: nothing that filled waits for its stop or target. */
  private async cover(
    first: EntryExit,
    rows: readonly EntryExit[],
    { venue, account, entry }: VenueAt & { readonly entry: UserVenueOrder },
  ): Promise<{ readonly approved: boolean; readonly settled: boolean }> {
    const { venueId, entryKey } = first;
    const busy = { approved: true, settled: false };
    const parts = new Map<EntryExit, Covered>();
    const closed: ClosedPart[] = [];
    const read = new Set<EntryExit['kind']>();
    let settled = true;
    for (const row of rows) {
      const part = await this.covered(row, { venue, account });
      if (part === 'closing') return busy;
      if (part !== 'taken_off') read.add(row.kind);
      if (part === 'sending') settled = false;
      if (part === 'sending' || part === 'taken_off') continue;
      closed.push(...part.closed);
      if (entry.status === 'filled' && (await this.endIfTakenOff(row, { venue, account }))) continue;
      if (entry.status === 'filled' && (await this.venueHoldsExit(row, { venue, account }))) {
        if (await this.takeBackParts(row, { venue, account })) await this.deps.store.end(row.id, this.deps.now(), { status: 'set' });
      } else parts.set(row, part);
    }
    // What an exit closed before it was taken off is closed for the other one too, or that would be sized on top of it.
    if ([...parts.values()].some((part) => compare(entry.filled, part.covered) > 0)) {
      for (const kind of ['stop_loss', 'take_profit'] as const) {
        if (read.has(kind) || ownExitId(first) === null) continue;
        const ended = { ...first, kind, clientKey: clientKeyBeside(venueId, entryKey, kind) };
        const part = await this.covered(ended, { venue, account }, true);
        if (part === 'closing') return busy;
        if (typeof part === 'object') closed.push(...part.closed);
      }
    }
    closed.sort((x, y) => compare(x.from, y.from));
    const open: { row: EntryExit; part: Covered; due: Amount }[] = [];
    for (const [row, part] of parts) {
      const covered = closed.reduce((c, { from, to }) => (compare(from, c) <= 0 ? max(c, to) : c), part.covered);
      const due = sub(entry.filled, covered);
      if (compare(due, ZERO) > 0) {
        open.push({ row, part, due });
      } else if (!restsStill(entry)) {
        const status = compare(part.covered, ZERO) > 0 ? 'set' : 'cancelled';
        await this.deps.store.end(row.id, this.deps.now(), { status });
      } else if (row.unprotected !== ZERO) await this.deps.store.setUnprotected(row.id, ZERO, this.deps.now());
    }
    if (open.length > 1) {
      const market = (await venue.markets(null)).value.find((m) => m.symbol === open[0]?.row.symbol);
      open.sort((x, y) => Number(passedMark(y.row, market) !== null) - Number(passedMark(x.row, market) !== null));
    }
    let approved = true;
    for (const { row, part, due } of open) {
      const did = await inOrderLane(() =>
        this.protect(row, { venue, account, entry, due, lastTriggerId: part.lastTriggerId, n: part.sent + 1, refused: part.refused }),
      );
      if (did === 'closed') return { approved, settled: false };
      if (did === 'unapproved') approved = false;
    }
    return { approved, settled: settled && open.length === 0 };
  }

  private async neverLands([row]: readonly EntryExit[], age: number): Promise<boolean> {
    if (!row) return false;
    const inGroup = actionKeyOfEntry(row.entryKey);
    // An entry that left alone is stored under its own key. One that isn't stored here was never ours to give up on.
    const sent = await this.deps.door.stored(engineActor(row.userId, 'none'), inGroup ?? row.entryKey);
    if (!sent && inGroup === null) return false;
    const said = sent?.lastOutcome;
    return said?.definite ? !said.accepted : age > SIGNED_LASTS_MS;
  }

  private async venueHoldsExit(row: EntryExit, at: { venue: UserVenue; account: UserVenueAccount }): Promise<boolean> {
    const key = exitKeyBesideEntry(row.entryKey, row.kind);
    if (key === null) return false;
    const exit = (await at.venue.orderByClientId(at.account, venueClientOrderId(row.venueId, key))).value;
    // An exit set later beside the same entry is not the one that was cancelled.
    if (exit?.status === 'canceled' && ownExitId(row) === null) return false;
    return exit !== null && exit.status !== 'rejected' && exit.waitsForEntry !== true;
  }

  /**
   * The person took this exit off while it waited, so nothing may set it again. The venue's own order decides, never the answer to
   * the cancel, which may be lost. The stops already set on parts are orders of their own and stay. Not sure yet: the row waits,
   * and nothing is set for it on this pass.
   */
  private async endIfTakenOff(row: EntryExit, at: VenueAt): Promise<boolean> {
    const takenOff = await this.takenOff(row, at);
    if (takenOff !== 'unsure') this.goneSince.delete(row.id);
    if (takenOff === 'yes') await this.deps.store.end(row.id, this.deps.now(), { status: 'cancelled' });
    return takenOff !== 'no';
  }

  private async takenOff(row: EntryExit, { venue, account }: VenueAt): Promise<'yes' | 'no' | 'unsure'> {
    const exitId = ownExitId(row);
    if (exitId === null) return 'no';
    const exit = (await venue.orderByClientId(account, exitId)).value;
    if (exit?.status !== 'canceled' || exit.filled !== ZERO || exit.trigger?.state === 'triggered') return 'no';
    const reason = exit.cancelReason ?? null;
    if (reason !== null && reason !== 'entry_ended') return 'no';
    // An entry that ends takes its exits with it, and not every venue says so on them. A signed cancel that named the exit settles it.
    const entryId = venueClientOrderId(row.venueId, row.entryKey).toLowerCase();
    const entry = (await venue.orderByClientId(account, entryId)).value;
    const names = new Set([exitId, exit.venueOrderId?.toLowerCase()]);
    const signed = await this.deps.door.signedCancels({ userId: row.userId, account, symbol: row.symbol, since: row.createdAt });
    const asked = signed.some(({ prepared, lastOutcome }) => {
      const ids = cancelledIds(prepared);
      const which = ids.findIndex((id) => names.has(id));
      if (which < 0) return false;
      const withEntry = ids.findIndex((id) => id === entryId || id === entry?.venueOrderId?.toLowerCase());
      if (!lastOutcome?.definite) return reason === null || withEntry >= 0;
      if (!lastOutcome.accepted) return false;
      const took = (leg: number) => lastOutcome.legs?.[leg]?.accepted ?? true;
      return took(which) || (withEntry >= 0 && took(withEntry));
    });
    if (asked) return 'yes';
    if (reason !== null || !entry) return 'no';
    if (entry.status === 'filled') return 'yes';
    if (!restsStill(entry)) return 'no';
    // Cancelled at the venue itself, unless this entry was read a moment ago and has ended since: a later look says which.
    const now = this.deps.now().getTime();
    const since = this.goneSince.get(row.id) ?? now;
    this.goneSince.set(row.id, since);
    return now - since >= ORDER_READ_LASTS_MS ? 'yes' : 'unsure';
  }

  private async takeBackParts(row: EntryExit, { venue, account }: { venue: UserVenue; account: UserVenueAccount }): Promise<boolean> {
    const actor = engineActor(row.userId, 'none');
    for (const part of await this.deps.door.storedByPrefix(actor, `${partPrefix(row)}:`)) {
      if (!part.signature) continue;
      const cloid = venueClientOrderId(row.venueId, part.businessKey);
      const resting = (await venue.orderByClientId(account, cloid)).value;
      if (!resting || !restsStill(resting)) continue;
      const scope = { userId: row.userId, venueId: row.venueId, owner: row.owner, kind: 'protections' as const };
      const signing = await this.deps.keys.signingKeyFor(scope, { venue, allowStoppedForCancel: true });
      if (!signing) return false;
      const baseKey = `cancel:${part.businessKey}`;
      let latest = await this.deps.door.stored(actor, baseKey);
      let latestN = 1;
      if (latest) {
        const prefix = `${baseKey}:retry:`;
        for (const retry of await this.deps.door.storedByPrefix(actor, prefix)) {
          const n = Number(retry.businessKey.slice(prefix.length));
          if (Number.isInteger(n) && n > latestN) {
            latest = retry;
            latestN = n;
          }
        }
      }
      const nowMs = this.deps.now().getTime();
      const last = latest?.lastOutcome;
      const refusedBefore = last?.definite === true && !last.accepted;
      if (refusedBefore && last.definite && nowMs - last.asOf.getTime() < Math.min(15_000 * 2 ** Math.min(latestN - 1, 10), 600_000)) {
        return false;
      }
      const replacedSigner =
        latest !== null &&
        latest.signature === null &&
        latest.prepared.signer.address.toLowerCase() !== signing.key.agentAddress.toLowerCase();
      const spent =
        latest !== null &&
        latest.signature !== null &&
        last?.definite !== true &&
        (last?.reason === 'already_submitted' ||
          (latest.prepared.signedExpiryMs !== undefined && nowMs >= latest.prepared.signedExpiryMs) ||
          (latest.prepared.expiresAtMs !== undefined && nowMs >= latest.prepared.expiresAtMs));
      const needsNewKey = refusedBefore || replacedSigner || spent;
      const cancelKey = needsNewKey ? `${baseKey}:retry:${latestN + 1}` : (latest?.businessKey ?? baseKey);
      const { actionKey, prepared } =
        latest && !needsNewKey
          ? { actionKey: latest.businessKey, prepared: latest.prepared }
          : await this.deps.door.prepare(
              actor,
              {
                owner: row.owner,
                signer: { role: 'agent', address: signing.key.agentAddress },
                intent: { kind: 'cancel_order', symbol: row.symbol, clientOrderKey: part.businessKey },
                actionKey: cancelKey,
                removesStop: true,
              },
              { protectionEngine: true },
            );
      const signature = latest && !needsNewKey && latest.signature ? latest.signature : await signForEngine(signing.signer, prepared);
      const { outcome } = await this.deps.door.submit(actor, actionKey, signature, {
        protectionEngine: true,
      });
      if (!outcome.definite) return false;
      if (!outcome.accepted) {
        const after = (await venue.orderByClientId(account, cloid)).value;
        if (after && restsStill(after)) return false;
      }
    }
    return true;
  }

  private async covered(row: EntryExit, at: VenueAt, ended = false): Promise<Covered | 'sending' | 'closing' | 'taken_off'> {
    const practice = at.venue.venue.practice === true;
    const actor = engineActor(row.userId, 'none');
    const stored = await this.deps.door.storedByPrefix(actor, `${partPrefix(row)}:`);
    const numberOf = (key: string) => Number(key.slice(partPrefix(row).length + 1).split(':')[0]);
    const parts = stored.map((part) => ({ part, n: numberOf(part.businessKey) })).sort((x, y) => x.n - y.n);
    let covered = ZERO;
    let lastTriggerId: string | null = null;
    const closed: ClosedPart[] = [];
    let refused: RefusedPart | null = null;
    for (const { part } of parts) {
      const { intent } = part.prepared;
      if (!part.signature || intent.kind !== 'place_order') continue;
      const sentAt = part.sentAt ?? part.createdAt;
      let outcome = part.lastOutcome;
      if (ended && !outcome?.definite) {
        // Nothing of an exit that has ended is sent again: its orders are only read.
        const order = intent.trigger ? null : (await this.deps.door.orderByKey(actor, intent.clientOrderKey)).order;
        if (!order) continue;
        outcome = { definite: true, accepted: true, venueRef: null, order, asOf: this.deps.now() };
      } else if (!outcome?.definite) {
        const { signature } = part;
        if (await this.endIfTakenOff(row, at)) return 'taken_off';
        const recovered = await inOrderLane(() => this.deps.door.submit(actor, part.businessKey, signature, { protectionEngine: true }));
        if (!intent.trigger) return 'closing';
        if (!practice || !recovered.outcome.definite) return 'sending';
        outcome = recovered.outcome;
      }
      if (!outcome.accepted) {
        if (practice && retryPracticePart(row, outcome.refusal)) continue;
        refused = refusedPart(
          row,
          intent,
          outcome.refusal.detail,
          passes(outcome.refusal.code) && nextMiss(refused, sentAt, outcome.refusal),
        );
        continue;
      }
      const done = await this.done(actor, intent, outcome.order);
      if (done === null) return 'closing';
      if (done === ZERO) {
        refused = refusedPart(row, intent, NOTHING_FILLED, nextMiss(refused, sentAt));
        continue;
      }
      refused = null;
      const through = sub(parseAmount(part.businessKey.slice(part.businessKey.lastIndexOf(':') + 1)), sub(intent.amount, done));
      if (!intent.trigger) closed.push({ from: covered, to: through });
      else if (practice) lastTriggerId = venueClientOrderId(row.venueId, part.businessKey);
      covered = max(covered, through);
    }
    return { lastTriggerId, covered, closed, sent: parts.at(-1)?.n ?? 0, refused };
  }

  private async done(actor: Principal, intent: PlaceUserOrderIntent, order: UserVenueOrder | null): Promise<Amount | null> {
    if (intent.trigger) return intent.amount;
    const known = (o: UserVenueOrder | null) => o !== null && (o.filled !== ZERO || !restsStill(o));
    const last = known(order) ? order : (await this.deps.door.orderByKey(actor, intent.clientOrderKey)).order;
    // Another exit of the same entry had closed it all: there is nothing left for this one to do.
    if (last?.cancelReason === 'linked' && last.filled === ZERO) return intent.amount;
    return last && known(last) ? last.filled : null;
  }

  /** A practice mark can rebound before we read it. Only the already approved stop of this entry
   * proves it fired. The venue records fills in sequence, including a book fill at the very same millisecond. */
  private async crossedThrough(
    row: EntryExit,
    { venue, account }: { venue: UserVenue; account: UserVenueAccount },
    id: string,
  ): Promise<Amount> {
    const stop = (await venue.orderByClientId(account, id)).value;
    if (!stop?.reduceOnly || stop.symbol !== row.symbol || stop.side !== row.side || stop.filled === ZERO) return ZERO;
    const trigger = stop.trigger;
    if (trigger?.state !== 'triggered' || trigger.role !== row.kind || trigger.price !== row.triggerPrice || !trigger.triggeredAt)
      return ZERO;
    const entryCloid = venueClientOrderId(row.venueId, row.entryKey);
    let through = ZERO;
    for (const fill of (await venue.fills(account, row.createdAt)).value) {
      if (fill.symbol !== row.symbol) continue;
      if (fill.venueClientOrderId === id) return through;
      if (fill.venueClientOrderId === entryCloid && fill.filledAt <= trigger.triggeredAt) through = add(through, fill.amount);
    }
    return ZERO;
  }

  private async protect(
    row: EntryExit,
    at: {
      venue: UserVenue;
      account: UserVenueAccount;
      entry: UserVenueOrder;
      due: Amount;
      lastTriggerId: string | null;
      n: number;
      refused: RefusedPart | null;
    },
  ): Promise<Protected> {
    const { venue, account, entry, due, n, refused } = at;
    if (await this.endIfTakenOff(row, at)) return 'done';
    const fail = async (why: string) => {
      await this.deps.store.end(row.id, this.deps.now(), { status: 'failed', failure: why });
      return 'done' as const;
    };
    const uncovered = async (amount: Amount) => {
      if (amount !== row.unprotected) await this.deps.store.setUnprotected(row.id, amount, this.deps.now());
    };
    const position = (await venue.positions(account)).value.find((p) => p.symbol === row.symbol && p.size !== ZERO);
    if (!position || (position.side === 'long') !== (row.side === 'sell')) {
      await uncovered(ZERO);
      if (restsStill(entry)) return 'done';
      if (this.positionGone.delete(row.id)) await this.deps.store.end(row.id, this.deps.now(), { status: 'cancelled' });
      else this.positionGone.add(row.id);
      return 'done';
    }
    this.positionGone.delete(row.id);
    // The practice listing caches a mark for a second. The position carries the mark used by the engine now.
    const practiceStop = venue.venue.practice && row.kind === 'stop_loss' && row.triggerSource === 'mark';
    const liveCross = practiceStop && crossed(row, position.markPrice);
    const covered = sub(entry.filled, due);
    const hit = practiceStop && !liveCross && at.lastTriggerId ? await this.crossedThrough(row, at, at.lastTriggerId) : ZERO;
    const outstanding = min(due, position.size);
    await uncovered(outstanding);
    const scope = { userId: row.userId, venueId: row.venueId, owner: row.owner, kind: 'protections' as const };
    const held = this.heldUp.get(row.id) ?? refused?.missed;
    const unapproved = async () => {
      if (held) await this.tellOpen(row, outstanding, held, 'not_allowed');
      return 'unapproved' as const;
    };
    if (!(await this.deps.keys.statusOnVenue({ userId: row.userId, kind: 'protections', venue, account })).approved) return unapproved();
    const signing = await this.deps.keys.signingKeyFor(scope, { venue });
    if (!signing) return unapproved();
    const admitted = await admitEngineOrder(this.deps, row);
    if ('refusal' in admitted) return fail(admitted.refusal);
    const market = (await venue.markets(null)).value.find((m) => m.symbol === row.symbol);
    if (!market) return fail(`${venue.venue.displayName} no longer lists ${row.symbol}`);
    // Practice refuses a stop while prices are away. Keep the amount due, including when the feed drops during signing.
    if (venue.venue.practice && market.status === 'cancel_only') return 'done';
    const minimum = market.minOrderNotional ?? ZERO;
    // Practice exempts a close of the whole position. Otherwise a tiny crossed part must join the
    // next resting stop, never force a sale of newer fills or block their protection after a rebound.
    const canClose = (size: Amount) => size === position.size || mul(size, position.markPrice, 'floor') >= minimum;
    const crossedAmount = hit > covered ? min(sub(hit, covered), outstanding) : ZERO;
    const rebound = crossedAmount > ZERO && canClose(crossedAmount);
    const through = rebound ? min(hit, entry.filled) : entry.filled;
    const amount = rebound ? crossedAmount : outstanding;
    const mark = practiceStop ? (liveCross ? position.markPrice : rebound ? row.triggerPrice : null) : passedMark(row, market);
    const passed = mark !== null;
    const unsent = this.heldUp.get(row.id);
    const waits = async (missed: Missed) => {
      await this.tellOpen(row, outstanding, missed);
      return 'done' as const;
    };
    if (refused && !(passed && (refused.trigger || ranPast(row.side, mark, refused.price)))) {
      const again = refused.missed ? tryAgain(refused.missed, this.deps.now()) : 'over';
      if (again === 'over' || !refused.missed) return fail(refused.why);
      if (again === 'wait') return waits(refused.missed);
    }
    if (unsent && tryAgain(unsent, this.deps.now()) === 'wait') return waits(unsent);
    const from = mark ?? row.triggerPrice;
    const price = stopWorstPrice(row.side, {
      from,
      tick: market.tickSize,
      closeSlippageBps: this.deps.closeSlippageBps,
    });
    if (practiceStop && passed) {
      if (!canClose(amount)) return 'done';
    } else if (restsStill(entry) && mul(amount, min(price, from), 'floor') < minimum) return 'done';
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: row.symbol,
      side: row.side,
      type: 'market',
      amount,
      price,
      timeInForce: 'IOC',
      reduceOnly: true,
      ...(passed ? {} : { trigger: { price: row.triggerPrice, source: row.triggerSource, role: row.kind } }),
      parentClientOrderKey: null,
      ...(venue.venue.countsExitsByEntry ? { closesEntryKey: row.entryKey } : {}),
      clientOrderKey: `${partPrefix(row)}:${n}:${formatAmount(through)}`,
      builderFee: null,
    };
    // Reading and admitting took a while: it may have been cancelled meanwhile.
    if (await this.endIfTakenOff(row, at)) return 'done';
    let refusal: string;
    let missed: Missed | false = false;
    try {
      const { actionKey, prepared } = await this.deps.door.prepare(
        admitted.actor,
        { owner: row.owner, signer: { role: 'agent', address: signing.key.agentAddress }, intent },
        { protectionEngine: true },
      );
      const { outcome } = await this.deps.door.submit(admitted.actor, actionKey, await signForEngine(signing.signer, prepared), {
        protectionEngine: true,
      });
      this.heldUp.delete(row.id);
      if (!outcome.definite) return passed ? 'closed' : 'done';
      if (outcome.accepted) {
        const done = await this.done(admitted.actor, intent, outcome.order);
        if (done !== ZERO) {
          if (done !== null) {
            await this.deps.store.setUnprotected(row.id, sub(outstanding, done), this.deps.now());
            // A later fill in this same read was never through its stop. Protect it separately after this close is recorded.
            if (through < entry.filled) void this.check(row);
          }
          return passed ? 'closed' : 'done';
        }
        refusal = NOTHING_FILLED;
        missed = nextMiss(refused, this.deps.now());
      } else if (venue.venue.practice && retryPracticePart(row, outcome.refusal)) return 'done';
      else {
        refusal = outcome.refusal.detail;
        missed = passes(outcome.refusal.code) && nextMiss(refused, this.deps.now(), outcome.refusal);
      }
    } catch (err) {
      if (venue.venue.practice && err instanceof VenueRefusalError && retryPracticePart(row, err.refusal)) return 'done';
      const said = orderRefusal(err);
      if (said === null) throw err;
      if (err instanceof VenueRefusalError && passesUnsent(err.refusal.code)) {
        const at = this.deps.now();
        const missed = {
          times: (unsent?.times ?? 0) + 1,
          since: unsent?.since ?? at,
          last: at,
          retryAfterSeconds: err.refusal.retryAfterSeconds,
        };
        if (tryAgain(missed, at) === 'over') return fail(said);
        this.heldUp.set(row.id, missed);
        return waits(missed);
      }
      refusal = said;
    }
    return this.protect(row, { ...at, n: n + 1, refused: refusedPart(row, intent, refusal, missed) });
  }
}

function cancelledIds({ intent, venueId }: PreparedVenueAction): string[] {
  if (intent.kind === 'cancel_orders') return intent.orders.map((o) => o.venueClientOrderId.toLowerCase());
  return intent.kind === 'cancel_order' ? [venueClientOrderId(venueId, intent.clientOrderKey).toLowerCase()] : [];
}

const clientKeyBeside = (venueId: string, entryKey: string, kind: EntryExit['kind']) => `${venueClientOrderId(venueId, entryKey)}-${kind}`;

/** The id of the exit that left with this entry and that this row stands for. None: the row was set later and has no order of its own. */
function ownExitId(row: EntryExit): string | null {
  const key = exitKeyBesideEntry(row.entryKey, row.kind);
  if (key === null || row.clientKey !== clientKeyBeside(row.venueId, row.entryKey, row.kind)) return null;
  return venueClientOrderId(row.venueId, key).toLowerCase();
}

/** The mark decides when an entry fires, and it runs close to the book. Five hundredths of a percent before it is soon enough to look. */
function nearlyFires(side: 'buy' | 'sell', { price: at, role }: VenueTrigger, price: Amount): boolean {
  return triggerFiresAbove(side, role) ? price * 10_000n >= at * 9_995n : price * 10_000n <= at * 10_005n;
}

function waitingExitsOf(prepared: PreparedVenueAction): Omit<EntryExit, 'id' | 'userId' | 'region' | Kept>[] {
  const { intent } = prepared;
  if (intent.kind === 'place_order')
    return (intent.exitsOnFill ?? []).map(({ role, price, source }) => ({
      venueId: prepared.venueId,
      owner: prepared.account.owner,
      clientKey: clientKeyBeside(prepared.venueId, intent.clientOrderKey, role),
      entryKey: intent.clientOrderKey,
      symbol: intent.symbol,
      kind: role,
      side: intent.side === 'buy' ? 'sell' : 'buy',
      triggerPrice: price,
      triggerSource: source,
    }));
  if (prepared.intent.kind !== 'place_orders' || prepared.intent.protectEachFill) return [];
  const group = entryWithExitsOf(prepared.intent.orders);
  if (!group || group.entry.timeInForce === 'IOC') return [];
  const entryKey = group.entry.clientOrderKey;
  return group.exits.flatMap(({ trigger, symbol, side }) =>
    trigger
      ? [
          {
            venueId: prepared.venueId,
            owner: prepared.account.owner,
            clientKey: clientKeyBeside(prepared.venueId, entryKey, trigger.role),
            entryKey,
            symbol,
            kind: trigger.role,
            side,
            triggerPrice: trigger.price,
            triggerSource: trigger.source,
          },
        ]
      : [],
  );
}

const NOTHING_FILLED = 'the venue filled nothing of it';

// Another fill during signing can turn a valid whole-position close into a below-minimum partial close.
// Reread the entry and position before sizing the next part, including after recovering a saved refusal.
function retryPracticePart(row: EntryExit, refusal: VenueRefusalError['refusal']): boolean {
  return (
    refusal.code === 'feed_stale' || (row.kind === 'stop_loss' && row.triggerSource === 'mark' && refusal.code === 'order_below_venue_min')
  );
}

/** One more in the run of tries that were refused for now. It counts from the first one that was sent, by our own clock. */
const nextMiss = (before: RefusedPart | null, at: Date, no?: VenueRefusalError['refusal']): Missed => ({
  times: (before?.missed?.times ?? 0) + 1,
  since: before?.missed?.since ?? at,
  last: at,
  retryAfterSeconds: no?.retryAfterSeconds,
});

function refusedPart(row: EntryExit, intent: PlaceUserOrderIntent, detail: string, missed: Missed | false): RefusedPart {
  const trigger = intent.trigger != null;
  const why = trigger
    ? detail
    : `the mark price had already passed ${formatAmount(row.triggerPrice)}, and the order to close ${formatAmount(intent.amount)} did not go through (${detail})`;
  return { trigger, price: intent.price, why, missed: missed || null };
}

function passedMark(row: EntryExit, market: UserVenueMarket | undefined): Amount | null {
  if (row.triggerSource !== 'mark' || !market?.mark.known) return null;
  return crossed(row, market.mark.value) ? market.mark.value : null;
}

function crossed(row: EntryExit, mark: Amount): boolean {
  const above = (row.kind === 'take_profit') === (row.side === 'sell');
  return above ? compare(row.triggerPrice, mark) <= 0 : compare(row.triggerPrice, mark) >= 0;
}

const ranPast = (side: 'buy' | 'sell', mark: Amount, worst: Amount) =>
  side === 'sell' ? compare(mark, worst) < 0 : compare(mark, worst) > 0;

function orderRefusal(err: unknown): string | null {
  if (err instanceof VenueRefusalError) return err.refusal.code === 'venue_down' ? null : err.refusal.detail;
  if (err instanceof UserVenueDoorError) return err.status >= 500 || err.code.startsWith('idempotency.') ? null : err.message;
  return null;
}

const partPrefix = (row: EntryExit) => `protection:${row.owner}:${row.kind}:${row.clientKey}`;
