import type { Live, MarketId, Plug, Time } from '../../plug';

/**
 * What became of an order that had no answer, the newest first. The app's engine asks the exchange until it knows and says it here
 * (`told` in its contract). The practice engine beside this desk has no such list: there the same order is asked about once more.
 */
export interface Told {
  market: MarketId;
  at: Time;
  words: string;
  reached: boolean;
}
const NOTHING = { is: 'known', value: [], at: 0 } as const,
  NONE: Live<readonly Told[]> = { read: () => NOTHING, watch: () => () => {} };
export const toldOf = (p: Plug & { told?: Live<readonly Told[]> | undefined }) => p.told ?? NONE;
