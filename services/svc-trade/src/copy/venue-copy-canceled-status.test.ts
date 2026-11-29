import { describe, expect, it } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import type {
  UserVenue,
  UserVenueAccount,
  UserVenueDescriptor,
  UserVenueFill,
  UserVenueMarket,
  UserVenueOrder,
} from '@intafaced/venue-contracts';
import { InMemoryAgentAccountStore, NO_LIMITS } from '../venue/agent-account-store.js';
import { InMemoryPreparedActionStore } from '../venue/prepared-action-store.js';
import { MemoryCopyFollowStore } from './follow-store.js';
import { copyCloseKey } from './copy-close.js';
import { InMemoryVenueFollowStore, VenueCopy, venueMirrorKey } from './venue-copy.js';

describe('VenueCopy: a canceled venue close is settled (#10045)', () => {
  it('treats an unfilled IOC close with status "canceled" as settled and keeps the copied position open', async () => {
    const FOLLOWER = '11111111-1111-4111-8111-11111111aa02';
    const FOLLOW = '22222222-2222-4222-8222-22222222aa03';
    const ACCOUNT_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
    const OWNER = '0x1111111111111111111111111111111111111111';
    const SUB = '0x2222222222222222222222222222222222222222';
    const AGENT = '0x3333333333333333333333333333333333333333';
    const VENUE_ID = 'sim-venue';
    const LEADER_FILL_ID = 'venue:sim-venue:0x4444444444444444444444444444444444444444:fill-1';
    const now = new Date('2026-11-20T00:00:00Z');

    const accountStore = new InMemoryAgentAccountStore();
    await accountStore.insertOnce(
      {
        userId: FOLLOWER,
        accountId: ACCOUNT_ID,
        venueId: VENUE_ID,
        owner: OWNER,
        subAccount: SUB,
        name: 'copy-1',
        asset: 'USDC',
        cap: a('500'),
        limits: NO_LIMITS,
        agentAddress: AGENT,
        fundAmount: a('300'),
        status: 'open',
        createdAt: now,
        openedAt: now,
        closedAt: null,
      },
      {
        userId: FOLLOWER,
        accountId: ACCOUNT_ID,
        moveId: ACCOUNT_ID,
        direction: 'into_sub_account',
        amount: a('300'),
        state: 'done',
        createdAt: now,
      },
    );

    const buyKey = venueMirrorKey(FOLLOW, 'mirror-buy-1');
    const closeKey = copyCloseKey(FOLLOW, LEADER_FILL_ID, null);
    const buyCloid = '0x' + 'aa'.repeat(16);
    const closeCloid = '0x' + 'bb'.repeat(16);

    const actions = new InMemoryPreparedActionStore();
    const account: UserVenueAccount = { venueId: VENUE_ID, owner: OWNER, subAccount: SUB };
    for (const [businessKey, cloid, side, amount, price] of [
      [buyKey, buyCloid, 'buy', a('0.002'), a('60500')],
      [closeKey, closeCloid, 'sell', a('0.002'), a('59500')],
    ] as const) {
      await actions.insertOnce(
        FOLLOWER,
        businessKey,
        {
          venueId: VENUE_ID,
          account,
          signer: { role: 'agent', address: AGENT },
          intent: {
            kind: 'place_order',
            symbol: 'BTC-USDC',
            side,
            type: 'limit',
            amount,
            price,
            timeInForce: 'IOC',
            reduceOnly: false,
            clientOrderKey: businessKey,
            builderFee: null,
          },
          typedData: {},
          digest: '0x' + '11'.repeat(32),
          nonce: '1',
          venueClientOrderId: cloid,
          builderFee: null,
          preparedAt: now,
        },
        now,
      );
      await actions.signOnce(FOLLOWER, businessKey, { digest: '0x' + '11'.repeat(32), signature: '0x12', signedBy: AGENT }, now);
    }

    const buyOrder = partial<UserVenueOrder>({
      venueOrderId: 'sim-1',
      venueClientOrderId: buyCloid,
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      price: a('60500'),
      amount: a('0.002'),
      filled: a('0.002'),
      remaining: 0n,
      status: 'filled',
      reduceOnly: false,
      locked: 0n,
      lockedAsset: 'USDC',
    });
    const canceledCloseOrder = partial<UserVenueOrder>({
      venueOrderId: 'sim-2',
      venueClientOrderId: closeCloid,
      symbol: 'BTC-USDC',
      side: 'sell',
      type: 'limit',
      price: a('59500'),
      amount: a('0.002'),
      filled: 0n,
      remaining: a('0.002'),
      status: 'canceled',
      reduceOnly: false,
      locked: 0n,
      lockedAsset: 'BTC',
    });

    const market = partial<UserVenueMarket>({
      symbol: 'BTC-USDC',
      kind: 'spot',
      baseAsset: 'BTC',
      quoteAsset: 'USDC',
      tickSize: a('0.1'),
      lotSize: a('0.0001'),
      makerFeeBps: { known: true, value: a('1') },
      takerFeeBps: { known: true, value: a('2') },
      mark: { known: true, value: a('60000') },
    });
    const buyFill: UserVenueFill = {
      fillId: 'f-1',
      venueClientOrderId: buyCloid,
      symbol: 'BTC-USDC',
      side: 'buy',
      price: a('60000'),
      amount: a('0.002'),
      role: 'taker',
      venueFee: 0n,
      builderFee: 0n,
      feeAsset: 'USDC',
      realisedPnl: null,
      filledAt: now,
    };

    const venue = partial<UserVenue>({
      venue: partial<UserVenueDescriptor>({ id: VENUE_ID, displayName: 'TEST Sim', proofLevel: 'simulator' }),
      markets: async () => ({ venueId: VENUE_ID, value: [market], asOf: now }),
      fills: async () => ({ venueId: VENUE_ID, value: [buyFill], asOf: now }),
      orderByClientId: async (_acct: UserVenueAccount, cloid: string) => ({
        venueId: VENUE_ID,
        value: cloid === buyCloid ? buyOrder : cloid === closeCloid ? canceledCloseOrder : null,
        asOf: now,
      }),
    });

    const desk = new VenueCopy({
      venue: async () => venue,
      orders: {} as never,
      accounts: accountStore,
      actions,
      bindings: new InMemoryVenueFollowStore(),
      copyStore: new MemoryCopyFollowStore(),
      placedMirrors: async () => [
        { leaderFillId: LEADER_FILL_ID, orderKey: buyKey, symbol: 'BTC-USDC', side: 'buy', qty: a('0.002'), placedAt: now },
      ],
      slippageCapBps: 50,
      admitCopy: async () => undefined,
    });
    await desk.bind(FOLLOWER, FOLLOW, ACCOUNT_ID, 'USDC', new Date(now.getTime() - 1000));

    const latest = await desk.closePort().latest(FOLLOW, closeKey);
    expect(latest?.settled).toBe(true);

    const [position] = (await desk.positions({ followId: FOLLOW, followerId: FOLLOWER }))!;
    expect(position).toMatchObject({ status: 'open', open: a('0.002'), closing: 0n });
  });
});
