import { dec, ZERO } from '../../../data/decimal';
import type { Draft } from '../../plug';
import type { Facts } from './facts';

export type CoinDraft = Extract<Draft, { do: 'open' | 'close' }>;
export const isCoin = ({ market }: Pick<Facts, 'market'>): boolean => market.kind === 'spot';
/** A coin is sold at the fee they agreed to, even if that is less than we ask now. The exchange can't take one from who never agreed to any. */
export const sellsAtAgreed = ({ feeAllowed, feeAgreed }: Pick<Facts, 'feeAllowed' | 'feeAgreed'>): boolean =>
  feeAllowed !== false || (dec(feeAgreed ?? null) ?? ZERO) > ZERO;
/** The draft as one about a coin. Null: it is about a future, or about something that was sent before. */
export const ofCoin = (draft: Draft, f: Facts): CoinDraft | null =>
  isCoin(f) && (draft.do === 'open' || draft.do === 'close') ? draft : null;
