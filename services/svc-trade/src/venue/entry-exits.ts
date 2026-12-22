import { randomUUID } from 'node:crypto';
import { compare, formatAmount, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import type { entryExitSchema } from '@intafaced/contracts/trade-entry-exits-procedures';
import {
  entryWithExitsOf,
  exitKeyBesideEntry,
  VenueRefusalError,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueOrder,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import type { z } from 'zod';
import type { EntryExit, EntryExitStore } from './entry-exit-store.js';
import { stopWorstPrice } from './close-slippage.js';
import { admitEngineOrder, engineActor, restsStill, signForEngine, type EngineGates } from './protections.js';
import type { ServerAgentKeys } from './server-agent-keys.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import { inOrderLane } from './venue-lane.js';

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

  /**
   * External: Hyperliquid stands the exits of a resting entry only once it has filled whole, so our engine covers each part that
   * fills before that, under the agent permission.
   */
  async coverParts(
    principal: Principal,
    sent: { readonly actionKey: string; readonly outcome: VenueSubmitOutcome },
    region: string,
  ): Promise<void> {
    const { outcome } = sent;
    if (!outcome.definite || !outcome.accepted) return;
    const [entryLeg, ...exitLegs] = outcome.legs ?? [];
    if (!entryLeg?.accepted || (entryLeg.order && !restsStill(entryLeg.order))) return;
    const prepared = (await this.deps.door.stored(principal, sent.actionKey))?.prepared;
    const group = prepared?.intent.kind === 'place_orders' ? entryWithExitsOf(prepared.intent.orders) : null;
    if (!prepared || !group || group.entry.timeInForce === 'IOC') return;
    for (const [i, exit] of group.exits.entries()) {
      if (!exit.trigger || exitLegs[i]?.accepted !== true) continue;
      await this.save({
        userId: principal.userId,
        venueId: prepared.venueId,
        owner: prepared.account.owner,
        clientKey: `${venueClientOrderId(prepared.venueId, group.entry.clientOrderKey)}-${exit.trigger.role}`,
        entryKey: group.entry.clientOrderKey,
        symbol: exit.symbol,
        kind: exit.trigger.role,
        side: exit.side,
        triggerPrice: exit.trigger.price,
        triggerSource: exit.trigger.source,
        region,
      });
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
  }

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
      if (entry.status === 'filled' && (await this.venueHoldsExit(row, { venue, account }))) {
        if (await this.takeBackParts(row, { venue, account })) await this.deps.store.end(row.id, this.deps.now(), { status: 'set' });
        continue;
      }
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
      approved = (await inOrderLane(() => this.protect(row, { venue, account, entry, due, n: part.sent + 1 }))) && approved;
    }
    return approved;
  }

  private async venueHoldsExit(row: EntryExit, at: { venue: UserVenue; account: UserVenueAccount }): Promise<boolean> {
    const key = exitKeyBesideEntry(row.entryKey, row.kind);
    if (key === null) return false;
    const exit = (await at.venue.orderByClientId(at.account, venueClientOrderId(row.venueId, key))).value;
    return exit !== null && exit.status !== 'rejected';
  }

  private async takeBackParts(row: EntryExit, { venue, account }: { venue: UserVenue; account: UserVenueAccount }): Promise<boolean> {
    const actor = engineActor(row.userId, 'none');
    for (const part of await this.deps.door.storedByPrefix(actor, `${partPrefix(row)}:`)) {
      if (!part.signature) continue;
      const resting = (await venue.orderByClientId(account, venueClientOrderId(row.venueId, part.businessKey))).value;
      if (!resting || !restsStill(resting)) continue;
      const scope = { userId: row.userId, venueId: row.venueId, owner: row.owner, kind: 'protections' as const };
      const signing = await this.deps.keys.signingKeyFor(scope, { venue, allowStoppedForCancel: true });
      if (!signing) return false;
      const { actionKey, prepared } = await this.deps.door.prepare(
        actor,
        {
          owner: row.owner,
          signer: { role: 'agent', address: signing.key.agentAddress },
          intent: { kind: 'cancel_order', symbol: row.symbol, clientOrderKey: part.businessKey },
          removesStop: true,
        },
        { protectionEngine: true },
      );
      const { outcome } = await this.deps.door.submit(actor, actionKey, await signForEngine(signing.signer, prepared), {
        protectionEngine: true,
      });
      if (!outcome.definite) return false;
    }
    return true;
  }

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
    const { venue, account, entry, due, n } = at;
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
    const amount = min(due, position.size);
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

function orderRefusal(err: unknown): string | null {
  if (err instanceof VenueRefusalError) return err.refusal.code === 'venue_down' ? null : err.refusal.detail;
  if (err instanceof UserVenueDoorError) return err.status >= 500 || err.code.startsWith('idempotency.') ? null : err.message;
  return null;
}

const partPrefix = (row: EntryExit) => `protection:${row.owner}:${row.kind}:${row.clientKey}`;
