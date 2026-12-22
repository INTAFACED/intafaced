import { en } from '@intafaced/i18n';
import { MemoryEventBus } from '@intafaced/events';
import { describe, expect, it } from 'vitest';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';

const PERSON = '44444444-4444-4444-8444-4444444444b4';

// Catches: a stop our engine could not set or close with shown only on the desk, so a person who left it never learns (#16490).
describe('failed stop or target notice (#16490)', () => {
  it.each(['stop_loss', 'take_profit'] as const)('one inbox row per failed %s, however often it is published', async (kind) => {
    const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
    const bus = new MemoryEventBus('svc-trade');
    await subscribeNotificationEvents(bus, notify);
    const failed = {
      exitKey: 'entry-exit:0d8d6c1e-1111-4111-8111-111111111111',
      userId: PERSON,
      symbol: 'ETH-PERP',
      kind,
      triggerPrice: '2850',
      unprotected: '0.5',
    };
    await bus.publish('venueExitFailed', failed);
    await bus.publish('venueExitFailed', failed);
    const { items } = await notify.list({ userId: PERSON, limit: 20, unreadOnly: false });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: `trade.exit_failed.${kind}`,
      titleKey: `notify.trade.exit_failed.${kind}.title`,
      params: { symbol: 'ETH-PERP', price: '2850', amount: '0.5' },
      href: '/trade/futures',
      severity: 'action',
    });
    const body = en[`notify.trade.exit_failed.${kind}.body`];
    for (const p of ['{symbol}', '{price}', '{amount}']) expect(body).toContain(p);
  });
});
