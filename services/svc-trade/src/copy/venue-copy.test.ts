import http from 'node:http';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { StepUpCheckError, type StepUpCheck } from '@intafaced/contracts';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { PreparedVenueAction, UserVenueAccount } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { AgentAccounts, parseAgentAccountValues, type AgentAccountView } from '../venue/agent-account.js';
import { InMemoryAgentAccountStore } from '../venue/agent-account-store.js';
import { InMemoryAgentConnectionStore } from '../venue/agent-connection-store.js';
import { AgentOrders } from '../venue/agent-orders.js';
import { TradingControlError } from '../controls/trading-controls.js';
import { HttpUserVenue } from '../venue/http-user-venue.js';
import { InMemoryPreparedActionStore } from '../venue/prepared-action-store.js';
import { UserVenueDoor } from '../venue/user-venue-door.js';
import { listedTestStore } from '../venue/venue-listing-store.js';
import { StoreVenueRoutingGate } from '../venue/venue-listing.js';
import { copyMirrorClientOrderId } from './auto-mirror-place.js';
import { copyFollowPositionsAnswer } from './follow-answers.js';
import { MemoryCopyFollowStore } from './follow-store.js';
import type { CopyFollow } from './follows.js';
import { InMemoryVenueFollowStore, VenueCopy, venueMirrorKey, type VenueMirrorRow } from './venue-copy.js';

// J-copy-bots-otc-03 #3 #4 at the service: copy trading on the venue, against the TEST venue simulator over loopback
// HTTP. Every figure is TEST. The leader and the follower are fixed TEST wallet keys; the follower's copies and closes
// are placed by the agent permission of their own agent account.

const a = parseAmount;
const LEADER = '11111111-1111-4111-8111-11111111aa01';
const FOLLOWER = '11111111-1111-4111-8111-11111111aa02';
const FOLLOW = '22222222-2222-4222-8222-22222222aa03';
const principal = (userId: string) =>
  ({
    sub: userId,
    userId,
    sid: '33333333-3333-4333-8333-3333333333a4',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 600_000),
  }) as Principal;

const leaderKey = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue copy leader')));
const followerKey = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue copy follower')));
async function sign(key: PrivateKeyAccount, prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: key.address.toLowerCase() };
}

const VALUES = parseAgentAccountValues({
  TRADE_AGENT_ACCOUNT_CEILING: '500',
  TRADE_AGENT_ACCOUNT_ASSET: 'USDC',
  TRADE_AGENT_KEY_SEED: 'intafaced unit TEST venue copy seed',
  TRADE_AGENT_MAX_ORDER_NOTIONAL: '1000',
  TRADE_AGENT_WORST_PRICE_BPS: '200',
  TRADE_AGENT_MARKETS: 'BTC-USDC',
});

describe('copy trading on the venue (TEST venue)', { timeout: 120_000 }, () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  const main = (owner: string): UserVenueAccount => ({ venueId: sim.venue.id, owner: owner.toLowerCase(), subAccount: null });

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    const { seedTestVenue } = await import('@intafaced/venue-sim');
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
  let mirrors: VenueMirrorRow[];
  let desk: VenueCopy;
  let sub: UserVenueAccount;
  let accountId: string;
  let run = 0;
  /** The follower's account admission as trade-service gives it: refused while the account is frozen. */
  let frozen: boolean;
  let admissions: Array<{ businessId: string; parent: string }>;
  const admitCopy = async (_p: Principal, businessId: string, _payload: Record<string, string>, parent: string) => {
    if (frozen) throw new TradingControlError('auth.account_frozen');
    admissions.push({ businessId, parent });
  };

  const stepUp: StepUpCheck = {
    async require(req) {
      if (!req.approvalId) throw new StepUpCheckError('confirm first', 'identity.step_up_required');
      return { stepUpEventId: 'step-up-test', consumedAt: null, replayed: false };
    },
  };

  beforeEach(async () => {
    run += 1;
    frozen = false;
    admissions = [];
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
    mirrors = [];
    desk = new VenueCopy({
      venue: () => door.venue(),
      orders,
      accounts: accountStore,
      actions,
      bindings: new InMemoryVenueFollowStore(),
      copyStore,
      placedMirrors: async () => mirrors,
      slippageCapBps: 50,
      admitCopy,
    });
    sim.deposit(main(leaderKey.address), 'USDC', a('5000'), `deposit:test:venue-copy:leader:${run}`);
    sim.deposit(main(followerKey.address), 'USDC', a('1000'), `deposit:test:venue-copy:follower:${run}`);
    // The follower's own agent account: a sub-account under their wallet with the agent permission, funded 300.
    let v: AgentAccountView = await accounts.create(principal(FOLLOWER), {
      accountId: `aaaaaaaa-0000-4000-8000-${String(run).padStart(12, '0')}`,
      owner: followerKey.address.toLowerCase(),
      asset: 'USDC',
      cap: '400',
      fund: '300',
      stepUpApprovalId: 'approval-1',
    });
    for (let i = 0; v.next && i < 5; i += 1)
      v = await accounts.submit(principal(FOLLOWER), v.accountId, v.next.actionKey, await sign(followerKey, v.next.prepared));
    expect(v.status).toBe('open');
    accountId = v.accountId;
    sub = { ...main(followerKey.address), subAccount: v.subAccount };
    // Our builder fee rides on every door order: each wallet approves it once, the follower on their agent sub-account.
    await approveBuilder(principal(LEADER), leaderKey, null);
    await approveBuilder(principal(FOLLOWER), followerKey, v.subAccount);
    const follow: CopyFollow = {
      followId: FOLLOW,
      followerId: FOLLOWER,
      leaderId: LEADER,
      envelope: {} as CopyFollow['envelope'],
      region: 'TEST',
      createdAt: new Date(),
      feeShareKilled: false,
      relationshipState: 'ACTIVE',
    };
    await copyStore.saveFollow(follow);
    await desk.bind(FOLLOWER, FOLLOW, accountId, 'USDC', new Date(Date.now() - 1000));
  });

  async function approveBuilder(who: Principal, key: PrivateKeyAccount, subAccount: string | null) {
    const owner = key.address.toLowerCase();
    const answer = await door.prepare(who, {
      owner,
      subAccount,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_builder_fee', builder: '0x00000000000000000000000000000000000000b1', maxFeeBps: a('1') },
      actionKey: `approve:venue-copy:${run}:${subAccount ?? 'main'}`,
    });
    await door.submit(who, answer.actionKey, await sign(key, answer.prepared));
  }

  /** The leader buys on their own venue account, signed by their own wallet, through our door. */
  async function leaderBuys(amount: string, n: number) {
    const answer = await door.prepare(principal(LEADER), {
      owner: leaderKey.address.toLowerCase(),
      signer: { role: 'owner', address: leaderKey.address.toLowerCase() },
      intent: {
        kind: 'place_order',
        symbol: 'BTC-USDC',
        side: 'buy',
        type: 'limit',
        amount: a(amount),
        price: a('60500'),
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${LEADER}:venue-copy-${run}-${n}`,
        builderFee: null,
      },
    });
    await door.submit(principal(LEADER), answer.actionKey, await sign(leaderKey, answer.prepared));
  }

  /** The copy desk's copy of every new leader fill, as the driver plans and places it: same side and amount, the leader's price. */
  async function copyNewFills(since: Date) {
    const fills = await desk.leaderFillsSince(LEADER, { at: since, fillId: null }, 20);
    for (const f of fills) {
      const fill = (await desk.leaderFill(f.fillId, LEADER))!;
      const clientOrderId = copyMirrorClientOrderId(FOLLOW, f.fillId);
      const placed = await desk.placeMirror(principal(FOLLOWER), {
        followId: FOLLOW,
        symbol: fill.marketId,
        marketId: fill.marketId,
        side: fill.side,
        qty: fill.qty,
        price: a('60500'),
        clientOrderId,
      });
      mirrors.push({
        leaderFillId: f.fillId,
        orderKey: placed.orderId,
        symbol: fill.marketId,
        side: fill.side,
        qty: fill.qty,
        placedAt: new Date(),
      });
    }
    return fills;
  }

  const subFills = async () => (await sim.fills(sub, new Date(0))).value;

  it("admits each copy against the follower's account before the agent key signs, and a frozen follower's copy is refused with nothing sent (#8184)", async () => {
    const since = new Date(Date.now() - 1);
    await leaderBuys('0.002', 1);
    const copied = await copyNewFills(since);
    expect(admissions).toEqual(
      copied.map((f) => ({
        businessId: `order:${venueMirrorKey(FOLLOW, copyMirrorClientOrderId(FOLLOW, f.fillId))}`,
        parent: `copy.follow:${FOLLOW}`,
      })),
    );
    expect(admissions.length).toBeGreaterThan(0);

    // Frozen after the follow was written: the next leader fill gets no copy, and nothing is stored or sent under its key.
    frozen = true;
    await leaderBuys('0.001', 2);
    const seen = new Set(copied.map((f) => f.fillId));
    const next = (await desk.leaderFillsSince(LEADER, { at: since, fillId: null }, 20)).find((f) => !seen.has(f.fillId));
    const fill = (await desk.leaderFill(next!.fillId, LEADER))!;
    const clientOrderId = copyMirrorClientOrderId(FOLLOW, next!.fillId);
    const before = (await subFills()).length;
    await expect(
      desk.placeMirror(principal(FOLLOWER), {
        followId: FOLLOW,
        symbol: fill.marketId,
        side: fill.side,
        qty: fill.qty,
        price: a('60500'),
        clientOrderId,
      }),
    ).rejects.toMatchObject({ code: 'auth.account_frozen' });
    expect(await actions.find(FOLLOWER, venueMirrorKey(FOLLOW, clientOrderId))).toBeNull();
    expect((await subFills()).length).toBe(before);
  });

  it("lists each copy with who placed it and its fills, the venue's fee and our builder fee as the venue reports them (J-copy-bots-otc-01 #8)", async () => {
    const since = new Date(Date.now() - 1);
    await leaderBuys('0.002', 1);
    await copyNewFills(since);
    const copies = (await desk.copiedOrders(FOLLOW, FOLLOWER))!;
    const [copy] = copies;
    // copy.followPositions sends these through its answer schema byte for byte, key order included.
    expect(JSON.stringify(copyFollowPositionsAnswer.parse({ positions: copies }))).toBe(JSON.stringify({ positions: copies }));
    const record = (await accountStore.find(FOLLOWER, accountId))!;
    const cloid = (await actions.find(FOLLOWER, copy!.orderId))!.prepared.venueClientOrderId!;
    const onVenue = (await subFills()).filter((f) => f.venueClientOrderId === cloid);
    expect(onVenue.length).toBeGreaterThan(0);
    // Placed by the agent permission on the sub-account, never by the person's own wallet.
    expect(copy!.venue!.placedBy).toBe(record.agentAddress.toLowerCase());
    expect(copy!.venue!.placedBy).not.toBe(followerKey.address.toLowerCase());
    expect(copy!.venue).toMatchObject({ test: true, venueName: sim.venue.displayName });
    // Exactly the venue's own fills of that copy, with their fees as the venue charged them.
    expect(copy!.venue!.fills).toEqual(
      onVenue.map((f) => ({
        fillId: f.fillId,
        amount: formatAmount(f.amount),
        price: formatAmount(f.price),
        venueFee: formatAmount(f.venueFee),
        builderFee: formatAmount(f.builderFee),
        feeAsset: f.feeAsset,
        filledAt: f.filledAt.toISOString(),
      })),
    );
  });
});
