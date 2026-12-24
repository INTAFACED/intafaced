/** The person's own rules as our service keeps them, for the wallet they trade with. */
import { COOL_DOWN_GET } from '@intafaced/contracts/trade-cool-down-procedures';
import { DAILY_LOSS_GET } from '@intafaced/contracts/trade-daily-loss-procedures';
import { TRADE_LIMIT_GET } from '@intafaced/contracts/trade-limit-procedures';
import { reloadVenueReads } from '../../../features/trade/venue/shared-read';
import type { ApiResult } from '../../../shared/api';
import { api, owner, read, userId, type Reading } from '../services';
import { derive, has, LOADING, type Answer, type Get } from '../store';
import type { Count, DayLoss, Pause } from './met';

const WHY = 'Your limits can’t be read right now.';
/** While a limit runs, what is left of it is money: read as often as the account. */
const QUICK_MS = 5_000;
const SLOW_MS = 30_000;

const told = <T>(one: Reading<T>): Answer<T> => {
  if (one.data) return { value: one.data, at: Date.now(), ...(one.failure ? { late: true } : {}) };
  return one.failure ? { missing: 'unread', why: WHY } : LOADING;
};
type Load<T> = (owner: string, signal: AbortSignal) => Promise<ApiResult<T>>;
const kept = <T>(name: string, load: Load<T>, everyMs: number) => {
  const keyOf = (user: string, address: string) => `next-${name}:${user}:${address}`;
  return {
    now: (get: Get): Answer<T> => {
      const user = get(userId);
      const { address, unknown } = get(owner);
      if (user === null) return { missing: 'unread', why: 'Sign in to see it.' };
      if (!address) return unknown ? LOADING : { missing: 'unread', why: 'Connect a wallet to see it.' };
      return told(get(read(keyOf(user, address), (signal) => load(address, signal), everyMs)));
    },
    again() {
      const user = userId.read();
      const { address } = owner.read();
      if (user !== null && address) reloadVenueReads(keyOf(user, address));
    },
  };
};

const dayLoss: Load<DayLoss> = (address, signal) => api.read().call(DAILY_LOSS_GET, { owner: address }, { signal });
/** Asks the exchange nothing for somebody without a limit. */
const terms = kept<DayLoss>(
  'day-limit',
  (one, signal) => api.read().call(DAILY_LOSS_GET, { owner: one, terms: true }, { signal }),
  SLOW_MS,
);
const quick = kept('day-loss', dayLoss, QUICK_MS);
const slow = kept('day-loss-slow', dayLoss, SLOW_MS);
const pauses = kept<Pause>('pause', (one, signal) => api.read().call(COOL_DOWN_GET, { owner: one }, { signal }), QUICK_MS * 2);
const counts = kept<Count>('trade-count', (one, signal) => api.read().call(TRADE_LIMIT_GET, { owner: one }, { signal }), QUICK_MS * 2);

/** What today lost. Without a limit nobody is waiting for it, so it is read less often. */
export const loss = derive((get): Answer<DayLoss> => {
  const limit = terms.now(get);
  if (!has(limit)) return limit;
  const now = (limit.value.active ?? limit.value.pending) ? quick.now(get) : slow.now(get);
  // A limit that was set a moment ago is known before what it counts.
  return has(now) || !limit.value.today ? now : limit;
});
export const pause = derive(pauses.now);
export const count = derive(counts.now);
export const again = (): void => [terms, quick, slow, pauses, counts].forEach((one) => one.again());
