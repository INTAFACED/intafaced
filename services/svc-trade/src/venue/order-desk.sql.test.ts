import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PreparedVenueAction } from '@intafaced/venue-contracts';
import { OrderDeskLost, takeOrderDesk } from './order-desk.js';
import { SqlPreparedActionStore } from './prepared-action-store.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const USER = '11111111-1111-4111-8111-1111111111d1';
const OWNER = '0x00000000000000000000000000000000000000d1';
const AT = new Date('2026-12-25T00:00:00.000Z');
const SIGNATURE = { digest: '0xd', signature: '0xs', signedBy: OWNER };

const order = (nonce: string): PreparedVenueAction => ({
  venueId: 'test-venue-sim',
  account: { venueId: 'test-venue-sim', owner: OWNER, subAccount: null },
  signer: { role: 'owner', address: OWNER },
  intent: {
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: parseAmount('0.1'),
    price: parseAmount('60000'),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:${USER}:desk:${nonce}`,
    builderFee: null,
  },
  nonce,
  venueClientOrderId: `0x${nonce}`,
  typedData: {},
  digest: `0xdigest${nonce}`,
  builderFee: null,
  preparedAt: AT,
});

/** Each session on the database stands for a svc-trade process of its own. */
describe('one process prepares and signs orders at a time (trade.order_desk)', () => {
  let db: TestDatabase;
  let url: string;
  const open: Sql[] = [];
  beforeAll(async () => {
    const raw = process.env.TEST_DATABASE_URL?.trim();
    if (!raw) throw new Error('TEST_DATABASE_URL is unset. This test does not start Docker.');
    const admin = new URL(raw);
    if (!admin.pathname.replace(/^\//, '').endsWith('_test')) admin.pathname = '/intafaced_test';
    db = await createTestDatabase({ service: 'trade', url: admin.toString(), migrations });
    const [here] = await db.sql<{ name: string }[]>`SELECT current_database() AS name`;
    admin.pathname = `/${here!.name}`;
    url = admin.toString();
  }, 120_000);
  beforeEach(async () => {
    await db.sql`UPDATE trade.order_desk SET seen_at = NULL`;
  });
  afterAll(async () => {
    await Promise.all(open.map((sql) => sql.end({ timeout: 1 })));
    await db?.drop();
  });

  const service = () => {
    const sql = postgres(url, { max: 4, onnotice: () => undefined, connection: { search_path: 'trade,public' } });
    open.push(sql);
    return { sql, store: new SqlPreparedActionStore(sql), onLost: vi.fn() };
  };
  const wentSilent = () => db.sql`UPDATE trade.order_desk SET seen_at = clock_timestamp() - interval '6 seconds'`;
  /** Whoever is at the desk said again and again that they are alive, for this long by the database's own clock. */
  const beatsFor = async (ms: number) => {
    const [from] = await db.sql<{ at: string }[]>`SELECT clock_timestamp()::text AS at`;
    await vi.waitFor(
      async () => {
        const [row] = await db.sql<{ ms: number }[]>`
          SELECT extract(epoch FROM seen_at - ${from!.at}::timestamptz)::float8 * 1000 AS ms FROM trade.order_desk`;
        expect(row!.ms).toBeGreaterThan(ms);
      },
      { timeout: 10_000, interval: 20 },
    );
  };
  /** At least so many sessions of this database stand still behind somebody else's lock. */
  const behindALock = (sessions: number) =>
    vi.waitFor(
      async () => {
        const waiting = await db.sql`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        expect(waiting.length).toBeGreaterThanOrEqual(sessions);
      },
      { timeout: 10_000, interval: 20 },
    );
  /** It doesn't notice by itself: the longest a real one can go on without knowing. */
  const NEVER = { beatMs: 3_600_000, retryMs: 20 };

  it('one that lost the desk can neither store nor sign an order, and the one that took it can', async () => {
    const [old, now] = [service(), service()];
    await takeOrderDesk(old.sql, { ...NEVER, onLost: old.onLost });
    await old.store.insertOnce(USER, 'order:desk:1', order('1'), AT);
    await old.store.insertOnce(USER, 'order:desk:2', order('2'), AT);
    expect((await old.store.signOnce(USER, 'order:desk:1', SIGNATURE, AT)).signature).toEqual(SIGNATURE);

    await wentSilent();
    await takeOrderDesk(now.sql, { ...NEVER, onLost: now.onLost });
    await expect(old.store.insertOnce(USER, 'order:desk:3', order('3'), AT)).rejects.toThrow(OrderDeskLost);
    expect(old.onLost).toHaveBeenCalledTimes(1);
    await expect(old.store.signOnce(USER, 'order:desk:2', SIGNATURE, AT)).rejects.toThrow(OrderDeskLost);
    const claim = { userId: USER, businessKey: 'order:desk:2', holds: [{ market: 'sim|d1||BTC', slot: 'any' as const, alone: true }] };
    await expect(old.store.signOnce(USER, 'order:desk:2', SIGNATURE, AT, claim)).rejects.toThrow(OrderDeskLost);

    expect(await now.store.find(USER, 'order:desk:3')).toBeNull();
    expect((await now.store.find(USER, 'order:desk:2'))?.signature).toBeNull();
    expect(await now.store.marketHolders(['sim|d1||BTC'])).toEqual([]);
    expect((await now.store.signOnce(USER, 'order:desk:2', SIGNATURE, AT)).signature).toEqual(SIGNATURE);
    expect(now.onLost).not.toHaveBeenCalled();
    const [first, second] = await db.sql<{ turn: string }[]>`
      SELECT signed_turn::text AS turn FROM trade.user_venue_actions WHERE business_key IN ('order:desk:1', 'order:desk:2') ORDER BY business_key`;
    expect(Number(second!.turn)).toBe(Number(first!.turn) + 1);
  });

  it('a second one waits as long as the first is alive, and starts at once when it leaves', async () => {
    const [first, second] = [service(), service()];
    const leave = await takeOrderDesk(first.sql, { beatMs: 50, onLost: first.onLost });
    const onWaiting = vi.fn();
    let started = false;
    const taking = takeOrderDesk(second.sql, { ...NEVER, onLost: second.onLost, onWaiting }).then(() => (started = true));
    await beatsFor(400);
    expect(started).toBe(false);
    expect(onWaiting).toHaveBeenCalledTimes(1);
    await leave();
    await taking;
    expect(first.onLost).not.toHaveBeenCalled();
    await second.store.insertOnce(USER, 'order:desk:4', order('4'), AT);
    await expect(first.store.insertOnce(USER, 'order:desk:5', order('5'), AT)).rejects.toThrow(OrderDeskLost);
  });

  it('of many that start at the same moment exactly one gets the desk', async () => {
    const crowd = Array.from({ length: 6 }, service);
    let taken = 0;
    for (const one of crowd)
      void takeOrderDesk(one.sql, { beatMs: 50, retryMs: 20, onLost: one.onLost }).then(
        () => (taken += 1),
        () => undefined,
      );
    await vi.waitFor(() => expect(taken).toBe(1), 5_000);
    await beatsFor(500);
    expect(taken).toBe(1);
    for (const one of crowd) expect(one.onLost).not.toHaveBeenCalled();
    await Promise.all(crowd.map((one) => one.sql.end({ timeout: 0 })));
  });

  it('nobody takes the desk while an order is being signed, and one that lost it notices by itself', async () => {
    const old = service();
    await takeOrderDesk(old.sql, { beatMs: 50, onLost: old.onLost });
    await old.store.insertOnce(USER, 'order:desk:6', order('6'), AT);
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    let nowHeld = () => {};
    const isHeld = new Promise<void>((resolve) => (nowHeld = resolve));
    // Somebody else has this person's order row, so the signing stands still in the middle of its transaction.
    const blocker = db.sql.begin(async (tx) => {
      await tx`SELECT 1 FROM trade.user_venue_actions WHERE user_id = ${USER} AND business_key = 'order:desk:6' FOR UPDATE`;
      nowHeld();
      await held;
    });
    await isHeld;
    const signing = old.store.signOnce(USER, 'order:desk:6', SIGNATURE, AT);
    await behindALock(1);
    let taken = false;
    const taking = db.sql`UPDATE trade.order_desk SET turn = turn + 1, seen_at = clock_timestamp()`.then(() => (taken = true));
    await behindALock(2);
    expect(taken).toBe(false);
    go();
    await blocker;
    expect((await signing).signature).toEqual(SIGNATURE);
    await taking;
    await vi.waitFor(() => expect(old.onLost).toHaveBeenCalledTimes(1), 2_000);
    await expect(old.store.insertOnce(USER, 'order:desk:7', order('7'), AT)).rejects.toThrow(OrderDeskLost);
  });
});
