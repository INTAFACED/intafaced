import { MemoryEventBus } from '@intafaced/events';
import { describe, expect, it } from 'vitest';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';

const PERSON = '77777777-7777-4777-8777-7777777777e7';
const OTHER = '88888888-8888-4888-8888-8888888888f8';
const OWNER = '0x2222222222222222222222222222222222222222';

async function wired() {
  const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
  const bus = new MemoryEventBus('svc-trade');
  await subscribeNotificationEvents(bus, notify);
  const inboxOf = async (userId: string) => (await notify.list({ userId, limit: 20, unreadOnly: false })).items;
  return { bus, inboxOf };
}

const changed = (changeId: string, source: 'deposit' | 'transfer_in' | 'trade' | 'other', change: string) => ({
  changeId,
  userId: PERSON,
  venueId: 'hyperliquid',
  owner: OWNER,
  subAccount: null,
  asset: 'USDC',
  source,
  sourceId: changeId,
  change,
  total: '2000',
  ts: '2026-12-13T06:00:00.000Z',
});

describe('venue deposit notice', () => {
  // Catches: a deposit reaching the person's trading account with no inbox row, or one row per redelivery.
  it('one Deposit credited row per deposit, however often it is published, for the person only', async () => {
    const { bus, inboxOf } = await wired();
    await bus.publish('venueBalanceChanged', changed('arrival:dep-1', 'deposit', '2000'));
    await bus.publish('venueBalanceChanged', changed('arrival:dep-1', 'deposit', '2000'));
    const items = await inboxOf(PERSON);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'trade.venue.deposit',
      titleKey: 'notify.trade.venue.deposit.title',
      bodyKey: 'notify.trade.venue.deposit.body',
      params: { amount: '2000', asset: 'USDC', venueId: 'hyperliquid', total: '2000' },
      href: '/wallet/venue',
      severity: 'info',
      sourceIdempotencyKey: 'arrival:dep-1',
    });
    expect(await inboxOf(OTHER)).toHaveLength(0);
  });

  // Catches: every trade or inside move on the venue writing a "Deposit credited" row.
  it('writes nothing for a trade, an inside move, other changes or a deposit that adds nothing', async () => {
    const { bus, inboxOf } = await wired();
    await bus.publish('venueBalanceChanged', changed('fill:1', 'trade', '-12.5'));
    await bus.publish('venueBalanceChanged', changed('arrival:t-1', 'transfer_in', '50'));
    await bus.publish('venueBalanceChanged', changed('other:1', 'other', '3'));
    await bus.publish('venueBalanceChanged', changed('arrival:zero', 'deposit', '0.000'));
    await bus.publish('venueBalanceChanged', changed('arrival:neg', 'deposit', '-1'));
    expect(await inboxOf(PERSON)).toHaveLength(0);
  });
});
