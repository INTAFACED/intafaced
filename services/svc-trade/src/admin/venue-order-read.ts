import type { Principal } from '@intafaced/auth';
import {
  VenueRefusalError,
  encodeVenueWire,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueOrder,
  type VenueRefusal,
} from '@intafaced/venue-contracts';
import type { PreparedActionStore, StoredVenueAction } from '../venue/prepared-action-store.js';
import { TradeOpsError, requireOperator, type AuditWrite } from './common.js';

const VENUE_ORDER_READ_KIND = 'venue_orders.get';

const CLOID = /^0x[0-9a-f]{32}$/;

const FILLS_LEAD_MS = 60_000;

export interface VenueOrderReadDeps {
  readonly audit: (row: AuditWrite, at: Date) => Promise<string>;
  readonly venue: (() => Promise<UserVenue>) | null;
  readonly store: PreparedActionStore;
  readonly now: () => Date;
}

export type VenueOrderSent = 'accepted' | 'refused' | 'unknown';

export interface VenueOrderReject {
  readonly source: 'venue_refusal' | 'never_sent' | 'venue_cancel' | 'trigger_failure';
  readonly code: string;
  readonly detail: string;
}

export interface VenueOrderRead {
  readonly accountId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly subAccount: string | null;
  readonly venueClientOrderId: string;
  readonly recordedAt: Date;
  readonly sent: VenueOrderSent;
  readonly order: UserVenueOrder | null;
  readonly fills: readonly UserVenueFill[];
  readonly reject: VenueOrderReject | null;
  readonly asOf: Date;
  readonly auditId: string;
}

function sentOf(row: StoredVenueAction): { sent: VenueOrderSent; refusal: VenueRefusal | null } {
  const outcome = row.lastOutcome;
  if (outcome?.definite && !outcome.accepted) return { sent: 'refused', refusal: outcome.refusal };
  if (outcome?.definite && outcome.accepted) return { sent: 'accepted', refusal: null };
  return { sent: 'unknown', refusal: null };
}

function rejectOf(refusal: VenueRefusal | null, order: UserVenueOrder | null): VenueOrderReject | null {
  if (refusal)
    return { source: refusal.code === 'never_sent' ? 'never_sent' : 'venue_refusal', code: refusal.code, detail: refusal.detail };
  if (order?.status === 'rejected' && order.trigger?.failure)
    return { source: 'trigger_failure', code: 'trigger_failed', detail: order.trigger.failure };
  if ((order?.status === 'canceled' || order?.status === 'rejected') && order.cancelReason)
    return { source: 'venue_cancel', code: order.cancelReason, detail: order.cancelReason };
  return null;
}

export async function readVenueOrder(
  deps: VenueOrderReadDeps,
  principal: Principal,
  input: { accountId: string; venueClientOrderId: string },
): Promise<VenueOrderRead> {
  requireOperator(principal);
  const cloid = input.venueClientOrderId.trim().toLowerCase();
  if (!CLOID.test(cloid))
    throw new TradeOpsError('venue_order_id_invalid', 'a routed order id is the venue client order id (0x and 32 hex)');
  const accountId = input.accountId.trim();
  if (!accountId) throw new TradeOpsError('venue_order_account_required', 'name the customer whose order this is');
  if (!deps.venue)
    throw new TradeOpsError('trade.user_venue_off', 'the user-venue door is off: routed orders cannot be read from the venue');
  const row = await deps.store.placedOrder(accountId, cloid);
  if (!row) throw new TradeOpsError('venue_order_not_found', `this customer placed no routed order ${cloid} through INTAFACED`);
  const p = row.prepared;
  const account: UserVenueAccount = { venueId: p.venueId, owner: p.account.owner.toLowerCase(), subAccount: p.account.subAccount ?? null };
  const auditId = await deps.audit(
    {
      kind: VENUE_ORDER_READ_KIND,
      operatorId: principal.userId,
      accountId,
      objectId: cloid,
      approverId: null,
      reason: null,
      detail: { venueId: account.venueId, owner: account.owner, subAccount: account.subAccount },
    },
    deps.now(),
  );
  const { sent, refusal } = sentOf(row);
  try {
    const venue = await deps.venue();
    if (venue.venue.id !== account.venueId)
      throw new TradeOpsError('venue_order_other_venue', `this order was routed to ${account.venueId}, which the door does not reach now`);
    const read = await venue.orderByClientId(account, cloid);
    const order = read.value;
    const fills = order
      ? (await venue.fills(account, new Date(row.createdAt.getTime() - FILLS_LEAD_MS))).value
          .filter((f) => f.venueClientOrderId?.toLowerCase() === cloid)
          .sort((a, b) => a.filledAt.getTime() - b.filledAt.getTime() || a.fillId.localeCompare(b.fillId))
      : [];
    return {
      accountId,
      venueId: account.venueId,
      owner: account.owner,
      subAccount: account.subAccount,
      venueClientOrderId: cloid,
      recordedAt: row.createdAt,
      sent,
      order,
      fills,
      reject: rejectOf(refusal, order),
      asOf: read.asOf,
      auditId,
    };
  } catch (err) {
    if (err instanceof VenueRefusalError) throw new TradeOpsError(`trade.venue.${err.refusal.code}`, err.refusal.detail);
    throw err;
  }
}

export const venueOrderReadWire = (read: VenueOrderRead) => encodeVenueWire(read) as Record<string, unknown>;
