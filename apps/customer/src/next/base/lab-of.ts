/** Which market somebody stood at when they went to test an idea. It only fills in a word: nothing begins by it. */
import type { MarketId, Plug } from '../plug.ts';

export const LAB_TITLE = 'Test an idea';
export const LAB_CALLED = ['strategy', 'backtest', 'idea', 'test an idea'];
export const LAB_ALSO = 'backtesting pine script tradingview rules would it have made money past';

/** Whether the lab runs now, as the front door says it. Null: nobody knows yet, or not any more, and then nothing leads there. */
export function labRuns({ lab, nextDoor }: Pick<Plug, 'lab' | 'nextDoor'>): boolean | null {
  const now = nextDoor?.read();
  return !lab ? false : now?.is === 'known' ? now.value.some((one) => one.name === 'lab') : null;
}

let market: MarketId | null = null;
const watchers = new Set<() => void>();
export const labMarket = {
  read: (): MarketId | null => market,
  watch: (tell: () => void): (() => void) => (watchers.add(tell), () => void watchers.delete(tell)),
  set(next: MarketId | null | undefined): void {
    if (!next || next === market) return;
    market = next;
    for (const tell of watchers) tell();
  },
};
