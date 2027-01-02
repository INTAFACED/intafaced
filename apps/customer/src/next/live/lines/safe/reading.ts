import { api, read, type Reading } from '../../services.ts';
import type { Store } from '../../store.ts';
import { readSafeMoney, type SafeMoneyRecord } from './remote.ts';

const SAFE_MONEY_MS = 15_000;
/** Whoever moves money is asked first while this can't be read, so after an outage it is there again with the balance. */
const FAILED_MS = 10_000;

export const safeMoneyKey = (user: string): string => `next-safe-money:${user}`;
export const safeMoneyReading = (user: string): Store<Reading<SafeMoneyRecord>> =>
  read(safeMoneyKey(user), (signal) => readSafeMoney(api.read(), signal), SAFE_MONEY_MS, undefined, FAILED_MS);
