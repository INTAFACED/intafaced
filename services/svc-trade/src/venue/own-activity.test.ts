import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type PlaceUserOrderIntent, type PreparedVenueAction } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { readOwnVenueActivity } from './own-activity.js';

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111c1';
const principal = (userId: string) =>
  ({
    sub: userId,
    userId,
    sid: '33333333-3333-4333-8333-3333333333c3',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 600_000),
  }) as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade own activity')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
const stranger = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade stranger'))).address.toLowerCase();

async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

const approve: StepUpCheck = { require: async () => ({ stepUpEventId: 'step-up-test', consumedAt: null, replayed: false }) };

describe('venue.ownActivity against the TEST simulator', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  const store = new InMemoryPreparedActionStore();
  let door: UserVenueDoor;

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    const { seedTestVenue } = await import('@intafaced/venue-sim');
    await seedTestVenue(sim);
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('20000'), 'deposit:own-activity:1');
    sim.deposit({ venueId: sim.venue.id, owner: stranger, subAccount: null }, 'USDC', a('5'), 'deposit:own-activity:2');
    door = new UserVenueDoor({
      connect: async () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
      appEnv: 'test',
      store,
      stepUp: approve,
      builder: { address: '0x00000000000000000000000000000000000000b1', feeBps: a('1') },
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
    });
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  const order = (n: number, over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: a('0.1'),
    price: a('60010'),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:${USER}:own-activity:${n}`,
    builderFee: null,
    ...over,
  });

  async function trade(
    intent: PlaceUserOrderIntent | { kind: 'approve_builder_fee'; builder: string; maxFeeBps: bigint },
    actionKey?: string,
  ) {
    const prepared = await door.prepare(principal(USER), { owner, signer, intent, ...(actionKey ? { actionKey } : {}) });
    return (await door.submit(principal(USER), prepared.actionKey, await sign(prepared.prepared))).outcome;
  }

  const read = (userId: string) => readOwnVenueActivity({ venue: () => door.venue(), store, userId });






  it("J-portfolio-04 #2: a move into the person's own sub-account is listed on the main account as the venue recorded it, and the sub-account it reached is theirs", async () => {
    const name = 'TEST own activity';
    const opened = await door.prepare(principal(USER), {
      owner,
      signer,
      intent: { kind: 'create_sub_account', name, subAccountKey: `own:sub-account:${owner}:${name}` },
    });
    const sub = ((await door.submit(principal(USER), opened.actionKey, await sign(opened.prepared))).outcome as { venueRef: string })
      .venueRef;
    const move = (n: number, amount: string) =>
      door.prepare(principal(USER), {
        owner,
        signer,
        intent: {
          kind: 'sub_account_transfer',
          subAccount: sub,
          direction: 'into_sub_account',
          asset: 'BTC',
          amount: a(amount),
          moveKey: `own:move:${owner}:${n}`,
        },
      });
    const signed = await move(1, '0.02');
    await door.submit(principal(USER), signed.actionKey, await sign(signed.prepared));
    await move(2, '0.01');

    const answer = await read(USER);
    if (answer.state !== 'read') throw new Error(answer.state);
    const main = answer.accounts.find((x) => x.subAccount === null)!;
    const record = (await sim.transfer({ venueId: sim.venue.id, owner, subAccount: null }, signed.prepared.nonce)).value!;
    expect(main.transfers).toEqual([
      {
        moveId: signed.prepared.nonce,
        subAccount: sub,
        direction: 'into_sub_account',
        asset: 'BTC',
        amount: '0.02',
        settledAt: record.settledAt.toISOString(),
      },
    ]);
    const reached = answer.accounts.find((x) => x.subAccount === sub)!;
    expect(reached).toMatchObject({ owner, subAccount: sub, fills: [], balances: [{ asset: 'BTC', total: '0.02' }] });
    expect(reached.transfers).toBeUndefined();
  });

  it('J-portfolio-04 #3: staking rewards credited on the main account are listed in arrivals as kind reward', async () => {
    const main = { venueId: sim.venue.id, owner, subAccount: null };
    sim.deposit(main, 'HYPE', a('50'), 'deposit:own-activity:hype');
    const stake = await door.prepare(principal(USER), {
      owner,
      signer,
      intent: {
        kind: 'staking_transfer',
        direction: 'to_staking',
        asset: 'HYPE',
        amount: a('20'),
        moveKey: `stake-move:${owner}:to-staking:1`,
      },
    });
    await door.submit(principal(USER), stake.actionKey, await sign(stake.prepared));
    const v = (await sim.staking()).value.validators[0]!;
    const del = await door.prepare(principal(USER), {
      owner,
      signer,
      intent: {
        kind: 'staking_delegate',
        validator: v.address,
        direction: 'delegate',
        asset: 'HYPE',
        amount: a('20'),
        moveKey: `delegation:${owner}:${v.address}:delegate:1`,
      },
    });
    await door.submit(principal(USER), del.actionKey, await sign(del.prepared));
    sim.testStaking(main, { reward: { validator: v.address, amount: a('0.5'), rewardRef: 'own:reward:1' } });

    const answer = await read(USER);
    if (answer.state !== 'read') throw new Error(answer.state);
    const account = answer.accounts.find((x) => x.subAccount === null)!;
    const reward = account.arrivals?.find((x) => x.kind === 'reward');
    expect(reward).toMatchObject({ kind: 'reward', asset: 'HYPE', amount: '0.5' });
    expect(account.balances.find((b) => b.asset === 'HYPE')?.total).toBe('50.5');
  });

  it('succeeds when the venue refuses arrivals with not_offered (strict real-venue mode, #12367)', async () => {
    const prevArrivals = sim.arrivals.bind(sim);
    sim.arrivals = async () => {
      throw new VenueRefusalError({ venueId: sim.venue.id, code: 'not_offered', detail: 'does not offer arrivals' });
    };
    try {
      const answer = await read(USER);
      expect(answer.state).toBe('read');
      if (answer.state !== 'read') throw new Error(answer.state);
      const account = answer.accounts.find((x) => x.subAccount === null)!;
      expect(account.balances.length).toBeGreaterThan(0);
      expect(account.arrivals).toBeUndefined();
    } finally {
      sim.arrivals = prevArrivals;
    }
  });
});
