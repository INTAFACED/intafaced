import type { FastifyInstance } from 'fastify';
import { add, formatAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { ServiceAuthMode, ServiceVerifier, SupportCustomerBalances, SupportWithdrawalDestination } from '@intafaced/contracts';
import { httpRecordHandler } from '@intafaced/contracts/procedure-http';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import {
  SUPPORT_LINKED_RECORDS_READ,
  SUPPORT_VENUE_LINKS_READ,
  SUPPORT_VENUE_WITHDRAWALS_READ,
  type SupportLinkedFacts,
  type SupportLinkedRecord,
  type SupportLinkedRecordInput,
  type SupportVenueLink,
} from '@intafaced/contracts/support-read-grants';
import type {
  UserVenueAccount,
  UserVenueArrival,
  UserVenueBalance,
  UserVenueOrder,
  UserVenueWithdrawal,
  VenueOrderStatus,
} from '@intafaced/venue-contracts';
import type { PreparedActionStore } from '../venue/prepared-action-store.js';
import type { VenueOrderByKey } from '../venue/user-venue-door.js';

export interface SupportVenue {
  readonly venue: { readonly id: string };
  balances(account: UserVenueAccount): Promise<{ readonly value: readonly UserVenueBalance[] }>;
}

export async function venueBalances(
  deps: { readonly venue: () => Promise<SupportVenue>; readonly store: Pick<PreparedActionStore, 'ownerSignedAccounts'> },
  userId: string,
): Promise<SupportCustomerBalances> {
  const venue = await deps.venue();
  const venueId = venue.venue.id;
  const sums = new Map<string, { free: Amount; used: Amount; total: Amount }>();
  for (const { owner, subAccount } of await deps.store.ownerSignedAccounts(userId, venueId)) {
    const read = await venue.balances({ venueId, owner, subAccount });
    for (const b of read.value) {
      const held = sums.get(b.asset) ?? { free: ZERO, used: ZERO, total: ZERO };
      sums.set(b.asset, { free: add(held.free, b.free), used: add(held.used, b.locked), total: add(held.total, b.total) });
    }
  }
  const out: SupportCustomerBalances = {};
  for (const [asset, b] of [...sums].sort(([a], [z]) => a.localeCompare(z))) {
    if (b.free < ZERO || b.used < ZERO || b.total < ZERO) throw new Error(`the venue reports ${asset} below zero`);
    out[asset] = { free: formatAmount(b.free), used: formatAmount(b.used), total: formatAmount(b.total) };
  }
  return out;
}

async function venueWithdrawals(
  store: Pick<PreparedActionStore, 'find'>,
  userId: string,
  withdrawalIds: readonly string[],
): Promise<SupportWithdrawalDestination[]> {
  const out: SupportWithdrawalDestination[] = [];
  for (const id of new Set(withdrawalIds)) {
    const row = await store.find(userId, id);
    const intent = row?.prepared.intent;
    if (!row || row.signature === null || intent?.kind !== 'withdraw') continue;
    out.push({ withdrawalId: id, destination: { kind: 'wallet', ref: intent.destination.toLowerCase() } });
  }
  return out;
}

export interface SupportVenueWithdrawalsDeps {
  readonly store: Pick<PreparedActionStore, 'find'> | null;
  readonly secret: string;
  readonly s2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode };
}

const answer = httpRecordHandler(SUPPORT_VENUE_WITHDRAWALS_READ, async (deps: { store: Pick<PreparedActionStore, 'find'> }, input) => ({
  withdrawals: await venueWithdrawals(deps.store, input.userId.toLowerCase(), input.withdrawalIds),
}));

export function registerSupportVenueWithdrawals(app: FastifyInstance, deps: SupportVenueWithdrawalsDeps): void {
  registerSupportDoor(app, {
    record: SUPPORT_VENUE_WITHDRAWALS_READ,
    deps,
    what: 'withdrawal read',
    handle: (store, body) => answer({ store }, body),
  });
}

export interface SupportVenueLinkSource {
  readonly venue: () => Promise<SupportLinkVenue>;
  readonly store: Pick<PreparedActionStore, 'ownerSignedAccounts'>;
  readonly orderState: (userId: string, actionKey: string) => Promise<Pick<VenueOrderByKey, 'state'> | null>;
}

export interface SupportLinkVenue {
  readonly venue: { readonly id: string };
  arrivals?(account: UserVenueAccount): Promise<{ readonly value: readonly UserVenueArrival[] }>;
}

export async function venueLinks(
  deps: SupportVenueLinkSource,
  { userId, kind, recordIds }: { readonly userId: string; readonly kind: 'order' | 'deposit'; readonly recordIds: readonly string[] },
): Promise<SupportVenueLink[]> {
  const ids = [...new Set(recordIds)];
  if (kind === 'order') {
    const out: SupportVenueLink[] = [];
    for (const id of ids) {
      const read = await deps.orderState(userId, id);
      if (!read || read.state === 'not_sent') continue;
      out.push({ recordId: id, unresolved: read.state === 'unknown' });
    }
    return out;
  }
  const venue = await deps.venue();
  if (!venue.arrivals) throw new Error(`${venue.venue.id} keeps no record of credits`);
  const credited = new Set<string>();
  for (const { owner, subAccount } of await deps.store.ownerSignedAccounts(userId, venue.venue.id)) {
    const read = await venue.arrivals({ venueId: venue.venue.id, owner, subAccount });
    for (const a of read.value) if (a.kind === 'deposit') credited.add(a.arrivalId);
  }
  return ids.filter((id) => credited.has(id)).map((recordId) => ({ recordId, unresolved: false }));
}

export interface SupportLinkedSource {
  readonly venue: () => Promise<
    SupportLinkVenue & { withdrawal(account: UserVenueAccount, nonce: string): Promise<{ readonly value: UserVenueWithdrawal | null }> }
  >;
  readonly store: Pick<PreparedActionStore, 'ownerSignedAccounts' | 'find'>;
  readonly orderState: (userId: string, actionKey: string) => Promise<Pick<VenueOrderByKey, 'state' | 'order'> | null>;
}

const ORDER_STATE = {
  pending: 'open',
  open: 'open',
  partially_filled: 'part_done',
  filled: 'done',
  canceled: 'stopped',
  rejected: 'failed',
  expired: 'stopped',
} as const satisfies Record<VenueOrderStatus, SupportLinkedFacts['state']>;

const orderWords = (read: { state: VenueOrderByKey['state']; order: UserVenueOrder | null }): SupportLinkedFacts['state'] =>
  read.state === 'refused' ? 'failed' : read.order ? ORDER_STATE[read.order.status] : 'unknown';

export async function linkedRecords(
  deps: SupportLinkedSource,
  { userId, records }: { readonly userId: string; readonly records: readonly SupportLinkedRecordInput[] },
): Promise<SupportLinkedRecord[]> {
  let credits: Map<string, UserVenueArrival> | null = null;
  const deposits = async () => {
    if (credits) return credits;
    const venue = await deps.venue();
    if (!venue.arrivals) throw new Error(`${venue.venue.id} keeps no record of credits`);
    credits = new Map();
    for (const { owner, subAccount } of await deps.store.ownerSignedAccounts(userId, venue.venue.id))
      for (const a of (await venue.arrivals({ venueId: venue.venue.id, owner, subAccount })).value)
        if (a.kind === 'deposit') credits.set(a.arrivalId, a);
    return credits;
  };
  const factsOf = async ({ kind, recordId }: SupportLinkedRecordInput): Promise<SupportLinkedFacts | null> => {
    if (kind === 'deposit') {
      const credit = (await deposits()).get(recordId);
      return credit
        ? { at: credit.arrivedAt.toISOString(), state: 'done', asset: credit.asset, amount: formatAmount(credit.amount), side: null }
        : null;
    }
    const row = await deps.store.find(userId, recordId);
    const intent = row?.prepared.intent;
    if (!row || row.signature === null || !intent) return null;
    const at = row.createdAt.toISOString();
    if (kind === 'withdrawal') {
      if (intent.kind !== 'withdraw') return null;
      const read = (await (await deps.venue()).withdrawal(row.prepared.account, row.prepared.nonce)).value;
      const refused = row.lastOutcome?.definite === true && !row.lastOutcome.accepted;
      const state = read ? ({ pending: 'open', done: 'done', failed: 'failed' } as const)[read.status] : refused ? 'failed' : 'unknown';
      return { at, state, asset: intent.asset, amount: formatAmount(intent.amount), side: null };
    }
    if (intent.kind !== 'place_order') return null;
    const read = await deps.orderState(userId, recordId);
    if (!read || read.state === 'not_sent') return null;
    return { at, state: orderWords(read), asset: intent.symbol, amount: formatAmount(intent.amount), side: intent.side };
  };
  const out: SupportLinkedRecord[] = [];
  for (const record of records) {
    const facts = await factsOf(record);
    if (facts) out.push({ ...record, facts });
  }
  return out;
}

const linkedAnswer = httpRecordHandler(SUPPORT_LINKED_RECORDS_READ, async (deps: SupportLinkedSource, input) => ({
  records: await linkedRecords(deps, { userId: input.userId.toLowerCase(), records: input.records }),
}));

export function registerSupportLinkedRecords(
  app: FastifyInstance,
  deps: Omit<SupportVenueLinksDeps, 'source'> & { readonly source: SupportLinkedSource | null },
): void {
  registerSupportDoor(app, {
    record: SUPPORT_LINKED_RECORDS_READ,
    deps: { ...deps, store: deps.source },
    what: 'linked records read',
    handle: (source, body) => linkedAnswer(source, body),
  });
}

const linksAnswer = httpRecordHandler(SUPPORT_VENUE_LINKS_READ, async (deps: SupportVenueLinkSource, input) => ({
  records: await venueLinks(deps, { userId: input.userId.toLowerCase(), kind: input.kind, recordIds: input.recordIds }),
}));

export interface SupportVenueLinksDeps {
  readonly source: SupportVenueLinkSource | null;
  readonly secret: string;
  readonly s2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode };
}

export function registerSupportVenueLinks(app: FastifyInstance, deps: SupportVenueLinksDeps): void {
  registerSupportDoor(app, {
    record: SUPPORT_VENUE_LINKS_READ,
    deps: { ...deps, store: deps.source },
    what: 'link read',
    handle: (source, body) => linksAnswer(source, body),
  });
}

function registerSupportDoor<D>(
  app: FastifyInstance,
  {
    record,
    deps,
    what,
    handle,
  }: {
    readonly record: {
      readonly path: string;
      readonly access: { readonly callers: readonly string[] };
      readonly input: { safeParse(v: unknown): { success: boolean } };
    };
    readonly deps: {
      readonly store: D | null;
      readonly secret: string;
      readonly s2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode };
    };
    readonly what: string;
    readonly handle: (store: D, body: unknown) => Promise<unknown>;
  },
): void {
  const callers: readonly string[] = record.access.callers;
  app.post(record.path, { config: { venueLane: 'person' } }, async (req, reply) => {
    let caller: string | null = null;
    try {
      caller =
        typeof deps.secret === 'string' && deps.secret.length > 0
          ? verifyServiceRequest(req, {
              verifier: deps.s2s?.verifier,
              mode: deps.s2s?.mode,
              legacySecret: deps.secret,
              bodyBindMode: 'require',
            }).service
          : null;
    } catch {
      caller = null;
    }
    if (caller === null) return reply.code(401).send({ error: 'service credentials required', code: 'trade.unauthenticated' });
    if (!callers.includes(caller))
      return reply.code(403).send({ error: `this ${what} is for the support service only`, code: 'trade.support_read_forbidden' });
    if (!record.input.safeParse(req.body).success)
      return reply.code(400).send({ error: `${what} input is invalid`, code: 'trade.support_read_input' });
    const store = deps.store;
    if (!store) return reply.code(503).send({ error: 'the venue door is off', code: 'trade.support_read_unavailable' });
    try {
      return await handle(store, req.body);
    } catch {
      return reply.code(503).send({ error: `${what} unavailable`, code: 'trade.support_read_unavailable' });
    }
  });
}
