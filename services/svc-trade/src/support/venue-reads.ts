/**
 * SUPPORT'S READS ON THE LAUNCH DESK (J-support-public-20 #2): with the custody layer off, as launch runs,
 * INTAFACED holds none of the customer's money, so the desk's two reads behind the customer's grant come from where the
 * money is, through the user-venue door:
 *
 * - `venueBalances`: the customer's balance by asset, added up across the venue accounts their own wallet signed for
 *   through our door (`PreparedActionStore.ownerSignedAccounts`, as the founder's venue-account read finds them), each
 *   read from the venue itself. It answers `SUPPORT_CUSTOMER_BALANCE_READ` in place of the ledger's projection. A person
 *   with no such account holds nothing there. A venue that is down or refuses throws, so the door answers 503 and the
 *   desk is told the owner gave no answer, never an empty balance.
 * - `venueWithdrawals`: of the keys asked, the withdrawals this customer's own wallet signed on their venue account,
 *   each with the address it goes to, as the signed action holds it (`SUPPORT_VENUE_WITHDRAWALS_READ`). Anything else
 *   is left out the same way.
 * - `venueLinks` (J-support-public-20 #1): of the keys asked, the orders this customer's own wallet signed through our
 *   door, each with whether its outcome is unresolved, or the deposits the venue credited into their own venue accounts
 *   (`SUPPORT_VENUE_LINKS_READ`), for the desk to link to a request and rank it by.
 *
 * Read only: nothing is signed, sent, posted or stored, and there is no second balance store.
 */
import type { FastifyInstance } from 'fastify';
import { add, formatAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { ServiceAuthMode, ServiceVerifier, SupportCustomerBalances, SupportWithdrawalDestination } from '@intafaced/contracts';
import { httpRecordHandler } from '@intafaced/contracts/procedure-http';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { SUPPORT_VENUE_LINKS_READ, SUPPORT_VENUE_WITHDRAWALS_READ, type SupportVenueLink } from '@intafaced/contracts/support-read-grants';
import type { UserVenueAccount, UserVenueArrival, UserVenueBalance } from '@intafaced/venue-contracts';
import type { PreparedActionStore } from '../venue/prepared-action-store.js';
import type { VenueOrderByKey } from '../venue/user-venue-door.js';

/** The venue reads the balance needs: its id and one account's balances. A `UserVenue` is one. */
export interface SupportVenue {
  readonly venue: { readonly id: string };
  balances(account: UserVenueAccount): Promise<{ readonly value: readonly UserVenueBalance[] }>;
}

/** The customer's balance by asset across their own venue accounts, as the venue reports each. */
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
    // A figure below zero is not a balance this read can state (a margin account's loss): no answer, never a guess.
    if (b.free < ZERO || b.used < ZERO || b.total < ZERO) throw new Error(`the venue reports ${asset} below zero`);
    out[asset] = { free: formatAmount(b.free), used: formatAmount(b.used), total: formatAmount(b.total) };
  }
  return out;
}

/** Of `withdrawalIds`, the venue withdrawals this customer's own wallet signed through our door, with where each goes. */
export async function venueWithdrawals(
  store: Pick<PreparedActionStore, 'find'>,
  userId: string,
  withdrawalIds: readonly string[],
): Promise<SupportWithdrawalDestination[]> {
  const out: SupportWithdrawalDestination[] = [];
  for (const id of new Set(withdrawalIds)) {
    const row = await store.find(userId, id);
    const intent = row?.prepared.intent;
    // Signed by the account's owner wallet: a withdrawal only the owner can sign, never a prepared one left unsigned.
    if (!row || row.signature === null || intent?.kind !== 'withdraw') continue;
    out.push({ withdrawalId: id, destination: { kind: 'wallet', ref: intent.destination.toLowerCase() } });
  }
  return out;
}

export interface SupportVenueWithdrawalsDeps {
  /** The user-venue door's store, or null when the door is off: every read then answers 503. */
  readonly store: Pick<PreparedActionStore, 'find'> | null;
  readonly secret: string;
  readonly s2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode };
}

const answer = httpRecordHandler(SUPPORT_VENUE_WITHDRAWALS_READ, async (deps: { store: Pick<PreparedActionStore, 'find'> }, input) => ({
  withdrawals: await venueWithdrawals(deps.store, input.userId.toLowerCase(), input.withdrawalIds),
}));

/** `SUPPORT_VENUE_WITHDRAWALS_READ`'s door: svc-support only, signed with the body bound. */
export function registerSupportVenueWithdrawals(app: FastifyInstance, deps: SupportVenueWithdrawalsDeps): void {
  registerSupportDoor(app, {
    record: SUPPORT_VENUE_WITHDRAWALS_READ,
    deps,
    what: 'withdrawal read',
    handle: (store, body) => answer({ store }, body),
  });
}

/** What the link read needs from the user-venue door: its venue, its store, and one order's state read by its key. */
export interface SupportVenueLinkSource {
  readonly venue: () => Promise<SupportLinkVenue>;
  readonly store: Pick<PreparedActionStore, 'ownerSignedAccounts'>;
  /** `UserVenueDoor.ownOrderState`: the person's own order under this key as the order read gives it, or null. */
  readonly orderState: (userId: string, actionKey: string) => Promise<Pick<VenueOrderByKey, 'state'> | null>;
}

/** The venue reads the deposit link needs: its id and the credits into one account. A `UserVenue` is one. */
export interface SupportLinkVenue {
  readonly venue: { readonly id: string };
  arrivals?(account: UserVenueAccount): Promise<{ readonly value: readonly UserVenueArrival[] }>;
}

/**
 * Of `recordIds`, the customer's own launch-desk orders or deposits (J-support-public-20 #1):
 * - an order is one their own wallet signed through our door, and is `unresolved` while the order read gives it as
 *   `unknown` (sent, no definite answer, and not on the venue yet, or the venue not answering);
 * - a deposit is a credit of kind `deposit` the venue records, under its own id, into one of the venue accounts their
 *   own wallet signed for. A venue that keeps no record of credits gives no answer (throws), never "not theirs".
 * Anything else is left out the same way.
 */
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

const linksAnswer = httpRecordHandler(SUPPORT_VENUE_LINKS_READ, async (deps: SupportVenueLinkSource, input) => ({
  records: await venueLinks(deps, { userId: input.userId.toLowerCase(), kind: input.kind, recordIds: input.recordIds }),
}));

export interface SupportVenueLinksDeps {
  /** The user-venue door's reads, or null when the door is off: every read then answers 503. */
  readonly source: SupportVenueLinkSource | null;
  readonly secret: string;
  readonly s2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode };
}

/** `SUPPORT_VENUE_LINKS_READ`'s door: svc-support only, signed with the body bound. */
export function registerSupportVenueLinks(app: FastifyInstance, deps: SupportVenueLinksDeps): void {
  registerSupportDoor(app, {
    record: SUPPORT_VENUE_LINKS_READ,
    deps: { ...deps, store: deps.source },
    what: 'link read',
    handle: (source, body) => linksAnswer(source, body),
  });
}

/** One of support's signed venue doors: svc-support only, the body bound, valid input, the door on; any failure a 503. */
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
  app.post(record.path, async (req, reply) => {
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
