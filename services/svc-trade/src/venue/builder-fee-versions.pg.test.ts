/**
 * Builder-fee versions (J-cex-spot-17 #1 #3), real Postgres via TEST_DATABASE_URL and the TEST venue simulator over
 * loopback HTTP: written by two operators through `admin.fees.set`, never above the venue's own cap, and an order
 * prepared through the user-venue door carries the version in force when it was prepared, which the venue keeps on the
 * order after a later version takes effect.
 */
import http from 'node:http';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { isTestVenue } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { MemoryApprovalBook, payloadHash } from '../admin/common.js';
import { TradeOpsAdmin, type VenueMarketsRead } from '../admin/service.js';
import { principalFor } from '../spot/testing.js';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { builderFeesAt } from './builder-fee-versions.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));

const rawUrl = process.env.TEST_DATABASE_URL?.trim();
if (!rawUrl) throw new Error('TEST_DATABASE_URL is unset; this suite does not start Docker');
const url = (() => {
  const parsed = new URL(rawUrl);
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (name.endsWith('_test')) return rawUrl;
  parsed.pathname = '/intafaced_test';
  return parsed.toString();
})();

const a = parseAmount;
const OP = '33333333-3333-4333-8333-333333333333';
const APPROVER = '44444444-4444-4444-8444-444444444444';
const writer = () => principalFor(OP, ['admin:read', 'admin:write']);
const reason = 'TEST builder-fee version';
const BUILDER = '0x7e57000000000000000000000000000000000b1d';

const PUBLISHED_CAPS = TEST_VENUE_MARKETS.map((m) => ({
  symbol: m.symbol,
  kind: m.kind,
  capBps: m.builderFeeCapBps?.known ? formatAmount(m.builderFeeCapBps.value) : null,
}));

describe('builder-fee versions (PG-hard, TEST venue over loopback)', () => {
  let db: TestDatabase;
  let server: http.Server;
  let sim: TestVenueSimulator;
  let venueUrl: string;
  let book: MemoryApprovalBook;
  let now: Date;
  let admin: TradeOpsAdmin;
  let doorOn: boolean;
  let door: UserVenueDoor;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url, migrations });
    ({ server, sim, url: venueUrl } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
  }, 120_000);
  afterAll(async () => {
    server?.closeAllConnections();
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    await db?.drop();
  }, 60_000);
  beforeEach(async () => {
    await db.sql`TRUNCATE trade.fee_schedule_versions, trade.operator_audit RESTART IDENTITY CASCADE`;
    book = new MemoryApprovalBook();
    now = new Date('2026-11-09T10:00:00.000Z');
    doorOn = true;
    door = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: venueUrl, timeoutMs: 2000 }),
      appEnv: 'test',
      store: new InMemoryPreparedActionStore(),
      stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
      // The boot owner value (LOCAL TEST): used only when no version in force names builder fees for the venue.
      builder: { address: BUILDER, feeBps: a('0.5') },
      builderFeesAt: async (at) => (await builderFeesAt(db.sql, at)).book,
      // The owner's market price protection is blank: these tests place limit orders only.
      slippageCapBps: null,
      closeSlippageBps: 1000,
      // The stack's TEST listings (J-cex-spot-16): our listing gate shows the two markets these orders use.
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
      now: () => now,
    });
    const venueMarkets = async (): Promise<VenueMarketsRead | null> => {
      if (!doorOn) return null;
      const v = await door.venue();
      const m = await v.markets(null);
      return { venueId: v.venue.id, displayName: v.venue.displayName, test: isTestVenue(v.venue), markets: m.value, asOf: m.asOf };
    };
    admin = new TradeOpsAdmin({
      sql: db.sql,
      approvals: book,
      ledger: null,
      reconcileOrder: async () => {
        throw new Error('unused');
      },
      cancelOrder: async () => undefined,
      venueMarkets,
      now: () => now,
    });
  });

  let approvals = 0;
  /** The approval the last `write` filed, so a test can show it is still unspent after a refusal. */
  let last: { approvalId: string; payloadHash: string; expectedVersion: string } | null = null;
  /** Two operators: one proposes `body`, a second approves it; the first writes it. */
  async function write(body: Record<string, unknown>, effectiveAt: string, expectedVersion: string) {
    const approvalId = `bf-${++approvals}`;
    const hash = payloadHash({ actionType: 'trade.fee_schedule_set', schedule: body, effectiveAt, expectedVersion, reason });
    last = { approvalId, payloadHash: hash, expectedVersion };
    book.put({
      approvalId,
      actionType: 'trade.fee_schedule_set',
      targetService: 'svc-trade',
      targetId: 'spot-fee-schedule',
      expectedVersion,
      payloadHash: hash,
      requesterId: OP,
      approverId: APPROVER,
      operationId: `op-${approvalId}`,
    });
    return admin.feeScheduleSet(writer(), {
      schedule: body,
      effectiveAt,
      expectedVersion,
      reason,
      approvalId,
      operationId: `op-${approvalId}`,
    });
  }

  it("reads the venue's own cap per market, as the venue publishes it", async () => {
    const caps = await admin.builderFeeCaps(writer());
    expect(caps).toMatchObject({ venueId: 'test-venue-sim', test: true });
    expect(caps.markets).toEqual(PUBLISHED_CAPS);
    // The two markets these orders use, as the venue publishes them: a cash spot capped at 100 bps, a perpetual at 10.
    expect(caps.markets).toEqual(
      expect.arrayContaining([
        { symbol: 'BTC-USDC', kind: 'spot', capBps: '100' },
        { symbol: 'BTC-PERP', kind: 'perpetual', capBps: '10' },
      ]),
    );
    doorOn = false;
    await expect(admin.builderFeeCaps(writer())).rejects.toMatchObject({ code: 'trade.user_venue_off' });
  });
});
