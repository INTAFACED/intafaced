import { MemoryEventBus, type Payload } from '@intafaced/events';
import { describe, expect, it } from 'vitest';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';

const PERSON = '44444444-4444-4444-8444-4444444444b4';
const OWNER = `0x${'a1'.repeat(20)}`;
const OTHER = `0x${'b2'.repeat(20)}`;
type Filled = Payload<'venueOrderFilled'>;
type Fill = NonNullable<Filled['fills']>[number];

const fill = (n: number, stillOpen: string): Fill => ({
  fillId: `f-${n}`,
  filledAt: new Date(Date.UTC(2026, 11, 25, 0, 0, n)).toISOString(),
  price: '3.02',
  amount: '1',
  result: '0.1',
  fee: '0.01',
  stillOpen,
});
const filled = (order: string, fills: Fill[], owner = OWNER): Filled => ({
  fillKey: `venue-fill:practice:${owner}:-:${fills[0]!.fillId}~${fills.at(-1)!.fillId}`,
  orderKey: `venue-order:practice:${owner}:-:${order}`,
  userId: PERSON,
  venueId: 'practice',
  owner,
  subAccount: null,
  symbol: 'ANT-PERP',
  market: 'perpetual',
  side: 'buy',
  price: '3.02',
  amount: String(fills.length),
  test: true,
  filledAt: fills.at(-1)!.filledAt,
  result: '0.1',
  fee: '0.01',
  asset: 'USDC',
  stillOpen: fills.at(-1)!.stillOpen!,
  fills,
});

async function inbox() {
  const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
  const bus = new MemoryEventBus('svc-trade');
  await subscribeNotificationEvents(bus, notify);
  const list = async () => (await notify.list({ userId: PERSON, limit: 20, unreadOnly: false })).items;
  /** By the name of the order: two notices of the same millisecond stand in no order. */
  const byOrder = async () => new Map((await list()).map((one) => [String(one.params.order).split(':').at(-1)!, one]));
  return { notify, bus, list, byOrder };
}

describe('one order is one notice', () => {
  // Catches: "2.65458 is still open" beside "2.66196 is still open" for one purchase, a fill that counts twice because it was told again after a stop, and
  // an order that went on filling after it was read and says nothing new.
  it('keeps the newest message of an order, with every fill once, and counts it once', async () => {
    const { notify, bus, list, byOrder } = await inbox();
    await bus.publish('venueOrderFilled', filled('one', [fill(1, '9'), fill(2, '8')]));
    await bus.publish('venueOrderFilled', filled('other', [fill(9, '0')]));
    await notify.markAllRead(PERSON);
    await bus.publish('venueOrderFilled', filled('one', [fill(1, '9'), fill(2, '8'), fill(3, '7')]));
    expect(await list()).toHaveLength(2);
    const [one, other] = [(await byOrder()).get('one'), (await byOrder()).get('other')];
    expect(one!.params.fills).toMatchObject([
      { id: 'f-1', qty: '1', stillOpen: '9' },
      { id: 'f-2', qty: '1', stillOpen: '8' },
      { id: 'f-3', qty: '1', stillOpen: '7' },
    ]);
    expect([one!.readAt, other!.readAt]).toEqual([null, expect.any(Date)]);
    expect(await notify.unreadCount(PERSON)).toBe(1);
  });

  // Catches: the notices of a copy that stay unread after it was cleared, and the ones of the person's own account that go with them.
  it('lets the notices of a copy go with it, and nothing else', async () => {
    const { notify, bus, list, byOrder } = await inbox();
    await bus.publish('venueOrderFilled', filled('before', [fill(1, '0')]));
    await new Promise((next) => setImmediate(next));
    const copiedAt = new Date(Math.max(Date.now(), (await list())[0]!.createdAt.getTime() + 1));
    while (Date.now() < copiedAt.getTime()) await new Promise((next) => setImmediate(next));
    await bus.publish('venueOrderFilled', filled('of-the-copy', [fill(2, '3')]));
    await bus.publish('venueOrderFilled', filled('of-another-wallet', [fill(3, '3')], OTHER));
    await bus.publish('venueCopyClosed', {
      copyKey: `venue-copy:practice:${OWNER}:-:2`,
      userId: PERSON,
      venueId: 'practice',
      owner: OWNER,
      subAccount: null,
      copiedAt: copiedAt.toISOString(),
      leftAt: new Date().toISOString(),
    });
    expect([...(await byOrder()).keys()].sort()).toEqual(['before', 'of-another-wallet']);
    expect(await notify.unreadCount(PERSON)).toBe(2);
  });

  // Catches: a short stop-loss fill calling itself "auto-sell" in emails/notifications (`project-state#5690`).
  it('uses side-aware auto-sell (long) and auto-close (short) titles for stop-loss fills', async () => {
    const { bus, byOrder } = await inbox();
    await bus.publish('venueOrderFilled', {
      ...filled('long-sl', [fill(1, '0')]),
      side: 'sell',
      exit: { as: 'stop_loss', trigger: '2.9' },
      test: false,
    });
    await bus.publish('venueOrderFilled', {
      ...filled('short-sl', [fill(2, '0')]),
      side: 'buy',
      exit: { as: 'stop_loss', trigger: '3.2' },
      test: false,
    });
    const map = await byOrder();
    expect(map.get('long-sl')!.titleKey).toBe('notify.trade.venue_exit.stop_loss.title_long');
    expect(map.get('short-sl')!.titleKey).toBe('notify.trade.venue_exit.stop_loss.title_short');
  });
});
