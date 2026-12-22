import { randomUUID } from 'node:crypto';
import { compare, formatAmount, max, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import type { EventBus } from '@intafaced/events';
import type { entryExitSchema } from '@intafaced/contracts/trade-entry-exits-procedures';
import {
  VenueRefusalError,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueMarket,
  type UserVenueOrder,
} from '@intafaced/venue-contracts';
import type { z } from 'zod';
import type { EntryExit, EntryExitStore } from './entry-exit-store.js';
import { admitEngineOrder, engineActor, restsStill, signForEngine, stopWorstPrice, type EngineGates } from './protections.js';
import type { ServerAgentKeys } from './server-agent-keys.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import { inOrderLane } from './venue-lane.js';

const ENTRY_READ_MS = 5_000;
const UNAPPROVED_READ_MS = 15_000;
const FAILED_SHOWN_MS = 24 * 60 * 60 * 1000;

export type EntryExitView = z.output<typeof entryExitSchema>;

export interface EntryExitNotices {
  failed(exit: EntryExit): Promise<void>;
}

export function busEntryExitNotices(bus: Pick<EventBus, 'publish'>): EntryExitNotices {
  return {
    async failed(e) {
      const exitKey = `entry-exit:${e.id}`;
      await bus.publish(
        'venueExitFailed',
        {
          exitKey,
          userId: e.userId,
          symbol: e.symbol,
          kind: e.kind,
          triggerPrice: formatAmount(e.triggerPrice),
          unprotected: formatAmount(e.unprotected),
        },
        { idempotencyKey: exitKey },
      );
    },
  };
}

interface RefusedPart {
  readonly trigger: boolean;
  readonly price: Amount;
  readonly why: string;
}

interface ClosedPart {
  readonly from: Amount;
  readonly to: Amount;
}

interface Covered {
  readonly covered: Amount;
  readonly closed: readonly ClosedPart[];
  readonly sent: number;
  readonly refused: RefusedPart | null;
}

type Protected = 'done' | 'closed' | 'unapproved';

export interface EntryExitsDeps extends EngineGates {
  readonly door: UserVenueDoor;
  readonly store: EntryExitStore;
  readonly keys: ServerAgentKeys;
  readonly notices: EntryExitNotices;
  readonly closeSlippageBps: number | null;
  readonly now: () => Date;
}

export class VenueEntryExits {
  private readonly nextRead = new Map<string, number>();
  private readonly positionGone = new Set<string>();

  constructor(private readonly deps: EntryExitsDeps) {}

  save(exit: Omit<EntryExit, 'id' | 'status' | 'unprotected' | 'failure' | 'createdAt'>): Promise<EntryExit> {
    return this.deps.store.createOnce({
      ...exit,
      id: randomUUID(),
      status: 'waiting',
      unprotected: ZERO,
      failure: null,
      createdAt: this.deps.now(),
    });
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
              },
            ]
          : [],
      ),
    };
  }

  async tick(): Promise<void> {
    const entries = new Map<string, EntryExit[]>();
    for (const row of await this.deps.store.waiting()) {
      const key = `${row.venueId}|${row.owner}|${row.entryKey}`;
      entries.set(key, [...(entries.get(key) ?? []), row]);
    }
    for (const key of this.nextRead.keys()) if (!entries.has(key)) this.nextRead.delete(key);
    for (const [key, rows] of entries) {
      const [first] = rows;
      if (!first) continue;
      const now = this.deps.now().getTime();
      if (now < (this.nextRead.get(key) ?? 0)) continue;
      this.nextRead.set(key, now + ENTRY_READ_MS);
      try {
        if (!(await this.pass(first, rows))) this.nextRead.set(key, now + UNAPPROVED_READ_MS);
      } catch (err) {
        process.stderr.write(
          `${JSON.stringify({ level: 'warn', msg: 'trade.entry_exits.pass_failed', entry: key, message: err instanceof Error ? err.message : String(err) })}\n`,
        );
      }
    }
    await this.tellFailures();
  }

  private async tellFailures(): Promise<void> {
    for (const row of await this.deps.store.untoldFailures()) {
      try {
        await this.deps.notices.failed(row);
        await this.deps.store.markTold(row.id, this.deps.now());
      } catch (err) {
        process.stderr.write(
          `${JSON.stringify({ level: 'warn', msg: 'trade.entry_exits.notice_unsent', exit: row.id, message: err instanceof Error ? err.message : String(err) })}\n`,
        );
      }
    }
  }

  private async pass({ venueId, owner, entryKey }: EntryExit, rows: readonly EntryExit[]): Promise<boolean> {
    const venue = await this.deps.door.venue();
    if (venue.venue.id !== venueId) return true;
    const account: UserVenueAccount = { venueId, owner, subAccount: null };
    const entry = (await venue.orderByClientId(account, venueClientOrderId(venueId, entryKey))).value;
    if (!entry) return true;
    const parts = new Map<EntryExit, Covered>();
    for (const row of rows) {
      const part = await this.covered(row);
      if (part === 'closing') return true;
      if (part !== 'sending') parts.set(row, part);
    }
    const closed = [...parts.values()].flatMap((p) => p.closed).sort((x, y) => compare(x.from, y.from));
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
      const market = (await venue.markets(account)).value.find((m) => m.symbol === open[0]?.row.symbol);
      open.sort((x, y) => Number(passedMark(y.row, market) !== null) - Number(passedMark(x.row, market) !== null));
    }
    let approved = true;
    for (const { row, part, due } of open) {
      const did = await inOrderLane(() => this.protect(row, { venue, account, entry, due, n: part.sent + 1, refused: part.refused }));
      if (did === 'closed') return approved;
      if (did === 'unapproved') approved = false;
    }
    return approved;
  }

  private async covered(row: EntryExit): Promise<Covered | 'sending' | 'closing'> {
    const actor = engineActor(row.userId, 'none');
    const stored = await this.deps.door.storedByPrefix(actor, `${partPrefix(row)}:`);
    const numberOf = (key: string) => Number(key.slice(partPrefix(row).length + 1).split(':')[0]);
    const parts = stored.map((part) => ({ part, n: numberOf(part.businessKey) })).sort((x, y) => x.n - y.n);
    let covered = ZERO;
    const closed: ClosedPart[] = [];
    let refused: RefusedPart | null = null;
    for (const { part } of parts) {
      const { intent } = part.prepared;
      if (!part.signature || intent.kind !== 'place_order') continue;
      const outcome = part.lastOutcome;
      if (!outcome?.definite) {
        const { signature } = part;
        await inOrderLane(() => this.deps.door.submit(actor, part.businessKey, signature, { protectionEngine: true }));
        return intent.trigger ? 'sending' : 'closing';
      }
      if (!outcome.accepted) {
        refused = refusedPart(row, intent, outcome.refusal.detail);
        continue;
      }
      const done = await this.done(actor, intent, outcome.order);
      if (done === null) return 'closing';
      if (done === ZERO) {
        refused = refusedPart(row, intent, NOTHING_FILLED);
        continue;
      }
      refused = null;
      const through = sub(parseAmount(part.businessKey.slice(part.businessKey.lastIndexOf(':') + 1)), sub(intent.amount, done));
      if (!intent.trigger) closed.push({ from: covered, to: through });
      covered = max(covered, through);
    }
    return { covered, closed, sent: parts.at(-1)?.n ?? 0, refused };
  }

  private async done(actor: Principal, intent: PlaceUserOrderIntent, order: UserVenueOrder | null): Promise<Amount | null> {
    if (intent.trigger) return intent.amount;
    const known = (o: UserVenueOrder | null) => o !== null && (o.filled !== ZERO || !restsStill(o));
    const last = known(order) ? order : (await this.deps.door.orderByKey(actor, intent.clientOrderKey)).order;
    return last && known(last) ? last.filled : null;
  }

  private async protect(
    row: EntryExit,
    at: { venue: UserVenue; account: UserVenueAccount; entry: UserVenueOrder; due: Amount; n: number; refused: RefusedPart | null },
  ): Promise<Protected> {
    const { venue, account, entry, due, n, refused } = at;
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
    const amount = min(due, position.size);
    await uncovered(amount);
    const scope = { userId: row.userId, venueId: row.venueId, owner: row.owner, kind: 'protections' as const };
    if (!(await this.deps.keys.statusOnVenue({ userId: row.userId, kind: 'protections', venue, account })).approved) return 'unapproved';
    const signing = await this.deps.keys.signingKeyFor(scope, { venue });
    if (!signing) return 'unapproved';
    const admitted = await admitEngineOrder(this.deps, row);
    if ('refusal' in admitted) return fail(admitted.refusal);
    const market = (await venue.markets(account)).value.find((m) => m.symbol === row.symbol);
    if (!market) return fail(`${venue.venue.displayName} no longer lists ${row.symbol}`);
    const mark = passedMark(row, market);
    const passed = mark !== null;
    if (refused && !(passed && (refused.trigger || ranPast(row.side, mark, refused.price)))) return fail(refused.why);
    const from = mark ?? row.triggerPrice;
    const price = stopWorstPrice(row.side, {
      from,
      tick: market.tickSize,
      closeSlippageBps: this.deps.closeSlippageBps,
    });
    const value = mul(amount, min(price, from), 'floor');
    if (restsStill(entry) && compare(value, market.minOrderNotional ?? ZERO) < 0) return 'done';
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
      clientOrderKey: `${partPrefix(row)}:${n}:${formatAmount(entry.filled)}`,
      builderFee: null,
    };
    let refusal: string;
    try {
      const { actionKey, prepared } = await this.deps.door.prepare(
        admitted.actor,
        { owner: row.owner, signer: { role: 'agent', address: signing.key.agentAddress }, intent },
        { protectionEngine: true },
      );
      const { outcome } = await this.deps.door.submit(admitted.actor, actionKey, await signForEngine(signing.signer, prepared), {
        protectionEngine: true,
      });
      if (!outcome.definite) return passed ? 'closed' : 'done';
      if (outcome.accepted) {
        const done = await this.done(admitted.actor, intent, outcome.order);
        if (done !== ZERO) {
          if (done !== null) await this.deps.store.setUnprotected(row.id, sub(amount, done), this.deps.now());
          return passed ? 'closed' : 'done';
        }
        refusal = NOTHING_FILLED;
      } else refusal = outcome.refusal.detail;
    } catch (err) {
      const said = orderRefusal(err);
      if (said === null) throw err;
      refusal = said;
    }
    return this.protect(row, { ...at, n: n + 1, refused: refusedPart(row, intent, refusal) });
  }
}

const NOTHING_FILLED = 'the venue filled nothing of it';

function refusedPart(row: EntryExit, intent: PlaceUserOrderIntent, detail: string): RefusedPart {
  const trigger = intent.trigger != null;
  const why = trigger
    ? detail
    : `the mark price had already passed ${formatAmount(row.triggerPrice)}, and the order to close ${formatAmount(intent.amount)} did not go through (${detail})`;
  return { trigger, price: intent.price, why };
}

function passedMark(row: EntryExit, market: UserVenueMarket | undefined): Amount | null {
  if (row.triggerSource !== 'mark' || !market?.mark.known) return null;
  const mark = market.mark.value;
  const above = (row.kind === 'take_profit') === (row.side === 'sell');
  return (above ? compare(row.triggerPrice, mark) <= 0 : compare(row.triggerPrice, mark) >= 0) ? mark : null;
}

const ranPast = (side: 'buy' | 'sell', mark: Amount, worst: Amount) =>
  side === 'sell' ? compare(mark, worst) < 0 : compare(mark, worst) > 0;

function orderRefusal(err: unknown): string | null {
  if (err instanceof VenueRefusalError) return err.refusal.code === 'venue_down' ? null : err.refusal.detail;
  if (err instanceof UserVenueDoorError) return err.status >= 500 || err.code.startsWith('idempotency.') ? null : err.message;
  return null;
}

const partPrefix = (row: EntryExit) => `protection:${row.owner}:${row.kind}:${row.clientKey}`;
