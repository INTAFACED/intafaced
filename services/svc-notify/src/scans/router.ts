import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  NOTIFY_REMOVE_SCAN,
  NOTIFY_SET_SCAN_ACTIVE,
  NOTIFY_WATCH_SCAN,
  NOTIFY_WATCHED_SCANS,
  SCAN_GONE,
  SCAN_LIMIT,
  type WatchedScan,
} from '@intafaced/contracts/notify-scan-procedures';
import { onlyThePersonLoosens, router, TRPCError } from '@intafaced/contracts/trpc';
import { notifyRefusal } from '../record-refusal.js';
import type { ScanWatch } from './service.js';
import type { KeptScan } from './store.js';

const shown = ({ id, scanId, name, ask, active, createdAt, checkedAt, state: { rang } }: KeptScan): WatchedScan => ({
  id,
  scanId,
  name,
  ask: { ...ask, when: [...ask.when] },
  active,
  createdAt: createdAt.toISOString(),
  checkedAt: checkedAt?.toISOString() ?? null,
  rang: rang && { at: new Date(rang.at).toISOString(), symbols: [...rang.symbols] },
});

export const scansRouter = (scans: ScanWatch | undefined) => {
  const watching = (): ScanWatch => {
    if (!scans?.kept) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'alert.price_unavailable' });
    return scans;
  };
  return router({
    list: mountRecord(
      NOTIFY_WATCHED_SCANS,
      async ({ ctx }) => ({
        kept: scans?.kept ?? false,
        scans: ((await scans?.list(ctx.principal.userId)) ?? []).map(shown),
      }),
      notifyRefusal,
    ),
    watch: mountRecord(
      NOTIFY_WATCH_SCAN,
      async ({ ctx, input }) => {
        const scan = await watching().watch(ctx.principal.userId, input);
        if (!scan) throw new TRPCError({ code: 'CONFLICT', message: SCAN_LIMIT });
        return { scan: shown(scan) };
      },
      notifyRefusal,
    ),
    setActive: mountRecord(
      NOTIFY_SET_SCAN_ACTIVE,
      async ({ ctx, input }) => {
        onlyThePersonLoosens(ctx.principal, !input.active);
        const scan = await watching().setActive(ctx.principal.userId, input.id, input.active);
        if (!scan) throw new TRPCError({ code: 'NOT_FOUND', message: SCAN_GONE });
        return { scan: shown(scan) };
      },
      notifyRefusal,
    ),
    remove: mountRecord(
      NOTIFY_REMOVE_SCAN,
      async ({ ctx, input }) => ({ removed: (await scans?.remove(ctx.principal.userId, input.id)) ?? false }),
      notifyRefusal,
    ),
  });
};
