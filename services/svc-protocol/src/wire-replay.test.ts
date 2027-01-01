import Fastify from 'fastify';
import type { AnyRouter } from '@trpc/server';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Address } from 'viem';
import { z } from 'zod';
import { SCOPES, type Principal, type Scope } from '@intafaced/auth';
import { edgeTrustFromEnv } from '@intafaced/config';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { procedureCallers } from '@intafaced/contracts/trpc';
import type { Env } from './env.js';
import { ProtocolChain } from './chain/client.js';
import { SessionRelay } from './session/relay.js';
import { createProtocolRouter } from './router.js';
import { representationFromSetting } from './representation/representation.js';
import { PostgresRepresentationStore } from './representation/representation.pg.js';
import { walletSessionFromSetting } from './address-book/session.js';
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

type Samples = { readonly sample: string; readonly 'sample-nulls': string };

function nulls(valid: unknown): unknown {
  return valid !== null && typeof valid === 'object' && !Array.isArray(valid)
    ? Object.fromEntries(Object.keys(valid).map((k) => [k, null]))
    : null;
}

function samplesOf(valid: unknown): Samples {
  return { sample: JSON.stringify(valid ?? null), 'sample-nulls': JSON.stringify(nulls(valid)) };
}

function inputs(samples: Samples): Array<[string, unknown]> {
  return [
    ['absent', undefined],
    ['null', null],
    ['wrong-type', 7],
    ['empty', {}],
    ['sample', JSON.parse(samples.sample)],
    ['sample-nulls', JSON.parse(samples['sample-nulls'])],
  ];
}

type Answer = { status: number; body: string };

interface Golden {
  readonly callers: unknown;
  readonly inputs: Record<string, Samples>;
  readonly answers: Record<string, Record<string, Answer>>;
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
  return { status: res.statusCode, body: res.body.replace(/"stack":"(?:[^"\\]|\\.)*"/g, '"stack":"<stack>"') };
}

async function replay(recorded: Golden['inputs'] | null): Promise<Golden> {
  const r = createReplayProtocolRouter();
  const anyRouter: AnyRouter = r;
  const procedures: Record<string, Proc> = anyRouter._def.procedures;
  const answers: Golden['answers'] = {};
  const samples: Golden['inputs'] = {};
  const app = await serve();
  try {
    for (const path of Object.keys(procedures).sort()) {
      const proc = procedures[path]!;
      if (proc._def.type === 'subscription') continue;
      samples[path] = recorded?.[path] ?? samplesOf(sampleInput(proc));
      const query = proc._def.type === 'query';
      for (const [inputName, input] of inputs(samples[path]))
        for (const [callerName, caller] of CALLERS) {
          const url = `/trpc/${path}${query && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`;
          const payload = query ? undefined : input === undefined ? '' : JSON.stringify(input);
          (answers[path] ??= {})[`${inputName} ${callerName}`] = await send(app, query ? 'GET' : 'POST', url, payload, headers(caller));
        }
    }
  } finally {
    await app.close();
  }
  return { callers: procedureCallers(r as never), inputs: samples, answers };
}

function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

function digestOf(v: unknown): string {
  return createHash('sha256').update(canonicalJson(v)).digest('hex');
}

const EXPECTED_CALLERS_SHA256 = '626d525b7f16a2a45b2e4bf386f58c91157638d14fca24533888e907225c6538';
const EXPECTED_INPUTS_SHA256 = 'a7dbb7ab56faec66ec5657264b65fc199779c3e059306857ff03f0abe2254161';
const EXPECTED_DOOR_SHA256: Record<string, string> = {
  'amm.pairs': '7c31eb100f7966230e736fc8e284ccbbb402d142b7629a3e8bd4988269c65e60',
  buildSessionGrant: '0b1641097fea5ffe5cb64daae37d83320053f57b1eef4fb195c464b781e8f36b',
  buildSessionRevoke: 'ab5edd7be1a39b2ea5caf5ac676e78fa3067dfd5e34ee85e506757bd77286b73',
  chainStatus: '102042f4a6e48e89eccc99152b252807562e23b624ba02f5149c2d2f93026b8e',
  'deployments.list': '7b42af32ec203e6b643388b616e5f44722e5f9868181671dbc9010692ede1901',
  'embeddedWallet.again': '1e213406dfbc0b2c7a39f37a385c5904a42b0f950bb16b055d22ac654aa7d183',
  'embeddedWallet.backedUp': '3662a175e5d4e21e0a2634b651b5fb345404cc15b7ff134150574eb28847a987',
  'embeddedWallet.close': '7bdb1f9e5f259f4b6f73116a3e260e235a575f403c2b3ed2b0d76fedf04afe57',
  'embeddedWallet.create': 'e04e8f3f0ab8e7b18a6e8d824355a1a5af310559c37e6b12dfa0b57c74d7709d',
  'embeddedWallet.handedIn': 'fd3ec3f8d436245f64777b275957b3e195c5052e6bd78600bbdbf9d93f0cd538',
  'embeddedWallet.maySign': '9a8769d2ec2707b214dd5ee880216411303ccdd17bb9e3d8561babb12618b251',
  'embeddedWallet.open': '809e83be853edbd086d11f0294e151edfeee5c71852c553a739a6fe7217e7b60',
  'embeddedWallet.outcome': 'c7f8759f456bb761d992e928787ef36418897f5b157ae5ea22f4fda23430b74a',
  'embeddedWallet.read': '8d82b2602989ecbed1a1c54be0f3b10ac2dd795456bbcd6b22daf07fc94a6dc8',
  'embeddedWallet.readAll': '8dab12d6ee2eaad2873f863a9a83ee8860fce2a9f3add59bd0f7a36a7fc9d76f',
  'embeddedWallet.send': 'ea0020579b480c42bbcee7045d560cd09b9d5e3b7276bf79ca40a429118ed407',
  'embeddedWallet.spend': '42b116a8766bbd3845707c9e8fc07ff3b8cd8feaf51587d8d4593bb3d801927d',
  'embeddedWallet.status': '5c0bd9c25cbdb82657ce8fcb366ed95f5507afe717565276d4971e2fd109f687',
  'embeddedWallet.ticket': '30aa11347c2f6e1cf61a37ab1aaa0e3eed6ef2ceaa838f5eb41e234e2d158c60',
  'escrow.build': '1a6111cd3a8e15941ea4032f72f30e2e7f1e9e1e6b5fbbe397ca053539eaba28',
  'escrow.deal': '3677841d7baae5ce78a4f77456b41e4f80ffc75c6281d07e89f7ac1c7351648f',
  'escrow.status': 'd93609b951ae1273f29f63435f5c799c5f7a44b2fd2851febdf76993ff2183f3',
  health: '10fd76f82978950969a295ccff730821ce2a4bbf2aa91d4b5f5baad1fbebda5c',
  'portfolio.read': '3ef399d169a97a5c6aed70001add59c82d3a72ec0c98d75c93c657791dc9a3d8',
  'pqAccount.evmMovePrepare': '8580085f05220ced25295e9121fcd70196e30eedc81a4573c5cf29dc77a771df',
  'pqAccount.evmMoveSend': '269734e9f4c608c0170140e2cca4d3d89c7f472be7a08605e388245cdf3f78c1',
  'pqAccount.of': '93a2a8f15f2edaeabeb20e18d1c6336d0a297a5b294a10c14baf2c3710453b8a',
  'pqAccount.passkeyRemovePrepare': '858a62e8f3f77c33961b2d3c4d9e2fc220b838a8bfe34347ef12992170818ebc',
  'pqAccount.passkeyRemoveSend': 'd0325d575ed9ed292b10b14b40de3b99d8f874726366740a5d1d1cbef88b0f68',
  'pqAccount.prepare': '563af110c2cf98866115e03bc2ccb4efb2d740ac281ebd46f022c8c0416e1468',
  'pqAccount.status': 'a9c3e5c70a41fa0fd19ac0ae4a09d0923d83c0cf9c43997f7adef2d2d6031571',
  'pqAccount.tradingKeyApprove': '26da13d9a2782c1243be9969f6d0412a92f77e8c91ded261b4eb03db2a9f842b',
  'pqAccount.tradingKeyPrepare': '29787cde49095a92b315ffc15fbe903ae9a83132c67f3c679fce6683f8da0133',
  'pqAccount.turnOn': '97ae58d250c02ed851d1878242a06ea82fb090d9aeeb82e6208b8789f2242f3c',
  'pqAccount.withdrawPrepare': 'faaec31e1770be18ad48a4cc4e16af52391a7b0f1f979e00933b51dc998fc6a4',
  'pqAccount.withdrawSend': '04533c194a98e97ffb8dd03e9ad12943492abc787841b80467a74286b9d5f19d',
  'pqAccount.withdrawalAddressPrepare': '9a5075d20ae4ca1591bf424d8ca0b79d9f757390d2b77f18459f43dfe3c59c1d',
  'pqAccount.withdrawalAddressSend': 'c658fcb7880aaae8ce08e50daa1b1932d8602955f6922abf4e81760f0a58d18b',
  'pqAccount.withdrawalAddresses': 'b9c9006563ab50fb77c2cc1ad6590e7c377ee41e1ce69663cc232611013ec43c',
  predictAddress: 'c9390fd3921731e34b1294ec53840125b9dbcdc62cee0ec0bfeb11324458b899',
  'protectedAccount.asking': '99beae147efc4e11f806b7af291623880a4a222768961e22692cfdfead2e25a7',
  'protectedAccount.check': '8b73ddeabba6096ab3963b08c810121a01f2204a1fed4c0eb6a1d5dc775b4209',
  'protectedAccount.fill': '1b6c517154df8934dd11295127c94fc1d39a4cb49d3482e9aed8e4e0b16bba2e',
  'protectedAccount.follow': 'c3030e5bed39d588bbf88c22c610cad92426231dc60ee1fd54e849ec78650d3a',
  'protectedAccount.followed': 'c349287d8c3dd2eda0cae551c928ec62dcf5fc93fd4df75f6f364724e41475ba',
  'protectedAccount.held': '4d0dc5c67bff1fdb934de09d11f00077c401932b0a65d277d1df55cae91c3c5d',
  'protectedAccount.landed': '6f72c880fbf6d9de5f9fc980e16756695d252dbd8b541e055b246bd2ea9d2b28',
  'protectedAccount.look': '41796b493685b41a03e6112a0250729a4471c362e0c59215c2ad1a5e3dcdc2dd',
  'protectedAccount.paid': '1b616c97d075b44987af11998259f9ceb1216f21ee2da1275c1591feb373108c',
  'protectedAccount.send': 'd488a4ad75c05a2b7c181565c3c4555bf585bc03a28d178357b558fe880d089f',
  'protectedAccount.stays': '1e7ab623b840b4684433ba165e1fe40e6785389907c4ba1a19514791fa60c30b',
  'protectedAccount.unfollow': 'c149c53dc7212698e6693204913dc56bd839b05918f0e5107450f517bdb49eb7',
  'protectedAccount.vouch': '0af7c9adba49256aa71280233c1c32d2feb4626423fd3e876b96d3ccec51cb88',
  'protectedAccount.vouched': '83fd02dc5274a9f1700abbf169fbc7dcd3880af61ade6c0c9fecf0e35cfd867c',
  'protectedAccount.where': '2e8d0b6579c0d72bca94494d2739f5cba956e7b7e8cdff63137c084bad894dd6',
  'representation.accept': '87fd15739ee19fc96c2889ce588acfaa22c2ec8a9ba6fa580a2453f20b679bde',
  'representation.status': 'e3b60bdc8baaf188aae1c8414808e0d05a8c7b3ce0e211d74c48834366315b7e',
  'sessions.list': '51dedae678d3db3100fe0f09fc08efdb73a5fb9af037811bdc787bc138e464fa',
  'testGift.status': 'c8657a982a5ce2b6326f8c809c634c2322129a3884c93be470216ea94e224b84',
  'venueWallet.authorize': '4ae46f838e3e17625f5db63e74a28d623a8054e2be1a654a14a2bfba3577991f',
  'venueWallet.challenge': '947d206aa7837c084dc168b324d55bbd764ff86f7113134182f5a79cd5093240',
  'venueWallet.check': '899a076a23117d0c76d1159087ddc02c6d3cb76d25d54240635248114a60506f',
  'venueWallet.disconnect': '40f8d6c20dbe539fd9652a90d5061ffdd3b09fb3742ed58d8e8e014a3eabacd4',
  'venueWallet.open': '27e88daf6fed7f2ea6e4ffd10db35f9c340e1b53ab253a55ff48fab96e7b108c',
  'venueWallet.screen': 'cc6f92b3f7770fba0645a7b93da328549c0e17764d9c711fad1b61eb0118e3d2',
  'venueWallet.status': '2403b06f7a192a473224f88e973dd80a1cf36c2da30fcf86370f4832f19ce19d',
  'venueWallet.walletsOf': '614778dd6e99a5dd50225a031ffdea936919392066d7fc26855ccbc6386ceada',
};

describe('the wire replay: svc-protocol answers every protocol call as recorded', () => {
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

  it('every request in the matrix gets the recorded status and body, byte for byte (pinned by per-door SHA-256)', async () => {
    const now = await replay(null);
    expect(digestOf(now.callers)).toBe(EXPECTED_CALLERS_SHA256);
    expect(digestOf(now.inputs)).toBe(EXPECTED_INPUTS_SHA256);
    expect(Object.keys(now.answers).sort()).toEqual(Object.keys(EXPECTED_DOOR_SHA256).sort());
    const diffs = Object.entries(EXPECTED_DOOR_SHA256)
      .filter(([call, want]) => digestOf(now.answers[call]) !== want)
      .map(([call, want]) => `${call}: sha256 ${digestOf(now.answers[call])} != ${want}`);
    expect(diffs).toEqual([]);
  }, 300_000);
});
