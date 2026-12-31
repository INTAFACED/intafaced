import { MemoryEventBus, nakBackoffMs, PROTECTED_ACCOUNT_WARNINGS } from '@intafaced/events';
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
    const from = ['daily_changed', 'owner_changed', 'unfollowed', 'left_out'].includes(warning) ? null : '2027-01-16T08:00:00.000Z';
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
    // Somebody who isn't shown it any more finds it again by its whole address, which the page takes. A short one it refuses.
    expect(words).toContain(one.kind.endsWith('.left_out') ? '{address}' : '{account}');
    expect(words.includes('{from}'), one.kind).toBe(one.params.from !== '');
    expect([one.params.account, one.params.address]).toEqual(['0x0000…11cE', ACCOUNT]);
    if (one.params.from !== '') expect(one.params.from).toBe('16 January 2027 at 08:00 UTC');
  }
});

// Catches: a warning that the bus gives up on after half a minute, because the notices' database was away for that long.
it('a warning is tried again for a day, and not five times', async () => {
  const tries = new Map<string, number | undefined>();
  const bus = new MemoryEventBus('svc-protocol');
  const subscribe = bus.subscribe.bind(bus);
  bus.subscribe = (name, handler, opts) => {
    tries.set(opts.durable, opts.maxDeliver);
    return subscribe(name, handler, opts);
  };
  await subscribeNotificationEvents(bus, new NotifyService(new MemoryNotifyStore()));
  const most = tries.get('notify-protected-account-warned') ?? 5;
  expect(most * nakBackoffMs(most)).toBeGreaterThanOrEqual(86_400_000);
});
