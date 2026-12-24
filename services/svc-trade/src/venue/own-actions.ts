import { VENUE_OWN_ACTIONS_MOST, type VenueOwnAction, type VenueOwnActions } from '@intafaced/contracts/trade-venue-own-actions-procedures';
import { formatAmount } from '@intafaced/ledger-client/money';
import {
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type UserVenueAccount,
  type VenueIntent,
  type VenueLegOutcome,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import type { PreparedActionStore, StoredVenueAction } from './prepared-action-store.js';

/** What changes a trade. Money that is sent, permissions and account settings are no part of one. */
export const TRADE_KINDS = [
  'place_order',
  'place_orders',
  'replace_order',
  'amend_order',
  'move_trigger',
  'cancel_order',
  'cancel_orders',
  'update_leverage',
  'update_isolated_margin',
] as const satisfies readonly VenueIntent['kind'][];

type Did = VenueOwnAction['did'];
interface Leg {
  readonly symbol: string;
  readonly did: Did;
}

function orderOf(venueId: string, one: PlaceUserOrderIntent, replaces: string | null = null): Leg {
  const { symbol, side, type, reduceOnly, trigger, parentClientOrderKey: parent } = one;
  return {
    symbol,
    did: {
      what: 'order',
      order: {
        venueClientOrderId: venueClientOrderId(venueId, one.clientOrderKey),
        side,
        type,
        amount: formatAmount(one.amount),
        price: formatAmount(one.price),
        reduceOnly,
        trigger: trigger ? { price: formatAmount(trigger.price), role: trigger.role } : null,
        parentClientOrderId: parent ? venueClientOrderId(venueId, parent) : null,
      },
      replaces,
    },
  };
}

/** One signed action can be several orders, and the exchange answers for each of them in this order. */
function legsOf(venueId: string, intent: VenueIntent): Leg[] {
  switch (intent.kind) {
    case 'place_order':
      return [orderOf(venueId, intent)];
    case 'place_orders':
      return intent.orders.map((one) => orderOf(venueId, one));
    case 'replace_order':
      return [orderOf(venueId, intent.order, intent.venueClientOrderId)];
    case 'amend_order':
      return [
        {
          symbol: intent.symbol,
          did: {
            what: 'amend',
            venueClientOrderId: intent.venueClientOrderId,
            amount: formatAmount(intent.amount),
            price: formatAmount(intent.price),
          },
        },
      ];
    case 'move_trigger':
      return [
        {
          symbol: intent.symbol,
          did: { what: 'move trigger', venueClientOrderId: intent.venueClientOrderId, price: formatAmount(intent.triggerPrice) },
        },
      ];
    case 'cancel_order':
      return [{ symbol: intent.symbol, did: { what: 'cancel', venueClientOrderId: venueClientOrderId(venueId, intent.clientOrderKey) } }];
    case 'cancel_orders':
      return intent.orders.map((one) => ({
        symbol: one.symbol,
        did: { what: 'cancel', venueClientOrderId: one.venueClientOrderId },
      }));
    case 'update_leverage':
      return [{ symbol: intent.symbol, did: { what: 'leverage', leverageBps: intent.leverageBps, marginMode: intent.marginMode } }];
    case 'update_isolated_margin':
      return [{ symbol: intent.symbol, did: { what: 'margin', direction: intent.direction, amount: formatAmount(intent.amount) } }];
    default:
      return [];
  }
}

const refusalOf = (one: VenueLegOutcome) => (one.accepted ? null : { code: one.refusal.code, detail: one.refusal.detail });

/** What the exchange said about this leg. An accepted action whose own answer for the leg is missing is not called accepted. */
function answerOf(outcome: VenueSubmitOutcome | null, kind: VenueIntent['kind'], leg: number): Pick<VenueOwnAction, 'state' | 'refusal'> {
  if (!outcome?.definite) return { state: 'unanswered', refusal: null };
  if (!outcome.accepted) return { state: 'refused', refusal: refusalOf(outcome) };
  // The first answer of a replacement is about the order that goes, the second about the one that comes.
  const own = outcome.legs?.[kind === 'replace_order' ? 1 : leg];
  if (own) return { state: own.accepted ? 'accepted' : 'refused', refusal: refusalOf(own) };
  return outcome.legs || kind === 'place_orders' ? { state: 'unanswered', refusal: null } : { state: 'accepted', refusal: null };
}

function toldOf(row: StoredVenueAction, symbol: string): VenueOwnAction[] {
  const { sentAt, prepared, lastOutcome } = row;
  if (!row.signature || !sentAt) return [];
  return legsOf(prepared.venueId, prepared.intent).flatMap((leg, i) =>
    leg.symbol === symbol
      ? [
          {
            key: row.businessKey,
            at: sentAt.toISOString(),
            symbol,
            ...answerOf(lastOutcome, prepared.intent.kind, i),
            did: leg.did,
          },
        ]
      : [],
  );
}

export async function readOwnActions(
  store: Pick<PreparedActionStore, 'signedInMarket'>,
  ask: {
    readonly userId: string;
    readonly account: UserVenueAccount;
    readonly symbol: string;
    readonly since: Date;
    readonly until: Date | null;
  },
  now: Date,
): Promise<VenueOwnActions> {
  const rows = await store.signedInMarket({ ...ask, kinds: TRADE_KINDS, limit: VENUE_OWN_ACTIONS_MOST + 1 });
  const told = rows.slice(0, VENUE_OWN_ACTIONS_MOST).reverse();
  return { actions: told.flatMap((row) => toldOf(row, ask.symbol)), more: rows.length > VENUE_OWN_ACTIONS_MOST, asOf: now.toISOString() };
}
