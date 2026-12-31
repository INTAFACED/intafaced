import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import { venueClientOrderId } from '@intafaced/venue-contracts';
import { createTradeDatabase } from '../trade-database.testkit.js';
import { spreadPieces } from './spread-fills.js';
import { venueAlgoKey } from './spread.js';
import { SqlVenueAlgoStore, type VenueAlgoOrder } from './venue-algo-store.js';

const OWNER = '0x00000000000000000000000000000000000000a7';
const at = new Date('2026-12-31T08:00:00.000Z');
const spread = (id: string, over: Partial<VenueAlgoOrder> = {}): VenueAlgoOrder => ({
  id,
  userId: '11111111-1111-4111-8111-1111111111a7',
  venueId: 'practice',
  owner: OWNER,
  clientKey: `spread-${id.slice(-2)}`,
  kind: 'twap',
  symbol: 'ETH-PERP',
  side: 'buy',
  totalQty: a('3'),
  durationMs: 300_000,
  sliceIntervalMs: 30_000,
  lotSize: a('0.001'),
  plan: [a('1'), a('1'), a('1')],
  nextSlice: 1,
  limitPrice: null,
  triggerPrice: null,
  triggerAbove: null,
  triggeredAt: null,
  agentAddress: '0x00000000000000000000000000000000000000b7',
  region: 'DE',
  status: 'active',
  failure: null,
  createdAt: at,
  updatedAt: at,
  spreadBps: 50,
  ...over,
});

describe('the pieces of the orders over time that somebody has', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTradeDatabase();
  });
  afterAll(async () => {
    await db?.drop();
  });

  // Catches: another account's order, or one that ended long ago, that gives its name to a fill of today.
  it('are those of this account that can have a fill since then', async () => {
    const store = new SqlVenueAlgoStore(db.sql);
    const old = new Date(at.getTime() - 86_400_000);
    await store.createOnce(spread('aaaaaaaa-0000-4000-8000-000000000071'));
    await store.createOnce(spread('aaaaaaaa-0000-4000-8000-000000000072', { owner: `0x${'c'.repeat(40)}` }));
    await store.createOnce(spread('aaaaaaaa-0000-4000-8000-000000000073', { createdAt: old, updatedAt: old }));
    const account = { venueId: 'practice', owner: OWNER, subAccount: null };
    const nameOf = (i: number) => venueClientOrderId('practice', venueAlgoKey({ owner: OWNER, clientKey: 'spread-71' }, i));
    expect([...(await spreadPieces(db.sql, account, at))]).toEqual([
      [nameOf(0), { id: 'aaaaaaaa-0000-4000-8000-000000000071', total: '3', last: false }],
      [nameOf(1), { id: 'aaaaaaaa-0000-4000-8000-000000000071', total: '3', last: false }],
    ]);
    expect((await spreadPieces(db.sql, { ...account, subAccount: 'x' }, at)).size).toBe(0);
  });
});
