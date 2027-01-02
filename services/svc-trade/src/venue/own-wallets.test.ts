import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { Principal } from '@intafaced/auth';
import { EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { tradingSessionStatusSchema } from '@intafaced/contracts/protocol-trading-session';
import { publicProcedure, router } from '@intafaced/contracts/trpc';
import { createRequestEdgeContext } from '../edge-trust.js';
import { attachGroupRoutes } from '../partner-desk/groups.js';
import { installOwnWalletGuard, OwnWallets, walletsNamed } from './own-wallets.js';
import { TestVenueDoor } from './test-venue-door.testkit.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { UserVenueRouter } from './venue-router.js';
import { MemoryWalletConnectionGate } from './wallet-connection.testkit.js';

const NONE = 'trade.wallet_connection_none';
const B_WALLET = `0x${'b0'.repeat(20)}`;
const CANCEL = { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: 'own-wallets:none' };
const SESSION = '/api/v1/venue/session';

let kit: TestVenueDoor;
let connections: MemoryWalletConnectionGate;
let people: Record<string, Principal>;
let app: FastifyInstance;
let reads: string[];

/** The trading service's venue routes and a tRPC call, with the guard in front of them, on a venue that says nothing about its accounts. */
async function start(publicAccounts?: true) {
  await app?.close();
  const connect = async () => {
    const venue = await kit.connect();
    const described = publicAccounts ? { ...venue.venue, publicAccounts } : venue.venue;
    return new Proxy(venue, { get: (target, prop) => (prop === 'venue' ? described : Reflect.get(target, prop)) });
  };
  const door = kit.door({ connect, walletConnection: connections });
  app = Fastify();
  reads = [];
  app.addHook('onRoute', ({ method, url, config }) => {
    if (method === 'GET' && config?.inventory?.access === 'private') reads.push(url.replace(/:\w+/g, 'BTC-USDC'));
  });
  const personOf = (word: unknown) => (typeof word === 'string' ? (people[word] ?? null) : null);
  installOwnWalletGuard(app, {
    wallets: new OwnWallets({ doors: [door], signed: kit.store, connection: connections, appEnv: 'test', now: () => new Date(kit.clock) }),
    principalOf: (req) => personOf(req.headers.person),
  });
  const admits: Parameters<typeof attachGroupRoutes>[2] = {
    requirePrincipal: (req, reply) => {
      const found = personOf(req.headers.person);
      if (!found) void reply.code(401).send({ code: 'AuthenticationError' });
      return found;
    },
    requireTradeJurisdiction: () => true,
  };
  attachUserVenueRoutes(app, new UserVenueRouter({ doors: [door], store: kit.store, now: () => new Date(kit.clock) }), admits);
  // Without a desk behind them they answer 404, once the guard has let a request by.
  attachGroupRoutes(app, null, admits);
  const named = z.object({ owner: z.string(), note: z.string().optional() });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: router({
        read: publicProcedure.input(named).query(({ input }) => `shown ${input.owner}`),
        write: publicProcedure.input(z.object({ rules: named })).mutation(({ input }) => `shown ${input.rules.owner}`),
      }),
      createContext: () => ({ principal: null, service: null, region: 'XX', requestId: 'test' }),
    },
  });
  await app.ready();
}

const get = async (person: string, url: string) => {
  const res = await app.inject({ method: 'GET', url, headers: { person } });
  return { status: res.statusCode, code: res.json().intafacedCode, body: res.body };
};
const post = async (person: string, url: string, payload: object) => {
  const res = await app.inject({ method: 'POST', url, headers: { person }, payload });
  return { status: res.statusCode, code: res.json().intafacedCode, body: res.body };
};
const balances = (owner: string) => `/api/v1/venue/balances?owner=${owner}`;
/** Sends what `person` signs with the wallet itself, the way the app does. */
const signedBy = async (person: string, intent: object) => {
  const signer = { role: 'owner', address: kit.owner };
  const asked = await post(person, '/api/v1/venue/prepare', { owner: kit.owner, signer, intent });
  if (asked.status !== 200) return asked;
  const { actionKey, prepared } = JSON.parse(asked.body);
  return post(person, '/api/v1/venue/submit', { actionKey, signature: await kit.sign(prepared, kit.wallet) });
};
const resting = async () => (await kit.sim.openOrders(kit.account)).value.length;

beforeAll(async () => {
  kit = await TestVenueDoor.start();
});
afterAll(async () => {
  await app.close();
  await kit.stop();
});
beforeEach(async () => {
  people = { A: kit.principal, B: { ...kit.principal, sub: 'B', userId: '22222222-2222-4222-8222-2222222e0917' } };
  connections = new MemoryWalletConnectionGate();
  connections.connect(people.A!.userId, kit.owner);
  connections.connect(people.B!.userId, B_WALLET);
  await start();
});

describe('an account belongs to the person whose wallet it is', () => {
  it('its person sees it, also when the connection has run out', async () => {
    expect(await get('A', balances(kit.owner))).toMatchObject({ status: 200, body: expect.stringContaining('"free":') });
    connections.expired.add(`${people.A!.userId}:${kit.owner}`);
    await start();
    expect((await get('A', balances(kit.owner))).status).toBe(200);
  });

  it('every route that reads for a signed-in person asks whose wallet it is', async () => {
    expect(reads.length).toBeGreaterThan(50);
    expect(reads).toContain(SESSION);
    for (const path of reads.filter((one) => one !== SESSION))
      expect({ path, ...(await get('B', `${path}?owner=${kit.owner}`)) }).toMatchObject({ path, status: 412, code: NONE });
    expect((await get('B', balances(B_WALLET))).status).toBe(200);
    expect((await get('nobody', balances(kit.owner))).status).toBe(401);
  });

  it('so do a preview, a key and a cancel', async () => {
    const owner = kit.owner;
    const signer = { role: 'owner', address: owner };
    for (const [path, body] of [
      ['preview', { owner, intent: { kind: 'place_order' } }],
      ['prepare', { owner, signer, intent: CANCEL }],
      ['prepare', { owner, signer, intent: { kind: 'revoke_agent', agentAddress: B_WALLET } }],
      ['session/start', { owner, agentAddress: B_WALLET }],
      ['session/end', { owner }],
    ] as const)
      expect({ path, ...(await post('B', `/api/v1/venue/${path}`, body)) }).toMatchObject({ path, status: 412, code: NONE });
  });

  it('and so does a tRPC call, however the wallet is written', async () => {
    const loud = kit.owner.toUpperCase().replace('0X', '0x');
    const input = (note: string) => `/trpc/read?input={"owner":"${kit.owner}","note":"${note}"}`;
    for (const path of [
      balances(loud),
      balances(`%20${kit.owner}%20`),
      `${balances(B_WALLET)}&owner=${kit.owner}`,
      `/api/v1/venue/positions?owner=${kit.owner}&venueId=elsewhere`,
      input('plain'),
      input('%FF'),
    ])
      expect({ path, ...(await get('B', path)) }).toMatchObject({ path, status: 412, code: NONE });
    expect(await post('B', '/trpc/write', { rules: { owner: kit.owner } })).toMatchObject({ status: 412, code: NONE });
    expect((await get('A', input('%FF'))).body).toContain(`shown ${kit.owner}`);
  });

  it('a venue with public accounts is read as before', async () => {
    await start(true);
    expect((await get('B', balances(kit.owner))).status).toBe(200);
  });

  // Catches: somebody who puts another person's wallet into their own group and is paid by its trades, takes it out of one, or reads which one it is in.
  it('a trading group stays its person’s own, also where accounts are public', async () => {
    await start(true);
    const cost = { exchangeBps: '4.5', leaderBps: '0.3', appBps: '0.2', aloneBps: '0.5', mostBps: '0.5' };
    const all = (person: string) =>
      Promise.all([
        get(person, `/api/v1/groups/mine?owner=${kit.owner}`),
        post(person, '/api/v1/groups/mine', { owner: kit.owner, code: 'F3VgSKeCTZf1anc5', version: 1, cost }),
        post(person, '/api/v1/groups/leave', { owner: kit.owner, code: 'F3VgSKeCTZf1anc5' }),
        get(person, `/api/v1/groups/page?owner=${kit.owner}&code=F3VgSKeCTZf1anc5`),
        get(person, `/api/v1/groups/results?owner=${kit.owner}&code=F3VgSKeCTZf1anc5`),
        post(person, '/api/v1/groups/page', { owner: kit.owner, code: 'F3VgSKeCTZf1anc5', version: 0, change: { results: true } }),
        post(person, '/api/v1/groups/led', { owner: kit.owner, name: 'Night desk', ledBy: null }),
      ]);
    for (const answer of await all('B')) expect(answer).toMatchObject({ status: 412, code: NONE });
    for (const answer of await all('A')) expect(answer).toMatchObject({ status: 404, code: 'trade.group_off' });
  });
});

describe('before a wallet is connected', () => {
  const session = async (person: string, owner: string) => JSON.parse((await get(person, `${SESSION}?owner=${owner}`)).body);

  it('the trading session reads as not started, so that the app can offer to connect the wallet', async () => {
    const unused = `0x${'c0'.repeat(20)}`;
    const answer = await session('B', kit.owner);
    expect(tradingSessionStatusSchema.parse(answer)).toMatchObject({ owner: kit.owner, current: null, next: { replaces: null } });
    expect(answer).toEqual({ ...(await session('B', unused)), owner: kit.owner });
    expect(answer).not.toHaveProperty('places');
    connections.sanctioned.add(kit.owner);
    expect(await session('B', kit.owner)).toEqual(answer);
    connections.down = true;
    expect(await get('B', `${SESSION}?owner=${unused}`)).toMatchObject({ status: 503, code: 'trade.wallet_connection_unavailable' });
    expect(await get('B', `${SESSION}?owner=${unused}&owner=${kit.owner}`)).toMatchObject({ status: 503 });
  });

  it('two wallets in one request get no such answer', async () => {
    expect(await get('B', `${SESSION}?owner=${kit.owner}&owner=0x${'c0'.repeat(20)}`)).toMatchObject({ status: 412, code: NONE });
  });
});

describe('an order can still be taken back', () => {
  it.each([
    ['after the wallet is disconnected', NONE, () => connections.disconnect(people.A!.userId, kit.owner)],
    ['after the wallet is refused by the sanctions list', 'trade.wallet_sanctioned', () => void connections.sanctioned.add(kit.owner)],
    ['while nobody can say whose wallet it is', 'trade.wallet_connection_unavailable', () => void (connections.down = true)],
  ])('%s', async (when, code, happens) => {
    const clientOrderKey = `own-wallets:${when}`;
    const standing = { type: 'limit', timeInForce: 'GTC', reduceOnly: false, builderFee: null };
    const order = { kind: 'place_order', symbol: 'BTC-USDC', side: 'buy', amount: '0.001', price: '20000', ...standing };
    const placed = await signedBy('A', { ...order, clientOrderKey });
    expect(placed).toMatchObject({ status: 200, body: expect.stringContaining('"accepted":true') });
    const before = await resting();
    happens();
    kit.setClock(kit.clock + 2 * 60 * 60_000);
    const taken = { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey };
    expect(await signedBy('B', taken)).toMatchObject({ code });
    expect(await signedBy('A', { ...order, clientOrderKey: `${clientOrderKey}:2` })).toMatchObject({ code });
    expect(await signedBy('A', taken)).toMatchObject({ status: 200, body: expect.stringContaining('"accepted":true') });
    // the exchange may still list a cancelled order in its first answer
    await vi.waitFor(async () => expect(await resting()).toBe(before - 1));
    expect((await post('A', '/api/v1/venue/session/end', { owner: kit.owner })).code).toBe('trade.venue_session_none');
  });
});

describe('when nobody can say whose wallet it is', () => {
  beforeEach(async () => {
    expect((await get('A', balances(kit.owner))).status).toBe(200);
    connections.down = true;
    kit.setClock(kit.clock + 5 * 60_000);
  });

  it('a person keeps seeing their own account for an hour', async () => {
    expect((await get('A', balances(kit.owner))).status).toBe(200);
    expect(await get('B', balances(kit.owner))).toMatchObject({ status: 503, code: 'trade.wallet_connection_unavailable' });
    kit.setClock(kit.clock + 60 * 60_000);
    expect((await get('A', balances(kit.owner))).status).toBe(503);
  });
});

// Catches: an opening page asking twenty times over whose wallet it is, and an answer for one person or wallet serving another.
it('what is read at the same moment asks once whose wallet it is, each person and each wallet for itself', async () => {
  const ask = vi.spyOn(connections, 'assertLive');
  const all = ['balances', 'positions', 'orders/open', 'account-summary'];
  const read = (person: string, owner: string) => Promise.all(all.map((what) => get(person, `/api/v1/venue/${what}?owner=${owner}`)));
  const [own, other, others] = await Promise.all([read('A', kit.owner), read('B', B_WALLET), read('B', kit.owner)]);
  expect([...own, ...other].map(({ status }) => status)).toEqual(Array(8).fill(200));
  expect(others.map(({ status, code }) => [status, code])).toEqual(Array(4).fill([412, NONE]));
  const [a, b] = [people.A!.userId, people.B!.userId];
  expect(ask.mock.calls.map((call) => call.join()).sort()).toEqual([`${a},${kit.owner}`, `${b},${B_WALLET}`, `${b},${kit.owner}`].sort());
});

it('a disconnected wallet is asked about again within a minute', async () => {
  expect((await get('A', balances(kit.owner))).status).toBe(200);
  connections.disconnect(people.A!.userId, kit.owner);
  kit.setClock(kit.clock + 61_000);
  expect(await get('A', balances(kit.owner))).toMatchObject({ status: 412, code: NONE });
});

it('finds a wallet at any depth, and only where it is named as the owner', () => {
  const deep = JSON.stringify({ 0: { json: { plan: [{ owner: kit.owner }] } } });
  expect(walletsNamed({ input: deep })).toEqual([kit.owner]);
  expect(walletsNamed({ destination: kit.owner, owner: 'me' }, null, 'plain text')).toEqual([]);
});

it('caches door.venue().publicAccounts once resolved and retries after a transient door failure', async () => {
  let calls = 0;
  const privateWallets = new OwnWallets({
    doors: [
      {
        venue: async () => {
          calls += 1;
          return { venue: { id: 'hl' } };
        },
      },
    ],
    signed: kit.store,
    connection: connections,
    appEnv: 'prod',
    now: () => new Date(kit.clock),
  });
  for (let i = 0; i < 5; i++) await privateWallets.assertOwn(people.A!.userId, kit.owner);
  expect(calls).toBe(1);

  let flakyCalls = 0;
  const flakyPublic = new OwnWallets({
    doors: [
      {
        venue: async () => {
          flakyCalls += 1;
          if (flakyCalls === 1) throw new Error('venue booting');
          return { venue: { id: 'pub', publicAccounts: true } };
        },
      },
    ],
    signed: kit.store,
    connection: undefined,
    appEnv: 'prod',
    now: () => new Date(kit.clock),
  });
  await expect(flakyPublic.assertOwn(people.B!.userId, kit.owner)).rejects.toMatchObject({ code: 'trade.wallet_connection_unavailable' });
  await flakyPublic.assertOwn(people.B!.userId, kit.owner);
  await flakyPublic.assertOwn(people.B!.userId, kit.owner);
  expect(flakyCalls).toBe(2);
});

it('still catches percent-encoded tRPC inputs with invalid UTF-8 sequences when skipping redundant URL parsing', async () => {
  const encodedInvalidUtf8 = `/trpc/read?input=%7B%22owner%22%3A%22${kit.owner}%22%2C%22note%22%3A%22%FF%22%7D`;
  expect(await get('B', encodedInvalidUtf8)).toMatchObject({ status: 412, code: NONE });
  expect((await get('A', encodedInvalidUtf8)).body).toContain(`shown ${kit.owner}`);
});

it('createRequestEdgeContext memoizes per FastifyRequest across callers without weakening validation', async () => {
  const SECRET = 'request-edge-cache-test-secret-0123456789';
  const OTHER = 'other-request-edge-secret-0123456789abcd';
  const guard1 = createRequestEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });
  const guard2 = createRequestEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });
  const guardOther = createRequestEdgeContext({ secret: OTHER, serviceName: 'svc-trade' });

  const raw = encodePrincipal({ ...people.A!, expiresAt: new Date(Date.now() + 60_000) });
  const sig = signPrincipalHeader(raw, SECRET, 'DE');
  const req = {
    id: 'req-memo-1',
    headers: {
      [EDGE_PRINCIPAL_HEADER]: raw,
      [EDGE_SIGNATURE_HEADER]: sig,
      'x-intafaced-region': 'DE',
    },
  } as never;

  const first = guard1(req);
  const second = guard2(req);
  expect(first).toBe(second);
  expect(first.principal?.userId).toBe(people.A!.userId);
  expect(first.region).toBe('DE');

  // Different trust config must NOT reuse the cached context.
  expect(guardOther(req).principal).toBeNull();
  // Re-calling guard1 still verifies cleanly and does not return the refused result for the valid trust config.
  expect(guard1(req).principal?.userId).toBe(people.A!.userId);

  // Tampered header on the same request object must invalidate the memoized entry.
  (req as { headers: Record<string, string> }).headers['x-intafaced-region'] = 'US';
  expect(guard2(req).principal).toBeNull();
});
