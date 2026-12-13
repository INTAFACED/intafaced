import { router, TRPCError } from '@intafaced/contracts/trpc';
import { windowDays, type NavMetricStore } from './counts.js';
import { NOTIFY_NAV_METRICS_SEARCH_MISSES, NOTIFY_NAV_METRICS_SEARCH_MISS } from '@intafaced/contracts/notify-nav-metrics-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { notifyRefusal } from '../record-refusal.js';

const NAV_METRICS_STORAGE_UNCONFIGURED = 'notify.nav_metrics_storage_unconfigured' as const;
const NAV_METRICS_WINDOW_UNSET = 'notify.nav_metrics_window_unset' as const;

const unconfigured = () =>
  new TRPCError({ code: 'PRECONDITION_FAILED', message: `${NAV_METRICS_STORAGE_UNCONFIGURED} — navigation counts are not stored here` });

export function navMetricsRouter(store: NavMetricStore | undefined, now: () => Date = () => new Date()) {
  return router({
    searchMiss: mountRecord(
      NOTIFY_NAV_METRICS_SEARCH_MISS,
      async () => {
        if (!store) throw unconfigured();
        await store.count('search_miss', now());
        return { counted: true as const };
      },
      notifyRefusal,
    ),
    searchMisses: mountRecord(
      NOTIFY_NAV_METRICS_SEARCH_MISSES,
      async ({ input }) => {
        if (input?.days === undefined)
          throw new TRPCError({ code: 'PRECONDITION_FAILED', message: `${NAV_METRICS_WINDOW_UNSET} — name how many days to read` });
        if (!store) throw unconfigured();
        const { from, to } = windowDays(now(), input.days);
        return { kind: 'search_miss' as const, from, to, days: await store.read('search_miss', from, to), approximate: true as const };
      },
      notifyRefusal,
    ),
  });
}
