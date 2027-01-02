import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import {
  withdrawalAssetOf,
  type PreparedVenueAction,
  type UserVenueFastWithdrawal,
  type VenueSignature,
  type WithdrawIntent,
} from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { MemoryWalletConnectionGate } from './wallet-connection.testkit.js';

const USER = '11111111-1111-4111-8111-111111116523';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-333333336523',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet fast withdrawal door')));
const OWNER = key.address.toLowerCase();
const FAST: UserVenueFastWithdrawal = {
  chainId: 421_614,
  network: 'TEST Arbitrum',
  token: '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d',
  tokenDecimals: 6,
  networkFee: a('0.2'),
  openingFee: a('0'),
  sendFee: a('0.01'),
  arrivalSeconds: 10,
};

const intent = (n: number, over: Partial<WithdrawIntent> = {}): WithdrawIntent => ({
  kind: 'withdraw',
  asset: withdrawalAssetOf({}, 'USDC'),
  amount: a('5'),
  destination: OWNER,
  withdrawalKey: `venue-withdraw:${OWNER}:${n}`,
  route: { chainId: FAST.chainId, networkFee: a('0.2'), openingFee: a('0') },
  ...over,
});

describe('a fast withdrawal goes only as the person confirmed it', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let store: InMemoryPreparedActionStore;
  let door: UserVenueDoor;
  let answers: 'reach' | 'lost' | 'refused';
  /** What the exchange's own book shows. `late`: nothing yet of what went minutes ago. */
  let book: 'now' | 'late';
  let sends: number;

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
    sim.deposit({ venueId: sim.venue.id, owner: OWNER, subAccount: null }, 'USDC', a('100'), 'deposit:test:16523');
  });
  afterAll(() => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve()))));
  beforeEach(() => {
    sim.switches.fastWithdrawals = [FAST];
    store = new InMemoryPreparedActionStore();
    answers = 'reach';
    book = 'now';
    sends = 0;
    const gate = new MemoryWalletConnectionGate();
    gate.connect(USER, OWNER);
    door = new UserVenueDoor({
      connect: async () => {
        const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        return new Proxy(venue, {
          get(target, prop, receiver) {
            if (prop === 'withdrawal' && book === 'late') return async () => ({ asOf: new Date(), value: null });
            if (prop !== 'submit') return Reflect.get(target, prop, receiver);
            return async (...sent: Parameters<typeof target.submit>) => {
              sends += 1;
              if (answers === 'refused')
                return {
                  definite: true,
                  accepted: false,
                  asOf: new Date(),
                  refusal: { venueId: sim.venue.id, code: 'insufficient_balance', detail: 'too little is left' },
                } as const;
              const answer = await target.submit(...sent);
              return answers === 'reach' ? answer : ({ definite: false, reason: 'timeout' } as const);
            };
          },
        });
      },
      appEnv: 'test',
      store,
      stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
      builder: { address: '0x00000000000000000000000000000000000000b3', feeBps: a('1') },
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
      ordersPageMax: 50,
      slippageCapBps: 50,
      closeSlippageBps: 1000,
      walletConnection: gate,
    });
  });

  const prepare = (what: WithdrawIntent) =>
    door.prepare(principal, { owner: OWNER, signer: { role: 'owner', address: OWNER }, intent: what, stepUpApprovalId: 'approval' });
  const sign = async ({ typedData, digest }: PreparedVenueAction): Promise<VenueSignature> => {
    const t = typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return { digest, signature, signedBy: OWNER };
  };
  const taken = () => sim.pendingWithdrawals().filter((w) => w.account.owner === OWNER).length;

  it('refuses one whose route closed, whose fee rose or which the fee would eat, before anything is stored for the wallet to sign', async () => {
    const dearer = { chainId: FAST.chainId, networkFee: a('0.19'), openingFee: a('0') };
    const refused = async (n: number, over: Partial<WithdrawIntent>, open: readonly UserVenueFastWithdrawal[], code: string) => {
      sim.switches.fastWithdrawals = open;
      await expect(prepare(intent(n, over))).rejects.toMatchObject({ code });
      expect(await store.find(USER, intent(n).withdrawalKey)).toBeNull();
    };
    await refused(1, {}, [], 'trade.venue_withdrawal_route_closed');
    await refused(2, { route: dearer }, [FAST], 'trade.venue_withdrawal_route_dearer');
    await refused(3, {}, [{ ...FAST, openingFee: a('1') }], 'trade.venue_withdrawal_route_dearer');
    await refused(4, { amount: a('0.2') }, [FAST], 'trade.venue_withdrawal_below_fee');
    await refused(5, { route: { chainId: FAST.chainId } as never }, [FAST], 'trade.venue_request_invalid');
  });

  it('sends nothing when the route closed while the wallet was signing', async () => {
    const before = taken();
    const { actionKey, prepared } = await prepare(intent(10));
    sim.switches.fastWithdrawals = [];
    await expect(door.submit(principal, actionKey, await sign(prepared))).rejects.toMatchObject({
      code: 'trade.venue_withdrawal_route_closed',
    });
    expect([sends, taken() - before, (await store.find(USER, actionKey))?.signature]).toEqual([0, 0, null]);
  });

  it('after a lost answer the same request pays once: it keeps its nonce, and is not sent again into a closed route', async () => {
    const before = taken();
    const { actionKey, prepared } = await prepare(intent(20));
    const signature = await sign(prepared);
    answers = 'lost';
    expect((await door.submit(principal, actionKey, signature)).outcome).toMatchObject({ definite: false });
    expect((await prepare(intent(20))).prepared.nonce).toBe(prepared.nonce);
    sim.switches.fastWithdrawals = [];
    expect((await door.submit(principal, actionKey, signature)).outcome).toMatchObject({ definite: false });
    expect(sends).toBe(1);
    sim.switches.fastWithdrawals = [FAST];
    await door.submit(principal, actionKey, signature);
    expect(taken() - before).toBe(1);
  });

  // Catches: "nothing left" for money that is gone, said by an exchange whose book shows a withdrawal only minutes later.
  it('believes no refusal of a second copy while the book may still be behind, and the refusal of an only copy at once', async () => {
    book = 'late';
    const { actionKey, prepared } = await prepare(intent(30));
    const signature = await sign(prepared);
    answers = 'lost';
    await door.submit(principal, actionKey, signature);
    answers = 'refused';
    expect((await door.submit(principal, actionKey, signature)).outcome).toMatchObject({ definite: false });
    expect(await door.settleUnanswered(principal, actionKey)).toEqual({ state: 'waiting', detail: null });
    book = 'now';
    expect(await door.settleUnanswered(principal, actionKey)).toEqual({ state: 'accepted', detail: null });

    const only = await prepare(intent(31));
    expect((await door.submit(principal, only.actionKey, await sign(only.prepared))).outcome).toMatchObject({ accepted: false });
    expect(await door.settleUnanswered(principal, only.actionKey)).toEqual({ state: 'refused', detail: 'too little is left' });
  });
});
