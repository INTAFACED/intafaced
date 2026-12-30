import { MemoryEventBus, PROTECTED_ACCOUNT_WARNINGS } from '@intafaced/events';
import { en, isMessageKey } from '@intafaced/i18n';
import { expect, it } from 'vitest';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '0x00000000000000000000000000000000000A11cE';

// Catches: a theft under way on somebody's protected account that reaches them as a blank notice, as one they had muted, or twice.
it('every warning about a protected account reaches the person once, in words, and can’t be muted', async () => {
  const store = new MemoryNotifyStore();
  const bus = new MemoryEventBus('svc-protocol');
  await subscribeNotificationEvents(bus, new NotifyService(store));
  for (const warning of [...PROTECTED_ACCOUNT_WARNINGS, ...PROTECTED_ACCOUNT_WARNINGS]) {
    const from = ['daily_changed', 'owner_changed', 'guardian_stood', 'unfollowed'].includes(warning) ? null : '2027-01-16T08:00:00.000Z';
    await bus.publish(
      'protocolProtectedAccountWarned',
      { userId: ALICE, chainId: 84_532, account: ACCOUNT, warning, from, warningKey: `protected-account:${warning}` },
      { idempotencyKey: crypto.randomUUID() },
    );
  }
  const { items } = await store.list({ userId: ALICE, limit: 50, unreadOnly: false });
  expect(items.map((one) => one.kind).sort()).toEqual(PROTECTED_ACCOUNT_WARNINGS.map((one) => `protocol.protected_account.${one}`).sort());
  for (const one of items) {
    expect(one.severity).toBe('critical');
    expect([one.titleKey, one.bodyKey].every(isMessageKey), one.kind).toBe(true);
    const words = String(en[one.bodyKey as keyof typeof en]);
    expect(words).toContain('{account}');
    expect(words.includes('{from}'), one.kind).toBe(one.params.from !== '');
    expect([one.params.account, one.params.address]).toEqual(['0x0000…11cE', ACCOUNT]);
    if (one.params.from !== '') expect(one.params.from).toBe('16 January 2027 at 08:00 UTC');
  }
});
