import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { SqlCoolDownStore } from './cool-down-store.js';
import { SqlDailyLossLimitStore, type DailyLossRecord } from './daily-loss-limit-store.js';
import { createTradeDatabase } from '../trade-database.testkit.js';

const NOW = new Date('2026-12-24T12:00:00Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);
const VENUE = 'test-venue-sim';
const who = (n: number) => ({
  userId: `11111111-1111-4111-8111-1111111111e${n}`,
  venueId: VENUE,
  owner: `0x${String(n).padStart(40, '0')}`,
});

// Catches: somebody whose limit or hold is never looked at, and one whose limit was loosened long ago and who still loses their orders.
describe('whose own rules are watched, on Postgres', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTradeDatabase();
  });
  afterAll(() => db?.drop());

  it('is everybody whose limit stops new trades at this moment', async () => {
    const store = new SqlDailyLossLimitStore(db!.sql);
    const blocking = { mode: 'blocking', limit: parseAmount('500') } as const;
    const advisory = { mode: 'advisory', limit: parseAmount('500') } as const;
    const rows: Pick<DailyLossRecord, 'active' | 'pending'>[] = [
      { active: blocking, pending: null },
      { active: advisory, pending: null },
      { active: blocking, pending: { terms: null, effectiveAt: later(1) } },
      { active: blocking, pending: { terms: null, effectiveAt: later(-1) } },
      { active: null, pending: null },
    ];
    for (const [n, row] of rows.entries())
      await store.update(who(n), () => ({ ...who(n), asset: 'USDC', ...row, createdAt: NOW, updatedAt: NOW }));
    expect((await store.blocking(VENUE, NOW)).map((one) => one.owner).sort()).toEqual([who(0).owner, who(2).owner]);
    expect(await store.blocking('another-venue', NOW)).toEqual([]);
  });

  // Catches: a day that was over on a borrowed account and stays over on the person's own, or a copy that opens the day they had closed before it.
  it('forgets only a limit that was reached since the copy was taken', async () => {
    const store = new SqlDailyLossLimitStore(db!.sql);
    const active = { mode: 'blocking', limit: parseAmount('500') } as const;
    for (const n of [7, 8])
      await store.update(who(n), () => ({ ...who(n), asset: 'USDC', active, pending: null, createdAt: NOW, updatedAt: NOW }));
    for (const n of [7, 8]) await store.noteReached(who(n), NOW, later(-60_000));
    await store.forgetReached(who(7), later(1));
    expect((await store.get(who(7)))?.reachedAt).toEqual(NOW);
    await store.forgetReached(who(7), NOW);
    expect(await store.get(who(7))).toMatchObject({ active, reachedAt: null });
    expect((await store.get(who(8)))?.reachedAt).toEqual(NOW);
  });

  // Catches: an amount that loses a digit on its way through the database, and a changed limit that forgets the day.
  it('keeps a counted day to the last digit', async () => {
    const store = new SqlDailyLossLimitStore(db!.sql);
    const active = { mode: 'blocking', limit: parseAmount('500') } as const;
    const row = { ...who(9), asset: 'USDC', active, pending: null, createdAt: NOW, updatedAt: NOW };
    await store.update(who(9), () => row);
    expect(await store.countedDay(who(9))).toBeNull();
    const held = { symbol: 'BTC-PERP', side: 'short', size: parseAmount('0.00021'), entryPrice: parseAmount('49300') } as const;
    const day = {
      since: NOW.getTime(),
      countedAt: NOW.getTime() + 1,
      asset: 'USDC',
      result: parseAmount('-12.000000000000000001'),
      paid: parseAmount('-0.0021'),
      look: { cash: parseAmount('43.559958'), coins: 'HYPE=1', positions: [{ ...held, markPrice: parseAmount('49301.5') }] },
    };
    await store.keepCounted(who(9), day);
    await store.update(who(9), () => row);
    expect(await store.countedDay(who(9))).toEqual(day);
    expect(await store.countedDay(who(8))).toBeNull();
    await store.keepCounted(who(9), null);
    expect(await store.countedDay(who(9))).toBeNull();
  });

  it('is everybody whose pause after a loss refuses new trades', async () => {
    const store = new SqlCoolDownStore(db!.sql);
    const [blocking, advisory] = [{ mode: 'blocking', minutes: 30 } as const, { mode: 'advisory', minutes: 30 } as const];
    const rows = [
      { active: blocking, pending: null },
      { active: advisory, pending: null },
      { active: blocking, pending: { terms: null, effectiveAt: later(1) } },
      { active: blocking, pending: { terms: advisory, effectiveAt: later(-1) } },
      { active: null, pending: null },
      // Made strict, or first set, by a change that is due and that nobody wrote into the row since.
      { active: advisory, pending: { terms: blocking, effectiveAt: later(-1) } },
      { active: advisory, pending: { terms: blocking, effectiveAt: later(1) } },
      { active: null, pending: { terms: blocking, effectiveAt: later(-1) } },
    ];
    for (const [n, row] of rows.entries())
      await store.update(who(20 + n), () => ({ ...who(20 + n), ...row, heldUntil: null, createdAt: NOW, updatedAt: NOW }));
    const found = await store.pausing(VENUE, NOW);
    expect(found.map(({ owner, minutes }) => [owner, minutes]).sort()).toEqual([
      [who(20).owner, 30],
      [who(22).owner, 30],
      [who(25).owner, 30],
      [who(27).owner, 30],
    ]);
  });

  it('is everybody who asked for no new trades until later', async () => {
    const store = new SqlCoolDownStore(db!.sql);
    for (const [n, heldUntil] of [later(60_000), later(-1), null].entries())
      await store.update(who(n), () => ({ ...who(n), active: null, pending: null, heldUntil, createdAt: NOW, updatedAt: NOW }));
    expect(await store.holding(VENUE, NOW)).toEqual([{ userId: who(0).userId, owner: who(0).owner, until: later(60_000) }]);
  });
});
