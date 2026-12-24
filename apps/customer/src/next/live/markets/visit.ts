/** When this person last looked, and what the things they have or follow cost then. It stands until they leave again. */
import type { Dec, MarketId, Time } from '../../plug';
import { cell } from '../cell';

export interface Seen {
  at: Time;
  prices: Record<MarketId, Dec>;
}
export type Visit = { user: string | null; seen: Seen } | null;
export const newVisit = () => cell<Visit>({ is: 'known', value: null, at: 0 });
/** Of this page. What they made since then is counted from the same moment and the same prices as what moved. */
export const lastVisit = newVisit();
