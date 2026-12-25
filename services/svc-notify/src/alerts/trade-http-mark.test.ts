import { describe, expect, it, vi } from 'vitest';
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

  it('evaluateDueAlerts calls expireDue once per sweep across multiple active markets, while direct evaluateMarket still expires', async () => {
    const now = new Date('2026-08-14T00:10:00Z');
    const world: TestExchange = {
      own: OWN,
      venue: {
        'BTC-USDC': { bid: '100', ask: '100', last: '100' },
        'ETH-USDC': { bid: '50', ask: '50', last: '50' },
        'SOL-USDC': { bid: '20', ask: '20', last: '20' },
      },
      asOf: now,
    };
    const { alerts, store, asked } = rig(world);
    await alerts.create({ userId: USER, marketId: MARKET_ID, direction: 'above', targetPrice: '200' }, now);
    await alerts.create({ userId: USER, marketId: 'ETH-USDC', marketKind: 'venue', direction: 'above', targetPrice: '200' }, now);
    await alerts.create({ userId: USER, marketId: 'SOL-USDC', marketKind: 'venue', direction: 'above', targetPrice: '200' }, now);

    const expireSpy = vi.spyOn(store, 'expireDue');
    const report = await alerts.evaluateDueAlerts(now);
    expect(report.markets).toBe(3);
    expect(report.held).toBe(3);
    expect(expireSpy).toHaveBeenCalledTimes(1);
    expect(asked.filter((path) => path === '/api/v1/venue/tickers')).toHaveLength(1);

    await alerts.evaluateMarket('ETH-USDC', now, 'venue');
    expect(expireSpy).toHaveBeenCalledTimes(2);
  });
});
