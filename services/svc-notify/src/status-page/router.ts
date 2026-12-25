import { router, TRPCError } from '@intafaced/contracts/trpc';
import type { NoticeBoard } from '../notices/board.js';
import { StatusPageError, type StatusPageBook } from './book.js';
import type { StatusSubscriptions } from './subscriptions.js';
import { statusSubscriptionsRouter } from './subscriptions-router.js';
import { MaintenanceError, type MaintenanceLifecycle, type MaintenanceWindow } from '../notices/maintenance.js';
import { toOperatorNotice } from '../notices/board.js';
import {
  definitionOutput,
  maintenanceWindowOutput,
  NOTIFY_STATUS_PAGE_DEFINITION,
  NOTIFY_STATUS_PAGE_MAINTENANCE_WINDOWS,
  NOTIFY_STATUS_PAGE_MAINTENANCE_MOVE,
  NOTIFY_STATUS_PAGE_RECORD,
  NOTIFY_STATUS_PAGE_CONFIGURE,
} from '@intafaced/contracts/notify-status-page-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { notifyRefusal } from '../record-refusal.js';

export type StatusPageDeps = {
  book: StatusPageBook;
  notices: NoticeBoard | null;
  subscriptions?: StatusSubscriptions;
  maintenance?: MaintenanceLifecycle;
  publicOrigin?: string | null;
  now?: () => Date;
};

const maintenanceWire = (w: MaintenanceWindow) =>
  maintenanceWindowOutput.parse({
    notice: toOperatorNotice(w.notice),
    state: w.state,
    moves: w.moves.map((m) => ({ state: m.state, movedBy: m.movedBy, reason: m.reason, movedAt: m.movedAt.toISOString() })),
    reminders: w.reminders.map((r) => ({
      offsetMinutes: r.offsetMinutes,
      dueAt: r.dueAt.toISOString(),
      sentAt: r.sentAt?.toISOString() ?? null,
      skipped: r.skipped,
    })),
  });

const originOrNull = (origin: string | null | undefined): string | null => {
  const trimmed = origin?.trim().replace(/\/+$/, '') ?? '';
  return trimmed === '' ? null : trimmed;
};

export function statusPageRouter(deps?: StatusPageDeps) {
  const now = () => deps?.now?.() ?? new Date();
  async function call<T>(run: (deps: StatusPageDeps) => Promise<T>): Promise<T> {
    if (!deps) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'notify.status_page_unavailable' });
    try {
      return await run(deps);
    } catch (err) {
      if (err instanceof MaintenanceError) {
        const code =
          err.code === 'status.maintenance_unknown'
            ? 'NOT_FOUND'
            : err.code === 'status.maintenance_reason_unset'
              ? 'BAD_REQUEST'
              : 'CONFLICT';
        throw new TRPCError({ code, message: err.code, cause: err });
      }
      if (err instanceof StatusPageError) {
        const code =
          err.code === 'status.page_revision_stale' || err.code === 'status.reading_conflict' ? 'CONFLICT' : 'PRECONDITION_FAILED';
        throw new TRPCError({ code, message: err.code, cause: err });
      }
      throw err;
    }
  }
  return router({
    subscriptions: statusSubscriptionsRouter(deps?.subscriptions, deps?.notices),

    definition: mountRecord(
      NOTIFY_STATUS_PAGE_DEFINITION,
      () =>
        call(async ({ book, publicOrigin }) =>
          definitionOutput.parse({ ...(await book.definition()), publicOrigin: originOrNull(publicOrigin) }),
        ),
      notifyRefusal,
    ),

    configure: mountRecord(
      NOTIFY_STATUS_PAGE_CONFIGURE,
      ({ ctx, input }) =>
        call(async ({ book, publicOrigin }) =>
          definitionOutput.parse({
            ...(await book.configure({ input, by: ctx.principal.userId, at: now().toISOString() })),
            publicOrigin: originOrNull(publicOrigin),
          }),
        ),
      notifyRefusal,
    ),

    maintenance: router({
      windows: mountRecord(
        NOTIFY_STATUS_PAGE_MAINTENANCE_WINDOWS,
        ({ input }) =>
          call(async ({ notices, maintenance }) => {
            if (!notices || !maintenance) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'notify.status_page_unavailable' });
            return (await maintenance.windows(await notices.maintenanceRows(input?.limit ?? 50))).map(maintenanceWire);
          }),
        notifyRefusal,
      ),
      move: mountRecord(
        NOTIFY_STATUS_PAGE_MAINTENANCE_MOVE,
        ({ ctx, input }) =>
          call(async ({ maintenance }) => {
            if (!maintenance) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'notify.status_page_unavailable' });
            return maintenanceWire(await maintenance.move(ctx.principal.userId, input));
          }),
        notifyRefusal,
      ),
    }),

    record: mountRecord(
      NOTIFY_STATUS_PAGE_RECORD,
      ({ ctx, input }) =>
        call(async ({ book }) => {
          const stored = await book.record({ ...input, observedAt: new Date(input.observedAt) }, ctx.principal.userId, now());
          return { ...stored, observedAt: stored.observedAt.toISOString() };
        }),
      notifyRefusal,
    ),
  });
}
