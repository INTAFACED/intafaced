/**
 * The owner value for the recurring buy API's top-up (J-copy-bots-otc-19 #6, CB-bots-api-signal-12). Blank refuses; it
 * has no default.
 *
 * - `TRADE_RECURRING_TOPUP_CAP` (owner setting `trade.recurring_topup_cap`): the most one recurring buy may invest in all
 *   once topped up, per quote asset, as JSON `{"USDC":"500"}` (decimal strings). Blank, or an asset missing from the map,
 *   refuses that asset's top-ups with `trade.recurring_topup_cap_unset`. A value that is not a positive decimal string
 *   stops the boot.
 */
import type { Amount } from '@intafaced/ledger-client';
import { readAssetCaps } from '../grid/policy.js';

const TRADE_RECURRING_TOPUP_CAP_ENV = 'TRADE_RECURRING_TOPUP_CAP';

export function loadRecurringTopUpCap(env: Record<string, string | undefined>): ReadonlyMap<string, Amount> {
  return readAssetCaps(env, TRADE_RECURRING_TOPUP_CAP_ENV);
}
