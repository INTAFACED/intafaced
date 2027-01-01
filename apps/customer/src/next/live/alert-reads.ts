import { listAlerts, listAlertTriggers, readAlertQuota, type AlertList } from '../../features/notifications/screen/notify-api';
import { earlierAlerts } from './alert-refresh';
import type { AlertsDeps } from './alerts';
import { browserHost, readPermission } from '../../features/notifications/screen/push-device';
import { keepsReadingUnseen, refreshForAlert } from '../../features/trade/venue/shared-read';
import { cell } from './cell';
import { createScanAlerts, readScans } from './scan-alerts';
import { api, own, userId } from './services';
import { derive, map } from './store';
import { alertWaysOf } from './you/telling';
import { notificationChannels } from './you/told';

export function createAlertReads(market: Pick<typeof import('./market'), 'markets' | 'quote' | 'quotes'>) {
  /** What our service watches for this person: price alerts, and orders that wait. Both are one list, read once. */
  const WATCHED_MS = 10_000;
  const SLOW_MS = 60_000;
  const newestWatched = cell<AlertList | null>({ is: 'known', value: null, at: 0 });
  const watched = own<AlertList>(
    'watched',
    async (signal) => {
      const user = userId.read();
      const now = await listAlerts(api.read(), signal);
      if (now.ok && !signal.aborted && userId.read() === user) newestWatched.set({ is: 'known', value: now.data, at: Date.now() });
      return now;
    },
    WATCHED_MS,
    'What waits can’t be read right now.',
  );
  const rang = own(
    'rang',
    (signal) => listAlertTriggers(api.read(), { limit: 100 }, signal),
    WATCHED_MS,
    'What rang can’t be read right now.',
  );
  const quota = own('alert-quota', (signal) => readAlertQuota(api.read(), signal), SLOW_MS, 'It can’t be read right now.');
  const notifyChannels = notificationChannels(own, () => api.read(), 'How alerts reach you can’t be read right now.');
  const scansWatched = own('watched-scans', (signal) => readScans(api.read(), signal), SLOW_MS, 'What you watch can’t be read right now.');
  const alerts: AlertsDeps = {
    api: () => api.read(),
    userId,
    kept: earlierAlerts(watched.now, userId, market.quotes, refreshForAlert),
    newest: newestWatched,
    rang: derive((get) => map(get(rang.now), ({ items }) => items)),
    quota: quota.now,
    ways: derive((get) => map(get(notifyChannels.now), alertWaysOf)),
    again(what) {
      if (what === 'ways') return notifyChannels.again();
      watched.again();
      quota.again();
    },
    markets: market.markets,
    quote: market.quote,
    unseen: (user) => keepsReadingUnseen(watched.key(user), rang.key(user), scansWatched.key(user)),
    permission: () => readPermission(browserHost()),
  };

  return { alerts, watched, scanAlerts: createScanAlerts({ api: () => api.read(), userId, kept: scansWatched }) };
}
