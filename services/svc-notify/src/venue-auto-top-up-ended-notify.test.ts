import { en } from '@intafaced/i18n';
import { MemoryEventBus } from '@intafaced/events';
import { expect, it, vi } from 'vitest';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';

const PERSON = '44444444-4444-4444-8444-4444444444c7';

// Catches: a person who still counts on their automatic top-up because nobody told them it ended, who is told again at every restart, or by email or push.
it.each([
  { unanswered: false, body: 'notify.trade.auto_top_up.ended.body' },
  { unanswered: true, body: 'notify.trade.auto_top_up.ended.body_unanswered' },
] as const)('says once that an automatic top-up has ended (unanswered: $unanswered)', async ({ unanswered, body }) => {
  const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
  const create = vi.spyOn(notify, 'create');
  const bus = new MemoryEventBus('svc-trade');
  await subscribeNotificationEvents(bus, notify);
  const ended = {
    endKey: 'auto-top-up-ended:0d8d6c1e-1111-4111-8111-111111111111:1',
    userId: PERSON,
    symbol: 'ETH-PERP',
    unanswered,
    endedAt: '2026-12-26T08:00:00.000Z',
  };
  await bus.publish('venueAutoTopUpEnded', ended);
  await bus.publish('venueAutoTopUpEnded', { ...ended, endedAt: '2026-12-26T08:01:00.000Z' });
  expect(create.mock.calls.map(([input]) => input.outOfApp)).toEqual([false, false]);
  const { items } = await notify.list({ userId: PERSON, limit: 20, unreadOnly: false });
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    kind: 'trade.auto_top_up.ended',
    titleKey: 'notify.trade.auto_top_up.ended.title',
    bodyKey: body,
    params: { coin: 'ETH' },
  });
  expect(en[body]).toContain('Nothing goes into your {coin} trade by itself any more.');
});
