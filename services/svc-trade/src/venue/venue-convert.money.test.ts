import type http from 'node:http';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client';
import { type PreparedVenueAction, type UserVenueAccount } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, type BuilderFeeValue } from './user-venue-door.js';
import { MemoryConvertQuoteStore, VenueConverts } from './venue-convert.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

/**
 * J-cex-spot-11 on the launch money model: a conversion is one venue order the person's wallet signs. Against the TEST
 * venue simulator over loopback HTTP, the door's in-memory action store and the in-memory ledger. TEST amounts only.
 */
const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111e1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333e1',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade J-cex-spot-11')));
const owner = key.address.toLowerCase();
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000e1', feeBps: a('1') };
const WINDOW_MS = 15_000;

async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

let server: http.Server;
let sim: TestVenueSimulator;
let url: string;
let account: UserVenueAccount;

beforeAll(async () => {
  ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
  const { seedTestVenue } = await import('@intafaced/venue-sim');
  await seedTestVenue(sim);
  account = { venueId: sim.venue.id, owner, subAccount: null };
  sim.deposit(account, 'USDC', a('100000'), 'deposit:test:convert-usdc');
  sim.deposit(account, 'BTC', a('1'), 'deposit:test:convert-btc');
});
afterAll(
  () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
);

function desk(opts: { now?: () => Date; windowMs?: number | null; enabled?: boolean } = {}) {
  const now = opts.now ?? (() => new Date());
  const actions = new InMemoryPreparedActionStore();
  const door = new UserVenueDoor({
    connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
    appEnv: 'test',
    store: actions,
    stepUp: { require: async () => ({ stepUpEventId: 'x', consumedAt: null, replayed: false }) },
    builder: BUILDER,
    slippageCapBps: 50,
    closeSlippageBps: 1000,
    spreadLimitBps: 100,
    now,
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
  });
  const converts = new VenueConverts({
    store: new MemoryConvertQuoteStore(),
    now,
    enabled: opts.enabled ?? true,
    windowMs: opts.windowMs === undefined ? WINDOW_MS : opts.windowMs,
    slippageCapBps: 50,
  });
  return { door, converts, actions };
}

let n = 0;
const nextKey = () => `quote-key-${String(++n).padStart(4, '0')}`;

describe('venue Convert: accepting signs one swap', () => {
  it("on a venue whose trades a session key signs, a quote's swap and a limit convert are prepared for the person's session key, which signs them", async () => {
    const { door, converts } = desk();
    // The person's trading session key, approved on the venue by their wallet (as session-key.ts starts one).
    const session = privateKeyToAccount(keccak256(toHex(`intafaced TEST convert session ${nextKey()}`)));
    const agent = session.address.toLowerCase();
    const approve = await door.prepare(principal, {
      owner,
      signer: { role: 'owner', address: owner },
      intent: { kind: 'approve_agent', agentAddress: agent, agentName: 'desk', validUntil: null },
      actionKey: `agent-approve:${USER}:${nextKey()}`,
    });
    expect((await door.submit(principal, approve.actionKey, await sign(approve.prepared))).outcome).toMatchObject({ accepted: true });
    const bySession = async (prepared: PreparedVenueAction) => {
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await session.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return { digest: prepared.digest, signature, signedBy: agent };
    };
    const signer = { role: 'agent', address: agent } as const;

    const q = await converts.quote(door, principal, { owner, from: 'USDC', to: 'BTC', amount: a('100'), quoteKey: nextKey() });
    const swap = await converts.accept(door, principal, { owner, quoteId: q.quoteId, signer });
    expect(swap.prepared.signer).toEqual(signer);
    const swapped = await converts.submit(door, principal, { actionKey: swap.actionKey, signature: await bySession(swap.prepared) });
    expect(swapped.outcome).toMatchObject({ definite: true, accepted: true });

    const ask = { owner, from: 'USDC', to: 'BTC', amount: a('100'), price: a('30000'), limitKey: `limit-${nextKey()}`, signer };
    const limit = await converts.limit(door, principal, ask);
    expect(limit.prepared.signer).toEqual(signer);
    const rested = await converts.submit(door, principal, { actionKey: limit.actionKey, signature: await bySession(limit.prepared) });
    expect(rested.outcome).toMatchObject({ definite: true, accepted: true });

    // The wallet stays the default, and a signer that is neither is refused before anything is prepared.
    const q2 = await converts.quote(door, principal, { owner, from: 'USDC', to: 'BTC', amount: a('100'), quoteKey: nextKey() });
    expect((await converts.accept(door, principal, { owner, quoteId: q2.quoteId })).prepared.signer).toEqual({
      role: 'owner',
      address: owner,
    });
    const q3 = await converts.quote(door, principal, { owner, from: 'USDC', to: 'BTC', amount: a('100'), quoteKey: nextKey() });
    await expect(
      converts.accept(door, principal, { owner, quoteId: q3.quoteId, signer: { role: 'builder', address: agent } as never }),
    ).rejects.toMatchObject({ code: 'trade.venue_request_invalid', status: 400 });
  });
});
