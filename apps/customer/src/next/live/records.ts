/** Every order of the last seven days that filled something, each with what the trade made that it ended. */
import type { Live, OrderRecord } from '../plug';
import { readFills, whose } from './account';
import { everyTrade } from './money/rooms';
import { recordsOf, type WholeOf } from './orders/record';
import { live, map } from './store';
import { trades } from './trades';

export const records: Live<readonly OrderRecord[]> = live(whose, (get) =>
  map(readFills(get), (fills) => {
    const wholeOf: WholeOf = (market, at) => {
      const week = get(trades);
      const ends = (one: { market: string; closedAt: number }) => one.market === market && one.closedAt === at;
      const found = 'value' in week ? week.value.find(ends) : undefined;
      if (found) return found.result;
      if (week.is === 'loading') return undefined;
      // It began before those seven days, so the list from the first day on is asked, and only then.
      const every = get(everyTrade);
      return 'value' in every ? (every.value.find(ends)?.result ?? null) : every.is === 'loading' ? undefined : null;
    };
    return recordsOf(fills, wholeOf);
  }),
);
