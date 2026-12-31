/** By itself, because every page tells it and only a form needs the sentences of `draft-impact-words.ts`. */
import type { DraftImpact } from '../plug.ts';
import { add, cmp, sub } from './dec.ts';

/**
 * Whom the missing dollars belong to. One bill's name never stands beside a sum that also holds other bills or safe money: then all of
 * them are named, and `together` says that the figures are for them in all.
 */
export function owedTo(
  impact: DraftImpact,
  b: DraftImpact['billsInDanger'][number],
): { readonly names: string; readonly together: boolean } {
  const reserve = impact.reserve != null && cmp(impact.reserve, '0') > 0 ? impact.reserve : '0';
  const others = cmp(sub(b.cumulativeNeeded ?? b.amount, add(b.amount, reserve)), '0') > 0;
  const safe = cmp(reserve, '0') > 0;
  const names =
    others && safe
      ? `${b.name}, what else is due by then and safe money`
      : others
        ? `${b.name} and what else is due by then`
        : safe
          ? `${b.name} and safe money`
          : b.name;
  return { names, together: others || safe };
}
