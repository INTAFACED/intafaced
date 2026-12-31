/** Reads only while a person has their statement open. Same list as Activity, with independent
 * midnight and current readings from the bank and the wallet network. No balances are kept here. */
import { daySchema } from '@intafaced/savings-contract';
import { APP_CHAIN_ID } from '../../../features/protocol/plain';
import type { CashDay } from '../../plug/cash-day';
import { api } from '../services';
import { has, live, LOADING, perKey, type Answer } from '../store';
import { cashRecord } from './cash-record';
import { listed } from './lists';
import { mine, spending } from './reads';
import { whichOne } from './settled';

const REFRESH = 10_000;
const gap = (why: string): Answer<CashDay> => ({ missing: 'unread', why, over: true });
export const cashDay = perKey((day) => {
  const wallet = mine(
    'money-savings-day:' + day,
    (signal) => api.read().scopedRest('savings', '/v1/days/' + day, daySchema, { signal }),
    REFRESH,
  );
  return live<CashDay>(whichOne, (get) => {
    if (spending(get) !== null) return gap('Spending history is unavailable.');
    const w = wallet(get),
      a = get(listed);
    if (!has(w)) return w.missing === 'loading' ? LOADING : gap('Wallet and savings history is unavailable.');
    if (!has(a)) return a.missing === 'loading' ? LOADING : gap('Activity is unavailable.');
    if (w.late) return gap('Wallet and savings history is out of date.');
    if (a.late) return gap('Activity is out of date.');
    const missing = a.value.gaps.find((g) => g.of === 'wallet' || g.of === 'spending' || g.of === 'trading');
    if (missing) return gap(missing.words);
    const passage = a.value.passages.find((p) => p.chainId === APP_CHAIN_ID);
    if (!passage || passage.from === null || passage.from > Date.parse(day + 'T00:00:00Z'))
      return gap('Wallet activity does not reach midnight.');
    const result = cashRecord(day, { held: false }, w.value, a.value.moved, passage.network, passage.rows);
    return 'why' in result ? gap(result.why) : { value: result.statement, at: Math.min(w.at, a.at) };
  });
});
