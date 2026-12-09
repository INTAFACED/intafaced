import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LISTED_CANDIDATE_FACTOR, MARKET_OPS_SCOPE, VendorService } from './vendor-service.js';
import { createStakeSource, STAKE_READ_TIMEOUT_MS, type SlotEntitlementSource, type VendorEntitlement } from './stake-source.js';

/**
 * PUBLIC LIST ELIGIBILITY AGAINST A REAL POSTGRES (§8.7, `market.vendors`
 * Stage 3 — DoD clause 5: "suspended / under-staked vendors cannot present as
 * listed").
 *
 * ── WHY THIS NEEDS A REAL DATABASE ─────────────────────────────────────────
 *
 * The whole claim is that eligibility is DERIVED from rows that outlive the fact
 * that earned them: a slot row that nothing released, sitting next to a stake
 * tier that has since collapsed. An in-memory double would have to be told what
 * rows survive an unstake, and it would be told by the same person writing the
 * assertion. The rows have to be really there.
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run database via `createTestDatabase` so schema-qualified
 * `market.*` SQL stays on `market`). Local without that env starts Testcontainers
 * `postgres:16-alpine`. Docker/PG down is a failed suite, not a green skip.
 *
 * ── THE ONE THAT MATTERS ───────────────────────────────────────────────────
 *
 * "a slot holder who has since dropped below their tier is not listed". Nothing
 * in this service releases that slot — svc-market never learns anybody unstaked
 * — so if eligibility were a stored flag, or a `COUNT` of slot rows, that vendor
 * would still be presenting as listed. Every other test here is a fence around
 * that one.
 */

const here = dirname(fileURLToPath(import.meta.url));

const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const VENDOR_USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const LATER_USER = '44444444-4444-4444-8444-444444444444';
const OPERATOR = '33333333-3333-4333-8333-333333333333';
const UNKNOWN_VENDOR = '99999999-9999-4999-8999-999999999999';

const H8A_IMAGE = 'postgres:16-alpine';

/**
 * A stake source whose answer can change between reads — which is the point.
 *
 * `FixedEntitlement` would prove eligibility is computed from SOME capacity;
 * only a source that changes under a live service proves it is re-read rather
 * than captured when the service was constructed. Unstaking is exactly that:
 * the same vendor, the same slot rows, a different answer a second later.
 */
class MutableEntitlement implements SlotEntitlementSource {
  constructor(
    public vendorSlots: number,
    public tierName = 'Operator',
  ) {}

  async entitlementOf(): Promise<VendorEntitlement> {
    return { tierName: this.tierName, vendorSlots: this.vendorSlots };
  }
}

async function openH8aAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    return { url: envUrl, stop: async () => undefined };
  }

  try {
    const container = await testPostgres(H8A_IMAGE)
      .withDatabase('intafaced_h8a_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return {
      url: container.getConnectionUri(),
      stop: async () => {
        await container.stop();
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: market listing-eligibility is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('svc-market listing eligibility', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];

  /** A stake gate every test can move under the service's feet. */
  let stakes: MutableEntitlement;
  let service: VendorService;

  /** An approved vendor holding `slots` listing slots — the shape that is listed. */
  async function listedVendor(userId: string, slots = 1): Promise<string> {
    const vendor = await service.applyAsVendor({ userId, displayName: `Vendor ${userId.slice(0, 4)}`, description: 'I sell things' });
    await service.vet({
      vendorId: vendor.id,
      decision: 'approved',
      reason: 'documents check out',
      actorId: OPERATOR,
      actorScope: MARKET_OPS_SCOPE,
    });
    for (let i = 0; i < slots; i += 1) {
      await service.claimSlot({ userId, ref: `listing-${i}` });
    }
    return vendor.id;
  }

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'market', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await sql`TRUNCATE market.vendor_slots, market.vendor_status_events, market.vendors RESTART IDENTITY CASCADE`;
    stakes = new MutableEntitlement(3);
    service = new VendorService(sql, stakes);
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  describe('the directory', () => {
    it('checks at most LISTED_CANDIDATE_FACTOR × limit candidates, a window at a time in parallel, during a stake outage', async () => {
      // #4529 replaced "one window, no refill" with a bounded refill: a total outage now costs
      // exactly the page's candidate budget in stake reads, and never the candidate past it.
      const extra = [5, 6, 7, 8].map((n) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`);
      const users = [VENDOR_USER, OTHER_USER, LATER_USER, ...extra];
      for (const u of users) await listedVendor(u, 1);
      const called: string[] = [];
      let active = 0;
      let peak = 0;
      // Each lookup holds until the window's two lookups have both started (or 1 s has passed), so the peak measures whether
      // they run together, not whether a fixed 20 ms outlasted the gap between them (under load it did not: #7119). A
      // directory that looked them up one by one still peaks at 1.
      let bothStarted: () => void = () => {};
      const started = new Promise<void>((resolve) => (bothStarted = resolve));
      const reading = new VendorService(sql, {
        async entitlementOf(userId: string): Promise<VendorEntitlement> {
          called.push(userId);
          active += 1;
          peak = Math.max(peak, active);
          if (active === 2) bothStarted();
          await Promise.race([started, new Promise((resolve) => setTimeout(resolve, 1_000))]);
          active -= 1;
          throw new Error('stake outage');
        },
      });
      const page = await reading.listedVendorsPage({ limit: 2 });
      expect(page.vendors).toEqual([]);
      expect(called).toHaveLength(2 * LISTED_CANDIDATE_FACTOR);
      expect([...called].sort()).toEqual(users.slice(0, 2 * LISTED_CANDIDATE_FACTOR).sort());
      // The seventh candidate was never read, so the empty page does not claim to be the end.
      expect(page.nextCursor).not.toBeNull();
      expect(peak).toBe(2);
    });
  });

  /**
   * #4529: older ineligible vendors must not starve newer eligible ones, the
   * stake reads per page stay bounded, and an abandoned request ends its reads.
   */
  describe('bounded, non-starving discovery', () => {
    const user = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;

    /** A delayed stake source: `ineligible` users hold no tier; every read takes a few ms and is recorded. */
    function delayedStakes(ineligible: Set<string>) {
      const calls: string[] = [];
      let active = 0;
      let peak = 0;
      const source: SlotEntitlementSource = {
        async entitlementOf(userId: string): Promise<VendorEntitlement> {
          calls.push(userId);
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 5));
          active -= 1;
          return { tierName: ineligible.has(userId) ? 'Base' : 'Operator', vendorSlots: ineligible.has(userId) ? 0 : 1 };
        },
      };
      return { source, calls, peak: () => peak };
    }

    it('reaches newer eligible vendors behind older ineligible ones, with bounded reads and stable pages', async () => {
      // Five older vendors who have unstaked, then two newer eligible ones.
      const older = [] as string[];
      for (let i = 1; i <= 5; i += 1) older.push(await listedVendor(user(i), 1));
      const newer = [await listedVendor(user(6), 1), await listedVendor(user(7), 1)];
      const stake = delayedStakes(new Set([1, 2, 3, 4, 5].map(user)));
      const reading = new VendorService(sql, stake.source);

      // limit 2 may check at most 2 × LISTED_CANDIDATE_FACTOR = 6 candidates.
      const first = await reading.listedVendorsPage({ limit: 2 });
      expect(first.vendors.map((v) => v.id)).toEqual([newer[0]]);
      expect([...stake.calls].sort()).toEqual([1, 2, 3, 4, 5, 6].map(user));
      expect(stake.calls.length).toBeLessThanOrEqual(2 * LISTED_CANDIDATE_FACTOR);
      // Short page, but NOT complete: the cursor says there may be more.
      expect(first.nextCursor).toBe(newer[0]);

      const second = await reading.listedVendorsPage({ limit: 2, cursor: first.nextCursor! });
      expect(second.vendors.map((v) => v.id)).toEqual([newer[1]]);
      expect(second.nextCursor).toBeNull();
      expect(stake.calls.slice(6)).toEqual([user(7)]);

      // Stable: the same request gives the same page, in registration order.
      const again = await reading.listedVendorsPage({ limit: 2 });
      expect(again).toEqual(first);
      // The old array read keeps working and is the first page.
      await expect(reading.listedVendors({ limit: 2 })).resolves.toEqual(first.vendors);
      expect(older).toHaveLength(5);
    });

    it('fills a page from later candidates and still checks each window in parallel', async () => {
      for (let i = 1; i <= 2; i += 1) await listedVendor(user(i), 1);
      const eligible = [await listedVendor(user(3), 1), await listedVendor(user(4), 1)];
      const stake = delayedStakes(new Set([user(1), user(2)]));
      const reading = new VendorService(sql, stake.source);
      const page = await reading.listedVendorsPage({ limit: 2 });
      expect(page.vendors.map((v) => v.id)).toEqual(eligible);
      // The page is full, so it cannot know it is the end: it hands a cursor.
      expect(page.nextCursor).toBe(eligible[1]);
      await expect(reading.listedVendorsPage({ limit: 2, cursor: page.nextCursor! })).resolves.toEqual({ vendors: [], nextCursor: null });
      expect(stake.peak()).toBe(2);
    });

    it('honours a status change that lands during a refill round', async () => {
      await listedVendor(user(1), 1);
      const late = await listedVendor(user(2), 1);
      const kept = await listedVendor(user(3), 1);
      const reading = new VendorService(sql, {
        async entitlementOf(userId: string): Promise<VendorEntitlement> {
          if (userId === user(2)) await sql`UPDATE market.vendors SET status = 'suspended' WHERE id = ${late}`;
          return { tierName: userId === user(1) ? 'Base' : 'Operator', vendorSlots: userId === user(1) ? 0 : 1 };
        },
      });
      const page = await reading.listedVendorsPage({ limit: 1 });
      // limit 1: candidates 1 (unstaked), 2 (suspended mid-read), 3 (eligible) — exactly the budget.
      expect(page.vendors.map((v) => v.id)).toEqual([kept]);
    });

    it('refuses a cursor it never issued instead of claiming the directory ended', async () => {
      await listedVendor(user(1), 1);
      await expect(service.listedVendorsPage({ limit: 2, cursor: UNKNOWN_VENDOR })).rejects.toMatchObject({
        code: 'market.vendor_not_found',
      });
    });

    it('ends every pending stake read and starts no new round when the caller cancels', async () => {
      for (let i = 1; i <= 4; i += 1) await listedVendor(user(i), 1);
      const calls: string[] = [];
      const aborted: string[] = [];
      let bothStarted: () => void = () => {};
      const started = new Promise<void>((resolve) => (bothStarted = resolve));
      const reading = new VendorService(sql, {
        entitlementOf(userId: string, signal?: AbortSignal): Promise<VendorEntitlement> {
          calls.push(userId);
          if (calls.length === 2) bothStarted();
          // Never answers on its own: only the caller's signal ends it.
          return new Promise((_, reject) => {
            signal?.addEventListener('abort', () => {
              aborted.push(userId);
              reject(signal.reason);
            });
          });
        },
      });
      const controller = new AbortController();
      const read = reading.listedVendorsPage({ limit: 2, signal: controller.signal });
      await started;
      controller.abort(new Error('client went away'));
      await expect(read).rejects.toThrow('client went away');
      expect([...aborted].sort()).toEqual([user(1), user(2)]);
      // No refill round after the abort.
      expect([...calls].sort()).toEqual([user(1), user(2)]);
    });

    it('closes the real outbound stake request when the caller cancels, and times out a hung svc-token', async () => {
      await listedVendor(user(1), 1);
      const closed: string[] = [];
      let arrived: () => void = () => {};
      const reached = new Promise<void>((resolve) => (arrived = resolve));
      const hung = createServer((req) => {
        // Never respond; record when the client tears the socket down.
        req.socket.on('close', () => closed.push(req.url ?? ''));
        arrived();
      });
      await new Promise<void>((resolve) => hung.listen(0, '127.0.0.1', resolve));
      try {
        const address = hung.address();
        if (typeof address === 'string' || address === null) throw new Error('no port');
        const url = `http://127.0.0.1:${address.port}`;

        const controller = new AbortController();
        const reading = new VendorService(sql, createStakeSource(url, 'a-market-listing-test-secret-long-enough'));
        const read = reading.listedVendorsPage({ limit: 1, signal: controller.signal });
        await reached;
        controller.abort(new Error('client went away'));
        await expect(read).rejects.toThrow('client went away');
        await expect.poll(() => closed).toEqual([`/internal/stake/${user(1)}`]);

        // With nobody cancelling, the read's own lifetime ends it: fail closed, vendor dropped.
        const bounded = new VendorService(sql, createStakeSource(url, 'a-market-listing-test-secret-long-enough', undefined, 50));
        const started = Date.now();
        await expect(bounded.listedVendorsPage({ limit: 1 })).resolves.toEqual({ vendors: [], nextCursor: null });
        expect(Date.now() - started).toBeLessThan(STAKE_READ_TIMEOUT_MS);
        const [vendorId] = await sql<Array<{ id: string }>>`SELECT id FROM market.vendors`;
        await expect(bounded.publicProfile(vendorId!.id)).rejects.toMatchObject({ code: 'market.stake_unavailable' });
      } finally {
        hung.closeAllConnections();
        await new Promise<void>((resolve) => hung.close(() => resolve()));
      }
    });
  });

  /**
   * FAIL CLOSED, AGAINST A SERVER THAT REALLY 500s.
   *
   * Not a mocked rejection: a `node:http` server returns 500 so the directory
   * path is proved against a real non-2xx (PR #1100 merged the historic
   * always-500 bigint bug; outages still exist). Nobody appears — not everybody.
   */
  describe('when the stake source is down', () => {
    let server: Server | undefined;

    async function serve500(): Promise<string> {
      server = createServer((_req, res) => {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ statusCode: 500, message: 'Do not know how to serialize a BigInt' }));
      });
      await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (typeof address === 'string' || address === null) throw new Error('no port');
      return `http://127.0.0.1:${address.port}`;
    }

    afterAll(async () => {
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    });

    it('shows nobody rather than everybody', async () => {
      const first = await listedVendor(VENDOR_USER, 1);
      await listedVendor(OTHER_USER, 1);
      await expect(service.listedVendors({ limit: 20 })).resolves.toHaveLength(2);

      const url = await serve500();
      const closed = new VendorService(sql, createStakeSource(url, 'a-market-listing-test-secret-long-enough'));

      // The directory empties — per-vendor fail-closed, so one flaky lookup
      // costs one vendor and a total outage costs the page.
      await expect(closed.listedVendors({ limit: 20 })).resolves.toEqual([]);

      /**
       * The single read THROWS rather than returning null. Both refuse to show
       * the vendor, which is the fail-closed requirement — but a null here would
       * become a 404, and a 404 asserts this vendor does not exist. That is
       * false, and it is the kind of false a client caches.
       */
      await expect(closed.publicProfile(first)).rejects.toMatchObject({ code: 'market.stake_unavailable' });
      await expect(closed.listingEligibility({ vendorId: first })).rejects.toMatchObject({ code: 'market.stake_unavailable' });
    });
  });

  /**
   * Status and the open count are read BEFORE `entitlementOf`, then the stake
   * call yields. `vet` or `releaseSlot` can commit in that gap. The verdict has
   * to come from a read that happens after the call, not from the values that
   * authorised the call.
   */
  describe('facts that move during the stake read', () => {
    function stakeThatMoves(during: () => Promise<void>): SlotEntitlementSource {
      return {
        async entitlementOf(): Promise<VendorEntitlement> {
          await during();
          return { tierName: 'Operator', vendorSlots: 1 };
        },
      };
    }

    it('entitledListingRefs returns empty when vendor status leaves approved during entitlementOf even if slots remain open', async () => {
      const vendorId = await listedVendor(VENDOR_USER, 1);
      const racing = new VendorService(
        sql,
        stakeThatMoves(async () => {
          await sql`UPDATE market.vendors SET status = 'suspended'::market.vendor_status WHERE id = ${vendorId}`;
        }),
      );

      await expect(racing.entitledListingRefs(vendorId)).resolves.toEqual(new Set());
    });
  });
});
