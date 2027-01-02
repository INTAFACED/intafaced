/** What the exchange sold for a loan, out of the moves that Activity lists (`apart`): which of them they are, and how they stand among what happened. */
import { coinName } from '@intafaced/contracts/coin-name';
import type { Event } from '../../plug';
import { derive, has, type Get } from '../store';
import type { Live } from '../../plug';
import { apart } from './lists';
import type { Apart } from './moved';

/** A dollar that goes out for a loan was paid back by the person. */
export const isLoanSale = (one: Apart): boolean =>
  one.with === 'loan' && one.direction === 'out' && one.asset !== 'USDC' && one.debt !== undefined;

export const withSales = (events: readonly Event[], moves: readonly Apart[]): readonly Event[] => {
  const sales = moves.filter(isLoanSale).map((one): Event => {
    const coin = coinName(one.asset);
    // The name, the time and the words of its line in Activity, which a press on it opens.
    return {
      id: one.moveId,
      at: Date.parse(one.movedAt),
      what: 'transfer',
      words: `${coin} sold to pay back your loan`,
      market: null,
      amount: null,
      state: 'done',
      forLoan: coin,
    };
  });
  return sales.length ? [...events, ...sales].sort((a, b) => b.at - a.at) : events;
};
/** Where the moves can't be read, the rest still stands. */
export const eventsWith = (events: Live<readonly Event[]>): Live<readonly Event[]> =>
  derive((get: Get) => {
    const [now, moves] = [get(events), apart(get)];
    return 'value' in now && has(moves) ? { ...now, value: withSales(now.value, moves.value) } : now;
  });
