import { randomUUID } from 'node:crypto';
import { compare, formatAmount, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import type { entryExitSchema } from '@intafaced/contracts/trade-entry-exits-procedures';
import {
  VenueRefusalError,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueOrder,
} from '@intafaced/venue-contracts';
import type { z } from 'zod';
import type { EntryExit, EntryExitStore } from './entry-exit-store.js';
import { admitEngineOrder, engineActor, restsStill, signForEngine, stopWorstPrice, type EngineGates } from './protections.js';
import type { ServerAgentKeys } from './server-agent-keys.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';

/**
 * THE STOP AND TARGET OF AN ENTRY THAT STILL RESTS (J-derivatives-03 #4), on a venue that links no exits to an entry.
 *
 * Our engine reads the entry and, as each part fills, rests one reduce-only trigger order on that part at the venue, signed
 * by the protection key the person approved. No page has to be open. Until that key is approved the exit waits, and its
 * list says what has filled with no exit.
 *
 * Crash points: none strands funds (no value moves through INTAFACED, and the ledger posts nothing). Each part's order is
 * stored under `protection:<owner>:<kind>:<client key>:<n>:<filled>` before it is sent, and what is already covered is
 * read back from those stored orders, never kept beside them: a worker that stops after sending one never sends it twice.
 */

/** How often one entry is read, and how long an unapproved key waits before the venue's agents are read again. */
const ENTRY_READ_MS = 5_000;
const UNAPPROVED_READ_MS = 15_000;
const FAILED_SHOWN_MS = 24 * 60 * 60 * 1000;

export type EntryExitView = z.output<typeof entryExitSchema>;

export interface EntryExitsDeps extends EngineGates {
  readonly door: UserVenueDoor;
  readonly store: EntryExitStore;
  readonly keys: ServerAgentKeys;
  readonly closeSlippageBps: number | null;
  readonly now: () => Date;
}

export class VenueEntryExits {
  private readonly nextRead = new Map<string, number>();
  /** Exits whose filled position was not there on the last read: a second read that agrees ends them. */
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

  /** One pass of our engine over every entry with an exit still waiting. */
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
  }

  /** Sets what one entry's fills are due. False: a part waits for the person to approve the protection key. */
  private async pass({ venueId, owner, entryKey }: EntryExit, rows: readonly EntryExit[]): Promise<boolean> {
    const venue = await this.deps.door.venue();
    if (venue.venue.id !== venueId) return true;
    const account: UserVenueAccount = { venueId, owner, subAccount: null };
    const entry = (await venue.orderByClientId(account, venueClientOrderId(venueId, entryKey))).value;
    if (!entry) return true;
    let approved = true;
    for (const row of rows) {
      const part = await this.covered(row);
      if (part === 'sending') continue;
      if (typeof part === 'string') {
        await this.deps.store.end(row.id, this.deps.now(), { status: 'failed', failure: part });
        continue;
      }
      const due = sub(entry.filled, part.covered);
      if (compare(due, ZERO) <= 0) {
        if (!restsStill(entry)) {
          const status = compare(part.covered, ZERO) > 0 ? 'set' : 'cancelled';
          await this.deps.store.end(row.id, this.deps.now(), { status });
        } else if (row.unprotected !== ZERO) await this.deps.store.setUnprotected(row.id, ZERO, this.deps.now());
        continue;
      }
      if (due !== row.unprotected) await this.deps.store.setUnprotected(row.id, due, this.deps.now());
      approved = (await this.protect(row, { venue, account, entry, due, n: part.sent + 1 })) && approved;
    }
    return approved;
  }

  /**
   * What this exit's stored orders cover of the entry's fills, read from the orders themselves. A refused one answers the
   * venue's words; one signed with no definite answer is sent again as its stored bytes (`sending`).
   */
  private async covered(row: EntryExit): Promise<{ covered: Amount; sent: number } | 'sending' | string> {
    const actor = engineActor(row.userId, 'none');
    const stored = await this.deps.door.storedByPrefix(actor, `${partPrefix(row)}:`);
    let covered = ZERO;
    for (const part of stored) {
      if (!part.signature) continue;
      const outcome = part.lastOutcome;
      if (!outcome?.definite) {
        await this.deps.door.submit(actor, part.businessKey, part.signature, { protectionEngine: true });
        return 'sending';
      }
      if (!outcome.accepted) return outcome.refusal.detail;
      const through = parseAmount(part.businessKey.slice(part.businessKey.lastIndexOf(':') + 1));
      if (compare(through, covered) > 0) covered = through;
    }
    return { covered, sent: stored.length };
  }

  private async protect(
    row: EntryExit,
    at: { venue: UserVenue; account: UserVenueAccount; entry: UserVenueOrder; due: Amount; n: number },
  ): Promise<boolean> {
    const { venue, account, entry, n } = at;
    const fail = async (why: string) => {
      await this.deps.store.end(row.id, this.deps.now(), { status: 'failed', failure: why });
      return true;
    };
    const position = (await venue.positions(account)).value.find((p) => p.symbol === row.symbol && p.size !== ZERO);
    if (!position || (position.side === 'long') !== (row.side === 'sell')) {
      if (restsStill(entry)) return true;
      if (this.positionGone.delete(row.id)) await this.deps.store.end(row.id, this.deps.now(), { status: 'cancelled' });
      else this.positionGone.add(row.id);
      return true;
    }
    this.positionGone.delete(row.id);
    const scope = { userId: row.userId, venueId: row.venueId, owner: row.owner, kind: 'protections' as const };
    if (!(await this.deps.keys.statusOnVenue({ userId: row.userId, kind: 'protections', venue, account })).approved) return false;
    const signing = await this.deps.keys.signingKeyFor(scope, { venue });
    if (!signing) return false;
    const admitted = await admitEngineOrder(this.deps, row);
    if ('refusal' in admitted) return fail(admitted.refusal);
    const market = (await venue.markets(account)).value.find((m) => m.symbol === row.symbol);
    if (!market) return fail(`${venue.venue.displayName} no longer lists ${row.symbol}`);
    if (row.triggerSource === 'mark' && market.mark.known) {
      const above = (row.kind === 'take_profit') === (row.side === 'sell');
      const mark = market.mark.value;
      if (above ? compare(row.triggerPrice, mark) <= 0 : compare(row.triggerPrice, mark) >= 0)
        return fail(`the mark price (${formatAmount(mark)}) had already passed ${formatAmount(row.triggerPrice)} when the order filled`);
    }
    const amount = min(entry.amount, position.size);
    const price = stopWorstPrice(row.side, {
      from: row.triggerPrice,
      tick: market.tickSize,
      closeSlippageBps: this.deps.closeSlippageBps,
    });
    const value = mul(amount, min(price, row.triggerPrice), 'floor');
    if (restsStill(entry) && compare(value, market.minOrderNotional ?? ZERO) < 0) return true;
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: row.symbol,
      side: row.side,
      type: 'market',
      amount,
      price,
      timeInForce: 'IOC',
      reduceOnly: true,
      trigger: { price: row.triggerPrice, source: row.triggerSource, role: row.kind },
      parentClientOrderKey: null,
      clientOrderKey: `${partPrefix(row)}:${n}:${formatAmount(entry.filled)}`,
      builderFee: null,
    };
    try {
      const { actionKey, prepared } = await this.deps.door.prepare(
        admitted.actor,
        { owner: row.owner, signer: { role: 'agent', address: signing.key.agentAddress }, intent },
        { protectionEngine: true },
      );
      const { outcome } = await this.deps.door.submit(admitted.actor, actionKey, await signForEngine(signing.signer, prepared), {
        protectionEngine: true,
      });
      if (outcome.definite && !outcome.accepted) return fail(outcome.refusal.detail);
      if (outcome.definite) await this.deps.store.setUnprotected(row.id, ZERO, this.deps.now());
      return true;
    } catch (err) {
      const refusal = orderRefusal(err);
      if (refusal === null) throw err;
      return fail(refusal);
    }
  }
}

/** A refusal of the order itself, in its words; null for a venue that is down, a busy key or a failed read, tried again. */
function orderRefusal(err: unknown): string | null {
  if (err instanceof VenueRefusalError) return err.refusal.code === 'venue_down' ? null : err.refusal.detail;
  if (err instanceof UserVenueDoorError) return err.status >= 500 || err.code.startsWith('idempotency.') ? null : err.message;
  return null;
}

/** What every order of one exit is stored under; its own list shows them as the position's exit orders (protections.ts). */
const partPrefix = (row: EntryExit) => `protection:${row.owner}:${row.kind}:${row.clientKey}`;
