/** What a trade said by its risk comes to, for whoever has no account yet. An order is never made of it: its review works the size out anew, with the account's own fees. */
import type { Dec, Draft, Market, Quote } from '../plug.ts';
import { cmp, div, isZero, sub, toStep } from './dec.ts';

/** How much of the coin loses that much from here to its stop, before fees. Null: it isn't said by its risk, or that can't be known. */
export function aboutSize(
  draft: Draft,
  market: Market | undefined,
  quote: Quote | null | undefined,
): { size: Dec; stop: Dec; risk: Dec } | null {
  if (draft.do !== 'open' || draft.size.in !== 'risk' || draft.stop === 'none' || !market) return null;
  const from = (draft.kind === 'limit' ? draft.price : null) ?? draft.when ?? quote?.mark;
  if (!from) return null;
  const gap = draft.side === 'long' ? sub(from, draft.stop) : sub(draft.stop, from);
  if (cmp(gap, '0') <= 0) return null;
  const size = toStep(div(draft.size.amount, gap, 'floor'), market.sizeStep, 'floor');
  return isZero(size) ? null : { size, stop: draft.stop, risk: draft.size.amount };
}
