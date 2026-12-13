import type { PayCustodyOpenItem, PayCustodyOpenItemsReply, PayCustodyOpenItemSum } from '@intafaced/contracts/pay-custody-deposit';

export type OpenItems = PayCustodyOpenItemsReply;
export type OpenItem = PayCustodyOpenItem;
export type OpenItemSum = PayCustodyOpenItemSum;

export const OPEN_ITEMS_WINDOW = 50;

export const OPEN_ITEM_KIND_LABEL: Readonly<Record<OpenItem['kind'], string>> = {
  held: 'Held, not credited',
  reversal_unfunded: 'Taken back by the chain, not covered',
};

const REASON_LABEL: Readonly<Record<string, string>> = {
  below_minimum: 'under the minimum deposit',
  address_expired: 'sent to an expired address',
  address_frozen: 'sent to a frozen address',
  travel_rule_declaration: 'waiting for the travel-rule declaration',
  travel_rule_review: 'travel rule under review',
  travel_rule_counterparty: 'travel rule waiting on the sending platform',
  travel_rule_expired: 'travel rule wait ran out (still held)',
  reversal_unfunded: 'the credited funds were already spent',
};

export function openItemWhy(item: Pick<OpenItem, 'status' | 'reason'>): string {
  if (item.reason) return REASON_LABEL[item.reason] ?? item.reason;
  return item.status === 'held_for_screening' ? 'held for screening' : item.status;
}

export function sumLine(sum: OpenItemSum): string {
  const parts = [`held ${sum.held} (${sum.heldCount})`, `not covered ${sum.reversalUnfunded} (${sum.reversalUnfundedCount})`];
  return `${sum.assetId} on ${sum.networkId}: custody minus ledger ${sum.net} — ${parts.join(', ')}`;
}

export function shownLine(reply: Pick<OpenItems, 'items' | 'total'>): string {
  return `Showing ${reply.items.length} of ${reply.total}.`;
}
