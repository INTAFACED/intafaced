import { venueBound } from '@intafaced/contracts/venue-price';
import { formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';

export function venueBoundPrice(
  side: 'buy' | 'sell',
  { moved, reference, tick }: { moved: Amount; reference: Amount; tick: Amount },
): Amount {
  if (moved <= ZERO || reference <= ZERO) return ZERO;
  return parseAmount(venueBound(side, { moved: formatAmount(moved), reference: formatAmount(reference), tick: formatAmount(tick) }));
}
