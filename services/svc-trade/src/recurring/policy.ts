import type { Amount } from '@intafaced/ledger-client';
import { readAssetCaps } from '../grid/policy.js';

const TRADE_RECURRING_TOPUP_CAP_ENV = 'TRADE_RECURRING_TOPUP_CAP';

export function loadRecurringTopUpCap(env: Record<string, string | undefined>): ReadonlyMap<string, Amount> {
  return readAssetCaps(env, TRADE_RECURRING_TOPUP_CAP_ENV);
}
