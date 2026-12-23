import { describe, expect, it } from 'vitest';
import { NotifyService } from '../notify-service.js';
import { MemoryNotifyStore } from '../store.js';
import { AlertService } from './service.js';
import { MemoryAlertStore } from './store.js';
import {
  assertNotifyMarketsListLimit,
  midDecimalString,
  NOTIFY_MARKETS_LIST_LIMIT_UNSET,
  NotifyMarketsListLimitUnsetError,
  priceFromTicker,
} from './trade-http-mark.js';
import { testExchange, type TestExchange } from './test-exchange.js';
import { TEST_ALERT_LIMITS } from './test-limits.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');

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

describe('midDecimalString / priceFromTicker (no invent)', () => {
  it('mids two-sided quotes as decimal strings without JS number', () => {
    expect(midDecimalString('100.00', '102.00')).toBe('101');
    expect(midDecimalString('1.5', '2.5')).toBe('2');
    expect(midDecimalString('0', '1')).toBeNull();
    expect(midDecimalString('-1', '1')).toBeNull();
  });

  it('prefers mid, falls back to last, refuses empty', () => {
    expect(priceFromTicker({ bid: '10', ask: '12', last: '99' })).toEqual({
      price: '11',
      quality: 'mid',
    });
    expect(priceFromTicker({ bid: null, ask: null, last: '42.5' })).toEqual({
      price: '42.5',
      quality: 'last',
    });
    expect(priceFromTicker({ bid: null, ask: null, last: null })).toBeNull();
    expect(priceFromTicker({ bid: '0', ask: '0', last: '0' })).toBeNull();
  });
});

describe('assertNotifyMarketsListLimit', () => {
  it('refuses blank / NaN / 0 — never invents 50', () => {
    expect(() => assertNotifyMarketsListLimit(undefined)).toThrow(NotifyMarketsListLimitUnsetError);
    expect(() => assertNotifyMarketsListLimit(null)).toThrow(NotifyMarketsListLimitUnsetError);
    expect(() => assertNotifyMarketsListLimit(Number.NaN)).toThrow(NotifyMarketsListLimitUnsetError);
    expect(() => assertNotifyMarketsListLimit(0)).toThrow(NotifyMarketsListLimitUnsetError);
    try {
      assertNotifyMarketsListLimit(undefined);
      throw new Error('expected refuse');
    } catch (e) {
      expect(e).toBeInstanceOf(NotifyMarketsListLimitUnsetError);
      expect((e as NotifyMarketsListLimitUnsetError).code).toBe(NOTIFY_MARKETS_LIST_LIMIT_UNSET);
      expect((e as NotifyMarketsListLimitUnsetError).message).toBe(NOTIFY_MARKETS_LIST_LIMIT_UNSET);
    }
  });
});

describe('createTradeHttpMarkSource', () => {
  it('is live wiring: canFire true even when a single quote is unavailable', async () => {
    const { marks } = testExchange({ own: OWN, venue: { 'BTC-USDC': { bid: null, ask: null, last: null } } });
    expect(marks.kind).toBe('live');
    expect(await marks.quote(MARKET_ID)).toMatchObject({ kind: 'unavailable', reason: 'stale' });
  });

  it('an exchange answer without a row for the market returns the unavailable refusal and does not throw', async () => {
    const { marks } = testExchange({ own: OWN, venue: { 'BTC-USDC': null as never } });
    expect(await marks.quote(MARKET_ID)).toMatchObject({ kind: 'unavailable', reason: 'refused' });
  });

  it('resolves marketId to the exchange market of the same name and its mid, and never invents a market', async () => {
    const now = new Date('2026-08-14T00:00:00Z');
    const { marks } = testExchange({ own: OWN, venue: { 'BTC-USDC': { bid: '100', ask: '102', last: '101.5' } }, asOf: now });
    expect(await marks.quote(MARKET_ID, now)).toEqual({ kind: 'ok', price: '101', at: now });
    expect((await marks.quote('33333333-3333-3333-3333-333333333333', now)).kind).toBe('unavailable');
  });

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

  // Catches: #16933, an alert on BTC/USDC that asked our own book's ticker every 3 seconds, got a 502 each time and never fired.
  it("fires an alert on one of our markets at the exchange's price, and never asks for our own ticker", async () => {
    const world: TestExchange = { own: OWN, venue: { 'BTC-USDC': { bid: '140', ask: '140', last: '140' } } };
    const { alerts, store, inbox, asked } = rig(world);
    expect(alerts.evaluationStatus()).toEqual({ markSource: 'live', canFire: true, code: null });
    const watch = await alerts.create({ userId: USER, marketId: MARKET_ID, direction: 'above', targetPrice: '150' });
    expect(watch.status).toBe('active');

    expect(await alerts.evaluateDueAlerts(new Date(TEST_NOW_MS))).toMatchObject({ fired: 0, held: 1, refused: 0 });
    world.venue = { 'BTC-USDC': { bid: '199', ask: '201', last: '140' } };
    expect(await alerts.evaluateDueAlerts(new Date(TEST_NOW_MS + 3_000))).toMatchObject({ fired: 1, refused: 0 });

    expect((await store.list(USER))[0]?.status).toBe('fired');
    const [told] = (await inbox.list({ userId: USER, limit: 5, unreadOnly: false })).items;
    expect(told).toMatchObject({ params: { market: 'BTC/USDC', markPrice: '200' }, href: '/trade/spot/BTC-USDC' });
    expect(asked.filter((path) => path.startsWith('/api/v1/ticker'))).toEqual([]);
  });

  it('refuses when the markets list is down or answers 400: it does not invent a symbol', async () => {
    const { marks } = testExchange({ own: null, venue: { 'BTC-USDC': { last: '1' } } });
    const q = await marks.quote(MARKET_ID);
    expect(q).toMatchObject({ kind: 'unavailable', reason: 'refused' });
    if (q.kind === 'unavailable') {
      expect(q.detail).toMatch(/unreachable/);
      expect(q.detail).not.toBe(NOTIFY_MARKETS_LIST_LIMIT_UNSET);
    }
  });

  it('omit marketsLimit refuses notify.markets_list_limit_unset: never invent 50 or fetch', async () => {
    const { marks, fetchImpl } = testExchange({ own: OWN, venue: {} }, {});
    expect(await marks.quote(MARKET_ID)).toEqual({ kind: 'unavailable', reason: 'refused', detail: NOTIFY_MARKETS_LIST_LIMIT_UNSET });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('a market of ours that the exchange does not price', () => {
  const priced = { 'BTC-USDC': { last: '100' } };
  const above = { userId: USER, direction: 'above', targetPrice: '150' } as const;

  // Catches: an alert that says it is on and can never fire, made one by one, for a whole list, or by turning an old one on again.
  it('is refused by name for one alert, for a list, and when an old alert is turned on again', async () => {
    const { alerts, store } = rig({ own: OWN, venue: priced });
    const unlisted = { code: 'alert.venue_market_unlisted' };
    await expect(alerts.create({ ...above, marketId: NO_PRICE_ID })).rejects.toMatchObject(unlisted);
    await expect(alerts.createMany({ ...above, marketIds: [MARKET_ID, NO_PRICE_ID] })).rejects.toMatchObject(unlisted);
    expect(await store.list(USER)).toEqual([]);

    const paused = await store.create({ ...above, marketId: NO_PRICE_ID });
    await alerts.setActive(USER, paused.id, false);
    await expect(alerts.setActive(USER, paused.id, true)).rejects.toMatchObject(unlisted);
    const fired = await store.create({ ...above, marketId: NO_PRICE_ID });
    await store.markFired(USER, fired.id, new Date(TEST_NOW_MS));
    await expect(alerts.setActive(USER, fired.id, true)).rejects.toMatchObject(unlisted);
    expect((await store.list(USER)).map((row) => row.status).sort()).toEqual(['fired', 'stopped']);
  });

  it('is not guessed while the exchange cannot be read: the alert is refused with that reason', async () => {
    const { alerts } = rig({ own: OWN, venue: null });
    await expect(alerts.create({ ...above, marketId: MARKET_ID })).rejects.toMatchObject({ code: 'notify.venue_markets_unavailable' });
  });

  it('is left out of the markets a followed list may add, and nothing is added while the exchange cannot be read', async () => {
    expect(await testExchange({ own: OWN, venue: priced }).marks.watchableIdsBySymbol()).toEqual(new Map([['BTC/USDC', MARKET_ID]]));
    expect(await testExchange({ own: OWN, venue: null }).marks.watchableIdsBySymbol()).toBeNull();
  });
});
