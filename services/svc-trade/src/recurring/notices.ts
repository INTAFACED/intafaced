import type { EventBus } from '@intafaced/events';
import { formatAmount } from '@intafaced/ledger-client/money';
import type { RecurringNotices } from './recurring-buys.js';

export function busRecurringNotices(
  bus: Pick<EventBus, 'publish'>,
  warn: (message: string, fields: Record<string, string>) => void,
): RecurringNotices {
  return {
    async suspended(input) {
      try {
        await bus.publish(
          'recurringBuySuspended',
          {
            ruleId: input.ruleId,
            userId: input.userId,
            slot: input.slot,
            asset: input.asset,
            amount: formatAmount(input.amount),
            free: formatAmount(input.free),
            suspendedAt: input.at.toISOString(),
          },
          { idempotencyKey: `trade.recurring_buy.paused:${input.ruleId}:${input.slot}` },
        );
      } catch (err) {
        warn('trade.recurring.notice_unsent', { ruleId: input.ruleId, error: String(err) });
      }
    },
  };
}
