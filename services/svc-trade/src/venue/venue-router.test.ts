import type http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import type { PreparedVenueAction } from '@intafaced/venue-contracts';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate, type VenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { UserVenueRouter } from './venue-router.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const USER = { userId: '11111111-1111-4111-8111-1111111128a1', sid: 's-28', scopes: ['trade:read', 'trade:write'] } as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue router')));
const owner = key.address.toLowerCase();
const BUILDER = { address: '0x00000000000000000000000000000000000b0028', feeBps: parseAmount('2') };

const A = 'test-venue-a';
const B = 'test-venue-b';
let servers: { server: http.Server; sim: TestVenueSimulator; url: string }[] = [];

beforeAll(async () => {
  for (const [id, size] of [
    [A, '1'],
    [B, '5'],
  ] as const) {
    const started = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      id,
      displayName: `TEST venue ${id.slice(-1).toUpperCase()}`,
    });
    await seedTestVenue(started.sim, { levelSize: size });
    servers.push(started);
  }
});
afterAll(async () => {
  await Promise.all(servers.map((s) => new Promise<void>((r) => s.server.close(() => r()))));
  servers = [];
});

const sim = (id: string) => servers.find((s) => s.sim.venue.id === id)!.sim;

function gate(): VenueRoutingGate {
  const gates = new Map([A, B].map((id) => [id, new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'], id))]));
  return {
    shown: (venueId, at) => gates.get(venueId)!.shown(venueId, at),
    admitPlace: (venueId, intent, at) => gates.get(venueId)!.admitPlace(venueId, intent, at),
  };
}

function router(published: { builder?: typeof BUILDER | null; builderAddress?: string | null } = {}) {
  const store = new InMemoryPreparedActionStore();
  const listings = gate();
  const doors = servers.map(
    (s) =>
      new UserVenueDoor({
        connect: () => HttpUserVenue.connect({ baseUrl: s.url, timeoutMs: 2000 }),
        appEnv: 'test',
        store,
        stepUp: { require: async () => ({ stepUpEventId: 'x', consumedAt: null, replayed: false }) },
        builder: published.builder === undefined ? BUILDER : published.builder,
        ...(published.builderAddress !== undefined ? { builderAddress: published.builderAddress } : {}),
        slippageCapBps: TEST_SLIPPAGE_CAP_BPS,
        closeSlippageBps: 1000,
        spreadLimitBps: 5000,
        now: () => new Date(TEST_NOW_MS),
        listings,
      }),
  );
  return { router: new UserVenueRouter({ doors, store, now: () => new Date(TEST_NOW_MS) }), store, doors };
}

const TEST_SLIPPAGE_CAP_BPS = 5_000;

async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}

describe('UserVenueRouter', () => {
  it("J-derivatives-30 #2 #3: a revoke is the owner wallet's signed approval of zero, never an agent's, and it holds while the fee is blank", async () => {
    const { router: r } = router();
    const d = await r.door(A);
    const signer = { role: 'owner' as const, address: owner };
    const account = { venueId: A, owner, subAccount: null };
    const approve = { kind: 'approve_builder_fee' as const, builder: BUILDER.address, maxFeeBps: BUILDER.feeBps };
    const ap = await d.prepare(USER, { owner, signer, intent: approve, actionKey: `builder-approval:${owner}:${A}:j30` });
    await r.submit(USER, ap.actionKey, await sign(ap.prepared));
    expect((await sim(A).builderFeeApproval(account, BUILDER.address)).value).toBe(BUILDER.feeBps);

    const revoke = { ...approve, maxFeeBps: 0n };
    const agent = { role: 'agent' as const, address: '0x00000000000000000000000000000000000a6e70' };
    await expect(
      d.prepare(USER, { owner, signer: agent, intent: revoke, actionKey: `builder-revoke:${owner}:${A}:j30-agent` }),
    ).rejects.toMatchObject({
      refusal: { code: 'agent_not_permitted' },
    });
    expect((await sim(A).builderFeeApproval(account, BUILDER.address)).value).toBe(BUILDER.feeBps);

    const blank = router({ builder: null, builderAddress: BUILDER.address });
    const bd = await blank.router.door(A);
    const status = await bd.status();
    expect(status).toMatchObject({ builder: null, builderAddress: BUILDER.address });
    await expect(
      bd.prepare(USER, { owner, signer, intent: approve, actionKey: `builder-approval:${owner}:${A}:j30-blank` }),
    ).rejects.toMatchObject({
      refusal: { code: 'builder_fee_not_published' },
    });
    const rv = await bd.prepare(USER, { owner, signer, intent: revoke, actionKey: `builder-revoke:${owner}:${A}:j30` });
    expect(rv.prepared.signer).toEqual(signer);
    expect((await blank.router.submit(USER, rv.actionKey, await sign(rv.prepared))).outcome).toMatchObject({
      definite: true,
      accepted: true,
    });
    expect((await sim(A).builderFeeApproval(account, BUILDER.address)).value).toBe(0n);
    const again = await bd.prepare(USER, { owner, signer, intent: revoke, actionKey: `builder-revoke:${owner}:${A}:j30` });
    expect(again).toMatchObject({ actionKey: rv.actionKey, reused: true, signed: true, lastOutcome: { definite: true, accepted: true } });
  });
});
