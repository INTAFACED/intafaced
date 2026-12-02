/**
 * #12388: a crossing of an owner margin-use level on a linked venue account puts one row in the person's in-app inbox,
 * with nothing turned on, however often svc-trade publishes it, in words naming every figure, and never the venue.
 */
import { en } from '@intafaced/i18n';
import { MemoryEventBus } from '@intafaced/events';
import { describe, expect, it } from 'vitest';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';

const PERSON = '44444444-4444-4444-8444-4444444444c4';
const OTHER = '55555555-5555-4555-8555-5555555555c5';
const OWNER = '0x1111111111111111111111111111111111111111';

async function wired() {
  const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
  const bus = new MemoryEventBus('svc-trade');
  await subscribeNotificationEvents(bus, notify);
  const inboxOf = async (userId: string) => (await notify.list({ userId, limit: 20, unreadOnly: false })).items;
  return { bus, inboxOf };
}

const warned = (level: string, crossing: number, test = true) => ({
  alertKey: `margin-use:${PERSON}:test-venue-sim:${OWNER}:-:${level}:${crossing}`,
  userId: PERSON,
  owner: OWNER,
  subAccount: null,
  level,
  marginUse: '83.96',
  marginUsed: '250',
  accountValue: '297.75',
  asset: 'USDC',
  test,
  raisedAt: '2026-12-02T06:00:00.000Z',
});

describe('venue margin-use warning notice (#12388)', () => {
  it('one inbox row per crossing, however often it is published, for the person only, labelled TEST on a TEST venue', async () => {
    const { bus, inboxOf } = await wired();
    await bus.publish('venueMarginUseWarned', warned('80', 0));
    await bus.publish('venueMarginUseWarned', warned('80', 0));
    const items = await inboxOf(PERSON);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'trade.margin_use',
      titleKey: 'notify.trade.margin_use.title_test',
      bodyKey: 'notify.trade.margin_use.body',
      params: { level: '80', use: '83.96', used: '250', value: '297.75', asset: 'USDC' },
      href: '/trade/positions',
      severity: 'action',
    });
    expect(await inboxOf(OTHER)).toHaveLength(0);
  });

  it('each level and each crossing is its own row; a live venue is not labelled TEST', async () => {
    const { bus, inboxOf } = await wired();
    await bus.publish('venueMarginUseWarned', warned('80', 0, false));
    await bus.publish('venueMarginUseWarned', warned('90', 0, false));
    await bus.publish('venueMarginUseWarned', warned('80', 1, false));
    const items = await inboxOf(PERSON);
    expect(items).toHaveLength(3);
    expect(new Set(items.map((r) => r.titleKey))).toEqual(new Set(['notify.trade.margin_use.title']));
  });

  it('the words name every param the row carries, and no venue', () => {
    expect(en['notify.trade.margin_use.title']).toContain('{use}');
    expect(en['notify.trade.margin_use.title_test']).toMatch(/^TEST/);
    for (const p of ['used', 'asset', 'value', 'use', 'level']) expect(en['notify.trade.margin_use.body']).toContain(`{${p}}`);
    expect(`${en['notify.trade.margin_use.title']} ${en['notify.trade.margin_use.body']}`).not.toMatch(/hyperliquid/i);
  });
});
