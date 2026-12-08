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

/**
 * Status subscriptions (SP-status-04). Everything a visitor does is public and signed out: the signed link is the
 * credential. `find`, `channels`, `list`, `deliveries`, `resend` and `import` are the founders' subscriber desk, under the
 * notice board's scope.
 */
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
      .input(z.object({ email: z.string().min(3).max(254) }))
      .output(statusSubscriptionSchema.extend({ deliveries: z.array(delivery) }).nullable())
      .query(({ input }) =>
        call(async (s) => {
          const found = await s.find(input.email);
          return found === null ? null : { ...found, deliveries: [...found.deliveries] };
        }),
      ),

    /** How each channel leaves this deployment: a channel with no sender is named by its code. */
    channels: mountRecord(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_CHANNELS, () => call(async (s) => s.channels()), notifyRefusal),

    /** Subscribers newest first, in one state or all, with how their deliveries stand. */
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

    /** The delivery rows of one published notice: one per subscriber and channel; `more` when there are more than shown. */
    deliveries: mountRecord(
      NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_DELIVERIES,
      ({ input }) => call(async (s) => rowsOf(await s.eventDeliveries(input.noticeId))),
      notifyRefusal,
    ),

    /**
     * Tries a published notice's pending and failed rows once more, for subscribers still active. Accepted and refused
     * rows are left, and no row is made for anyone the notice did not reach when it was published.
     */
    resend: mountRecord(
      NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_RESEND,
      ({ input }) =>
        call(async (s) => {
          const row = notices ? await notices.publishedForFanOut(input.noticeId) : null;
          if (!row) throw new StatusSubscriptionError('status.notice_unknown');
          await s.fanOut(row);
          return rowsOf(await s.eventDeliveries(input.noticeId));
        }),
      notifyRefusal,
    ),

    /** Founder import: addresses from another list, keyed by address and source; a duplicate makes one record. */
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
