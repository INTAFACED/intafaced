import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { StepUpCheckError, type StepUpCheck } from '@intafaced/contracts';
import { add, div, formatAmount, MemoryLedger, mul, parseAmount, sub as subAmount } from '@intafaced/ledger-client';
import type { PreparedVenueAction, UserVenue, UserVenueAccount } from '@intafaced/venue-contracts';
import {
  moveTestLadder,
  pullTestLadder,
  seedTestVenue,
  startTestVenueServer,
  type TestVenueSimulator,
  type TestVenueTypedData,
} from '@intafaced/venue-sim';
import { CopyService } from '../controls/test-admission.js';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { AgentAccounts, parseAgentAccountValues, type AgentAccountView } from '../venue/agent-account.js';
import { InMemoryAgentAccountStore } from '../venue/agent-account-store.js';
import { InMemoryAgentConnectionStore } from '../venue/agent-connection-store.js';
import { AgentOrders } from '../venue/agent-orders.js';
import { HttpUserVenue } from '../venue/http-user-venue.js';
import { InMemoryPreparedActionStore } from '../venue/prepared-action-store.js';
import { UserVenueDoor } from '../venue/user-venue-door.js';
import { listedTestStore } from '../venue/venue-listing-store.js';
import { StoreVenueRoutingGate } from '../venue/venue-listing.js';
import { followResultFigure, QUOTE_ASSET_UNSET, TRADE_MARK_UNAVAILABLE, type FollowResult } from './follow-result.js';
import { MemoryCopyFollowStore } from './follow-store.js';
import { InMemoryVenueFollowStore, VenueCopy, type VenueMirrorRow } from './venue-copy.js';

// Venue copy-follows read the follower's copied venue fills and marks for copy.result and loss limits,
// pause when maxLoss is reached, and fail closed with a named reason when venue reads fail.

const a = parseAmount;
const LEADER = '11111111-1111-4111-8111-11111111bb01';
const FOLLOWER = '11111111-1111-4111-8111-11111111bb02';

const principal = (userId: string) =>
  ({
    sub: userId,
    userId,
    sid: '33333333-3333-4333-8333-3333333333b4',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 600_000),
  }) as Principal;

const leaderKey = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue copy result leader')));
const followerKey = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue copy result follower')));

async function sign(key: PrivateKeyAccount, prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: key.address.toLowerCase() };
}

const VALUES = parseAgentAccountValues({
  TRADE_AGENT_ACCOUNT_CEILING: '2000',
  TRADE_AGENT_ACCOUNT_ASSET: 'USDC',
  TRADE_AGENT_KEY_SEED: 'intafaced unit TEST venue copy result seed',
  TRADE_AGENT_MAX_ORDER_NOTIONAL: '2000',
  TRADE_AGENT_WORST_PRICE_BPS: '200',
  TRADE_AGENT_MARKETS: 'BTC-USDC',
});

describe('venue copy-follow result and loss limit (#12637)', { timeout: 120_000 }, () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  const main = (owner: string): UserVenueAccount => ({ venueId: sim.venue.id, owner: owner.toLowerCase(), subAccount: null });

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
  });

  afterAll(
    async () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  let door: UserVenueDoor;
  let actions: InMemoryPreparedActionStore;
  let accounts: AgentAccounts;
  let accountStore: InMemoryAgentAccountStore;
  let orders: AgentOrders;
  let copyStore: MemoryCopyFollowStore;
  let venueCopy: VenueCopy;
  let copy: CopyService;
  let sub: UserVenueAccount;
  let accountId: string;
  let failVenueRead: boolean;
  let run = 0;

  const stepUp: StepUpCheck = {
    async require(req) {
      if (!req.approvalId) throw new StepUpCheckError('confirm first', 'identity.step_up_required');
      return { stepUpEventId: 'step-up-test', consumedAt: null, replayed: false };
    },
  };

  async function approveBuilder(who: Principal, key: PrivateKeyAccount, subAccount: string | null) {
    const owner = key.address.toLowerCase();
    const answer = await door.prepare(who, {
      owner,
      subAccount,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_builder_fee', builder: '0x00000000000000000000000000000000000000b1', maxFeeBps: a('1') },
      actionKey: `approve:venue-copy-result:${run}:${subAccount ?? 'main'}`,
    });
    await door.submit(who, answer.actionKey, await sign(key, answer.prepared));
  }

  async function leaderBuys(amount: string, price: string, n: number) {
    await leaderTrades('buy', amount, price, n);
  }

  async function leaderTrades(side: 'buy' | 'sell', amount: string, price: string, n: number) {
    const answer = await door.prepare(principal(LEADER), {
      owner: leaderKey.address.toLowerCase(),
      signer: { role: 'owner', address: leaderKey.address.toLowerCase() },
      intent: {
        kind: 'place_order',
        symbol: 'BTC-USDC',
        side,
        type: 'limit',
        amount: a(amount),
        price: a(price),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${LEADER}:venue-copy-result-${run}-${n}`,
        builderFee: null,
      },
    });
    await door.submit(principal(LEADER), answer.actionKey, await sign(leaderKey, answer.prepared));
  }

  beforeEach(async () => {
    run += 1;
    failVenueRead = false;
    await moveTestLadder(sim, 'BTC-USDC', a('60000'));
    actions = new InMemoryPreparedActionStore();
    door = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 20_000 }),
      appEnv: 'test',
      store: actions,
      stepUp,
      builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
      slippageCapBps: null,
      closeSlippageBps: 1000,
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
      now: () => new Date(),
    });
    accountStore = new InMemoryAgentAccountStore();
    accounts = new AgentAccounts({
      door,
      store: accountStore,
      stepUp,
      values: VALUES,
      freeze: new MemoryFreezeRead(),
      now: () => new Date(),
    });
    orders = new AgentOrders({
      door,
      accounts: accountStore,
      connections: new InMemoryAgentConnectionStore(),
      keys: { read: async () => ({ state: 'none' }) },
      stepUp,
      values: VALUES,
      freeze: new MemoryFreezeRead(),
      now: () => new Date(),
    });
    copyStore = new MemoryCopyFollowStore();
    const mirrorsByFollow = new Map<string, VenueMirrorRow[]>();
    const placedMirrors = async (followId: string): Promise<VenueMirrorRow[]> => mirrorsByFollow.get(followId) ?? [];
    const venue = async (): Promise<UserVenue> => {
      const inner = await door.venue();
      return new Proxy(inner, {
        get(target, prop, receiver) {
          if (failVenueRead && (prop === 'fills' || prop === 'markets')) {
            return async () => {
              throw new Error('venue_down');
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    };
    venueCopy = new VenueCopy({
      venue,
      orders,
      accounts: accountStore,
      actions,
      bindings: new InMemoryVenueFollowStore(),
      copyStore,
      placedMirrors,
      slippageCapBps: 50,
      admitCopy: async () => undefined,
    });
    copy = new CopyService(new MemoryLedger(), {
      venueFollows: venueCopy,
      copiedPositions: (input) => venueCopy.positions(input).then((p) => p ?? []),
      copyClose: venueCopy.closePort(),
      feeShareLaw: { published: true, leaderShareBps: 1000, earningsCapPerFollower: '100', decayRoundTrips: 10, decayShareBps: 500 },
      jurisdictionLaw: { published: true, allowedRegions: ['SG'] },
      minTier: 'basic',
      store: copyStore,
      placeMirrorEnabled: true,
      placeFollowerOrder: async (p, input) => {
        const res = await venueCopy.placeMirror(p, input);
        if (input.followId) {
          const list = mirrorsByFollow.get(input.followId) ?? [];
          const leaderFillId = input.clientOrderId;
          list.push({
            leaderFillId,
            orderKey: res.orderId,
            symbol: input.symbol ?? input.marketId ?? '',
            side: input.side,
            qty: input.qty,
            placedAt: new Date(),
          });
          mirrorsByFollow.set(input.followId, list);
        }
        return res;
      },
      inspectMarket: (symbol) => venueCopy.inspectMarket(symbol),
      listLeaderFillsSince: (leaderId, after, limit) => venueCopy.leaderFillsSince(leaderId, after, limit),
      lookupLeaderFill: (fillId, leaderId) => (leaderId ? venueCopy.leaderFill(fillId, leaderId) : Promise.resolve(null)),
    });

    sim.deposit(main(leaderKey.address), 'USDC', a('5000'), `deposit:test:venue-copy-result:leader:${run}`);
    sim.deposit(main(followerKey.address), 'USDC', a('2000'), `deposit:test:venue-copy-result:follower:${run}`);

    let v: AgentAccountView = await accounts.create(principal(FOLLOWER), {
      accountId: `bbbbbbbb-0000-4000-8000-${String(run).padStart(12, '0')}`,
      owner: followerKey.address.toLowerCase(),
      asset: 'USDC',
      cap: '1500',
      fund: '1200',
      stepUpApprovalId: 'approval-1',
    });
    for (let i = 0; v.next && i < 5; i += 1) {
      v = await accounts.submit(principal(FOLLOWER), v.accountId, v.next.actionKey, await sign(followerKey, v.next.prepared));
    }
    expect(v.status).toBe('open');
    accountId = v.accountId;
    sub = { ...main(followerKey.address), subAccount: v.subAccount };
    await approveBuilder(principal(LEADER), leaderKey, null);
    await approveBuilder(principal(FOLLOWER), followerKey, v.subAccount);
  });

  async function startFollow(maxLoss = '50', maxConcurrent?: number) {
    const started = await copy.startVenueFollow(principal(FOLLOWER), {
      ...(maxConcurrent !== undefined ? { maxConcurrent } : {}),
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDC'],
      maxNotionalPerOrder: '1000',
      maxAggregateExposure: '2000',
      maxLoss,
      expiresAt: '2099-12-01T00:00:00.000Z',
      clientRequestId: `venue-copy-result-req-${run}`,
      agentAccountId: accountId,
    });
    await copy.grantSessionKey(principal(FOLLOWER), { followId: started.followId });
    return started.followId;
  }

  const subFills = async () => (await sim.fills(sub, new Date(0))).value;

  it('shows unrealised venue loss in copy.result and pauses the follow when maxLoss is exceeded instead of mirroring the next fill', async () => {
    const followId = await startFollow('50');

    // Leader buys 0.01 BTC around 60,000 USDC (~600 USDC notional).
    await leaderBuys('0.01', '60500', 1);
    expect(await copy.runMirrorSweep()).toEqual({ placed: 1, refused: 0, failed: 0 });
    const fillsAfterFirst = await subFills();
    expect(fillsAfterFirst.length).toBeGreaterThan(0);

    // Move BTC-USDC down to 40,000 USDC: the copied 0.01 BTC loses ~200 USDC (> maxLoss 50 USDC).
    await moveTestLadder(sim, 'BTC-USDC', a('40000'));
    const book = (await sim.book('BTC-USDC', 1)).value;
    const mid = (book.bids[0]!.price + book.asks[0]!.price) / 2n;

    const res = await copy.result(principal(FOLLOWER), followId);
    expect(res.mirroredOrders).toBe(1);
    expect(res.fills).toBe(fillsAfterFirst.length);
    const usdc = res.assets.find((asset) => asset.quoteAsset === 'USDC');
    expect(usdc).toBeDefined();
    expect(usdc!.realisedPnl).toBe('0');
    expect(usdc!.unrealisedPnl).not.toBeNull();
    expect(parseAmount(usdc!.unrealisedPnl!)).toBeLessThan(a('-150'));

    // Exact weighted-average cost check against the follower's actual venue fills and venue book mid.
    let qty = 0n;
    let cost = 0n;
    for (const f of fillsAfterFirst) {
      const feeInBase = f.feeAsset === 'BTC' ? add(f.venueFee, f.builderFee) : 0n;
      cost = add(cost, mul(f.amount, f.price, 'half-up'));
      qty = add(qty, subAmount(f.amount, feeInBase));
    }
    const expectedUnrealised = mul(subAmount(mid, div(cost, qty, 'half-up')), qty, 'half-up');
    expect(usdc!.unrealisedPnl).toBe(formatAmount(expectedUnrealised));

    // Next leader fill must NOT be mirrored, and the follow must pause.
    await leaderBuys('0.002', '40500', 2);
    expect(await copy.runMirrorSweep()).toEqual({ placed: 0, refused: 1, failed: 0 });
    expect(await subFills()).toHaveLength(fillsAfterFirst.length);
    const [listed] = await copy.listMyFollows(principal(FOLLOWER), 10);
    expect(listed?.relationshipState).toBe('PAUSED');

    // Even if the market rallies back later, the paused follow does not resume copying on its own.
    await moveTestLadder(sim, 'BTC-USDC', a('60000'));
    await leaderBuys('0.002', '60500', 3);
    expect(await copy.runMirrorSweep()).toEqual({ placed: 0, refused: 0, failed: 0 });
    expect(await subFills()).toHaveLength(fillsAfterFirst.length);
  });

  it('tracks realised venue loss across a follower close and still pauses on the next leader fill after a rebound', async () => {
    const followId = await startFollow('50');

    await leaderBuys('0.01', '60500', 1);
    expect(await copy.runMirrorSweep()).toEqual({ placed: 1, refused: 0, failed: 0 });

    // Price drops to 40,000 and follower closes the copied position at a ~200 USDC loss.
    await moveTestLadder(sim, 'BTC-USDC', a('40000'));
    const { positions } = await copy.copiedPositions(principal(FOLLOWER), { followId });
    expect(positions).toHaveLength(1);
    await copy.closePosition(principal(FOLLOWER), { followId, positionId: positions[0]!.positionId });
    const fillsAfterClose = await subFills();

    // Price rebounds to 65,000: the closed 0.0099 BTC locks in ~-200 USDC realised loss (only sub-lot base dust
    // from the buy's base-asset fee remains open), so the follow still triggers maxLoss and pauses.
    await moveTestLadder(sim, 'BTC-USDC', a('65000'));
    const res = await copy.result(principal(FOLLOWER), followId);
    const usdc = res.assets.find((asset) => asset.quoteAsset === 'USDC');
    expect(usdc).toBeDefined();
    expect(usdc!.realisedPnl).not.toBeNull();
    expect(parseAmount(usdc!.realisedPnl!)).toBeLessThan(a('-150'));
    expect(usdc!.unrealisedPnl).not.toBeNull();
    expect(parseAmount(usdc!.unrealisedPnl!)).toBeLessThan(a('1'));
    const fig = followResultFigure(res);
    expect(fig.missing).toBeNull();
    expect(parseAmount(fig.figure!)).toBeLessThan(a('-150'));

    await leaderBuys('0.002', '65500', 2);
    expect(await copy.runMirrorSweep()).toEqual({ placed: 0, refused: 1, failed: 0 });
    expect(await subFills()).toHaveLength(fillsAfterClose.length);
    const [listed] = await copy.listMyFollows(principal(FOLLOWER), 10);
    expect(listed?.relationshipState).toBe('PAUSED');
  });

  it('fails closed with a named reason (never 0) when venue reads or marks fail for non-empty venue activity', async () => {
    const followId = await startFollow('50');
    await leaderBuys('0.01', '60500', 1);
    expect(await copy.runMirrorSweep()).toEqual({ placed: 1, refused: 0, failed: 0 });
    const fillsAfterFirst = await subFills();

    // 1. Missing bid on the venue book -> unrealisedPnl is null with trade.mark_unavailable; next fill is refused.
    await pullTestLadder(sim, 'BTC-USDC', 'bid');
    const noMark = await copy.result(principal(FOLLOWER), followId);
    const usdc = noMark.assets.find((asset) => asset.quoteAsset === 'USDC');
    expect(usdc?.unrealisedPnl).toBeNull();
    expect(usdc?.unrealisedPnlReason).toBe(TRADE_MARK_UNAVAILABLE);
    expect(followResultFigure(noMark)).toEqual({ figure: null, missing: TRADE_MARK_UNAVAILABLE });

    await leaderBuys('0.002', '60500', 2);
    expect(await copy.runMirrorSweep()).toEqual({ placed: 0, refused: 1, failed: 0 });
    expect(await subFills()).toHaveLength(fillsAfterFirst.length);

    // 2. Venue fills/markets read fails -> named reason, never 0, and next fill is refused.
    await moveTestLadder(sim, 'BTC-USDC', a('60000'));
    await leaderBuys('0.002', '60500', 3);
    failVenueRead = true;
    const failedRead = await copy.result(principal(FOLLOWER), followId);
    expect(failedRead.realisedPnl).toBeNull();
    expect(failedRead.realisedPnlReason).toBe('trade.venue_result_unavailable');
    expect(failedRead.unrealisedPnl).toBeNull();
    expect(failedRead.unrealisedPnlReason).toBe('trade.venue_result_unavailable');
    expect(followResultFigure(failedRead)).toEqual({ figure: null, missing: 'trade.venue_result_unavailable' });

    // 3. Direct followResultFigure invariant: non-empty activity with no assets never returns 0.
    const noAssets: FollowResult = {
      followId,
      mirroredOrders: 1,
      fills: 0,
      rejects: 0,
      tradingFee: null,
      tradingFeeReason: 'per_quote_asset',
      leaderShare: null,
      leaderShareReason: 'per_quote_asset',
      realisedPnl: null,
      realisedPnlReason: QUOTE_ASSET_UNSET,
      unrealisedPnl: null,
      unrealisedPnlReason: QUOTE_ASSET_UNSET,
      assets: [],
    };
    expect(followResultFigure(noAssets)).toEqual({ figure: null, missing: QUOTE_ASSET_UNSET });
  });
  it('counts only the copies the venue still holds open against the open-copies limit: a filled copy frees its place (#12975)', async () => {
    const followId = await startFollow('50', 1);

    await leaderBuys('0.01', '60500', 1);
    expect(await copy.runMirrorSweep()).toEqual({ placed: 1, refused: 0, failed: 0 });
    const [first] = (await venueCopy.copiedOrders(followId, FOLLOWER)) ?? [];
    expect(first?.status).toBe('filled');
    const fillsAfterFirst = await subFills();

    // The one copy has filled on the venue, so nothing is open: the leader's next trade is copied.
    await leaderBuys('0.002', '60500', 2);
    expect(await copy.runMirrorSweep()).toEqual({ placed: 1, refused: 0, failed: 0 });
    expect((await subFills()).length).toBeGreaterThan(fillsAfterFirst.length);
  });

  it("still holds a new buy while a copy rests on the venue, and copies the leader's sell with the limit full (#12975)", async () => {
    const followId = await startFollow('50', 1);

    await leaderBuys('0.01', '60500', 1);
    expect(await copy.runMirrorSweep()).toEqual({ placed: 1, refused: 0, failed: 0 });

    // The leader buys again, then the market moves up before the sweep: the copy rests on the venue, unfilled.
    await leaderBuys('0.002', '60500', 2);
    await moveTestLadder(sim, 'BTC-USDC', a('70000'));
    expect(await copy.runMirrorSweep()).toEqual({ placed: 1, refused: 0, failed: 0 });
    const resting = ((await venueCopy.copiedOrders(followId, FOLLOWER)) ?? [])[0];
    expect(resting?.side).toBe('buy');
    expect(resting?.status).toBe('open');

    // One copy open, limit 1: a new buy is held.
    await leaderBuys('0.001', '70500', 3);
    expect(await copy.runMirrorSweep()).toEqual({ placed: 0, refused: 1, failed: 0 });

    // The leader sells: a copied sell only closes what is copied, so the full limit never holds it.
    const before = (await subFills()).length;
    await leaderTrades('sell', '0.005', '69000', 4);
    expect(await copy.runMirrorSweep()).toEqual({ placed: 1, refused: 0, failed: 0 });
    const [sold] = (await venueCopy.copiedOrders(followId, FOLLOWER)) ?? [];
    expect(sold?.side).toBe('sell');
    expect((await subFills()).length).toBeGreaterThan(before);
  });
});
