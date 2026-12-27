/** What a day may sensibly lose: the amount Home offers on a losing day, and the ones the search offers to somebody who asks for a limit. */
import type { Dec } from '../plug.ts';
import type { Open } from '../plug/lines.ts';
import { add, cmp, div, isDec, sign, sub, toStep } from './dec.ts';

/** The line of the search that a button opens: "day limit 300 from tomorrow". */
export const limitAsked = ({ most, from }: Extract<Open, { open: 'day-limit' }>): string =>
  `day limit ${most ?? ''}${most && from ? ' from tomorrow' : ''}`;

/** Down to a clean amount, so that it never promises more risk than was meant. */
function cleanStep(raw: Dec): Dec {
  const step = ([from, to]: readonly [Dec, Dec]): Dec | null => (cmp(raw, from) >= 0 ? toStep(raw, to, 'floor') : null);
  const steps = [
    ['100000', '5000'],
    ['10000', '1000'],
    ['1000', '50'],
    ['200', '25'],
    ['50', '10'],
    ['10', '5'],
    ['1', '1'],
  ] as const;
  for (const one of steps) {
    const clean = step(one);
    if (clean !== null) return clean;
  }
  return '1';
}

/** A twentieth of the account, and at most a quarter of what isn't kept as safe money. Exact, never a float. */
export function suggestDayLimit(equity: Dec, safeMoney: Dec = '0'): Dec | null {
  if (!isDec(equity) || sign(equity) <= 0) return null;
  const base = div(equity, '20', 'floor');
  const riskable = isDec(safeMoney) && sign(safeMoney) > 0 && cmp(equity, safeMoney) > 0 ? sub(equity, safeMoney) : equity;
  const capped = div(riskable, '4', 'floor');
  return cleanStep(cmp(base, capped) <= 0 ? base : capped);
}

/**
 * The limits to choose from: that amount, half of it and a fifth of it. One that today has already lost is never among them, because it would stop
 * every new trade at once. When today has lost them all, one that leaves a little more. Empty: there is none to offer.
 */
export function dayLimits(equity: Dec, safeMoney: Dec, lost: Dec | null): readonly Dec[] {
  const most = suggestDayLimit(equity, safeMoney);
  if (most === null) return [];
  const above = (a: Dec): boolean => cmp(a, lost ?? '0') > 0;
  const all = [...new Set([most, cleanStep(div(most, '2', 'floor')), cleanStep(div(most, '5', 'floor'))])].filter(above);
  return all.length || lost === null ? all : [cleanStep(add(lost, div(most, '4', 'floor')))].filter(above);
}
