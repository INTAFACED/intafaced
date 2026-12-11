import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LISTED_CANDIDATE_FACTOR, MARKET_OPS_SCOPE, VendorService } from './vendor-service.js';
import { createStakeSource, STAKE_READ_TIMEOUT_MS, type SlotEntitlementSource, type VendorEntitlement } from './stake-source.js';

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

describe('svc-market listing eligibility PG-hard (source)', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });
});

describe('svc-market listing eligibility', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];

  let stakes: MutableEntitlement;
  let service: VendorService;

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

  describe('the vendor who unstaked — DoD clause 5', () => {
    it('does not present a slot holder as listed once their stake no longer covers it', async () => {
      const vendorId = await listedVendor(VENDOR_USER, 3);
      await expect(service.publicProfile(vendorId)).resolves.toMatchObject({ id: vendorId });

      stakes.vendorSlots = 0;

      const rowsStillThere = await sql<Array<{ count: string }>>`
        SELECT COUNT(*)::text AS count FROM market.vendor_slots WHERE vendor_id = ${vendorId} AND released_at IS NULL
      `;
      expect(rowsStillThere[0]?.count).toBe('3');

      await expect(service.publicProfile(vendorId)).resolves.toBeNull();
      await expect(service.listedVendors({ limit: 20 })).resolves.toEqual([]);
      await expect(service.listingEligibility({ vendorId })).resolves.toMatchObject({
        listed: false,
        code: 'market.stake_required',
      });
    });

    it('keeps a vendor listed when their reduced tier still covers at least one slot', async () => {
      const vendorId = await listedVendor(VENDOR_USER, 3);
      stakes.vendorSlots = 1;
      await expect(service.publicProfile(vendorId)).resolves.toMatchObject({ id: vendorId });
    });

    it('lists them again the moment they re-stake, with no release or re-claim', async () => {
      const vendorId = await listedVendor(VENDOR_USER, 1);
      stakes.vendorSlots = 0;
      await expect(service.publicProfile(vendorId)).resolves.toBeNull();

      stakes.vendorSlots = 3;
      await expect(service.publicProfile(vendorId)).resolves.toMatchObject({ id: vendorId });
    });
  });

  describe('the states that are not listed', () => {
    it('does not present a suspended vendor whose slots were never released', async () => {
      const vendorId = await listedVendor(VENDOR_USER, 1);
      await sql`UPDATE market.vendors SET status = 'suspended'::market.vendor_status WHERE id = ${vendorId}`;

      const open = await sql<Array<{ count: string }>>`
        SELECT COUNT(*)::text AS count FROM market.vendor_slots WHERE vendor_id = ${vendorId} AND released_at IS NULL
      `;
      expect(open[0]?.count).toBe('1');

      await expect(service.publicProfile(vendorId)).resolves.toBeNull();
      await expect(service.listedVendors({ limit: 20 })).resolves.toEqual([]);
    });

    it('does not present an approved vendor who holds no slot', async () => {
      const vendor = await service.applyAsVendor({ userId: VENDOR_USER, displayName: 'Acme', description: 'I sell things' });
      await service.vet({
        vendorId: vendor.id,
        decision: 'approved',
        reason: 'ok',
        actorId: OPERATOR,
        actorScope: MARKET_OPS_SCOPE,
      });

      await expect(service.publicProfile(vendor.id)).resolves.toBeNull();
      await expect(service.listedVendors({ limit: 20 })).resolves.toEqual([]);
      await expect(service.listingEligibility({ vendorId: vendor.id })).resolves.toMatchObject({
        listed: false,
        code: 'market.slot_required',
      });
    });

    it('does not present an undecided application', async () => {
      const vendor = await service.applyAsVendor({ userId: VENDOR_USER, displayName: 'Acme', description: 'I sell things' });
      await expect(service.publicProfile(vendor.id)).resolves.toBeNull();
      await expect(service.listingEligibility({ vendorId: vendor.id })).resolves.toMatchObject({
        listed: false,
        code: 'market.vendor_not_approved',
      });
    });

    it('answers the same null for a rejected vendor and an id that never existed', async () => {
      const vendor = await service.applyAsVendor({ userId: VENDOR_USER, displayName: 'Acme', description: 'I sell things' });
      await service.vet({
        vendorId: vendor.id,
        decision: 'rejected',
        reason: 'suspected counterfeit stock',
        actorId: OPERATOR,
        actorScope: MARKET_OPS_SCOPE,
      });

      await expect(service.publicProfile(vendor.id)).resolves.toBeNull();
      await expect(service.publicProfile(UNKNOWN_VENDOR)).resolves.toBeNull();

      await expect(service.listingEligibility({ vendorId: vendor.id })).resolves.toMatchObject({
        code: 'market.vendor_not_approved',
      });
      await expect(service.listingEligibility({ vendorId: UNKNOWN_VENDOR })).resolves.toMatchObject({
        vendorId: null,
        code: 'market.vendor_not_found',
      });
    });
  });

  describe('what the public profile carries', () => {
    it('carries four fields and none of the operator internals', async () => {
      const vendorId = await listedVendor(VENDOR_USER, 1);
      await service.vet({
        vendorId,
        decision: 'suspended',
        reason: 'a reason no stranger may read',
        actorId: OPERATOR,
        actorScope: MARKET_OPS_SCOPE,
      });
      await service.vet({
        vendorId,
        decision: 'approved',
        reason: 'reinstated',
        actorId: OPERATOR,
        actorScope: MARKET_OPS_SCOPE,
      });
      await service.claimSlot({ userId: VENDOR_USER, ref: 'listing-again' });

      const profile = await service.publicProfile(vendorId);
      expect(profile).not.toBeNull();
      // EXACTLY these keys. An added field on a public response is a disclosure
      // decision, and this assertion is what makes somebody make it on purpose.
      expect(Object.keys(profile!).sort()).toEqual(['createdAt', 'description', 'displayName', 'id']);

      const serialised = JSON.stringify(profile);
      for (const secret of [VENDOR_USER, OPERATOR, 'a reason no stranger may read', 'reinstated', MARKET_OPS_SCOPE, 'Operator']) {
        expect(serialised).not.toContain(secret);
      }
    });
  });

  describe('the directory', () => {
    it('returns listed vendors in registration order and drops the rest', async () => {
      const first = await listedVendor(VENDOR_USER, 1);
      const second = await listedVendor(OTHER_USER, 1);

      await expect(service.listedVendors({ limit: 20 })).resolves.toMatchObject([{ id: first }, { id: second }]);

      await sql`UPDATE market.vendors SET status = 'suspended'::market.vendor_status WHERE id = ${first}`;
      await expect(service.listedVendors({ limit: 20 })).resolves.toMatchObject([{ id: second }]);
    });

    it('checks at most LISTED_CANDIDATE_FACTOR × limit candidates, a window at a time in parallel, during a stake outage', async () => {
      const extra = [5, 6, 7, 8].map((n) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`);
      const users = [VENDOR_USER, OTHER_USER, LATER_USER, ...extra];
      for (const u of users) await listedVendor(u, 1);
      const called: string[] = [];
      let active = 0;
      let peak = 0;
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
      expect(page.nextCursor).not.toBeNull();
      expect(peak).toBe(2);
    });

    it('keeps registration order even when the later parallel lookup finishes first', async () => {
      const first = await listedVendor(VENDOR_USER, 1);
      const second = await listedVendor(OTHER_USER, 1);
      await listedVendor(LATER_USER, 1);
      const finished: string[] = [];
      let laterDone!: () => void;
      const later = new Promise<void>((resolve) => (laterDone = resolve));
      const reading = new VendorService(sql, {
        async entitlementOf(userId: string): Promise<VendorEntitlement> {
          if (userId === VENDOR_USER) await Promise.race([later, new Promise((resolve) => setTimeout(resolve, 2_000))]);
          finished.push(userId);
          if (userId === OTHER_USER) laterDone();
          return { tierName: 'Operator', vendorSlots: 1 };
        },
      });
      await expect(reading.listedVendors({ limit: 2 })).resolves.toMatchObject([{ id: first }, { id: second }]);
      expect(finished).toEqual([OTHER_USER, VENDOR_USER]);
    });

    it('drops status and slot changes committed during the parallel stake reads', async () => {
      const suspended = await listedVendor(VENDOR_USER, 1);
      await listedVendor(OTHER_USER, 1);
      const eligible = await listedVendor(LATER_USER, 1);
      const reading = new VendorService(sql, {
        async entitlementOf(userId: string): Promise<VendorEntitlement> {
          if (userId === VENDOR_USER) await sql`UPDATE market.vendors SET status = 'suspended' WHERE id = ${suspended}`;
          if (userId === OTHER_USER) await service.releaseSlot({ userId, ref: 'listing-0' });
          return { tierName: 'Operator', vendorSlots: 1 };
        },
      });
      await expect(reading.listedVendors({ limit: 3 })).resolves.toMatchObject([{ id: eligible }]);
    });
  });

  describe('bounded, non-starving discovery', () => {
    const user = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;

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
      const older = [] as string[];
      for (let i = 1; i <= 5; i += 1) older.push(await listedVendor(user(i), 1));
      const newer = [await listedVendor(user(6), 1), await listedVendor(user(7), 1)];
      const stake = delayedStakes(new Set([1, 2, 3, 4, 5].map(user)));
      const reading = new VendorService(sql, stake.source);

      const first = await reading.listedVendorsPage({ limit: 2 });
      expect(first.vendors.map((v) => v.id)).toEqual([newer[0]]);
      expect([...stake.calls].sort()).toEqual([1, 2, 3, 4, 5, 6].map(user));
      expect(stake.calls.length).toBeLessThanOrEqual(2 * LISTED_CANDIDATE_FACTOR);
      expect(first.nextCursor).toBe(newer[0]);

      const second = await reading.listedVendorsPage({ limit: 2, cursor: first.nextCursor! });
      expect(second.vendors.map((v) => v.id)).toEqual([newer[1]]);
      expect(second.nextCursor).toBeNull();
      expect(stake.calls.slice(6)).toEqual([user(7)]);

      const again = await reading.listedVendorsPage({ limit: 2 });
      expect(again).toEqual(first);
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
      expect([...calls].sort()).toEqual([user(1), user(2)]);
    });

    it('closes the real outbound stake request when the caller cancels, and times out a hung svc-token', async () => {
      await listedVendor(user(1), 1);
      const closed: string[] = [];
      let arrived: () => void = () => {};
      const reached = new Promise<void>((resolve) => (arrived = resolve));
      const hung = createServer((req) => {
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

      await expect(closed.listedVendors({ limit: 20 })).resolves.toEqual([]);

      await expect(closed.publicProfile(first)).rejects.toMatchObject({ code: 'market.stake_unavailable' });
      await expect(closed.listingEligibility({ vendorId: first })).rejects.toMatchObject({ code: 'market.stake_unavailable' });
    });

    it('still answers for vendors whose refusal never needed svc-token', async () => {
      const vendorId = await listedVendor(VENDOR_USER, 1);
      await sql`UPDATE market.vendors SET status = 'suspended'::market.vendor_status WHERE id = ${vendorId}`;

      const url = await serve500();
      const closed = new VendorService(sql, createStakeSource(url, 'a-market-listing-test-secret-long-enough'));

      await expect(closed.publicProfile(vendorId)).resolves.toBeNull();
      await expect(closed.publicProfile(UNKNOWN_VENDOR)).resolves.toBeNull();
    });
  });

  describe('facts that move during the stake read', () => {
    function stakeThatMoves(during: () => Promise<void>): SlotEntitlementSource {
      return {
        async entitlementOf(): Promise<VendorEntitlement> {
          await during();
          return { tierName: 'Operator', vendorSlots: 1 };
        },
      };
    }

    it('returns market.vendor_not_approved when vet suspends during entitlementOf', async () => {
      const vendorId = await listedVendor(VENDOR_USER, 1);
      let suspended = false;
      const racing = new VendorService(
        sql,
        stakeThatMoves(async () => {
          await service.vet({
            vendorId,
            decision: 'suspended',
            reason: 'suspended while the stake read was in flight',
            actorId: OPERATOR,
            actorScope: MARKET_OPS_SCOPE,
          });
          suspended = true;
        }),
      );

      await expect(racing.listingEligibility({ vendorId })).resolves.toMatchObject({
        vendorId,
        listed: false,
        code: 'market.vendor_not_approved',
      });
      expect(suspended).toBe(true);
      await expect(racing.publicProfile(vendorId)).resolves.toBeNull();
    });

    it('returns market.slot_required when releaseSlot frees the last slot during entitlementOf', async () => {
      const vendorId = await listedVendor(VENDOR_USER, 1);
      let released = false;
      const racing = new VendorService(
        sql,
        stakeThatMoves(async () => {
          const result = await service.releaseSlot({ userId: VENDOR_USER, ref: 'listing-0' });
          expect(result.released).toBe(true);
          released = true;
        }),
      );

      await expect(racing.listingEligibility({ vendorId })).resolves.toMatchObject({
        vendorId,
        listed: false,
        code: 'market.slot_required',
      });
      expect(released).toBe(true);
      await expect(racing.publicProfile(vendorId)).resolves.toBeNull();
    });

    it('stays listed when the vendor is still approved and still holds a covered slot', async () => {
      const vendorId = await listedVendor(VENDOR_USER, 1);
      let sawStake = false;
      const racing = new VendorService(
        sql,
        stakeThatMoves(async () => {
          sawStake = true;
        }),
      );

      await expect(racing.listingEligibility({ vendorId })).resolves.toEqual({ vendorId, listed: true });
      expect(sawStake).toBe(true);
      await expect(racing.publicProfile(vendorId)).resolves.toMatchObject({ id: vendorId });
    });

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

  describe('the commerce seam', () => {
    it('answers by userId with a code commerce can act on', async () => {
      const vendorId = await listedVendor(VENDOR_USER, 1);
      await expect(service.listingEligibility({ userId: VENDOR_USER })).resolves.toEqual({ vendorId, listed: true });

      stakes.vendorSlots = 0;
      await expect(service.listingEligibility({ userId: VENDOR_USER })).resolves.toMatchObject({
        vendorId,
        listed: false,
        code: 'market.stake_required',
      });

      await expect(service.listingEligibility({ userId: OTHER_USER })).resolves.toMatchObject({
        vendorId: null,
        code: 'market.vendor_not_found',
      });
    });
  });
});
