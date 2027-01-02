/**
 * A wallet of theirs that was never connected for trading has no account at the exchange: nothing lies there and nothing ever happened. Only for a sum over
 * several wallets. Where it is the open one, the screens ask to connect it instead.
 */
import type { VenueWithdrawalAsset } from '@intafaced/contracts/trade-venue-door';
import type { VenueAccountHistory, VenueAccountSummary, VenueHistoryRange, VenuePosition } from '../../../features/trade/venue-api';
import { lensNow, perKey, type Answer, type Get } from '../store';
import { isUnconnected } from './copied';

export interface There {
  readonly summary: Answer<VenueAccountSummary>;
  readonly held: Answer<VenuePosition[]>;
  readonly history: (range: VenueHistoryRange) => Answer<VenueAccountHistory>;
}
const MINUTE = 60_000;
/** As close together as the exchange's own record is, and as far back. */
const POINTS: Readonly<Record<VenueHistoryRange, readonly [every: number, many: number]>> = {
  day: [15 * MINUTE, 104],
  week: [30 * MINUTE, 346],
  month: [120 * MINUTE, 375],
  all: [1_440 * MINUTE, 1_100],
};
const empty = perKey((range) => {
  let last: { readonly until: number; readonly is: VenueAccountHistory } | null = null;
  return (now: number): VenueAccountHistory => {
    const [every, many] = POINTS[range as VenueHistoryRange];
    const until = Math.floor(now / every) * every;
    if (last?.until === until) return last.is;
    const value = Array.from({ length: many }, (_, i) => ({ at: new Date(until - (many - 1 - i) * every).toISOString(), value: '0' }));
    const line = { known: true as const, value };
    last = { until, is: { range: range as VenueHistoryRange, asset: 'USDC', accountValue: line, pnl: line } };
    return last.is;
  };
});
const NOTHING: VenueAccountSummary = {
  asset: 'USDC' as VenueWithdrawalAsset,
  equity: '0',
  free: '0',
  usedMargin: '0',
  maintenanceMargin: '0',
  marginRatio: { known: false },
  withdrawable: '0',
};
const NONE: VenuePosition[] = [];

/** Null: it has an account there, or it is the open one. */
export function neverThere(get: Get): There | null {
  if (lensNow() === null || !isUnconnected(get)) return null;
  const at = Date.now();
  return {
    summary: { value: NOTHING, at },
    held: { value: NONE, at },
    history: (range) => ({ value: empty(range)(at), at }),
  };
}
