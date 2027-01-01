/**
 * What a trade has made or lost at another price, in one answer for the phone, the Mac, the desk and the search. It is always counted from the price: from
 * the entry to there, with the stops, the orders and a forced close that come on the way. The margin of a trade is never its loss. It is only what is set
 * aside for it, and a trade with cross margin can lose many times that, because the whole account stands behind it.
 */
import type { Dec, Plug, Position, Preview, Side, WhatIf } from '../plug.ts';
import { mul, sub } from './dec.ts';

type There = WhatIf['positions'][number];

/** Closed there: the whole trade, with its fees, its funding and what closed before where those are known, and otherwise the move alone. */
export const ifClosed = (one: There): Dec => one.whole ?? one.profit;
/** At that price: a trade that is still open has its open profit, and one that ended on the way what all of it made. */
export const atThat = (one: There): Dec => (one.ends ? ifClosed(one) : one.profit);

/** What it makes there with the fees of what filled on the way: what each of them is in the sum over all (`WhatIf.change`). */
export const netThere = ({ profit, feesThere }: { readonly profit: Dec; readonly feesThere?: Dec }): Dec =>
  feesThere ? sub(profit, feesThere) : profit;
type Fees = WhatIf['fees'];
/** Of several figures together: whether the fees of what fills on the way are in them (`WhatIf.fees`). */
export const feesOf = (each: readonly Fees[]): Fees => {
  const has = (x: Fees): boolean => each.includes(x);
  return has('some') || (has(true) && has(false)) ? 'some' : has(true) ? true : has(false) ? false : undefined;
};
/** What stands beside a figure from now. While nothing fills on the way no fee is due, and it is the move alone. */
export const feesSay = (fees: Fees): string => (fees === true ? 'with fees on fills' : fees ? 'before some fees' : 'before fees');

/** The trade where the exchange closes it by force. `first`: its stop closes all of it before. Null: it has no such price, or nobody can say what comes before. */
export function atLiquidation(
  whatIf: Plug['whatIf'],
  { market, liquidation, guardsRead }: Pick<Position, 'market' | 'liquidation' | 'guardsRead'>,
): { makes: Dec; first: boolean } | null {
  if (liquidation === null || guardsRead === 'unknown' || guardsRead === 'old') return null;
  const one = whatIf({ [market]: liquidation }).positions.find((x) => x.market === market);
  return one ? { makes: ifClosed(one), first: one.ends === 'stop' } : null;
}

/** What a move from one price to another makes of this size. Before fees. */
export const moved = (side: Side, size: Dec, from: Dec, to: Dec): Dec =>
  mul(side === 'long' ? sub(to, from) : sub(from, to), size, 'half-up');
/** The same for an order that isn't sent yet, at the price where it would be closed by force. The least it costs. Null: no price does, or it isn't known. */
export const atItsEnd = (v: Preview | null | undefined, side: Side): Dec | null =>
  v?.size && v.price && v.liquidation.after && !v.noLiquidationAfter ? moved(side, v.size, v.price, v.liquidation.after) : null;
