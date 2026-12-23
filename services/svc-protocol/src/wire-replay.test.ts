import Fastify from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Address } from 'viem';
import { z } from 'zod';
import { SCOPES, type Principal, type Scope } from '@intafaced/auth';
import { edgeTrustFromEnv } from '@intafaced/config';
import { createEdgeContext, encodePrincipal, procedureCallers, signPrincipalHeader } from '@intafaced/contracts';
import type { Env } from './env.js';
import { ProtocolChain } from './chain/client.js';
import { SessionRelay } from './session/relay.js';
import { createProtocolRouter } from './router.js';
import { representationFromSetting } from './representation/representation.js';
import { PostgresRepresentationStore } from './representation/representation.pg.js';
import { walletSessionFromSetting } from './address-book/session.js';
import { PostgresAddressBookStore } from './address-book/book.pg.js';
import { venueConnectionTtlFromSetting, walletSanctionsFromSetting } from './venue-wallet/connection.js';
import { PostgresVenueConnectionStore } from './venue-wallet/connection.pg.js';
import { embeddedWalletFromSetting } from './embedded-wallet/provider.js';
import { PostgresEmbeddedWalletStore } from './embedded-wallet/embedded.pg.js';
import { chainIsMainnet, loadNetworkRegistry, networksRegistryPathFromSetting } from './networks/registry.js';

const SECRET = 'a-protocol-wire-replay-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const ENV_SOURCE: NodeJS.ProcessEnv = {
  APP_ENV: 'test',
  SERVICE_NAME: 'svc-protocol',
  DATABASE_URL: 'postgres://replay:replay@localhost:5432/replay',
  DATABASE_POOL_MAX: '1',
  EDGE_PRINCIPAL_SECRET: SECRET,
  PROTOCOL_CHAIN_ID: '31337',
  PROTOCOL_RPC_URL: 'http://127.0.0.1:8545',
  PROTOCOL_ENTRYPOINT_ADDRESS: '0x0000000071727De22E5E9d8BAf0edAc6f37da032',
};

async function loadBlankEnv(): Promise<Env> {
  const saved = process.env;
  process.env = { ...ENV_SOURCE };
  try {
    return (await import('./env.js')).env;
  } finally {
    process.env = saved;
  }
}
const env = await loadBlankEnv();
const APP_ENV = ENV_SOURCE.APP_ENV;

function stub(name: string): never {
  const target = function () {};
  return new Proxy(target, {
    get(_t, prop) {
      if (prop === 'then' || typeof prop === 'symbol') return undefined;
      return stub(`${name}.${prop}`);
    },
    apply() {
      throw new Error(`replay stub: ${name}`);
    },
    construct() {
      throw new Error(`replay stub: new ${name}`);
    },
  }) as never;
}

export function createReplayProtocolRouter() {
  const sql = stub('sql');
  const chain = new ProtocolChain({
    chainId: env.PROTOCOL_CHAIN_ID,
    rpcUrl: env.PROTOCOL_RPC_URL,
    entryPoint: env.PROTOCOL_ENTRYPOINT_ADDRESS as Address,
    factory: env.PROTOCOL_FACTORY_ADDRESS as Address,
    implementation: env.PROTOCOL_IMPLEMENTATION_ADDRESS as Address,
    tokenFactory: env.PROTOCOL_TOKEN_FACTORY_ADDRESS as Address,
  });
  Object.defineProperty(chain, 'client', { value: stub('chain.client') });
  const relay = new SessionRelay();
  const relayEnabled = env.PROTOCOL_RELAY_ENABLED;
  const representationSetting = representationFromSetting(env.PROTOCOL_REPRESENTATION_VERSION, env.PROTOCOL_REPRESENTATION_TEXT, APP_ENV);
  const walletSessionSetting = walletSessionFromSetting(
    env.PROTOCOL_WALLET_SESSION_SECRET,
    env.PROTOCOL_WALLET_SESSION_TTL_SECONDS,
    env.PROTOCOL_WALLET_SESSION_ORIGINS,
    APP_ENV,
  );
  const venueConnectionTtl = venueConnectionTtlFromSetting(env.PROTOCOL_VENUE_CONNECTION_TTL_SECONDS, APP_ENV);
  const walletSanctions = walletSanctionsFromSetting(env.PROTOCOL_WALLET_SANCTIONS, APP_ENV);
  const embeddedWalletSetting = embeddedWalletFromSetting(
    env.PROTOCOL_EMBEDDED_WALLET_PROVIDER,
    env.PROTOCOL_EMBEDDED_WALLET_TEST_URL,
    APP_ENV,
  );
  const networksRegistryPath = networksRegistryPathFromSetting(env.PROTOCOL_TEST_NETWORKS_REGISTRY, APP_ENV);
  const loadNetworks = () => loadNetworkRegistry(networksRegistryPath);
  return createProtocolRouter({
    chain,
    relay,
    relayEnabled: () => relayEnabled,
    ammFactoryAddress: () => env.PROTOCOL_AMM_FACTORY_ADDRESS as `0x${string}`,
    p2pEscrow: () => ({
      escrow: env.PROTOCOL_P2P_ESCROW_ADDRESS as `0x${string}`,
      judge: env.PROTOCOL_P2P_ESCROW_JUDGE_ADDRESS as `0x${string}`,
      mainnet: chainIsMainnet(env.PROTOCOL_CHAIN_ID, loadNetworks()),
    }),
    priceSetting: () =>
      env.PROTOCOL_PRICE_USD_TOKENS && env.PROTOCOL_PRICE_MIN_RESERVE_USD !== null
        ? { usdTokens: env.PROTOCOL_PRICE_USD_TOKENS, minReserveUsd: env.PROTOCOL_PRICE_MIN_RESERVE_USD }
        : null,
    representation: { store: new PostgresRepresentationStore(sql), setting: () => representationSetting },
    addressBook: {
      store: new PostgresAddressBookStore(sql),
      session: () => walletSessionSetting,
      maxContacts: () => env.PROTOCOL_ADDRESS_BOOK_MAX_CONTACTS,
      maxGroups: () => env.PROTOCOL_WALLET_GROUPS_MAX,
    },
    venueWallet: {
      store: new PostgresVenueConnectionStore(sql),
      session: () => walletSessionSetting,
      ttlSeconds: () => venueConnectionTtl,
      sanctions: () => walletSanctions,
    },
    embeddedWallet: { store: new PostgresEmbeddedWalletStore(sql), setting: () => embeddedWalletSetting },
  });
}

async function serve() {
  const edgeContext = createEdgeContext({ secret: env.EDGE_PRINCIPAL_SECRET, ...edgeTrustFromEnv(env), serviceName: env.SERVICE_NAME });
  const app = Fastify({ maxParamLength: 5_000, genReqId: () => 'req-replay' });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: { router: createReplayProtocolRouter(), createContext: ({ req }: { req: unknown }) => edgeContext(req as never) },
  });
  await app.ready();
  return app;
}

interface Caller {
  readonly scopes: readonly Scope[] | null;
  readonly tier: 'none' | 'basic' | 'full';
  readonly mfa: boolean;
  readonly region: string;
}

function headers(caller: Caller): Record<string, string> {
  if (caller.scopes === null) return { 'x-intafaced-region': caller.region };
  const principal = {
    sub: USER,
    userId: USER,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: caller.scopes,
    tier: caller.tier,
    mfa: caller.mfa,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  } as Principal;
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, caller.region),
    'x-intafaced-region': caller.region,
  };
}

const CALLERS: ReadonlyArray<[string, Caller]> = [
  ['anon', { scopes: null, tier: 'none', mfa: false, region: 'DE' }],
  ['no-scope', { scopes: [], tier: 'basic', mfa: false, region: 'DE' }],
  ['all', { scopes: [...SCOPES], tier: 'full', mfa: true, region: 'DE' }],
  ['all-US', { scopes: [...SCOPES], tier: 'full', mfa: true, region: 'US' }],
];

type Json = { [k: string]: unknown };

const PATTERN_TRIES = [
  '0x' + 'a'.repeat(40),
  '0x' + 'a'.repeat(64),
  '0x' + 'a'.repeat(130),
  '0x',
  '1.50',
  '1',
  '1.5',
  'BTC',
  'USDC',
  'DE',
  'placeholder',
  ID,
  '2026-01-01',
  '2026-01-01T00:00:00Z',
  'a-b',
  'A',
];

function sample(schema: unknown, depth = 0): unknown {
  if (typeof schema !== 'object' || schema === null || depth > 8) return null;
  const s = schema as Json;
  if ('const' in s) return s.const;
  if (Array.isArray(s.enum)) return s.enum[0];
  for (const k of ['anyOf', 'oneOf', 'allOf'] as const) {
    if (Array.isArray(s[k])) {
      const options = (s[k] as Json[]).filter((o) => o.type !== 'null');
      if (k === 'allOf') return Object.assign({}, ...options.map((o) => sample(o, depth + 1)));
      return sample(options[0] ?? s[k][0], depth + 1);
    }
  }
  const type = Array.isArray(s.type) ? (s.type as string[]).find((t) => t !== 'null') : s.type;
  switch (type) {
    case 'object': {
      const props = (s.properties ?? {}) as Record<string, unknown>;
      const out: Json = {};
      for (const key of (s.required ?? []) as string[]) out[key] = sample(props[key], depth + 1);
      return out;
    }
    case 'array':
      return typeof s.minItems === 'number' && s.minItems > 0 ? Array.from({ length: s.minItems }, () => sample(s.items, depth + 1)) : [];
    case 'integer':
    case 'number':
      return typeof s.minimum === 'number' ? s.minimum : typeof s.exclusiveMinimum === 'number' ? s.exclusiveMinimum + 1 : 1;
    case 'boolean':
      return true;
    case 'string': {
      if (s.format === 'uuid') return ID;
      if (s.format === 'date-time') return '2026-01-01T00:00:00Z';
      if (s.format === 'date') return '2026-01-01';
      if (s.format === 'email') return 'a@example.com';
      if (s.format === 'uri' || s.format === 'url') return 'https://example.com/';
      if (typeof s.pattern === 'string') {
        const re = new RegExp(s.pattern as string, 'u');
        return PATTERN_TRIES.find((t) => re.test(t)) ?? 'x';
      }
      const min = typeof s.minLength === 'number' ? s.minLength : 1;
      const max = typeof s.maxLength === 'number' ? s.maxLength : Infinity;
      return 'placeholder'.length <= max ? 'placeholder'.padEnd(min, 'x') : 'x'.repeat(Math.max(1, min));
    }
    default:
      return null;
  }
}

type Proc = { _def: { type: 'query' | 'mutation' | 'subscription'; inputs: unknown[] } };

function sampleInput(proc: Proc): unknown {
  const input = proc._def.inputs[0];
  if (input === undefined) return undefined;
  try {
    return sample(z.toJSONSchema(input as z.ZodType, { io: 'input', unrepresentable: 'any' }));
  } catch {
    return {};
  }
}

const EXPECTED_CALLER_GROUPS: ReadonlyArray<[Record<string, unknown>, readonly string[]]> = [
  [
    { caller: 'scope', type: 'mutation' },
    [
      'embeddedWallet.backedUp',
      'embeddedWallet.create',
      'pqAccount.evmMovePrepare',
      'pqAccount.evmMoveSend',
      'pqAccount.passkeyRemovePrepare',
      'pqAccount.passkeyRemoveSend',
      'pqAccount.prepare',
      'pqAccount.tradingKeyApprove',
      'pqAccount.tradingKeyPrepare',
      'pqAccount.turnOn',
      'pqAccount.withdrawalAddressPrepare',
      'pqAccount.withdrawalAddressSend',
      'pqAccount.withdrawPrepare',
      'pqAccount.withdrawSend',
      'venueWallet.authorize',
      'venueWallet.challenge',
      'venueWallet.disconnect',
      'venueWallet.open',
    ],
  ],
  [
    { caller: 'jurisdiction', type: 'query' },
    [
      'amm.pairs',
      'buildSessionGrant',
      'buildSessionRevoke',
      'chainStatus',
      'escrow.build',
      'escrow.deal',
      'escrow.status',
      'portfolio.read',
      'predictAddress',
      'representation.status',
      'sessions.list',
    ],
  ],
  [
    { caller: 'jurisdiction', type: 'mutation' },
    [
      'addressBook.addContact',
      'addressBook.createGroup',
      'addressBook.group',
      'addressBook.list',
      'addressBook.removeContact',
      'addressBook.removeGroup',
      'representation.accept',
      'walletSession.challenge',
      'walletSession.open',
    ],
  ],
  [
    { caller: 'scope', type: 'query' },
    [
      'embeddedWallet.read',
      'embeddedWallet.status',
      'pqAccount.status',
      'pqAccount.withdrawalAddresses',
      'testGift.status',
      'venueWallet.status',
    ],
  ],
  [
    { caller: 'service', type: 'mutation' },
    ['embeddedWallet.outcome', 'embeddedWallet.spend', 'pqAccount.of', 'venueWallet.check', 'venueWallet.screen'],
  ],
  [{ caller: 'public', type: 'query' }, ['deployments.list', 'health']],
];

const PROFILES: Record<string, Record<string, string>> = {
  P0: { '400:BAD_REQUEST': 'wt:all', '403:denied.region_blocked': 'all-US', '412:protocol.wallet_session_unset': 'all|anon|no-scope' },
  P1: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(protocol:read)': 'no-scope',
    '412:protocol.pq_account_unset': 'all',
  },
  P2: {
    '400:BAD_REQUEST': 'all|wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(protocol:read)': 'no-scope',
  },
  P3: { '401:UNAUTHORIZED': 'all|all-US|anon|no-scope|wt:all' },
  P4: { '400:BAD_REQUEST': 'all|anon|no-scope|wt:all', '403:denied.region_blocked': 'all-US' },
  P5: {
    '401:UNAUTHORIZED': 'anon',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(protocol:read)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all|wt:all',
  },
  P6: { '200:OK': 'all|anon|no-scope|wt:all', '403:denied.region_blocked': 'all-US' },
  P7: { '400:BAD_REQUEST': 'wt:all', '403:denied.region_blocked': 'all-US', '412:protocol.escrow_not_deployed': 'all|anon|no-scope' },
  P8: {
    '200:OK': 'all|wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(protocol:read)': 'no-scope',
  },
  P9: { '400:BAD_REQUEST': 'wt:all', '403:denied.region_blocked': 'all-US', '412:compliance.representation_unset': 'all|anon|no-scope' },
  P10: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(protocol:read)': 'no-scope',
    '500:INTERNAL_SERVER_ERROR': 'all',
  },
  P11: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(protocol:read)': 'no-scope',
    '412:protocol.wallet_session_unset': 'all',
  },
  P12: { '403:denied.region_blocked': 'all-US', '412:PRECONDITION_FAILED': 'all|anon|no-scope|wt:all' },
  P13: { '400:BAD_REQUEST': 'wt:all', '404:NOT_FOUND': 'all|all-US|anon|no-scope' },
  P14: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(protocol:read)': 'no-scope',
    '412:wallet.embedded_provider_unset': 'all',
  },
  P15: {
    '400:BAD_REQUEST': 'wt:all',
    '401:UNAUTHORIZED': 'anon',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(protocol:read)': 'no-scope',
    '412:wallet.node_unset': 'all',
  },
  P16: { '200:OK': 'all|all-US|anon|no-scope|wt:all' },
  P17: { '400:BAD_REQUEST': 'wt:all', '403:denied.region_blocked': 'all-US', '412:PRECONDITION_FAILED': 'all|anon|no-scope' },
  P18: {
    '401:UNAUTHORIZED': 'anon',
    '403:denied.region_blocked': 'all-US',
    '403:scope.denied(protocol:read)': 'no-scope',
    '412:protocol.pq_account_unset': 'all|wt:all',
  },
  P19: { '400:BAD_REQUEST': 'wt:all', '403:denied.region_blocked': 'all-US', '503:protocol.chain_unreachable': 'all|anon|no-scope' },
};

const DOORS: Record<string, readonly string[]> = {
  P0: [
    'addressBook.addContact',
    'addressBook.createGroup',
    'addressBook.group',
    'addressBook.list',
    'addressBook.removeContact',
    'addressBook.removeGroup',
    'walletSession.challenge',
    'walletSession.open',
  ],
  P1: [
    'pqAccount.evmMovePrepare',
    'pqAccount.passkeyRemovePrepare',
    'pqAccount.prepare',
    'pqAccount.turnOn',
    'pqAccount.withdrawPrepare',
    'pqAccount.withdrawalAddressPrepare',
  ],
  P2: [
    'pqAccount.evmMoveSend',
    'pqAccount.passkeyRemoveSend',
    'pqAccount.tradingKeyApprove',
    'pqAccount.tradingKeyPrepare',
    'pqAccount.withdrawSend',
    'pqAccount.withdrawalAddressSend',
  ],
  P3: ['embeddedWallet.outcome', 'embeddedWallet.spend', 'pqAccount.of', 'venueWallet.check', 'venueWallet.screen'],
  P4: ['buildSessionGrant', 'buildSessionRevoke', 'predictAddress'],
  P5: ['embeddedWallet.backedUp', 'embeddedWallet.status', 'venueWallet.status'],
  P6: ['chainStatus', 'escrow.status'],
  P7: ['escrow.build', 'escrow.deal'],
  P8: ['pqAccount.status', 'testGift.status'],
  P9: ['representation.accept', 'representation.status'],
  P10: ['venueWallet.authorize', 'venueWallet.disconnect'],
  P11: ['venueWallet.challenge', 'venueWallet.open'],
  P12: ['amm.pairs'],
  P13: ['deployments.list'],
  P14: ['embeddedWallet.create'],
  P15: ['embeddedWallet.read'],
  P16: ['health'],
  P17: ['portfolio.read'],
  P18: ['pqAccount.withdrawalAddresses'],
  P19: ['sessions.list'],
};

function sigOf(status: number, body: string): string {
  if (!body) return `${status}:empty`;
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return `${status}:raw`;
  }
  if (b && typeof b === 'object' && !Array.isArray(b)) {
    if (b.error && typeof b.error === 'object') {
      const err = b.error as {
        code?: unknown;
        message?: string;
        data?: { code?: unknown; intafacedCode?: unknown; cause?: { code?: unknown } };
      };
      const code = err.data?.cause?.code ?? err.data?.intafacedCode ?? err.data?.code ?? err.code;
      const scope = /Scope "([^"]+)" is required/.exec(String(err.message ?? ''));
      return scope ? `${status}:${String(code)}(${scope[1]})` : `${status}:${String(code)}`;
    }
    if ('code' in b) return `${status}:${String(b.code)}`;
    if (typeof b.error === 'string') return `${status}:${b.error}`;
    if (b.reached && typeof b.reached === 'object') {
      const r = b.reached as { method?: string };
      const hdrs = Array.isArray(b.headers) ? (b.headers as string[]) : [];
      return `${status}:proxied(${String(r.method)}${hdrs.includes('x-intafaced-principal') ? '+p' : ''})`;
    }
    if ('result' in b || 'ok' in b || 'ready' in b || 'status' in b) return `${status}:OK`;
  }
  return `${status}:json`;
}

function expandProfiles(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [pid, calls] of Object.entries(DOORS)) {
    const row: Record<string, string> = {};
    for (const [sig, keys] of Object.entries(PROFILES[pid]!)) for (const k of keys.split('|')) row[k] = sig;
    for (const call of calls) out[call] = row;
  }
  return out;
}

function expandCallers() {
  return EXPECTED_CALLER_GROUPS.flatMap(([meta, paths]) => paths.map((path) => ({ path, ...meta }))).sort((a, b) =>
    a.path.localeCompare(b.path),
  );
}

async function send(
  app: Awaited<ReturnType<typeof serve>>,
  method: string,
  url: string,
  payload: string | undefined,
  h: Record<string, string>,
) {
  const res = await app.inject({
    method: method as 'GET',
    url,
    headers: payload === undefined ? h : { ...h, 'content-type': 'application/json' },
    ...(payload === undefined ? {} : { payload }),
  });
  return sigOf(res.statusCode, res.body);
}

async function replay() {
  const r = createReplayProtocolRouter();
  const anyRouter: AnyRouter = r;
  const procedures: Record<string, Proc> = anyRouter._def.procedures;
  const answers: Record<string, Record<string, string>> = {};
  const app = await serve();
  try {
    for (const path of Object.keys(procedures).sort()) {
      const proc = procedures[path]!;
      if (proc._def.type === 'subscription') continue;
      const valid = sampleInput(proc) ?? null;
      const query = proc._def.type === 'query';
      const ask = (input: unknown, caller: Caller) => {
        const url = `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`;
        const payload = query ? undefined : input === undefined ? '' : JSON.stringify(input);
        return send(app, query ? 'GET' : 'POST', url, payload, headers(caller));
      };
      const row: Record<string, string> = {};
      for (const [callerName, caller] of CALLERS) row[callerName] = await ask(valid, caller);
      const allCaller = CALLERS.find(([n]) => n === 'all')![1];
      row['wt:all'] = await ask(7, allCaller);
      answers[path] = row;
    }
  } finally {
    await app.close();
  }
  return { callers: procedureCallers(r as never), answers };
}

describe('the wire replay: svc-protocol enforces every procedure caller and policy', () => {
  let saved: NodeJS.ProcessEnv;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-19T00:00:00.000Z') });
    saved = process.env;
    process.env = { ...ENV_SOURCE };
  });
  afterEach(() => {
    process.env = saved;
    vi.useRealTimers();
  });

  it('every procedure enforces its caller table, region block, scopes, fail-closed posture, and input validation', async () => {
    const now = await replay();
    expect(now.callers).toEqual(expandCallers());
    const expected = expandProfiles();
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(expected).sort());
    const diffs = Object.entries(expected).flatMap(([call, row]) =>
      Object.entries(row)
        .filter(([k, want]) => now.answers[call]?.[k] !== want)
        .map(([k, want]) => `${call} ${k}: want ${want}, got ${now.answers[call]?.[k] ?? 'MISSING'}`),
    );
    expect(diffs).toEqual([]);
  }, 300_000);
});
