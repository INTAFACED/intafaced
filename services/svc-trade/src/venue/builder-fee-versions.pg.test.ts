import http from 'node:http';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { Principal } from '@intafaced/auth';
import { div, formatAmount, mul, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { isTestVenue, type PlaceUserOrderIntent, type PreparedVenueAction, type UserVenueAccount } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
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
const USER = '11111111-1111-4111-8111-1111111111b7';
const writer = () => principalFor(OP, ['admin:read', 'admin:write']);
const reason = 'TEST builder-fee version';
const BUILDER = '0x7e57000000000000000000000000000000000b1d';
const customer = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333b7',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;

function wallet(name: string) {
  const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet builder-fee versions ${name}`)));
  const address = key.address.toLowerCase();
  return {
    address,
    signer: { role: 'owner' as const, address },
    async sign(prepared: PreparedVenueAction) {
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return { digest: prepared.digest, signature, signedBy: address };
    },
  };
}

const PERPETUALS = Object.fromEntries(TEST_VENUE_MARKETS.filter((m) => m.kind === 'perpetual').map((m) => [m.symbol, 'perpetuals']));
const PUBLISHED_CAPS = TEST_VENUE_MARKETS.map((m) => ({
  symbol: m.symbol,
  kind: m.kind,
  capBps: m.builderFeeCapBps?.known ? formatAmount(m.builderFeeCapBps.value) : null,
}));

const schedule = (spotBps: string, perpBps = '1') => ({
  makerBps: '8',
  takerBps: '10',
  builderFees: {
    'test-venue-sim': {
      defaultGroup: 'spot',
      marketGroups: PERPETUALS,
      groups: { spot: spotBps, perpetuals: perpBps },
    },
  },
});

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
      builder: { address: BUILDER, feeBps: a('0.5') },
      builderFeesAt: async (at) => (await builderFeesAt(db.sql, at)).book,
      slippageCapBps: null,
      closeSlippageBps: 1000,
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
  let last: { approvalId: string; payloadHash: string; expectedVersion: string } | null = null;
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
    expect(caps.markets).toEqual(
      expect.arrayContaining([
        { symbol: 'BTC-USDC', kind: 'spot', capBps: '100' },
        { symbol: 'BTC-PERP', kind: 'perpetual', capBps: '10' },
      ]),
    );
    doorOn = false;
    await expect(admin.builderFeeCaps(writer())).rejects.toMatchObject({ code: 'trade.user_venue_off' });
  });

  it("refuses a version above the venue's cap, or with the door off, before the approval is used; at the cap it is written", async () => {
    await expect(write(schedule('2', '10.5'), '2026-11-09T10:05:00.000Z', '0')).rejects.toMatchObject({
      code: 'trade.builder_fee_above_venue_cap',
    });
    await expect(write(schedule('100.0001'), '2026-11-09T10:05:00.000Z', '0')).rejects.toMatchObject({
      code: 'trade.builder_fee_above_venue_cap',
    });
    const refused = last!;
    expect(
      await book.consume({
        approvalId: refused.approvalId,
        actionType: 'trade.fee_schedule_set',
        targetId: 'spot-fee-schedule',
        expectedVersion: refused.expectedVersion,
        payloadHash: refused.payloadHash,
        operationId: `op-${refused.approvalId}`,
      }),
    ).toMatchObject({ ok: true });
    doorOn = false;
    await expect(write(schedule('2'), '2026-11-09T10:05:00.000Z', '0')).rejects.toMatchObject({ code: 'trade.builder_fee_venue_unknown' });
    await expect(write(schedule(''), '2026-11-09T10:05:00.000Z', '0')).rejects.toMatchObject({ code: 'trade.builder_fee_blank' });
    expect(await db.sql`SELECT version FROM trade.fee_schedule_versions`).toHaveLength(0);
    doorOn = true;
    expect(await write(schedule('100', '10'), '2026-11-09T10:05:00.000Z', '0')).toMatchObject({ version: '1' });
    doorOn = false;
    expect(await write({ ...schedule('100', '10'), takerBps: '12' }, '2026-11-09T10:06:00.000Z', '1')).toMatchObject({ version: '2' });
    await expect(write(schedule('99', '10'), '2026-11-09T10:07:00.000Z', '2')).rejects.toMatchObject({
      code: 'trade.builder_fee_venue_unknown',
    });
  });

  it('an order carries the version in force when it is prepared; one still open keeps it after a new version takes effect', async () => {
    const trader = wallet('trader');
    const maker = wallet('maker');
    const account: UserVenueAccount = { venueId: 'test-venue-sim', owner: trader.address, subAccount: null };
    sim.deposit(account, 'BTC', a('1'), `chain:bf-versions:${Date.now()}`);
    sim.deposit({ ...account, owner: maker.address }, 'USDC', a('100000'), `chain:bf-versions-maker:${Date.now()}`);

    expect(await write(schedule('2'), '2026-11-09T10:01:00.000Z', '0')).toMatchObject({ version: '1' });
    expect(await write(schedule('3'), '2026-11-09T10:10:00.000Z', '1')).toMatchObject({ version: '2' });

    const early = await door.preview(customer, trader.address, sell(1));
    expect(early.value.builderFee).toEqual({ known: true, value: { asset: 'USDC', amount: fee('60005', '0.01', '0.5') } });

    const approve = await door.prepare(customer, {
      owner: trader.address,
      signer: trader.signer,
      intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('5') },
      actionKey: `approve-builder:${trader.address}:1`,
    });
    expect((await door.submit(customer, approve.actionKey, await trader.sign(approve.prepared))).outcome).toMatchObject({ accepted: true });

    now = new Date('2026-11-09T10:05:00.000Z');
    const placed = await door.prepare(customer, { owner: trader.address, signer: trader.signer, intent: sell(1) });
    expect(placed.prepared.builderFee).toEqual({ builder: BUILDER, feeBps: a('2') });
    const sent = await door.submit(customer, placed.actionKey, await trader.sign(placed.prepared));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
    const venueOrderId = sent.outcome.definite && sent.outcome.accepted ? sent.outcome.venueRef : null;
    expect(venueOrderId).toMatch(/^sim-/);

    now = new Date('2026-11-09T10:11:00.000Z');
    const next = await door.prepare(customer, { owner: trader.address, signer: trader.signer, intent: sell(2) });
    expect(next.prepared.builderFee).toEqual({ builder: BUILDER, feeBps: a('3') });
    await expect(door.prepare(customer, { owner: trader.address, signer: trader.signer, intent: sell(1) })).rejects.toMatchObject({
      code: 'trade.venue_builder_fee_changed',
    });

    const buy = await sim.prepare({ ...account, owner: maker.address }, maker.signer, {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      amount: a('0.01'),
      price: a('60005'),
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: 'order:bf-versions-maker:1',
      builderFee: null,
    });
    expect(await sim.submit(buy, await maker.sign(buy))).toMatchObject({ accepted: true });
    const fills = (await sim.fills(account, new Date(0))).value.filter((f) => f.venueClientOrderId === placed.prepared.venueClientOrderId);
    expect(fills).toHaveLength(1);
    expect(fills[0]).toMatchObject({ role: 'maker', builderFee: fee('60005', '0.01', '2'), feeAsset: 'USDC' });
  });
});

function sell(n: number): PlaceUserOrderIntent {
  return {
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'sell',
    type: 'limit',
    amount: parseAmount('0.01'),
    price: parseAmount('60005'),
    timeInForce: 'ALO',
    reduceOnly: false,
    clientOrderKey: `order:${USER}:bf-versions:${n}`,
    builderFee: null,
  };
}

function fee(price: string, amount: string, bps: string): Amount {
  return div(mul(mul(parseAmount(price), parseAmount(amount), 'ceil'), parseAmount(bps), 'ceil'), parseAmount('10000'), 'ceil');
}
