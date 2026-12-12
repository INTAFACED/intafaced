import type { EventBus } from '@intafaced/events';
import { describe, expect, it } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import {
  NOTIFY_EVENT_CONSUMERS,
  SKIPPED_NOTIFY_SUBJECTS,
  notifyEventConsumerCount,
  notifyEventDurableNames,
} from './event-wiring-matrix.js';
import { subscribeNotificationEvents } from './events.js';
import type { NotifyService } from './notify-service.js';

async function attachedBy(refuse: boolean) {
  const subscriptions: Array<{ event: string; durable: string }> = [];
  const bus = partial<EventBus>({
    async subscribe(event, _handler, options) {
      subscriptions.push({ event, durable: options.durable });
      if (refuse) throw new Error(`no stream for ${event}`);
      return { unsubscribe: async () => undefined };
    },
    async close() {
      return undefined;
    },
  });
  const report = await subscribeNotificationEvents(bus, {} as NotifyService);
  return { subscriptions, report };
}

describe('notify event-wiring matrix — Class B no silent growth', () => {
  it('the matrix has one row per durable events.ts attaches, no more and no fewer', async () => {
    const { subscriptions } = await attachedBy(false);
    expect(notifyEventConsumerCount()).toBe(new Set(subscriptions.map((s) => s.durable)).size);
    expect(NOTIFY_EVENT_CONSUMERS).toHaveLength(subscriptions.length);
  });

  it('every matrix durable is attached in events.ts', async () => {
    const { report } = await attachedBy(true);
    const pending = report.pending.map((p) => `${p.event} ${p.subject} ${p.durable}`);
    for (const row of NOTIFY_EVENT_CONSUMERS) {
      expect(pending, `missing ${row.event} ${row.durable}`).toContain(`${row.event} ${row.subject} ${row.durable}`);
    }
  });

  it('every attach durable in events.ts is on the matrix (no shadow consumers)', async () => {
    const { subscriptions } = await attachedBy(false);
    const unique = [...new Set(subscriptions.map((s) => s.durable))].sort();
    const matrix = [...notifyEventDurableNames()].sort();
    expect(unique).toEqual(matrix);
  });

  it('skipped subjects stay documented and unattached', async () => {
    expect(SKIPPED_NOTIFY_SUBJECTS.map((s) => s.event).sort()).toEqual(['p2pDisputeResolved', 'p2pTradeExpired'].sort());
    const { subscriptions } = await attachedBy(false);
    for (const skip of SKIPPED_NOTIFY_SUBJECTS) {
      expect(skip.why.trim().length, `${skip.event} has no reason`).toBeGreaterThan(0);
      expect(subscriptions.map((s) => s.event)).not.toContain(skip.event);
    }
  });
});
