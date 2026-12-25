/** Every order of the last seven days that filled something, and every other one that the exchange still lists, each with what the trade made that it ended. */
import type { Live, OrderRecord, Trade } from '../plug';
import { orders, past, readFills, whose } from './account';
import { everyTrade } from './money/rooms';
import { endOf, openOf, recordsOf, type WholeOf } from './orders/record';
import { live, map, perObject, type Get } from './store';
import { trades } from './trades';

const tradeKey = (market: string, closedAt: number, closingFillId: string): string => `${market}\0${closedAt}\0${closingFillId}`;
const tradesByEnd = perObject((list: readonly Trade[]): ReadonlyMap<string, Trade['result']> => {
  const by = new Map<string, Trade['result']>();
  for (const one of list) {
    if (one.closingFillId === undefined || Number.isNaN(one.closedAt)) continue;
    const key = tradeKey(one.market, one.closedAt, one.closingFillId);
    if (!by.has(key)) by.set(key, one.result);
  }
  return by;
});

const wholeIn =
  (get: Get): WholeOf =>
  (market, at, fillId) => {
    const week = get(trades);
    const key = Number.isNaN(at) ? null : tradeKey(market, at, fillId);
    const found = key !== null && 'value' in week ? tradesByEnd(week.value).get(key) : undefined;
    if (found !== undefined) return found;
    if (week.is === 'loading') return undefined;
    // It began before those seven days, so the list from the first day on is asked, and only then.
    const every = get(everyTrade);
    return 'value' in every
      ? key !== null
        ? (tradesByEnd(every.value).get(key) ?? null)
        : null
      : every.is === 'loading'
        ? undefined
        : null;
  };

export const records: Live<readonly OrderRecord[]> = live(whose, (get) =>
  map(readFills(get), (fills) => {
    const [over, open] = [get(past), get(orders)];
    // One that is on both lists has just ended.
    const listed = [...('value' in open ? open.value.map(openOf) : []), ...('value' in over ? over.value.map(endOf) : [])];
    return recordsOf(fills, listed, wholeIn(get));
  }),
);
