import { describe, expect, it } from 'vitest';
import { NotifyService } from '../notify-service.js';
import { MemoryNotifyStore } from '../store.js';
import { AlertService } from './service.js';
import { MemoryAlertStore } from './store.js';
import { testExchange, type TestExchange } from './test-exchange.js';
import { TEST_ALERT_LIMITS } from './test-limits.js';

const MARKET_ID = '11111111-1111-1111-1111-111111111111';
const NO_PRICE_ID = '22222222-2222-2222-2222-222222222222';
const OWN = { [MARKET_ID]: 'BTC/USDC', [NO_PRICE_ID]: 'BTC/USDT' };
const USER = 'u1';

function rig(world: TestExchange) {
  const { marks, venue, asked } = testExchange(world);
  const inbox = new MemoryNotifyStore();
  const store = new MemoryAlertStore();
  const alerts = new AlertService(store, marks, new NotifyService(inbox, { fanoutEnabled: true }), undefined, TEST_ALERT_LIMITS);
  alerts.attachVenueMarks(venue);
  return { alerts, store, inbox, asked };
}

describe('createTradeHttpMarkSource', () => {
  it("refuses an exchange read older than the bank marking window, and an alert doesn't fire on it", async () => {
    const now = new Date('2026-08-14T00:10:00Z');
    const world: TestExchange = {
      own: OWN,
      venue: { 'BTC-USDC': { bid: '200', ask: '200', last: '200' } },
      asOf: new Date(now.getTime() - 301_000),
    };
    expect(await testExchange(world).marks.quote(MARKET_ID, now)).toMatchObject({ kind: 'unavailable', reason: 'stale' });

    const { alerts, inbox } = rig(world);
    await alerts.create({ userId: USER, marketId: MARKET_ID, direction: 'above', targetPrice: '150' });
    expect(await alerts.evaluateDueAlerts(now)).toMatchObject({ fired: 0, refused: 1, refusals: { 'alert.price_unavailable': 1 } });
    expect(await inbox.unreadCount(USER)).toBe(0);
  });
});
