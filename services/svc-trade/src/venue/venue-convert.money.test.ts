import type http from 'node:http';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client';
import { type PreparedVenueAction, type UserVenueAccount } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { sentUnanswered } from './lost-answer.testkit.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, type BuilderFeeValue } from './user-venue-door.js';
import { MemoryConvertQuoteStore, VenueConverts } from './venue-convert.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111e1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333e1',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade J-cex-spot-11')));
const owner = key.address.toLowerCase();
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000e1', feeBps: a('1') };
const WINDOW_MS = 15_000;

async function sign(prepared: PreparedVenueAction, by = key) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await by.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: by.address.toLowerCase() };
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
  const now = opts.now ?? (() => new Date(TEST_NOW_MS));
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

describe('venue Convert: an order whose answer was lost', () => {
  const limitAsk = (limitKey: string) => ({ owner, from: 'USDC', to: 'BTC', amount: a('100'), price: a('30000'), limitKey });

  // Catches: an order that never reached us is called lost while its late request can still send it, so the person buys twice;
  // types cannot see that the old bytes stay sendable.
  it('voids an order that never reached us, so a late request with its signature sends nothing', async () => {
    const { door, converts } = desk();
    const limit = await converts.limit(door, principal, limitAsk(nextKey()));
    const resolved = await converts.resolveUnanswered(door, principal, limit.actionKey);
    expect(resolved).toEqual({ state: 'never_arrived', detail: null, coinKept: null });
    const late = await converts.submit(door, principal, { actionKey: limit.actionKey, signature: await sign(limit.prepared) });
    expect(late.outcome).toMatchObject({ definite: true, accepted: false });
    expect((await sim.orderByClientId(account, limit.prepared.venueClientOrderId!)).value).toBeNull();
  });

  // Catches: a signed order the venue does not show yet is called lost before its signing window closes, and a second one
  // is offered beside it; or it waits for good once the window has closed.
  it('keeps a signed order waiting until its signing window has closed, then says it never arrived', async () => {
    let at = TEST_NOW_MS;
    const { door, converts, actions } = desk({ now: () => new Date(at) });
    const limit = await converts.limit(door, principal, limitAsk(nextKey()));
    await sentUnanswered(actions, USER, limit.actionKey, await sign(limit.prepared), new Date(at));
    expect(await converts.resolveUnanswered(door, principal, limit.actionKey)).toMatchObject({ state: 'waiting' });
    at = limit.prepared.expiresAtMs! + 60_000;
    expect(await converts.resolveUnanswered(door, principal, limit.actionKey)).toMatchObject({ state: 'waiting' });
    at = limit.prepared.expiresAtMs! + 11 * 60_000;
    expect(await converts.resolveUnanswered(door, principal, limit.actionKey)).toMatchObject({ state: 'never_arrived' });
  });

  it('says at once that an order which was signed and never left never arrived', async () => {
    const { door, converts, actions } = desk();
    const limit = await converts.limit(door, principal, limitAsk(nextKey()));
    await actions.signOnce(USER, limit.actionKey, await sign(limit.prepared), new Date(TEST_NOW_MS));
    expect(await converts.resolveUnanswered(door, principal, limit.actionKey)).toMatchObject({ state: 'never_arrived' });
  });

  // Catches: a resting order is voided or called lost, and another person's order is resolved by its key.
  it('says accepted for an order the venue holds, and knows no order of another person', async () => {
    const { door, converts } = desk();
    const limit = await converts.limit(door, principal, limitAsk(nextKey()));
    await converts.submit(door, principal, { actionKey: limit.actionKey, signature: await sign(limit.prepared) });
    expect(await converts.resolveUnanswered(door, principal, limit.actionKey)).toMatchObject({ state: 'accepted' });
    const other = { ...principal, userId: '22222222-2222-4222-8222-2222222222e2' } as Principal;
    await expect(converts.resolveUnanswered(door, other, limit.actionKey)).rejects.toMatchObject({ code: 'trade.venue_action_unknown' });
  });
});

// Catches: a person's own largest slippage that is ignored, or one that widens our cap.
describe('venue Convert: a nearer limit of their own', () => {
  it('tightens our cap and never widens it', async () => {
    const { door, converts } = desk();
    const ask = (slippageBps?: number) => ({
      owner,
      from: 'BTC',
      to: 'USDC',
      amount: a('0.01'),
      quoteKey: nextKey(),
      ...(slippageBps === undefined ? {} : { slippageBps }),
    });
    const ours = await converts.quote(door, principal, ask());
    const near = ask(1);
    const theirs = await converts.quote(door, principal, near);
    expect(theirs.slippageBps).toBe(1);
    expect(theirs.limitPrice).toBeGreaterThan(ours.limitPrice);
    expect(theirs.limitPrice).toBeGreaterThanOrEqual((theirs.bestPrice.price * 9_999n) / 10_000n);
    const wide = await converts.quote(door, principal, ask(9_999));
    expect(wide).toMatchObject({ slippageBps: ours.slippageBps, limitPrice: ours.limitPrice });
    // The same key is the same price, and never one that runs further than is asked for now.
    expect(await converts.quote(door, principal, near)).toEqual(theirs);
    const { quoteKey } = ask();
    const first = await converts.quote(door, principal, { ...ask(), quoteKey });
    await expect(converts.quote(door, principal, { ...ask(1), quoteKey })).rejects.toMatchObject({
      code: 'trade.convert_quote_key_reused',
    });
    expect(first.slippageBps).toBeGreaterThan(1);
    for (const wrong of [0, -1, 1.5, 10_000, Number.NaN])
      await expect(converts.quote(door, principal, ask(wrong))).rejects.toMatchObject({ code: 'trade.venue_request_invalid' });
  });
});

// Catches: a coin worth less than the smallest order that can never be sold here although the exchange takes it, and a small part of a
// bigger holding that is sent out only to be refused there.
describe('venue Convert: the last of a coin', () => {
  it('sells all the whole steps somebody has at any worth, and a small part of more never', async () => {
    const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade the last of a coin')));
    const few = wallet.address.toLowerCase();
    const its = { ...account, owner: few };
    sim.deposit(its, 'BTC', a('0.0002345678'), 'deposit:test:last-of-a-coin');
    sim.setMarketLimits('BTC-USDC', { minOrderNotional: a('100') });
    try {
      const { door, converts } = desk();
      const ask = (amount: string) => ({ owner: few, from: 'BTC', to: 'USDC', amount: a(amount), quoteKey: nextKey() });
      const sells = (amount: string) =>
        converts.quote(door, principal, ask(amount)).then(
          (quote) => quote.size,
          (e: { code?: string }) => e.code ?? String(e),
        );
      expect(await sells('0.0001')).toBe('trade.convert_amount_too_small');
      expect(await sells('0.0002')).toBe(a('0.0002'));
      // The exchange behind it says the same, or the walks would meet another rule than people do.
      const sent = async (amount: string) => {
        const { limitPrice: price } = await converts.quote(door, principal, {
          ...ask(amount),
          owner,
          quoteKey: nextKey(),
          amount: a('0.01'),
        });
        const intent = { kind: 'place_order', symbol: 'BTC-USDC', side: 'sell', type: 'limit', timeInForce: 'IOC' } as const;
        const more = { amount: a(amount), price, reduceOnly: false, clientOrderKey: `last:${nextKey()}`, builderFee: null };
        try {
          const prepared = await sim.prepare(its, { role: 'owner', address: few }, { ...intent, ...more });
          const outcome = await sim.submit(prepared, await sign(prepared, wallet));
          return outcome.definite && outcome.accepted ? 'taken' : 'refused';
        } catch (e) {
          return (e as { refusal?: { code: string } }).refusal?.code ?? String(e);
        }
      };
      expect(await sent('0.0001')).toBe('order_below_venue_min');
      expect(await sent('0.0002')).toBe('taken');
    } finally {
      sim.setMarketLimits('BTC-USDC', { minOrderNotional: a('1') });
    }
  });
});
