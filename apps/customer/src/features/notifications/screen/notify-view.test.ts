import { describe, expect, it } from 'vitest';
import { notifyCopy } from './copy';
import type { Notification } from './notify-api';
import { describe as describeNotification, type NotifyMarket } from './notify-view';

const BTC_ID = '0f7bf12e-3e49-4ad6-920f-25dc5c39e860';
const markets = new Map<string, NotifyMarket>([[BTC_ID, { id: BTC_ID, base: 'BTC', quote: 'USDT' }]]);
const copy = notifyCopy;

const base: Notification = {
  id: '971d3bb5-edb2-40a1-b653-4741f2277d5b',
  userId: 'u',
  kind: 'trade.fill',
  titleKey: 'notify.trade.fill.title',
  bodyKey: 'notify.trade.fill.body',
  title: 'Order filled',
  body: `buy 0.00015 on ${BTC_ID} at 64733.35.`,
  params: { qty: '0.00015', side: 'buy', price: '64733.35', fillId: 'f', orderId: 'o', marketId: BTC_ID },
  href: '/trade/orders/o',
  severity: 'info',
  readAt: null,
  createdAt: '2026-10-13T19:49:41.524Z',
};

describe('describe', () => {
  it("says when a price alert fired in the viewer's own zone, not in UTC (#13366)", () => {
    const fired: Notification = {
      ...base,
      kind: 'alert.price.crossed',
      title: 'Price alert',
      body: 'BTC-PERP crossed above 53576 (mark 53590) at 2026-12-04 15:49:56 UTC.',
      params: { firedAt: '2026-12-04 15:49:56 UTC' },
    };
    expect(describeNotification(fired, markets, copy, 'UTC+8').body).toMatch(
      /^BTC-PERP crossed above 53576 \(mark 53590\) at 4 Dec( 2026)?, 23:49 UTC\+8\.$/,
    );
  });
});
