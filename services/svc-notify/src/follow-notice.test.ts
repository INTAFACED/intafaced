import { MemoryEventBus } from '@intafaced/events';
import { en } from '@intafaced/i18n';
import { expect, it } from 'vitest';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const [READY, BROKEN] = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];

// Catches: an answer somebody waited minutes for that nobody tells them of, a notice that says it twice, or one that leads to another look.
it('a look that is over makes one notice in words, which leads to that look', async () => {
  const store = new MemoryNotifyStore();
  const bus = new MemoryEventBus('svc-follow');
  await subscribeNotificationEvents(bus, new NotifyService(store));
  const askedAt = '2026-12-30T14:00:00.000Z';
  for (const [lookId, outcome] of [
    [READY, 'answered'],
    [READY, 'answered'],
    [BROKEN, 'failed'],
  ] as const)
    await bus.publish('followLookCompleted', { lookId, userId: ALICE, outcome, askedAt }, { idempotencyKey: crypto.randomUUID() });
  const { items } = await store.list({ userId: ALICE, limit: 50, unreadOnly: false });
  const [broken, ready] = [items.find(({ kind }) => kind.endsWith('failed')), items.find(({ kind }) => kind.endsWith('answered'))];
  expect(items).toHaveLength(2);
  expect(ready).toMatchObject({ href: `/follow?look=${READY}`, severity: 'info', params: { lookId: READY, askedAt } });
  expect(broken).toMatchObject({ href: `/follow?look=${BROKEN}` });
  const words = items.flatMap((one) => [one.titleKey, one.bodyKey]).map((key) => en[key as keyof typeof en]);
  expect(words.every((one) => typeof one === 'string' && one.length > 0)).toBe(true);
  // A phone shows it to whoever looks at it, so neither the trader nor a result stands there.
  expect(words.join(' ')).not.toMatch(/0x|\$|\{/);
});
