import { formatAmount, type Amount } from '@intafaced/ledger-client/money';
import type { EventBus } from '@intafaced/events';

/** What stands without the stop a person set. `key`: one per stop and moment, so that they hear each once, whatever is sent again. */
export interface Uncovered {
  readonly key: string;
  readonly userId: string;
  readonly symbol: string;
  readonly triggerPrice: Amount;
  readonly amount: Amount;
  /** Our engine goes on closing it by itself. Without this it gave up, and the person has to act. */
  readonly goesOn: boolean;
}

export interface UncoveredNotices {
  uncovered(what: Uncovered): Promise<void>;
}

export const busUncoveredNotices = (bus: Pick<EventBus, 'publish'>): UncoveredNotices => ({
  async uncovered({ key, userId, symbol, triggerPrice, amount, goesOn }) {
    await bus.publish(
      'venueExitFailed',
      {
        exitKey: key,
        userId,
        symbol,
        kind: 'stop_loss',
        triggerPrice: formatAmount(triggerPrice),
        unprotected: formatAmount(amount),
        ...(goesOn ? { stillTrying: 'to_close' as const } : {}),
      },
      { idempotencyKey: key },
    );
  },
});
