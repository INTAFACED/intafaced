import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { SqlVenueAlgoStore, type VenueAlgoOrder } from './venue-algo-store.js';

// trade.user_venue_algo_orders (J-cex-spot-15 #6): one order per client algo id, never deleted, its terms fixed except its
// quantity down, its trigger while it waits and its progress, a final state final, and of two writes on one order only one wins.

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset. The venue algo store test does not start Docker.');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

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
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
    store = new SqlVenueAlgoStore(db.sql);
  });
  afterAll(async () => {
    await db?.drop();
  });

  it('stores one order per client algo id: a replay answers the first, with its plan', async () => {
    const first = await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000a1', 'twap-1'));
    const again = await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000a2', 'twap-1', { totalQty: a('9') }));
    expect(again).toEqual(first);
    expect(first.plan).toEqual([a('1'), a('1'), a('1')]);
    expect(await store.byClientKey(USER, OWNER, 'twap-1')).toEqual(first);
    expect(await store.get(USER, 'not-a-uuid')).toBeNull();
    expect(await store.get('someone-else', first.id)).toBeNull();
  });

  it('of two writes on what one read saw only one wins; a final state stays final; an order is never deleted', async () => {
    const r = await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000a3', 'twap-2'));
    const later = new Date(at.getTime() + 1000);
    const [one, two] = await Promise.all([store.update(r, { status: 'cancelled' }, later), store.update(r, { nextSlice: 1 }, later)]);
    expect([one, two].filter((x) => x !== null)).toHaveLength(1);
    const now = (await store.get(USER, r.id))!;
    if (now.status === 'active') expect(await store.update(now, { status: 'cancelled' }, new Date())).not.toBeNull();
    expect((await store.live()).map((x) => x.id)).not.toContain(r.id);
    await expect(db!.sql`UPDATE trade.user_venue_algo_orders SET status = 'active' WHERE id = ${r.id}`).rejects.toThrow(
      /only a live order changes/,
    );
    await expect(db!.sql`DELETE FROM trade.user_venue_algo_orders WHERE id = ${r.id}`).rejects.toThrow(/never deleted/);
  });

  it('changes the quantity only down, the trigger only while it waits, and never the other terms', async () => {
    const r = await store.createOnce(row('aaaaaaaa-0000-4000-8000-0000000000a4', 'twap-3'));
    const lower = await store.update(r, { totalQty: a('2'), plan: [a('1'), a('0.5'), a('0.5')], triggerPrice: a('190') }, new Date());
    expect(lower).toMatchObject({ totalQty: a('2'), triggerPrice: a('190'), plan: [a('1'), a('0.5'), a('0.5')] });
    await expect(db!.sql`UPDATE trade.user_venue_algo_orders SET total_qty = 5 WHERE id = ${r.id}`).rejects.toThrow(
      /only a live order changes/,
    );
    await expect(db!.sql`UPDATE trade.user_venue_algo_orders SET limit_price = 1 WHERE id = ${r.id}`).rejects.toThrow(
      /only a live order changes/,
    );
    const started = await store.update(lower!, { triggeredAt: new Date(), nextSlice: 1 }, new Date());
    expect(started).toMatchObject({ nextSlice: 1 });
    await expect(db!.sql`UPDATE trade.user_venue_algo_orders SET trigger_price = 180 WHERE id = ${r.id}`).rejects.toThrow(
      /only a live order changes/,
    );
    await expect(db!.sql`UPDATE trade.user_venue_algo_orders SET next_slice = 0 WHERE id = ${r.id}`).rejects.toThrow(
      /only a live order changes/,
    );
    expect((await store.live()).map((x) => x.id)).toContain(r.id);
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
    const sending = await store.update(r2, { status: 'sending' }, new Date());
    expect(sending?.status).toBe('sending');
    expect((await store.live()).map((x) => x.id)).toContain(r2.id);

    const cancelling = await store.update(sending!, { status: 'cancelling' }, new Date());
    expect(cancelling?.status).toBe('cancelling');
    expect((await store.live()).map((x) => x.id)).toContain(r2.id);

    const done = await store.update(cancelling!, { status: 'cancelled', nextSlice: 1 }, new Date());
    expect(done).toMatchObject({ status: 'cancelled', nextSlice: 1 });
    expect((await store.live()).map((x) => x.id)).not.toContain(r2.id);
    await expect(db!.sql`UPDATE trade.user_venue_algo_orders SET status = 'sending' WHERE id = ${r2.id}`).rejects.toThrow(
      /only a live order changes/,
    );
  });
});
