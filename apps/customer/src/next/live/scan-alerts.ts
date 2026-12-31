/** Saved scans that are watched with the app closed. What reads and changes them comes when somebody needs it, so that a page opens without it. */
import type { ApiClient, ApiResult } from '../../shared/api';
import type { ScanAlerts, WatchedScan } from '../plug/scans';
import { live, map, type Answer, type Store } from './store';

export interface ScanAlertsDeps {
  readonly api: () => ApiClient;
  readonly userId: Store<string | null>;
  readonly kept: { readonly now: Store<Answer<readonly WatchedScan[]>>; again(): void };
}
const later = () => import('./scan-alerts-later');
export const readScans = async (api: ApiClient, signal: AbortSignal): Promise<ApiResult<readonly WatchedScan[]>> =>
  (await later()).readScans(api, signal);

export function createScanAlerts({ api, userId, kept }: ScanAlertsDeps): ScanAlerts {
  const done = <T>(answer: T): T => (kept.again(), answer);
  return {
    ...live<readonly WatchedScan[]>(
      (get) => get(userId) ?? 'visitor',
      (get) => map(get(kept.now), (all) => all),
    ),
    start: async (scan) => done(await (await later()).watchScan({ api: api(), user: userId.read() }, scan)),
    pause: async (id, paused) => done(await (await later()).pauseScan(api(), id, paused)),
    remove: async (id) => done(await (await later()).removeScan(api(), id)),
  };
}
