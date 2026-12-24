/** Every order of the last seven days that filled something, and every other one that the exchange still lists, each with what the trade made that it ended. */
import type { Live, OrderRecord, Trade } from '../plug';
import { orders, past, readFills, whose } from './account';
import { everyTrade } from './money/rooms';
import { endOf, openOf, recordsOf, type WholeOf } from './orders/record';
import { live, map, type Get } from './store';
import { trades } from './trades';

const wholeIn =
  (get: Get): WholeOf =>
  (market, at, fillId) => {
    const week = get(trades);
    const ends = (one: Trade) => one.market === market && one.closedAt === at && one.closingFillId === fillId;
    const found = 'value' in week ? week.value.find(ends) : undefined;
    if (found) return found.result;
    if (week.is === 'loading') return undefined;
    // It began before those seven days, so the list from the first day on is asked, and only then.
    const every = get(everyTrade);
    return 'value' in every ? (every.value.find(ends)?.result ?? null) : every.is === 'loading' ? undefined : null;
  };

export const records: Live<readonly OrderRecord[]> = live(whose, (get) =>
  map(readFills(get), (fills) => {
    const [over, open] = [get(past), get(orders)];
    // One that is on both lists has just ended.
    const listed = [...('value' in open ? open.value.map(openOf) : []), ...('value' in over ? over.value.map(endOf) : [])];
    return recordsOf(fills, listed, wholeIn(get));
  }),
);
