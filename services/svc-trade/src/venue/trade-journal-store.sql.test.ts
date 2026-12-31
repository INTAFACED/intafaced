import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import type { JournalTradeFigures } from '@intafaced/contracts/trade-journal-procedures';
import { SqlTradeJournalStore } from './trade-journal-store.js';
import { createTradeDatabase } from '../trade-database.testkit.js';

const BOOK = { venueId: 'test-venue-sim', owner: '0x00000000000000000000000000000000000000d3', subAccount: null };
const OTHER = { ...BOOK, subAccount: 'sub-1' };

function trade(tradeId: string, closedAt: string, complete: boolean): JournalTradeFigures {
  const excursion = { price: '98', perUnit: '3', usd: '6', pct: '2.97' };
  return {
    tradeId,
    symbol: 'XJRN-PERP',
    side: 'long',
    openedAt: '2026-11-28T10:00:00.000Z',
    closedAt,
    entryPrice: '101',
    exitPrice: '110',
    size: '2',
    fills: [
      {
        fillId: tradeId,
        filledAt: '2026-11-28T10:00:00.000Z',
        side: 'buy',
        price: '101',
        amount: '2',
        venueFee: '0.1',
        builderFee: '0.01',
        feeAsset: 'USDC',
        opening: true,
        split: false,
      },
      {
        fillId: `${tradeId}-x`,
        filledAt: closedAt,
        side: 'sell',
        price: '110',
        amount: '2',
        venueFee: '0.1',
        builderFee: '0',
        feeAsset: 'USDC',
        opening: false,
        split: false,
      },
    ],
    feeAsset: 'USDC',
    realisedPnl: '18',
    venueFees: '0.2',
    builderFees: '0.01',
    funding: '-0.000125',
    fundingPayments: 1,
    netPnl: '17.789875',
    plannedStop: '96',
    plannedTarget: null,
    risk: '10',
    rMultiple: '1.779',
    rMissing: null,
    excursion: { interval: '1m', complete, mae: complete ? excursion : null, mfe: complete ? excursion : null },
    disciplined: { exit: 'unresolved', exitPrice: null, netPnl: null },
    rules: { verdict: 'no_stop', netPnl: '17.789875', oneR: null, widenedStop: null, dailyLoss: null },
    fillIds: [tradeId, `${tradeId}-x`],
  };
}

describe('SqlTradeJournalStore on Postgres (trade.user_venue_journal_trades)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  // Catches: two readers finishing out of order, with different numbers of funding payments for identical fills.
  it('keeps the fuller funding history across repeated writes', async () => {
    const store = new SqlTradeJournalStore(db!.sql);
    const book = { ...BOOK, subAccount: 'periods' };
    const at = new Date('2026-11-28T12:10:00Z');
    const later = new Date('2026-11-28T12:11:00Z');
    const saved = trade('periods', at.toISOString(), true);
    const updated = {
      ...saved,
      fundingPayments: 2,
      funding: '-0.010125',
      netPnl: '17.779875',
      rMultiple: '1.778',
      rules: { ...saved.rules, netPnl: '17.779875' },
    };
    await store.keep(book, { trades: [saved], at });
    await store.keep(book, { trades: [saved, updated, saved], at: later });
    for (const old of [saved, updated, { ...saved, settlementAdjustment: '1' }, { ...updated, funding: null, fundingPayments: 3 }]) {
      await store.keep(book, { trades: [old], at: new Date('2026-11-28T12:12:00Z') });
      expect(await store.list(book, at, 10)).toEqual([{ trade: updated, storedAt: later }]);
    }
  });

  it('adds a newly reported settlement to the same complete trade once', async () => {
    const store = new SqlTradeJournalStore(db!.sql);
    const book = { ...BOOK, subAccount: 'settled' };
    const at = new Date('2026-11-28T12:10:00Z');
    const later = new Date('2026-11-28T12:11:00Z');
    const saved = trade('adjusted', at.toISOString(), true);
    const adjusted = { ...saved, settlementAdjustment: '-3', netPnl: '14.789875' };
    await store.keep(book, { trades: [saved], at });
    await store.keep(book, { trades: [adjusted], at: later });
    await store.keep(book, { trades: [saved], at: new Date('2026-11-28T12:12:00Z') });
    expect(await store.list(book, at, 10)).toEqual([{ trade: adjusted, storedAt: later }]);
  });

  // Catches: replacing history deletes the original and replay before a failed save. A successful update never exercises rollback.
  it('keeps the saved trade and replay if a replacement batch is rejected', async () => {
    const store = new SqlTradeJournalStore(db!.sql);
    const book = { ...BOOK, subAccount: 'returning' };
    const at = new Date('2026-11-28T12:10:00Z');
    const saved = trade('saved', at.toISOString(), true);
    const replay = { tradeId: 'saved', complete: true, interval: '1m', bars: [], stops: [] };
    await store.keep(book, { trades: [saved], at });
    await store.keepReplays(book, [replay], at);
    const corrected = { ...saved, fillIds: ['saved', 'new-exit'] };
    await expect(store.keep(book, { trades: [corrected, trade('', at.toISOString(), true)], at })).rejects.toMatchObject({ code: '23514' });
    expect(await store.list(book, at, 10)).toEqual([{ trade: saved, storedAt: at }]);
    expect(await store.replayOf(book, saved.tradeId)).toEqual({ ...replay, storedAt: at });
  });

  it('drops or replaces a kept trade a later read pairs otherwise, with its replay (#13682)', async () => {
    const store = new SqlTradeJournalStore(db!.sql);
    const t0 = new Date('2026-11-28T12:10:00Z');
    const t1 = new Date('2026-11-28T12:20:00Z');
    const since = new Date('2026-11-28T12:00:00Z');
    const phantom = { ...trade('p1', '2026-11-28T12:01:00.000Z', true), fillIds: ['p1', 'p2'] };
    const wrong = { ...trade('p3', '2026-11-28T12:03:00.000Z', true), fillIds: ['p3', 'p4'] };
    const other = trade('keep-me', '2026-11-28T12:04:00.000Z', true);
    const closedByFlip = { ...trade('a1', '2026-11-28T12:05:00.000Z', true), fillIds: ['a1', 'x'] };
    await store.keep(BOOK, { trades: [phantom, wrong, other, closedByFlip], at: t0 });
    await store.keep(OTHER, { trades: [phantom], at: t0 });
    await store.keepReplays(BOOK, [{ tradeId: 'p1', complete: true, interval: '1m', bars: [], stops: [] }], t0);
    const right = { ...trade('p0', '2026-11-28T12:02:00.000Z', true), fillIds: ['p0', 'p1', 'p2'] };
    const fixed = { ...wrong, fillIds: ['p3', 'p5'] };
    const openedByFlip = { ...trade('x', '2026-11-28T12:06:00.000Z', true), fillIds: ['x', 'b2'] };
    await store.keep(BOOK, { trades: [right, fixed, openedByFlip], at: t1 });
    expect(await store.list(BOOK, since, 10)).toEqual([
      { trade: openedByFlip, storedAt: t1 },
      { trade: closedByFlip, storedAt: t0 },
      { trade: other, storedAt: t0 },
      { trade: fixed, storedAt: t1 },
      { trade: right, storedAt: t1 },
    ]);
    expect(await store.replayOf(BOOK, 'p1')).toBeNull();
    expect((await store.list(OTHER, since, 10)).map((r) => r.trade.tradeId)).toEqual(['p1']);
    await store.keep(BOOK, { trades: [{ ...right, netPnl: '1' }, fixed, openedByFlip], at: new Date('2026-11-28T12:30:00Z') });
    expect((await store.list(BOOK, since, 10)).map((r) => [r.trade.tradeId, r.storedAt])).toEqual([
      ['x', t1],
      ['a1', t0],
      ['keep-me', t0],
      ['p3', t1],
      ['p0', t1],
    ]);
  });

  // Catches: bulk unnest upserts crashing with PG 21000 on duplicate tradeIds, mangling replay jsonb arrays, failing on empty batches, or committing partial chunks when a later chunk fails; types, schemas, lint and existing tests miss these.
  it('bulk-writes trades and replays atomically across chunks, upgrades incomplete rows, and tolerates duplicates or empty batches', async () => {
    const store = new SqlTradeJournalStore(db!.sql);
    const book = { ...BOOK, subAccount: 'bulk' };
    const t0 = new Date('2026-11-28T13:00:00Z');
    const t1 = new Date('2026-11-28T13:05:00Z');
    const since = new Date('2026-11-28T12:00:00Z');

    await store.keep(book, { trades: [], at: t0 });
    await store.keepReplays(book, [], t0);
    expect(await store.list(book, since, 10)).toEqual([]);

    const bar = {
      openAt: '2026-11-28T10:00:00.000Z',
      openPrice: '100',
      highPrice: '112',
      lowPrice: '98',
      closePrice: '110',
      baseVolume: '4.5',
    };
    const stop = { price: '96', placedAt: '2026-11-28T10:00:00.000Z' };

    const inc = trade('b-inc', '2026-11-28T12:10:00.000Z', false);
    const dupInc = trade('b-dup', '2026-11-28T12:11:00.000Z', false);
    const dupDone = trade('b-dup', '2026-11-28T12:11:00.000Z', true);
    await store.keep(book, { trades: [inc, dupInc, dupDone], at: t0 });
    await store.keepReplays(
      book,
      [
        { tradeId: 'b-inc', complete: false, interval: '1m', bars: [bar], stops: [] },
        { tradeId: 'b-dup', complete: false, interval: '1m', bars: [], stops: [] },
        { tradeId: 'b-dup', complete: true, interval: '1m', bars: [bar], stops: [stop] },
      ],
      t0,
    );

    const incDone = trade('b-inc', '2026-11-28T12:10:00.000Z', true);
    await store.keep(book, { trades: [incDone, { ...dupDone, netPnl: '999' }], at: t1 });
    await store.keepReplays(
      book,
      [
        { tradeId: 'b-inc', complete: true, interval: '1m', bars: [bar], stops: [stop] },
        { tradeId: 'b-dup', complete: true, interval: '5m', bars: [], stops: [] },
      ],
      t1,
    );

    expect(await store.list(book, since, 10)).toEqual([
      { trade: dupDone, storedAt: t0 },
      { trade: incDone, storedAt: t1 },
    ]);
    expect(await store.replayOf(book, 'b-inc')).toEqual({
      tradeId: 'b-inc',
      complete: true,
      interval: '1m',
      bars: [bar],
      stops: [stop],
      storedAt: t1,
    });
    expect(await store.replayOf(book, 'b-dup')).toEqual({
      tradeId: 'b-dup',
      complete: true,
      interval: '1m',
      bars: [bar],
      stops: [stop],
      storedAt: t0,
    });

    const chunkBook = { ...BOOK, subAccount: 'bulk-chunk' };
    const manyTrades = Array.from({ length: 500 }, (_, i) => trade(`c-${i}`, '2026-11-28T12:12:00.000Z', true));
    await expect(
      store.keep(chunkBook, { trades: [...manyTrades, trade('', '2026-11-28T12:13:00.000Z', true)], at: t0 }),
    ).rejects.toMatchObject({
      code: '23514',
    });
    expect(await store.list(chunkBook, since, 10)).toEqual([]);

    const extraTrade = trade('c-500', '2026-11-28T12:13:00.000Z', true);
    await store.keep(chunkBook, { trades: [...manyTrades, extraTrade], at: t0 });
    expect((await store.list(chunkBook, since, 600)).length).toBe(501);
    expect((await store.list(chunkBook, since, 1))[0]).toEqual({ trade: extraTrade, storedAt: t0 });

    const manyReplays = Array.from({ length: 500 }, (_, i) => ({
      tradeId: `c-${i}`,
      complete: true,
      interval: '1m',
      bars: [bar],
      stops: [stop],
    }));
    await expect(
      store.keepReplays(chunkBook, [...manyReplays, { tradeId: '', complete: true, interval: '1m', bars: [], stops: [] }], t0),
    ).rejects.toMatchObject({ code: '23514' });
    expect(await store.replayOf(chunkBook, 'c-0')).toBeNull();

    const extraReplay = { tradeId: 'c-500', complete: true, interval: '1m', bars: [bar], stops: [stop] };
    await store.keepReplays(chunkBook, [...manyReplays, extraReplay], t0);
    expect(await store.replayOf(chunkBook, 'c-500')).toEqual({ ...extraReplay, storedAt: t0 });
  });
});
