import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import { useServiceDb } from '@intafaced/service-kit/testing';
import { SqlHistoryDatasets } from './history-datasets.js';
import { SqlVenueHistory } from './venue-history.js';

const a = parseAmount;

describe('SqlVenueHistory on Postgres (loose index scan daysToBuild & recordPrints)', () => {
  // trade.order_events is append-only and refuses full-schema TRUNCATE; isolate each test with its own venueId.
  const serviceDb = useServiceDb({ service: 'trade', from: import.meta.url, keepRows: true });

  const makeStore = () => {
    const datasets = new SqlHistoryDatasets(serviceDb.sql, { bookIntervalMs: 5_000, source: 'venue' });
    return new SqlVenueHistory(serviceDb.sql, datasets);
  };

  // Catches: recursive skip-scan in daysToBuild() dropping today's first dataset, missing late
  // arrivals with earlier timestamps on closed UTC days, or returning wrong keptDays on deduped windows.
  it('returns unbuilt open days once, detects late closed-day arrivals regardless of timestamp order, and reports exact keptDays', async () => {
    const store = makeStore();
    const market = { venueId: 'intafaced-practice-open-closed', symbol: 'BTC-USDC' } as const;
    const otherMarket = { venueId: 'intafaced-practice-open-closed', symbol: 'ETH-USDC' } as const;
    const closedDay = '2026-01-10';
    const openDay = '2099-06-15';

    // Empty market returns no days.
    expect(await store.daysToBuild(market)).toEqual({ tradeDays: [], candleDays: [], bookDays: [] });

    // Record one closed-day print and one open-day ("today") print.
    const firstRec = await store.recordPrints(market, {
      at: new Date(`${openDay}T10:00:00.000Z`),
      prints: [
        { tradeId: 'c1', price: a('95000'), amount: a('0.5'), takerSide: 'buy', tradedAt: new Date(`${closedDay}T23:59:59.000Z`) },
        { tradeId: 'o1', price: a('100000'), amount: a('0.2'), takerSide: 'sell', tradedAt: new Date(`${openDay}T09:59:00.000Z`) },
      ],
    });
    expect(firstRec).toEqual({ kept: 2, broken: false, keptDays: [closedDay, openDay] });

    // Capture one closed-day book and one open-day book.
    expect(
      await store.captureBook(market, {
        at: new Date(`${closedDay}T23:59:50.000Z`),
        bids: [{ price: a('95000'), amount: a('1') }],
        asks: [{ price: a('95001'), amount: a('1') }],
      }),
    ).toBe(true);
    expect(
      await store.captureBook(market, {
        at: new Date(`${openDay}T10:00:00.000Z`),
        bids: [{ price: a('100000'), amount: a('1') }],
        asks: [{ price: a('100001'), amount: a('1') }],
      }),
    ).toBe(true);

    // Other symbol data must not bleed into market.
    await store.recordPrints(otherMarket, {
      at: new Date(`${openDay}T10:00:00.000Z`),
      prints: [{ tradeId: 'eth-1', price: a('3000'), amount: a('1'), takerSide: 'buy', tradedAt: new Date('2026-01-11T12:00:00.000Z') }],
    });

    // Both openDay (today's first dataset) and closedDay must be due, newest first.
    expect(await store.daysToBuild(market)).toEqual({
      tradeDays: [openDay, closedDay],
      candleDays: [openDay, closedDay],
      bookDays: [openDay, closedDay],
    });
    expect(await store.daysToBuild(market, { includeBooks: false })).toEqual({
      tradeDays: [openDay, closedDay],
      candleDays: [openDay, closedDay],
      bookDays: [],
    });

    // Build all due datasets for both days.
    for (const day of [openDay, closedDay]) {
      await store.buildTrades(market, day);
      await store.buildCandles(market, day);
      await store.buildBook(market, day);
    }
    expect(await store.daysToBuild(market)).toEqual({ tradeDays: [], candleDays: [], bookDays: [] });

    // Additional live print + book on openDay (window_end > now()) must NOT re-queue openDay,
    // and sliding window containing already-seen closedDay print must report ONLY openDay in keptDays.
    const liveRec = await store.recordPrints(market, {
      at: new Date(`${openDay}T10:05:00.000Z`),
      prints: [
        { tradeId: 'c1', price: a('95000'), amount: a('0.5'), takerSide: 'buy', tradedAt: new Date(`${closedDay}T23:59:59.000Z`) },
        { tradeId: 'o2', price: a('100100'), amount: a('0.3'), takerSide: 'buy', tradedAt: new Date(`${openDay}T10:04:00.000Z`) },
      ],
    });
    expect(liveRec).toEqual({ kept: 1, broken: false, keptDays: [openDay] });
    await store.captureBook(market, {
      at: new Date(`${openDay}T10:05:00.000Z`),
      bids: [{ price: a('100100'), amount: a('1') }],
      asks: [{ price: a('100101'), amount: a('1') }],
    });
    expect(await store.daysToBuild(market)).toEqual({ tradeDays: [], candleDays: [], bookDays: [] });

    // Late arrival on closedDay with an EARLIER traded_at (00:00:01Z < 23:59:59Z) gets a higher
    // sequence and MUST re-queue closedDay (proving (utc_day DESC, sequence DESC) finds MAX(sequence)).
    const lateRec = await store.recordPrints(market, {
      at: new Date(`${openDay}T10:10:00.000Z`),
      prints: [
        { tradeId: 'c-late', price: a('94900'), amount: a('0.1'), takerSide: 'sell', tradedAt: new Date(`${closedDay}T00:00:01.000Z`) },
      ],
    });
    expect(lateRec.keptDays).toEqual([closedDay]);
    await store.captureBook(market, {
      at: new Date(`${closedDay}T00:00:02.000Z`),
      bids: [{ price: a('94900'), amount: a('1') }],
      asks: [{ price: a('94901'), amount: a('1') }],
    });
    expect(await store.daysToBuild(market)).toEqual({
      tradeDays: [closedDay],
      candleDays: [closedDay],
      bookDays: [closedDay],
    });
  });

  // Catches: recursive loose index scan truncating before 31 days, overflowing past 31 days,
  // or losing older days separated by multi-month gaps.
  it('caps daysToBuild and activeDays at the 31 most recent distinct UTC days even across gaps', async () => {
    const store = makeStore();
    const market = { venueId: 'intafaced-practice-31-day-cap', symbol: 'BTC-USDC' } as const;
    const expectedDays: string[] = [];
    // Insert 33 distinct days: 30 consecutive days in Jan 2026 + 3 older days with multi-month gaps.
    const allDays = [
      '2025-01-15',
      '2025-06-01',
      '2025-11-20',
      ...Array.from({ length: 30 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`),
    ];
    for (let i = 0; i < allDays.length; i += 1) {
      const day = allDays[i] ?? '2026-01-01';
      await store.recordPrints(market, {
        at: new Date(`${day}T12:00:00.000Z`),
        prints: [
          { tradeId: `d-${i}-a`, price: a('90000'), amount: a('0.1'), takerSide: 'buy', tradedAt: new Date(`${day}T08:00:00.000Z`) },
          { tradeId: `d-${i}-b`, price: a('90100'), amount: a('0.1'), takerSide: 'sell', tradedAt: new Date(`${day}T16:00:00.000Z`) },
        ],
      });
    }
    expectedDays.push(...allDays.slice(-31).reverse());

    const due = await store.daysToBuild(market, { includeBooks: false });
    expect(due.tradeDays).toEqual(expectedDays);
    expect(due.candleDays).toEqual(expectedDays);
    expect(due.tradeDays).toHaveLength(31);
    expect(due.tradeDays).toContain('2025-11-20');
    expect(due.tradeDays).not.toContain('2025-06-01');

    const active = await store.activeDays(market);
    expect(active.tradeDays).toEqual(expectedDays);
  });
});
