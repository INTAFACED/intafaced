import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Principal } from '@intafaced/auth';
import { publicProcedure, router } from '@intafaced/contracts/trpc';
import { installOwnWalletGuard, OwnWallets, walletsNamed } from './own-wallets.js';
import { TestVenueDoor } from './test-venue-door.testkit.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { UserVenueRouter } from './venue-router.js';
import { MemoryWalletConnectionGate } from './wallet-connection.testkit.js';

const NONE = 'trade.wallet_connection_none';
const B_WALLET = `0x${'b0'.repeat(20)}`;
const CANCEL = { kind: 'cancel_order', symbol: 'ETH-PERP', venueClientOrderId: `0x${'1'.repeat(32)}` };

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
    wallets: new OwnWallets({ doors: [door], connection: connections, appEnv: 'test', now: () => new Date(kit.clock) }),
    principalOf: (req) => personOf(req.headers.person),
  });
  attachUserVenueRoutes(app, new UserVenueRouter({ doors: [door], store: kit.store, now: () => new Date(kit.clock) }), {
    requirePrincipal: (req, reply) => {
      const found = personOf(req.headers.person);
      if (!found) void reply.code(401).send({ code: 'AuthenticationError' });
      return found;
    },
    requireTradeJurisdiction: () => true,
  });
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
    for (const path of reads)
      expect({ path, ...(await get('B', `${path}?owner=${kit.owner}`)) }).toMatchObject({ path, status: 412, code: NONE });
    expect((await get('B', balances(B_WALLET))).status).toBe(200);
    expect((await get('nobody', balances(kit.owner))).status).toBe(401);
  });

  it('so do a preview, a key, a cancel and a statement', async () => {
    const owner = kit.owner;
    const signer = { role: 'owner', address: owner };
    for (const [path, body] of [
      ['preview', { owner, intent: { kind: 'place_order' } }],
      ['route-preview', { owner, intent: { kind: 'place_order' } }],
      ['prepare', { owner, signer, intent: CANCEL }],
      ['session/start', { owner, agentAddress: B_WALLET }],
      ['statements', { owner }],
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
      `/api/v1/venue/session?owner=${kit.owner}&venueId=elsewhere`,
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

  it('an order can still be taken back', async () => {
    kit.setClock(kit.clock + 60 * 60_000);
    const signer = { role: 'agent', address: kit.agent.address.toLowerCase() };
    expect((await post('A', '/api/v1/venue/prepare', { owner: kit.owner, signer, intent: CANCEL })).code).not.toBe(
      'trade.wallet_connection_unavailable',
    );
  });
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
