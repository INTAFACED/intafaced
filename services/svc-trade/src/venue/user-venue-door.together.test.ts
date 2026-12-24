import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { type PlaceUserOrderIntent, type PlaceUserOrdersIntent, type PreparedVenueAction } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, type BuilderFeeValue } from './user-venue-door.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111e9';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333e9',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade J-derivatives-03 reverse')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
const sessionKey = privateKeyToAccount(keccak256(toHex('intafaced TEST trading session key svc-trade reverse')));
const sessionSigner = { role: 'agent' as const, address: sessionKey.address.toLowerCase() };
async function sign(prepared: PreparedVenueAction, account = key) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await account.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: account.address.toLowerCase() };
}
const noStepUp: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'unused', consumedAt: null, replayed: false };
  },
};
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b9', feeBps: a('1') };

const leg = (clientOrderKey: string, reduceOnly: boolean): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'sell',
  type: 'market',
  amount: a('1'),
  price: a('2900'),
  timeInForce: 'IOC',
  reduceOnly,
  clientOrderKey,
  builderFee: null,
});
const reverse = (k: string): PlaceUserOrdersIntent => ({
  kind: 'place_orders',
  actionKey: k,
  orders: [leg(`${k}:close`, true), leg(`${k}:open`, false)],
});

function closeServer(server: http.Server) {
  return new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

describe('UserVenueDoor: orders signed together (J-derivatives-03 #9)', { timeout: 60_000 }, () => {
  let together: { server: http.Server; sim: TestVenueSimulator; url: string };
  let alone: { server: http.Server; sim: TestVenueSimulator; url: string };

  beforeAll(async () => {
    together = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      mergesSameId: false,
      ordersPerAction: 10,
    });
    alone = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532, mergesSameId: false });
    for (const { sim } of [together, alone]) {
      await seedTestVenue(sim);
      sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), 'deposit:test:dv03-reverse');
    }
  });
  afterAll(async () => {
    await closeServer(together.server);
    await closeServer(alone.server);
  });

  function door(url: string, store = new InMemoryPreparedActionStore()) {
    return {
      store,
      d: new UserVenueDoor({
        connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }),
        appEnv: 'test',
        store,
        stepUp: noStepUp,
        builder: BUILDER,
        now: () => new Date(TEST_NOW_MS),
        listings: new StoreVenueRoutingGate(listedTestStore(['ETH-PERP'])),
        slippageCapBps: 50,
        closeSlippageBps: 1000,
      }),
    };
  }

  async function run(d: UserVenueDoor, intent: Parameters<UserVenueDoor['prepare']>[1]['intent'], actionKey?: string) {
    const prepared = await d.prepare(principal, { owner, signer, intent, ...(actionKey ? { actionKey } : {}) });
    return d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
  }

  async function long(d: UserVenueDoor, tag: string) {
    expect(
      (await run(d, { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') }, `builder:${owner}:${tag}`)).outcome,
    ).toMatchObject({ accepted: true });
    expect(
      (
        await run(
          d,
          { kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' },
          `leverage:${owner}:${tag}`,
        )
      ).outcome,
    ).toMatchObject({ accepted: true });
    const entry = { ...leg(`order:${owner}:${tag}:entry`, false), side: 'buy' as const, price: a('3100') };
    expect((await run(d, entry)).outcome).toMatchObject({ accepted: true, order: { status: 'filled' } });
  }

  it('refused at the door: an agent account, a group that is no reversal under a key, one order alone, and an order not keyed under the action', async () => {
    const { d, store } = door(together.url);
    const k = `reverse:${owner}:r3`;
    const [close, open] = reverse(k).orders as [PlaceUserOrderIntent, PlaceUserOrderIntent];
    const ownerOnly = { code: 'trade.venue_together_owner_only', status: 403 };
    await expect(d.prepare(principal, { owner, signer: sessionSigner, intent: reverse(k) }, { agentAccount: true })).rejects.toMatchObject(
      ownerOnly,
    );
    for (const orders of [
      [open, close],
      [{ ...close, reduceOnly: false }, open],
      [close, { ...open, amount: a('2') }],
      [close, { ...open, side: 'buy' as const }],
      [close, { ...open, type: 'limit' as const, timeInForce: 'GTC' as const }],
      [close, open, { ...open, clientOrderKey: `${k}:more` }],
    ])
      await expect(
        d.prepare(principal, { owner, signer: sessionSigner, intent: { kind: 'place_orders', actionKey: k, orders } }),
      ).rejects.toMatchObject(ownerOnly);
    await expect(
      d.prepare(principal, { owner, signer, intent: { kind: 'place_orders', actionKey: k, orders: [leg(`${k}:close`, true)] } }),
    ).rejects.toMatchObject({ code: 'trade.venue_request_invalid' });
    await expect(
      d.prepare(principal, {
        owner,
        signer,
        intent: { kind: 'place_orders', actionKey: k, orders: [leg(`${k}:close`, true), leg(`order:${owner}:elsewhere`, false)] },
      }),
    ).rejects.toMatchObject({ code: 'trade.venue_request_invalid' });
    expect(await store.find(USER, k)).toBeNull();
  });

  describe("a person's trading session turns a long of 1 round", () => {
    let venue: { server: http.Server; sim: TestVenueSimulator; url: string };
    const account = () => ({ venueId: venue.sim.venue.id, owner, subAccount: null });
    const held = async () => (await venue.sim.positions(account())).value.find((p) => p.symbol === 'ETH-PERP') ?? null;
    const send = async (d: UserVenueDoor, k: string) => {
      const { prepared } = await d.prepare(principal, { owner, signer: sessionSigner, intent: reverse(k) });
      return { prepared, answer: await d.submit(principal, k, await sign(prepared, sessionKey)) };
    };
    beforeEach(async () => {
      venue = await startTestVenueServer({
        host: '127.0.0.1',
        port: 0,
        appEnv: 'test',
        chainId: 84532,
        mergesSameId: false,
        ordersPerAction: 10,
      });
      await seedTestVenue(venue.sim);
      venue.sim.deposit({ venueId: venue.sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), 'deposit:test:dv03-session');
      const approval = { kind: 'approve_agent' as const, agentAddress: sessionSigner.address, agentName: 'session', validUntil: null };
      const approve = await venue.sim.prepare(account(), signer, approval);
      expect(await venue.sim.submit(approve, await sign(approve))).toMatchObject({ accepted: true });
    });
    afterEach(() => closeServer(venue.server));

    // Catches: a reverse built as one order of twice the size, which leaves twice the short when a stop or an earlier close was filled first.
    it.each([
      ['nothing closed before it', null],
      ['half closed before it', '0.5'],
      ['a stop closed it all first', '1'],
    ])('%s: it never ends with more than 1 on the other side, however often it is sent', async (_case, closedFirst) => {
      const { d } = door(venue.url);
      await long(d, 's2');
      if (closedFirst) {
        const first = { ...leg(`order:${owner}:s2:first`, true), amount: a(closedFirst) };
        expect((await run(d, first)).outcome).toMatchObject({ accepted: true });
      }
      const k = `reverse:${owner}:s2`;
      const { prepared, answer } = await send(d, k);
      const again = await d.submit(principal, k, await sign(prepared, sessionKey));
      expect(again).toMatchObject({ replayed: true, outcome: answer.outcome });
      const end = await held();
      expect(end?.side).toBe('short');
      expect(end!.size <= a('1')).toBe(true);
    });
  });
});
