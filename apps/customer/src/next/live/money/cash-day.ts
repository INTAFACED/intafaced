/** Reads only while a person has their statement open. Same list as Activity, with independent
 * midnight and current readings from the bank and the wallet network. No balances are kept here. */
import { BANK_SPENDING_DAY } from '@intafaced/contracts/bank-spending-day-procedures';
import { daySchema } from '@intafaced/savings-contract';
import { APP_CHAIN_ID } from '../../../features/protocol/plain';
import type { CashDay, CashMoves } from '../../plug/cash-day';
import { api } from '../services';
import { has, live, LOADING, perKey, type Answer } from '../store';
import { cashRecord } from './cash-record';
import { listed } from './lists';
import { mine } from './reads';
import { whichOne } from './settled';

const REFRESH = 10_000;
const gap = (why: string): Answer<CashDay | CashMoves> => ({ missing: 'unread', why, over: true });
export const cashDay = perKey((day) => {
  const bank = mine('money-spending-day:' + day, (signal) => api.read().call(BANK_SPENDING_DAY, { day }, { signal }), REFRESH);
  const wallet = mine(
    'money-savings-day:' + day,
    (signal) => api.read().scopedRest('savings', '/v1/days/' + day, daySchema, { signal }),
    REFRESH,
  );
  return live<CashDay | CashMoves>(whichOne, (get) => {
    const b = bank(get),
      w = wallet(get),
      a = get(listed);
    if (!has(b)) return b.missing === 'loading' ? LOADING : gap('Spending history is unavailable.');
    if (!has(w)) return w.missing === 'loading' ? LOADING : gap('Wallet and savings history is unavailable.');
    if (!has(a)) return a.missing === 'loading' ? LOADING : gap('Activity is unavailable.');
    if (b.late) return gap('Spending history is out of date.');
    if (w.late) return gap('Wallet and savings history is out of date.');
    if (a.late) return gap('Activity is out of date.');
    const missing = a.value.gaps.find((g) => g.of === 'wallet' || g.of === 'spending' || g.of === 'trading');
    if (missing) return gap(missing.words);
    const passage = a.value.passages.find((p) => p.chainId === APP_CHAIN_ID);
    if (!passage || passage.from === null || passage.from > Date.parse(day + 'T00:00:00Z'))
      return gap('Wallet activity does not reach midnight.');
    const result = cashRecord(day, b.value, w.value, a.value.moved, passage.network, passage.rows);
    return 'why' in result
      ? gap(result.why)
      : { value: 'moves' in result ? result.moves : result.statement, at: Math.min(b.at, w.at, a.at) };
  });
});
