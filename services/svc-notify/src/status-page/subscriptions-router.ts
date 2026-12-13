import { z } from 'zod';
import { statusSubscriptionSchema } from '@intafaced/contracts/status-subscriptions';
import { router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import type { NoticeBoard } from '../notices/board.js';
import { StatusSubscriptionError, type StatusSubscriptions } from './subscriptions.js';
import {
  delivery,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_CHANNELS,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_LIST,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_DELIVERIES,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_RESEND,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_IMPORT,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_POLICY,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_CHALLENGE,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_SUBSCRIBE,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_CONFIRM,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_GET,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_UNSUBSCRIBE,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_UPDATE,
} from '@intafaced/contracts/notify-status-page-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { notifyRefusal } from '../record-refusal.js';

const REFUSED = new Set(['status.challenge_failed', 'status.webhook_target_refused', 'status.component_unknown', 'status.import_invalid']);

const inlineSchema1 = z.object({ email: z.string().min(3).max(254) });
const inlineSchema2 = z.array(delivery);

export function statusSubscriptionsRouter(subscriptions?: StatusSubscriptions, notices?: NoticeBoard | null) {
  async function call<T>(run: (s: StatusSubscriptions) => Promise<T>): Promise<T> {
    if (!subscriptions) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'notify.status_subscriptions_unavailable' });
    try {
      return await run(subscriptions);
    } catch (err) {
      if (err instanceof StatusSubscriptionError) {
        const code =
          err.code === 'status.rate_limited'
            ? 'TOO_MANY_REQUESTS'
            : err.code === 'status.subscription_link_invalid' ||
                err.code === 'status.subscriber_unknown' ||
                err.code === 'status.notice_unknown'
              ? 'NOT_FOUND'
              : REFUSED.has(err.code)
                ? 'BAD_REQUEST'
                : 'PRECONDITION_FAILED';
        throw new TRPCError({ code, message: err.code, cause: err });
      }
      throw err;
    }
  }
  const founder = scopedProcedure('admin:write', { module: 'notify' });
  const rowsOf = (found: Awaited<ReturnType<StatusSubscriptions['eventDeliveries']>>) => ({ rows: [...found.rows], more: found.more });
  return router({
    policy: mountRecord(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_POLICY, () => call((s) => s.policy()), notifyRefusal),
    challenge: mountRecord(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_CHALLENGE, () => call((s) => s.challenge()), notifyRefusal),
    subscribe: mountRecord(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_SUBSCRIBE, ({ input }) => call((s) => s.subscribe(input)), notifyRefusal),
    confirm: mountRecord(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_CONFIRM, ({ input }) => call((s) => s.confirm(input.token)), notifyRefusal),
    get: mountRecord(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_GET, ({ input }) => call((s) => s.subscription(input.token)), notifyRefusal),
    update: mountRecord(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_UPDATE, ({ input }) => call((s) => s.updateSubscription(input)), notifyRefusal),
    unsubscribe: mountRecord(
      NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_UNSUBSCRIBE,
      ({ input }) => call((s) => s.unsubscribe(input.token)),
      notifyRefusal,
    ),
    find: founder
      .input(inlineSchema1)
      .output(statusSubscriptionSchema.extend({ deliveries: inlineSchema2 }).nullable())
      .query(({ input }) =>
        call(async (s) => {
          const found = await s.find(input.email);
          return found === null ? null : { ...found, deliveries: [...found.deliveries] };
        }),
      ),

    channels: mountRecord(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_CHANNELS, () => call(async (s) => s.channels()), notifyRefusal),

    list: mountRecord(
      NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_LIST,
      ({ input }) =>
        call(async (s) =>
          (await s.list(input)).map((row) => ({
            ...row,
            componentIds: row.componentIds ? [...row.componentIds] : null,
            deliveries: { ...row.deliveries },
          })),
        ),
      notifyRefusal,
    ),

    deliveries: mountRecord(
      NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_DELIVERIES,
      ({ input }) => call(async (s) => rowsOf(await s.eventDeliveries(input.noticeId))),
      notifyRefusal,
    ),

    resend: mountRecord(
      NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_RESEND,
      ({ input }) =>
        call(async (s) => {
          const row = notices ? await notices.publishedForFanOut(input.noticeId) : null;
          if (!row) throw new StatusSubscriptionError('status.notice_unknown');
          await s.retry(row);
          return rowsOf(await s.eventDeliveries(input.noticeId));
        }),
      notifyRefusal,
    ),

    import: mountRecord(
      NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_IMPORT,
      ({ input }) =>
        call(async (s) => {
          const result = await s.importSubscribers(input);
          return { ...result, invalid: [...result.invalid] };
        }),
      notifyRefusal,
    ),
  });
}
