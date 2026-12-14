import { withdrawalAssetOf } from '@intafaced/venue-contracts';
import Fastify from 'fastify';
import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { verifyServiceHeaders, type StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent } from '@intafaced/venue-contracts';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { UserVenueDoor } from './user-venue-door.js';
import {
  createUnconfiguredWalletConnectionGate,
  createVenueWalletConnectionGate,
  requiresLiveWalletConnection,
} from './wallet-connection.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const USER = '11111111-1111-4111-8111-111111112625';
const OWNER = '0x4444444444444444444444444444444444444444';
const OTHER = '0x5555555555555555555555555555555555555555';
const INTERNAL = 'test-only-trade-wallet-connection-secret-32-chars';

const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-333333332625',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(TEST_NOW_MS + 600_000),
} as Principal;

const order = (clientOrderKey: string): PlaceUserOrderIntent =>
  ({
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: a('0.01'),
    price: a('30000'),
    timeInForce: 'GTC',
    reduceOnly: false,
    builderFee: null,
    clientOrderKey,
  }) as PlaceUserOrderIntent;

describe('requiresLiveWalletConnection', () => {
  it('exempts protective actions (cancels, revoke_agent, and engine-sent reduce-only stops) and gates exposure-adding orders', () => {
    expect(requiresLiveWalletConnection({ kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'k' })).toBe(false);
    expect(
      requiresLiveWalletConnection({
        kind: 'cancel_orders',
        orders: [{ symbol: 'BTC-USDC', venueClientOrderId: '0x' + '11'.repeat(16) }],
      }),
    ).toBe(false);
    expect(
      requiresLiveWalletConnection({
        kind: 'revoke_agent',
        agentAddress: '0x00000000000000000000000000000000000000aa',
      }),
    ).toBe(false);
    const reduceOnlyOrder = { ...order('order:stop:1'), reduceOnly: true };
    expect(requiresLiveWalletConnection(reduceOnlyOrder, { protectionEngine: true })).toBe(false);
    expect(requiresLiveWalletConnection(reduceOnlyOrder)).toBe(true);
    expect(requiresLiveWalletConnection(order('order:open:1'), { protectionEngine: true })).toBe(true);
    expect(requiresLiveWalletConnection(order('order:1'))).toBe(true);
    expect(
      requiresLiveWalletConnection({
        kind: 'approve_builder_fee',
        builder: '0x0000000000000000000000000000000000000001',
        maxFeeBps: a('0.5'),
      }),
    ).toBe(true);
    expect(
      requiresLiveWalletConnection({
        kind: 'approve_agent',
        agentAddress: '0x00000000000000000000000000000000000000aa',
        agentName: 'trading-session',
        validUntil: null,
      }),
    ).toBe(true);
    expect(
      requiresLiveWalletConnection({
        kind: 'withdraw',
        asset: withdrawalAssetOf({}, 'USDC'),
        amount: a('10'),
        destination: OWNER,
        withdrawalKey: 'withdraw:1',
      }),
    ).toBe(true);
  });
});

describe('venue-wallet connection gate over svc-protocol (#12624)', () => {
  const answering = (status: number, body: unknown) => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    return { fetcher, calls };
  };

  it('calls venueWallet.check authenticated as svc-trade with body-bound service auth and admits a matching live reply', async () => {
    const { fetcher, calls } = answering(200, {
      result: { data: { address: OWNER, live: true, expiresAt: '2026-12-03T12:00:00.000Z' } },
    });
    await createVenueWalletConnectionGate('http://127.0.0.1:4012', INTERNAL, { s2s: undefined, fetcher }).assertLive(
      USER,
      OWNER.toUpperCase(),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://127.0.0.1:4012/trpc/venueWallet.check');
    expect(
      verifyServiceHeaders(calls[0]!.headers, INTERNAL, {
        rawBody: { retained: true, bytes: Buffer.from(calls[0]!.body) },
        mode: 'require',
      }),
    ).toMatchObject({ service: 'svc-trade', rejected: null });
    expect(Object.keys(calls[0]!.headers).filter((h) => h.toLowerCase().startsWith('x-intafaced-principal'))).toEqual([]);
    expect(JSON.parse(calls[0]!.body)).toEqual({ userId: USER, address: OWNER });
  });

  it('maps each svc-protocol refusal to its typed UserVenueDoorError', async () => {
    const cases = [
      {
        http: 403,
        msg: 'protocol.wallet_sanctioned: This wallet is on the sanctions list.',
        code: 'trade.wallet_sanctioned',
        status: 403,
        detail: 'This wallet is on the sanctions list.',
      },
      {
        http: 412,
        msg: 'protocol.wallet_sanctions_unset: The wallet sanctions list is not set.',
        code: 'trade.wallet_sanctions_unset',
        status: 412,
        detail: 'The wallet sanctions list is not set.',
      },
      {
        http: 412,
        msg: 'protocol.venue_connection_none: This wallet is not connected to your account. Connect it first.',
        code: 'trade.wallet_connection_none',
        status: 412,
        detail: 'This wallet is not connected to your account. Connect it first.',
      },
      {
        http: 412,
        msg: 'protocol.venue_connection_expired: This wallet’s connection has expired.',
        code: 'trade.wallet_connection_expired',
        status: 412,
        detail: 'This wallet’s connection has expired.',
      },
    ];
    for (const c of cases) {
      const { fetcher } = answering(c.http, { error: { message: c.msg } });
      await expect(
        createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher }).assertLive(USER, OWNER),
      ).rejects.toMatchObject({
        code: c.code,
        status: c.status,
        message: c.detail,
      });
    }
  });

  it('fails closed on transport error, unknown error, garbled reply, or mismatched address', async () => {
    const netErr: typeof fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    await expect(
      createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher: netErr }).assertLive(USER, OWNER),
    ).rejects.toMatchObject({
      code: 'trade.wallet_connection_unavailable',
      status: 503,
    });

    const wrongAddr = answering(200, { result: { data: { address: OTHER, live: true, expiresAt: null } } });
    await expect(
      createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher: wrongAddr.fetcher }).assertLive(USER, OWNER),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_unavailable', status: 503 });

    const garbled = answering(200, { result: { data: { live: 'yes' } } });
    await expect(
      createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher: garbled.fetcher }).assertLive(USER, OWNER),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_unavailable', status: 503 });

    const unauth = answering(401, { error: { message: 'Authentication required' } });
    await expect(
      createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher: unauth.fetcher }).assertLive(USER, OWNER),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_unavailable', status: 503 });

    await expect(createUnconfiguredWalletConnectionGate().assertLive(USER, OWNER)).rejects.toMatchObject({
      code: 'trade.wallet_connection_unavailable',
      status: 503,
    });
    await expect(createUnconfiguredWalletConnectionGate().screenAddress(OTHER)).rejects.toMatchObject({
      code: 'trade.wallet_connection_unavailable',
      status: 503,
    });
  });

  it('ownPqAccount posts pqAccount.of with body-bound service auth svc-protocol accepts, and fails closed on a fault or another owner (J-wallet-27 #3)', async () => {
    const { fetcher, calls } = answering(200, { result: { data: { owner: OWNER, account: OTHER } } });
    await expect(
      createVenueWalletConnectionGate('http://127.0.0.1:4012', INTERNAL, { s2s: undefined, fetcher }).ownPqAccount(OWNER.toUpperCase()),
    ).resolves.toBe(OTHER);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://127.0.0.1:4012/trpc/pqAccount.of');
    expect(
      verifyServiceHeaders(calls[0]!.headers, INTERNAL, {
        rawBody: { retained: true, bytes: Buffer.from(calls[0]!.body) },
        mode: 'require',
      }),
    ).toMatchObject({ service: 'svc-trade', rejected: null });
    expect(JSON.parse(calls[0]!.body)).toEqual({ owner: OWNER });

    const none = answering(200, { result: { data: { owner: OWNER, account: null } } });
    await expect(
      createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher: none.fetcher }).ownPqAccount(OWNER),
    ).resolves.toBeNull();
    const other = answering(200, { result: { data: { owner: OTHER, account: OTHER } } });
    await expect(
      createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher: other.fetcher }).ownPqAccount(OWNER),
    ).rejects.toMatchObject({
      code: 'trade.wallet_connection_unavailable',
      status: 503,
    });
    const refused = answering(401, { error: { message: 'This procedure is callable only by another INTAFACED service' } });
    await expect(
      createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher: refused.fetcher }).ownPqAccount(OWNER),
    ).rejects.toMatchObject({
      code: 'trade.wallet_connection_unavailable',
      status: 503,
    });
  });

  it('screenAddress calls venueWallet.screen authenticated as svc-trade, admits clear replies, and fails closed on sanctions or faults (#12774)', async () => {
    const { fetcher, calls } = answering(200, { result: { data: { address: OTHER, clear: true } } });
    await createVenueWalletConnectionGate('http://127.0.0.1:4012', INTERNAL, { s2s: undefined, fetcher }).screenAddress(
      OTHER.toUpperCase(),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://127.0.0.1:4012/trpc/venueWallet.screen');
    expect(
      verifyServiceHeaders(calls[0]!.headers, INTERNAL, {
        rawBody: { retained: true, bytes: Buffer.from(calls[0]!.body) },
        mode: 'require',
      }),
    ).toMatchObject({ service: 'svc-trade', rejected: null });
    expect(JSON.parse(calls[0]!.body)).toEqual({ address: OTHER });

    const listed = answering(403, { error: { message: 'protocol.wallet_sanctioned: This wallet is on the sanctions list.' } });
    await expect(
      createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher: listed.fetcher }).screenAddress(OTHER),
    ).rejects.toMatchObject({
      code: 'trade.wallet_sanctioned',
      status: 403,
    });

    const unset = answering(412, { error: { message: 'protocol.wallet_sanctions_unset: The wallet sanctions list is not set.' } });
    await expect(
      createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher: unset.fetcher }).screenAddress(OTHER),
    ).rejects.toMatchObject({
      code: 'trade.wallet_sanctions_unset',
      status: 412,
    });

    const wrongAddr = answering(200, { result: { data: { address: OWNER, clear: true } } });
    await expect(
      createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher: wrongAddr.fetcher }).screenAddress(OTHER),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_unavailable', status: 503 });

    const garbled = answering(200, { result: { data: { clear: 'yes' } } });
    await expect(
      createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher: garbled.fetcher }).screenAddress(OTHER),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_unavailable', status: 503 });

    const netErr: typeof fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    await expect(
      createVenueWalletConnectionGate('http://p', INTERNAL, { s2s: undefined, fetcher: netErr }).screenAddress(OTHER),
    ).rejects.toMatchObject({
      code: 'trade.wallet_connection_unavailable',
      status: 503,
    });
  });

  it('UserVenueDoor fails closed outside APP_ENV dev/test when walletConnection is omitted', async () => {
    let connectCalled = 0;
    const noStepUp: StepUpCheck = { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) };
    const d = new UserVenueDoor({
      connect: async () => {
        connectCalled++;
        throw new Error('should not connect');
      },
      appEnv: 'prod',
      store: new InMemoryPreparedActionStore(),
      stepUp: noStepUp,
      builder: null,
      now: () => new Date(TEST_NOW_MS),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
      ordersPageMax: 50,
      slippageCapBps: null,
    });
    await expect(
      d.prepare(principal, { owner: OWNER, signer: { role: 'owner', address: OWNER }, intent: order(`order:${OWNER}:prod:1`) }),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_unavailable', status: 503 });
    expect(connectCalled).toBe(0);
  });
});

describe('wireUserVenue wires walletConnection from PROTOCOL_URL and fails closed in prod when blank (#12624)', () => {
  const ENV_KEYS = [
    'APP_ENV',
    'NODE_ENV',
    'INTAFACED_SCREENING_FAIL_CLOSED',
    'DATABASE_URL',
    'PGPASSWORD',
    'INTERNAL_SERVICE_SECRET',
    'JWT_ACCESS_SECRET',
    'EDGE_PRINCIPAL_SECRET',
    'IDENTITY_ADMISSION_SECRET',
    'INTERNAL_SERVICE_BODY_BIND',
    'TRADE_USER_VENUE_URL',
    'TRADE_USER_VENUE_URLS',
    'TRADE_USER_VENUE_TEST_LISTINGS',
    'TRADE_AGENT_KEY_SEED',
    'PROTOCOL_URL',
  ] as const;
  const CI_LOCAL_CHAIN_ENV = /(?:^|_)(?:RPC|BUNDLER)(?:_|$)|(?:^|_)(?:INDEXER|PROTOCOL|CHAIN)_WS_URL$|CHAIN_URL$/i;
  const saved = new Map<string, string | undefined>();
  const servers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (servers.length) await servers.pop()!();
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    saved.clear();
    vi.resetModules();
  });

  async function wireDoor(opts: { appEnv: string; protocolUrl: string }) {
    for (const k of ENV_KEYS) if (!saved.has(k)) saved.set(k, process.env[k]);
    for (const k of Object.keys(process.env)) {
      if (CI_LOCAL_CHAIN_ENV.test(k)) {
        if (!saved.has(k)) saved.set(k, process.env[k]);
        delete process.env[k];
      }
    }
    process.env.APP_ENV = opts.appEnv;
    delete process.env.INTAFACED_SCREENING_FAIL_CLOSED;
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = 'postgres://svc_trade@127.0.0.1:5432/svc_trade_test';
    process.env.PGPASSWORD = 'unit-pass-not-a-secret-0123456789';
    process.env.INTERNAL_SERVICE_SECRET = '1'.repeat(64);
    process.env.JWT_ACCESS_SECRET = '2'.repeat(64);
    process.env.EDGE_PRINCIPAL_SECRET = '3'.repeat(64);
    process.env.IDENTITY_ADMISSION_SECRET = '4'.repeat(64);
    process.env.INTERNAL_SERVICE_BODY_BIND = 'require';
    process.env.TRADE_USER_VENUE_URL = 'http://127.0.0.1:1';
    process.env.TRADE_USER_VENUE_URLS = '';
    process.env.TRADE_USER_VENUE_TEST_LISTINGS = '';
    process.env.TRADE_AGENT_KEY_SEED = 'a'.repeat(64);
    process.env.PROTOCOL_URL = opts.protocolUrl;

    vi.resetModules();
    const { wireUserVenue } = await import('./wire.js');
    const app = Fastify({ logger: false });
    const sql = (() => Promise.resolve([])) as never;
    const wiring = wireUserVenue({
      app,
      sql,
      bus: { publish: async () => ({}) as never },
      stepUp: { require: async () => undefined } as never,
      perks: { perksOf: async () => ({ tier: 'regular', feeDiscountBps: 0 }) } as never,
    });
    servers.push(() => app.close());
    return wiring.userVenue!;
  }

  it('refuses prepare via svc-protocol when PROTOCOL_URL is set, before dialing the venue', async () => {
    let checked = 0;
    const protocol: Server = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/trpc/venueWallet.check') {
        checked++;
        res.writeHead(412, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'protocol.venue_connection_none: This wallet is not connected to your account.' } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((ok) => protocol.listen(0, '127.0.0.1', ok));
    const addr = protocol.address();
    if (!addr || typeof addr === 'string') throw new Error('expected TCP address');
    servers.push(() => new Promise<void>((ok, fail) => protocol.close((err) => (err ? fail(err) : ok()))));

    const door = await wireDoor({ appEnv: 'test', protocolUrl: `http://127.0.0.1:${addr.port}` });
    await expect(
      door.prepare(principal, { owner: OWNER, signer: { role: 'owner', address: OWNER }, intent: order(`order:${OWNER}:wire:1`) }),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_none', status: 412 });
    expect(checked).toBe(1);
  });

  it('fails closed in prod when PROTOCOL_URL is blank', async () => {
    const door = await wireDoor({ appEnv: 'prod', protocolUrl: '' });
    await expect(
      door.prepare(principal, { owner: OWNER, signer: { role: 'owner', address: OWNER }, intent: order(`order:${OWNER}:wire:2`) }),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_unavailable', status: 503 });
  });

  it('refuses a withdrawal to a sanctioned destination via venueWallet.screen before dialing the venue (#12774)', async () => {
    let checked = 0;
    let screened = 0;
    const protocol: Server = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/trpc/venueWallet.check') {
        checked++;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ result: { data: { address: OWNER, live: true, expiresAt: '2026-12-03T12:00:00.000Z' } } }));
        return;
      }
      if (req.method === 'POST' && req.url === '/trpc/venueWallet.screen') {
        screened++;
        res.writeHead(403, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'protocol.wallet_sanctioned: This wallet is on the sanctions list.' } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((ok) => protocol.listen(0, '127.0.0.1', ok));
    const addr = protocol.address();
    if (!addr || typeof addr === 'string') throw new Error('expected TCP address');
    servers.push(() => new Promise<void>((ok, fail) => protocol.close((err) => (err ? fail(err) : ok()))));

    const door = await wireDoor({ appEnv: 'test', protocolUrl: `http://127.0.0.1:${addr.port}` });
    await expect(
      door.prepare(principal, {
        owner: OWNER,
        signer: { role: 'owner', address: OWNER },
        intent: {
          kind: 'withdraw',
          asset: withdrawalAssetOf({}, 'USDC'),
          amount: a('10'),
          destination: OTHER,
          withdrawalKey: `withdraw:${OWNER}:wire:sanctioned`,
        },
      }),
    ).rejects.toMatchObject({ code: 'trade.wallet_sanctioned', status: 403 });
    expect(checked).toBe(1);
    expect(screened).toBe(1);
  });
});
