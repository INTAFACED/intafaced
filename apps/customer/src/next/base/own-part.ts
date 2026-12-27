import { sign } from './dec.ts';
import type { Dec, Draft, Preview } from '../plug.ts';

/** With leverage a trade is worth more than what of somebody's own money goes into it, so both stand there before they say yes. */
export interface OwnPart {
  readonly name: string;
  readonly amount: Dec;
}
/** Null: it is a coin that is paid in full, or an order that takes nothing, or nobody can say yet. */
export function ownPart(draft: Draft, v: Pick<Preview, 'margin' | 'effect'> | null | undefined): OwnPart | null {
  if (draft.do !== 'open' || !v?.margin || sign(v.margin) <= 0 || v.effect === 'shrinks' || v.effect === 'closes') return null;
  return { name: draft.leverage ? `Your money in it, at ${draft.leverage}×` : 'Your money in it', amount: v.margin };
}
