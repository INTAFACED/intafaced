import { formatAmount } from '@intafaced/ledger-client/money';
import { entryWithExitsOf, type PlaceUserOrderIntent, type PreparedVenueAction } from '@intafaced/venue-contracts';
import type { StoredVenueAction } from './prepared-action-store.js';

/** The same order went out after the review that asks for it was opened: from another tab, another device, or the same person twice. */
export class SameOrderSent extends Error {
  constructor(readonly businessKey: string) {
    super(`the order under ${businessKey} is the one this review asks for, and it was sent after the review was opened`);
  }
}

/** A market order's bound moves with each review, so it is not part of what makes two orders the same. */
const orderSays = (o: PlaceUserOrderIntent) => [
  o.symbol,
  o.side,
  o.type,
  formatAmount(o.amount),
  o.type === 'market' ? null : formatAmount(o.price),
  o.reduceOnly,
  o.trigger ? [o.trigger.role, formatAmount(o.trigger.price)] : null,
];

function asked({ intent, account, venueId }: Pick<PreparedVenueAction, 'intent' | 'account' | 'venueId'>): string | null {
  if (intent.kind !== 'place_order' && intent.kind !== 'place_orders') return null;
  const orders = intent.kind === 'place_order' ? [intent] : intent.orders;
  const entry = entryWithExitsOf(orders)?.entry;
  return JSON.stringify([
    venueId,
    account.owner.toLowerCase(),
    account.subAccount?.toLowerCase() ?? null,
    entry ? [orderSays(entry)] : orders.map(orderSays),
  ]);
}

/** An entry that leaves in parts, one for each of its targets: the parts of one press are alike and no order sent twice. */
const PART = /^(.+):p(\d+)$/;
function ofOnePress(one: string, other: string): boolean {
  const [a, b] = [PART.exec(one), PART.exec(other)];
  return a !== null && b !== null && a[1] === b[1] && a[2] !== b[2];
}

const refused = ({ lastOutcome }: StoredVenueAction) => lastOutcome?.definite === true && !lastOutcome.accepted;

export function assertNotSentAlready(
  mine: { readonly businessKey: string; readonly prepared: Pick<PreparedVenueAction, 'intent' | 'account' | 'venueId'> },
  signedSince: readonly StoredVenueAction[],
): void {
  const wanted = asked(mine.prepared);
  const same = signedSince.find(
    (row) =>
      row.businessKey !== mine.businessKey &&
      !ofOnePress(row.businessKey, mine.businessKey) &&
      !refused(row) &&
      asked(row.prepared) === wanted,
  );
  if (wanted !== null && same) throw new SameOrderSent(same.businessKey);
}
