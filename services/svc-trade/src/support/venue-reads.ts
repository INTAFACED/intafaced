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
 *
 * Read only: nothing is signed, sent, posted or stored, and there is no second balance store.
 */
import type { FastifyInstance } from 'fastify';
import { add, formatAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { ServiceAuthMode, ServiceVerifier, SupportCustomerBalances, SupportWithdrawalDestination } from '@intafaced/contracts';
import { httpRecordHandler } from '@intafaced/contracts/procedure-http';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { SUPPORT_VENUE_WITHDRAWALS_READ } from '@intafaced/contracts/support-read-grants';
import type { UserVenueAccount, UserVenueBalance } from '@intafaced/venue-contracts';
import type { PreparedActionStore } from '../venue/prepared-action-store.js';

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
  const callers: readonly string[] = SUPPORT_VENUE_WITHDRAWALS_READ.access.callers;
  app.post(SUPPORT_VENUE_WITHDRAWALS_READ.path, async (req, reply) => {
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
      return reply.code(403).send({ error: 'this withdrawal read is for the support service only', code: 'trade.support_read_forbidden' });
    if (!SUPPORT_VENUE_WITHDRAWALS_READ.input.safeParse(req.body).success)
      return reply.code(400).send({ error: 'withdrawal read input is invalid', code: 'trade.support_read_input' });
    const store = deps.store;
    if (!store) return reply.code(503).send({ error: 'the venue door is off', code: 'trade.support_read_unavailable' });
    try {
      return await answer({ store }, req.body);
    } catch {
      return reply.code(503).send({ error: 'withdrawal read unavailable', code: 'trade.support_read_unavailable' });
    }
  });
}
