import { MemoryEventBus } from '@intafaced/events';
import { describe, expect, it } from 'vitest';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';

const PERSON = '44444444-4444-4444-8444-4444444444d4';
const OTHER = '55555555-5555-4555-8555-5555555555d5';
const OWNER = '0x1111111111111111111111111111111111111111';
const TX = `0x${'ab'.repeat(32)}`;

async function wired() {
  const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
  const bus = new MemoryEventBus('svc-trade');
  await subscribeNotificationEvents(bus, notify);
  const inboxOf = async (userId: string) => (await notify.list({ userId, limit: 20, unreadOnly: false })).items;
  return { bus, inboxOf };
}

const fill = (fillId: string, test = true) => ({
  fillKey: `venue-fill:test-venue-sim:${OWNER}:-:${fillId}`,
  userId: PERSON,
  venueId: 'test-venue-sim',
  owner: OWNER,
  subAccount: null,
  symbol: 'BTC-PERP',
  market: 'perpetual' as const,
  side: 'buy' as const,
  price: '64000',
  amount: '0.01',
  test,
  filledAt: '2026-12-13T06:00:00.000Z',
});

const arrival = (logIndex: number, test = true) => ({
  transferKey: `wallet-in:421614:${TX}:${logIndex}`,
  userId: PERSON,
  chainId: 421614,
  wallet: OWNER,
  asset: 'USDC',
  amount: '25',
  txHash: TX,
  test,
  receivedAt: '2026-12-13T06:00:00.000Z',
});

describe('venue order fill notice', () => {
  // Catches: a venue fill with no inbox row, or one row per redelivery, or a TEST fill unlabelled; the wiring matrix checks only that a durable is attached.
  it('one inbox row per fill, however often it is published, for the person only, labelled TEST on a TEST venue', async () => {
    const { bus, inboxOf } = await wired();
    await bus.publish('venueOrderFilled', fill('f-1'));
    await bus.publish('venueOrderFilled', fill('f-1'));
    const items = await inboxOf(PERSON);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'trade.fill',
      titleKey: 'notify.trade.venue_fill.title_test',
      bodyKey: 'notify.trade.fill.body',
      params: { symbol: 'BTC-PERP', marketId: 'BTC-PERP', side: 'buy', price: '64000', qty: '0.01' },
      href: '/trade/positions',
      severity: 'info',
    });
    expect(await inboxOf(OTHER)).toHaveLength(0);
    await bus.publish('venueOrderFilled', fill('f-2', false));
    expect((await inboxOf(PERSON)).find((r) => r.titleKey === 'notify.trade.venue_fill.title')).toBeDefined();
  });
});

describe('a stop, target or liquidation that filled', () => {
  const stop = {
    ...fill('f-9', false),
    side: 'sell' as const,
    price: '45109',
    amount: '0.001',
    fee: '0.02',
    asset: 'USDC',
    result: '-0.41',
  };

  // Catches: a stop that fired told as an ordinary fill, or one that left part of the position open told as closed; the payload types allow both.
  it('is told as what it is, with its result and whether the position is closed or still open', async () => {
    const { bus, inboxOf } = await wired();
    await bus.publish('venueOrderFilled', { ...stop, exit: { as: 'stop_loss', trigger: '45115' }, stillOpen: '0' });
    await bus.publish('venueOrderFilled', {
      ...stop,
      fillKey: 'venue-fill:f-10',
      exit: { as: 'liquidation', trigger: null },
      stillOpen: '0.002',
    });
    const items = await inboxOf(PERSON);
    expect(items.find((r) => r.params.exit === 'stop_loss')).toMatchObject({
      kind: 'trade.fill',
      titleKey: 'notify.trade.venue_exit.stop_loss.title',
      bodyKey: 'notify.trade.venue_fill.body_closed',
      params: { symbol: 'BTC-PERP', price: '45109', qty: '0.001', trigger: '45115', result: '-0.41', fee: '0.02', asset: 'USDC' },
    });
    expect(items.find((r) => r.params.exit === 'liquidation')).toMatchObject({
      titleKey: 'notify.trade.venue_exit.liquidation.title',
      bodyKey: 'notify.trade.venue_fill.body_open',
      params: { stillOpen: '0.002' },
    });
  });

  // Catches: a result, a fee or "closed" written where the venue did not say it.
  it('says nothing about the result or the position when the venue did not state them', async () => {
    const { bus, inboxOf } = await wired();
    await bus.publish('venueOrderFilled', { ...fill('f-11', false), exit: { as: 'take_profit', trigger: '65000' } });
    expect((await inboxOf(PERSON))[0]).toMatchObject({
      titleKey: 'notify.trade.venue_exit.take_profit.title',
      bodyKey: 'notify.trade.fill.body',
    });
  });
});

describe('money received in the person own wallet', () => {
  // Catches: money reaching the person's own wallet with no inbox row, or one row per redelivery; the wiring matrix checks only that a durable is attached.
  it('one inbox row per transfer, however often it is published, labelled TEST on a TEST chain', async () => {
    const { bus, inboxOf } = await wired();
    await bus.publish('walletArrivalConfirmed', arrival(3));
    await bus.publish('walletArrivalConfirmed', arrival(3));
    await bus.publish('walletArrivalConfirmed', arrival(4, false));
    const items = await inboxOf(PERSON);
    expect(items).toHaveLength(2);
    expect(items.find((r) => r.titleKey === 'notify.wallet.received.title_test')).toMatchObject({
      kind: 'wallet.received',
      bodyKey: 'notify.wallet.received.body',
      params: { amount: '25', asset: 'USDC', txHash: TX },
      href: '/wallet/venue',
      severity: 'info',
    });
    expect(items.some((r) => r.titleKey === 'notify.wallet.received.title')).toBe(true);
    expect(await inboxOf(OTHER)).toHaveLength(0);
  });
});
