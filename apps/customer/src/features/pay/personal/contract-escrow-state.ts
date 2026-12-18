import type { ProtocolEscrowDeal } from '@intafaced/contracts/protocol-escrow';
import type { Trade } from '../schemas';

const ORDER_STATUS_OF: Partial<Record<ProtocolEscrowDeal['state'], Trade['status']>> = {
  disputed: 'disputed',
  released: 'released',
  refunded: 'cancelled',
};

/** Whether the deal on the chain has moved past what the order records. A closed order stays closed. */
export function orderBehindDeal(status: Trade['status'], state: ProtocolEscrowDeal['state']): boolean {
  if (['created', 'released', 'cancelled'].includes(status)) return false;
  if (state === 'paid') return status === 'escrowed';
  const due = ORDER_STATUS_OF[state];
  return due !== undefined && due !== status;
}

/** The next block is stamped no earlier than the last one or the clock, so either past the deadline lets the seller refund. */
export function paymentWindowPassed(deal: Pick<ProtocolEscrowDeal, 'paymentDeadline' | 'chainTime'>, nowMs: number): boolean {
  return deal.paymentDeadline !== null && Math.max(deal.chainTime, Math.floor(nowMs / 1000)) >= deal.paymentDeadline;
}

export function sameContract(left: string | null, right: string | null): boolean {
  return left !== null && right !== null && left.toLowerCase() === right.toLowerCase();
}
