import type { ProtocolEscrowDeal } from '@intafaced/contracts/protocol-escrow';
import type { Trade } from '../schemas';

const ORDER_STATUS_OF: Partial<Record<ProtocolEscrowDeal['state'], Trade['status']>> = {
  disputed: 'disputed',
  released: 'released',
  refunded: 'cancelled',
};

export function orderBehindDeal(status: Trade['status'], state: ProtocolEscrowDeal['state']): boolean {
  if (['created', 'released', 'cancelled'].includes(status)) return false;
  if (state === 'paid') return status === 'escrowed';
  const due = ORDER_STATUS_OF[state];
  return due !== undefined && due !== status;
}

export function paymentWindowPassed(deal: Pick<ProtocolEscrowDeal, 'paymentDeadline' | 'chainTime'>, nowMs: number): boolean {
  return deal.paymentDeadline !== null && Math.max(deal.chainTime, Math.floor(nowMs / 1000)) >= deal.paymentDeadline;
}

export function sameContract(left: string | null, right: string | null): boolean {
  return left !== null && right !== null && left.toLowerCase() === right.toLowerCase();
}
