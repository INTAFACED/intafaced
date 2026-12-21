import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { JournalTradeFigures } from '@intafaced/contracts/trade-journal-procedures';
import { SqlTradeJournalStore } from './trade-journal-store.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset. The trade journal store test does not start Docker.');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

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
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it('completes once a trade kept with its funding unknown, then never changes it (#12905)', async () => {
    const store = new SqlTradeJournalStore(db!.sql);
    const t0 = new Date('2026-11-28T11:10:00Z');
    const t1 = new Date('2026-11-28T11:20:00Z');
    const t2 = new Date('2026-11-28T11:30:00Z');
    const known = trade('fill-f', '2026-11-28T11:05:00.000Z', true);
    const unknown = { ...known, funding: null, fundingPayments: null, netPnl: null, rMultiple: null };
    const listed = () =>
      store.list(BOOK, new Date('2026-11-28T11:00:00Z'), 10).then(
        (rows) => rows,
        (err: unknown) => (err instanceof Error ? err.message : String(err)),
      );
    await store.keep(BOOK, { trades: [unknown], at: t0 });
    expect(await listed()).toEqual([{ trade: unknown, storedAt: t0 }]);
    await store.keep(BOOK, { trades: [known], at: t1 });
    await store.keep(BOOK, { trades: [unknown], at: t2 });
    expect(await listed()).toEqual([{ trade: known, storedAt: t1 }]);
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
});
