/**
 * The copy doors' answer schemas (lead-answers.ts, follow-answers.ts) send each answer byte for byte as its handler built
 * it. A zod object writes its keys in the schema's order, not the answer's, so a schema whose
 * order differs at any depth changes the JSON on the wire even when it names the same keys. Each answer here is built by
 * the real service, desk or presenter the router calls, and its JSON before and after the schema must be equal.
 */
import type { Principal } from '@intafaced/auth';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { readyTestAdmission } from '../controls/test-admission.js';
import { principalFor } from '../spot/testing.js';
import type { CopiedPosition } from './copied-positions.js';
import type { CopyClosePlaceInput, CopyClosePort, CopyCloseRecord } from './copy-close.js';
import { CopyService, type LeaderFill, type VenueFollowsPort } from './copy-service.js';
import { copyCheckVenueFollowAnswer } from './follow-answers.js';
import type { CopyFeeShareLaw, CopyJurisdictionLaw } from './index.js';
import { memoryLeaderDirectory } from './leader-directory.js';
import { parseCopyMetricDefinitionsJson } from './leader-profile.js';
import { MemoryCopyFollowStore } from './follow-store.js';

const FOLLOWER = '00000000-0000-4000-8000-0000000000e1';
const LEADER = '00000000-0000-4000-8000-0000000000e2';
const OPERATOR = '00000000-0000-4000-8000-0000000000e3';
const NOW = new Date('2026-10-24T08:00:00.000Z');
const follower = {
  sub: FOLLOWER,
  userId: FOLLOWER,
  sid: '00000000-0000-4000-8000-0000000000e4',
  scopes: ['trade:read', 'trade:write'],
  tier: 'full',
  mfa: true,
  expiresAt: new Date(NOW.getTime() + 60_000),
} as Principal;
const fee: CopyFeeShareLaw = {
  published: true,
  leaderShareBps: 1337,
  earningsCapPerFollower: '100',
  decayRoundTrips: 0,
  decayShareBps: 4321,
};
const jur: CopyJurisdictionLaw = { published: true, allowedRegions: ['SG'] };

/** The answer as the router sends it, and as the handler built it, must be the same bytes. */
function keepsOrder(schema: z.ZodType, answer: unknown) {
  expect(JSON.stringify(schema.parse(answer))).toBe(JSON.stringify(answer));
}

const BUY = '11111111-1111-4111-8111-1111111111e1';
const SELL = '22222222-2222-4222-8222-2222222222e2';
const leaderFills: LeaderFill[] = [BUY, SELL].map((fillId, i) => ({
  fillId,
  userId: LEADER,
  marketId: 'BTC/USDT',
  side: i === 0 ? 'buy' : 'sell',
  qty: parseAmount('0.001'),
  notional: parseAmount('45'),
  price: parseAmount('45000'),
}));

/** Copied positions as the read port answers them: one spot-booked, one reported by a TEST venue. */
const positions: CopiedPosition[] = [
  {
    orderId: 'buy-order-1',
    leaderFillId: BUY,
    symbol: 'BTC/USDT',
    marketId: 'market-btc',
    baseAsset: 'BTC',
    lotSize: parseAmount('0.00001'),
    bought: parseAmount('0.0005'),
    open: parseAmount('0.0003'),
    closing: 0n,
    status: 'open',
    placedAt: NOW,
  },
  {
    orderId: 'buy-order-2',
    leaderFillId: 'leader-fill-2',
    symbol: 'ETH/USDT',
    marketId: 'market-eth',
    baseAsset: 'ETH',
    lotSize: parseAmount('0.0001'),
    bought: parseAmount('0.01'),
    open: parseAmount('0.01'),
    closing: 0n,
    status: 'open',
    placedAt: NOW,
    reportedBy: { venue: 'TEST venue', test: true, asOf: NOW },
  },
];

class FakeClosePort implements CopyClosePort {
  readonly records = new Map<string, CopyCloseRecord>();
  async latest(_followId: string, closeKey: string) {
    const record = this.records.get(closeKey);
    return record ? { record, attempts: 1, settled: false } : null;
  }
  async resume(_: Principal, record: CopyCloseRecord) {
    return { orderId: record.followerOrderId };
  }
  async place(_: Principal, input: CopyClosePlaceInput) {
    const record: CopyCloseRecord = {
      closeKey: input.closeKey,
      followId: input.followId,
      leaderFillId: input.leaderFillId,
      followerOrderId: `close-${this.records.size + 1}`,
      clientOrderId: input.closeKey,
      symbol: input.symbol,
      marketId: 'market-btc',
      qty: input.qty,
      price: parseAmount('44000'),
    };
    // The key the next ask reads back is the base key, without its attempt.
    this.records.set(input.closeKey.replace(/#\d+$/, ''), record);
    return { orderId: record.followerOrderId };
  }
}

async function copyDesk(venueFollows?: VenueFollowsPort) {
  const now = () => NOW;
  const store = new MemoryCopyFollowStore();
  const directory = memoryLeaderDirectory({ now, feeShareLaw: fee, countActive: (id) => store.countActiveFollowsByLeader(id) });
  const ledger = new MemoryLedger();
  await ledger.post(
    recipes.deposit({ userId: FOLLOWER, assetId: 'USDT', amount: parseAmount('1000'), rail: 'test', railRef: 'order-fund' }),
  );
  const time = (fillId: string) => new Date(NOW.getTime() + (leaderFills.findIndex((f) => f.fillId === fillId) + 1) * 1000);
  const copy = new CopyService(ledger, {
    accountAdmission: readyTestAdmission(),
    feeShareLaw: fee,
    jurisdictionLaw: jur,
    minTier: 'full',
    minInvestment: { published: true, amount: parseAmount('10') },
    store,
    directory,
    now,
    metricDefinitions: parseCopyMetricDefinitionsJson(
      JSON.stringify({ published: true, version: 'TEST-1', definitions: { publishedReturn: 'Return over the window.' } }),
    ),
    placeMirrorEnabled: true,
    inspectMarket: async () => ({ paper: false, lotSize: parseAmount('0.00001') }),
    placeFollowerOrder: async (_, input) => ({ orderId: `order-${input.clientOrderId.slice(-6)}` }),
    lookupLeaderFill: async (fillId) => leaderFills.find((f) => f.fillId === fillId) ?? null,
    listLeaderFillsSince: async (leaderId, after, limit) =>
      leaderFills
        .filter((f) => f.userId === leaderId)
        .map((f) => ({ fillId: f.fillId, marketId: f.marketId, at: time(f.fillId) }))
        .filter((f) => f.at.getTime() > after.at.getTime() || (f.at.getTime() === after.at.getTime() && f.fillId > (after.fillId ?? '')))
        .slice(0, limit),
    copiedPositions: async () => positions,
    copyClose: new FakeClosePort(),
    leadFeeShares: async () => [
      {
        fillId: 'fill-2',
        followId: 'follow-1',
        assetId: 'USDT',
        feeOnFill: parseAmount('0.2'),
        appliedShareBps: 1337,
        amount: parseAmount('0.02674'),
        at: NOW,
        venueFillId: 'venue-fill-2',
        ledgerKey: 'copy.share:fill-2',
      },
      {
        fillId: 'fill-1',
        followId: 'follow-1',
        assetId: 'BTC',
        feeOnFill: parseAmount('0.00001'),
        appliedShareBps: 1337,
        amount: parseAmount('0.000001337'),
        at: NOW,
        venueFillId: null,
        ledgerKey: 'copy.share:fill-1',
      },
    ],
    ...(venueFollows ? { venueFollows } : {}),
  });
  const listed = await copy.upsertListing(principalFor(OPERATOR, ['admin:write']), {
    clientRequestId: 'list:order-leader',
    leaderUserId: LEADER,
    displayName: 'Order Leader',
    recordKind: 'self_reported',
    state: 'listed',
    tenureStart: '2026-01-01T00:00:00.000Z',
    assets: ['BTC', 'ETH'],
    capacity: 50,
    strategyVersion: 'v1',
    publishedReturn: '12.5',
    windowStart: '2026-01-01T00:00:00.000Z',
    netOfCosts: true,
  });
  return { copy, store, directory, leaderRef: listed.leaderRef };
}

const followInput = (clientRequestId: string) => ({
  leaderId: LEADER,
  region: 'SG',
  permittedMarkets: ['BTC/USDT'],
  maxNotionalPerOrder: '100',
  maxAggregateExposure: '500',
  fixedOrderSize: '20',
  expiresAt: '2099-12-01T00:00:00.000Z',
  clientRequestId,
});

describe('copy follow answer schemas keep each answer byte for byte (weed project-state#3594)', () => {
  it('the venue follow check, unwritten and written', async () => {
    const port: VenueFollowsPort = {
      bind: async () => undefined,
      copiedOrders: async () => null,
      openCopies: async () => null,
      followResult: async () => null,
    };
    const { copy } = await copyDesk(port);
    const venue = { ...followInput('order-venue-0001'), permittedMarkets: ['BTC-USDC'] };
    const unwritten = await copy.checkVenueFollow(follower, venue);
    expect(unwritten.follow).toBeNull();
    keepsOrder(copyCheckVenueFollowAnswer, unwritten);
    await copy.startVenueFollow(follower, { ...venue, agentAccountId: '00000000-0000-4000-8000-0000000000a1' });
    const written = await copy.checkVenueFollow(follower, venue);
    expect(written.follow).not.toBeNull();
    keepsOrder(copyCheckVenueFollowAnswer, written);
  });
});
