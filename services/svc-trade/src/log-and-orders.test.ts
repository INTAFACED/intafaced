import Fastify from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type * as Kit from '@intafaced/feature-kit';
import type { VenueSignature } from '@intafaced/venue-contracts';
import type { TestVenueTypedData } from '@intafaced/venue-sim';

const NOW = Date.parse('2026-12-13T00:00:00.000Z');
const KEY = 'made-up-key-0123456789abcdef';
const ADDRESS = `https://user:${KEY}@venue.example.test/v2/${KEY}?apikey=${KEY}`;
const PERSON = {
  sub: '11111111-1111-4111-8111-111111116228',
  userId: '11111111-1111-4111-8111-111111116228',
  sid: '33333333-3333-4333-8333-333333336228',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(NOW + 600_000),
} as Principal;
const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade 6228 log')));
const owner = wallet.address.toLowerCase();

/** The log as it was before it named hosts only: the error as it is, and the line as it is. */
const asItWas = async (original: () => Promise<typeof Kit>) => {
  const kit = await original();
  return {
    ...kit,
    hostOnly: (text: string) => text,
    messageOf: (error: unknown) => (error instanceof Error ? error.message : String(error)),
    logLine: (fields: object) => `${JSON.stringify(fields)}\n`,
  };
};

/** One person, one day at the exchange: what they were answered, what reached the exchange, and what stands there at the end. */
async function aDay(before: boolean) {
  vi.resetModules();
  if (before) vi.doMock('@intafaced/feature-kit', asItWas);
  const { logged } = await import('@intafaced/feature-kit');
  const { seedTestVenue, startTestVenueServer } = await import('@intafaced/venue-sim');
  const { parseAmount } = await import('@intafaced/ledger-client/money');
  const { HttpUserVenue } = await import('./venue/http-user-venue.js');
  const { InMemoryPreparedActionStore } = await import('./venue/prepared-action-store.js');
  const { listedTestStore } = await import('./venue/venue-listing-store.js');
  const { StoreVenueRoutingGate } = await import('./venue/venue-listing.js');
  const { UserVenueDoor } = await import('./venue/user-venue-door.js');
  const { attachUserVenueRoutes } = await import('./venue/user-venue-rest.js');
  const { UserVenueRouter } = await import('./venue/venue-router.js');
  const { installTradeErrorHandler } = await import('./error-handler.js');

  const { server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 });
  await seedTestVenue(sim);
  const account = { venueId: sim.venue.id, owner, subAccount: null };
  sim.deposit(account, 'USDC', parseAmount('100000'), 'deposit:test:6228');

  const arrived: { prepared: { intent: { kind: string; clientOrderKey: string } } }[] = [];
  let line: 'up' | 'answer lost' | 'down' = 'up';
  const broken = () => Object.assign(new TypeError(`fetch failed: ${ADDRESS}`), { url: ADDRESS, cause: new Error(`asked ${ADDRESS}`) });
  const store = new InMemoryPreparedActionStore();
  const door = new UserVenueDoor({
    connect: () =>
      HttpUserVenue.connect({
        baseUrl: url,
        timeoutMs: 2000,
        fetch: async (input, init) => {
          const path = new URL(String(input)).pathname;
          if (line === 'down') throw broken();
          const answer = await fetch(input, init);
          if (path.endsWith('/submit')) {
            arrived.push(JSON.parse(String(init?.body)));
            if (line === 'answer lost') throw broken();
          }
          return answer;
        },
      }),
    appEnv: 'test',
    store,
    stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
    builder: null,
    now: () => new Date(NOW),
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
    ordersPageMax: 50,
    slippageCapBps: null,
    closeSlippageBps: 1000,
  });
  const lines: string[] = [];
  const past = vi.spyOn(process.stderr, 'write').mockImplementation((text) => (lines.push(String(text)), true));
  const app = Fastify({
    logger: { level: 'info', serializers: before ? {} : { err: logged.err }, stream: { write: (text: string) => void lines.push(text) } },
  });
  installTradeErrorHandler(app);
  attachUserVenueRoutes(app, new UserVenueRouter({ doors: [door], store, now: () => new Date(NOW) }), {
    requirePrincipal: () => PERSON,
    requireTradeJurisdiction: () => true,
    slippageCapBps: null,
    spreadLimitBps: null,
  });
  app.get('/breaks', () => Promise.reject(broken()));

  const answers: unknown[] = [];
  const ask = async (path: string, payload?: object) => {
    const answer = await app.inject({ url: path, ...(payload ? { method: 'POST' as const, payload } : {}) });
    answers.push([path, line, answer.statusCode, answer.body]);
    return answer.json();
  };
  const prepare = async (intent: object, actionKey?: string) => {
    const { actionKey: named, prepared } = await ask('/api/v1/venue/prepare', {
      owner,
      signer: { role: 'owner', address: owner },
      intent,
      ...(actionKey && { actionKey }),
    });
    const typed = prepared.typedData as TestVenueTypedData;
    const signature = await wallet.signTypedData({ ...typed, primaryType: typed.primaryType });
    const signed: VenueSignature = { digest: prepared.digest, signature, signedBy: owner };
    return { submit: () => ask('/api/v1/venue/submit', { actionKey: named, signature: signed }) };
  };
  const key = (name: string) => `order:${owner}:btc-usdc:${name}`;
  const buy = (name: string, price: string) => ({
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: '0.01',
    price,
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: key(name),
    builderFee: null,
  });
  const cancel = (name: string) => ({ kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: key(name) });

  try {
    const first = await prepare(buy('kept', '30000'));
    await first.submit();
    await first.submit();
    const lost = await prepare(buy('lost', '29000'));
    line = 'answer lost';
    await lost.submit();
    line = 'down';
    await lost.submit();
    await ask(`/api/v1/venue/orders?owner=${owner}`);
    await ask('/breaks');
    line = 'up';
    await lost.submit();
    await ask(`/api/v1/venue/orders?owner=${owner}`);
    await (await prepare(cancel('kept'), 'cancel:kept')).submit();
    const gone = await prepare(cancel('lost'), 'cancel:lost');
    line = 'answer lost';
    await gone.submit();
    line = 'up';
    await gone.submit();
    await ask(`/api/v1/venue/orders?owner=${owner}`);
    return { told: { answers, arrived, open: (await sim.openOrders(account)).value }, lines };
  } finally {
    past.mockRestore();
    await app.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    vi.doUnmock('@intafaced/feature-kit');
  }
}

afterEach(() => vi.useRealTimers());

it('an order, a cancel and a lost answer go exactly as they did before the log named hosts only', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  const before = await aDay(true);
  const now = await aDay(false);
  expect(now.told).toEqual(before.told);
  // Each order reached the exchange once, also the one without an answer, and both are gone at the end.
  const placed = now.told.arrived.map(({ prepared }) => prepared.intent).filter(({ kind }) => kind === 'place_order');
  expect(placed.map(({ clientOrderKey }) => clientOrderKey.split(':').at(-1))).toEqual(['kept', 'lost']);
  expect(now.told.open).toEqual([]);
  // The same lines too, only that an address in them is its host.
  const says = (lines: readonly string[]) => lines.map((one) => JSON.parse(one)).map(({ level, msg }) => [level, msg]);
  expect(says(now.lines)).toEqual(says(before.lines));
  expect(before.lines.join('')).toContain(KEY);
  expect(now.lines.join('')).not.toContain(KEY);
  expect(now.lines.join('')).toContain('https://venue.example.test');
}, 120_000);
