import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { SqlVenueAlgoStore, type VenueAlgoOrder } from './venue-algo-store.js';
import { createTradeDatabase } from '../trade-database.testkit.js';

const USER = '11111111-1111-4111-8111-1111111111a6';
const OWNER = '0x00000000000000000000000000000000000000a6';
const a = parseAmount;
const at = new Date('2026-11-29T08:00:00.000Z');
const row = (id: string, clientKey: string, over: Partial<VenueAlgoOrder> = {}): VenueAlgoOrder => ({
  id,
  userId: USER,
  venueId: 'test-venue-sim',
  owner: OWNER,
  clientKey,
  kind: 'twap',
  symbol: 'TESTA-USDC',
  side: 'buy',
  totalQty: a('3'),
  durationMs: 180_000,
  sliceIntervalMs: 60_000,
  lotSize: a('0.0001'),
  plan: [a('1'), a('1'), a('1')],
  nextSlice: 0,
  limitPrice: a('110'),
  triggerPrice: a('200'),
  triggerAbove: true,
  triggeredAt: null,
  agentAddress: '0x00000000000000000000000000000000000000b6',
  region: 'DE',
  status: 'active',
  failure: null,
  createdAt: at,
  updatedAt: at,
  ...over,
});

describe('SqlVenueAlgoStore on Postgres (trade.user_venue_algo_orders)', () => {
  let db: TestDatabase | undefined;
  let store: SqlVenueAlgoStore;
  beforeAll(async () => {
    db = await createTradeDatabase();
    store = new SqlVenueAlgoStore(db.sql);
  });
  afterAll(async () => {
    await db?.drop();
  });

  it('recovers the exact spread stop and closing price limit from a fresh store', async () => {
    const stop = { trigger: a('49000.25'), worst: a('47000') };
    const started = await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000ab', 'spread-2', { spreadBps: 50, stop }));
    expect((await new SqlVenueAlgoStore(db!.sql).get(USER, started.id))?.stop).toEqual(stop);
  });

  it('a start racing its settlement can only leave the order it reported, or no order and no late start', async () => {
    const spread = row('aaaaaaaa-0000-4000-8000-0000000000aa', 'spread-1', { spreadBps: 50 });
    const [id, created] = await Promise.all([
      store.settleSpread(USER, OWNER, spread.clientKey),
      store.createOnce(spread).catch(() => null),
    ]);
    expect((await store.byClientKey(USER, OWNER, spread.clientKey))?.id ?? null).toBe(id);
    expect(created?.id ?? null).toBe(id);
    if (id === null) await expect(store.createOnce(spread)).rejects.toThrow('never started');
    else expect((await store.createOnce(spread)).id).toBe(id);
  });

  it('claims a slice as sending and holds cancelling as live until cancelled, with only one writer winning a claim vs cancel race', async () => {
    const r = await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000a5', 'twap-4'));
    const later = new Date(at.getTime() + 1000);
    const [claimed, cancelled] = await Promise.all([
      store.update(r, { status: 'sending' }, later),
      store.update(r, { status: 'cancelled' }, later),
    ]);
    expect([claimed, cancelled].filter((x) => x !== null)).toHaveLength(1);

    const r2 = await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000a6', 'twap-5'));
    const sending = await store.update(r2, { status: 'sending' }, new Date('2026-06-01T00:00:00.000Z'));
    expect(sending?.status).toBe('sending');
    expect((await store.live()).map((x) => x.id)).toContain(r2.id);

    const cancelling = await store.update(sending!, { status: 'cancelling' }, new Date('2026-06-01T00:00:00.000Z'));
    expect(cancelling?.status).toBe('cancelling');
    expect((await store.live()).map((x) => x.id)).toContain(r2.id);

    const done = await store.update(cancelling!, { status: 'cancelled', nextSlice: 1 }, new Date('2026-06-01T00:00:00.000Z'));
    expect(done).toMatchObject({ status: 'cancelled', nextSlice: 1 });
    expect((await store.live()).map((x) => x.id)).not.toContain(r2.id);
    await expect(db!.sql`UPDATE trade.user_venue_algo_orders SET status = 'sending' WHERE id = ${r2.id}`).rejects.toThrow(
      /only a live order changes/,
    );
  });
});
