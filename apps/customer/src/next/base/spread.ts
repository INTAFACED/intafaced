import { cmp, div, max, mul, toStep } from './dec';
import type { Spread, SpreadTerms } from '../plug';

export const workingSpread = (row: Spread) => ['active', 'sending', 'cancelling'].includes(row.status);
export const FIRST_SPREAD: SpreadTerms = { minutes: 30, vary: false };
export function spreadSize(
  terms: SpreadTerms,
  { lot, minimum, mark, total }: { lot: string; minimum: string | null | undefined; mark: string | null; total: string | null | undefined },
) {
  const pieces = terms.minutes * 2;
  if (
    !Number.isInteger(terms.minutes) ||
    terms.minutes < 5 ||
    terms.minutes > 180 ||
    !mark ||
    cmp(mark, '0') <= 0 ||
    minimum == null ||
    cmp(lot, '0') <= 0
  )
    return null;
  const least = max(lot, toStep(div(minimum, mark, 'ceil'), lot, 'ceil'));
  const smallest = mul(least, String(pieces), 'ceil');
  const each = total ? toStep(div(total, String(pieces), 'floor'), lot, 'floor') : null;
  return { pieces, each, smallest, short: !!total && cmp(total, smallest) < 0 };
}
