import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, beforeEach, vi } from 'vitest';
import type { Address } from 'viem';
import type { Principal } from '@intafaced/auth';
import { SANCTIONS_REGIONS_ENV, SANCTIONS_SOURCE_ENV } from '@intafaced/config';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { createServiceSigner, createServiceVerifier } from '@intafaced/contracts/service-keys';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import type { Keyring } from '@intafaced/contracts';
import { embeddedWalletKey, type EmbeddedWalletPasskey } from '@intafaced/contracts/protocol-embedded-wallet';
import { createProtocolRouter, type ProtocolRouterDeps } from '../router.js';
import { EmbeddedWalletRefusedError, MemoryEmbeddedWalletStore, createEmbeddedWallet, type EmbeddedWalletDeps } from './embedded.js';
import type { EmbeddedWalletRouterDeps } from './router.js';
import {
  TEST_PROVIDER_DISPLAY_NAME,
  embeddedWalletFromSetting,
  identityProvisionAdapter,
  noPasskeyProvider,
  type EmbeddedWalletProviderAdapter,
  type EmbeddedWalletSetting,
  type ProviderWallet,
} from './provider.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '33333333-3333-4333-8333-333333333333';
const ADDRESS = '0x1111111111111111111111111111111111111111' as Address;
const PASSKEY: EmbeddedWalletPasskey = { credentialId: 'Y3JlZC1h', publicKey: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE', algorithm: -7 };
const T0 = new Date('2026-11-09T09:00:00.000Z');
const URL = 'http://127.0.0.1:14561';
const INTERNAL_SECRET = 'protocol-embedded-wallet-internal-secret';
const PROVISION_AUTH = { internalSecret: INTERNAL_SECRET };

function fakeProvider(over: Partial<EmbeddedWalletProviderAdapter> = {}) {
  const calls: Array<{ ownerRef: string; idempotencyKey: string }> = [];
  const byOwner = new Map<string, ProviderWallet>();
  const adapter: EmbeddedWalletProviderAdapter = {
    info: { id: 'test', displayName: TEST_PROVIDER_DISPLAY_NAME, test: true, capabilities: { export: true, recovery: true } },
    async createWallet(input) {
      calls.push({ ownerRef: input.ownerRef, idempotencyKey: input.idempotencyKey });
      const wallet = byOwner.get(input.ownerRef) ?? { walletId: `w-${byOwner.size + 1}`, address: ADDRESS, ownerRef: input.ownerRef };
      byOwner.set(input.ownerRef, wallet);
      return wallet;
    },
    ...over,
  };
  return { adapter, calls };
}

function deps(
  setting: EmbeddedWalletSetting,
  store = new MemoryEmbeddedWalletStore(),
): EmbeddedWalletDeps & { store: MemoryEmbeddedWalletStore } {
  return { store, setting: () => setting };
}

async function refusal(work: () => Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await work();
  } catch (err) {
    if (err instanceof EmbeddedWalletRefusedError) return { code: err.code, message: err.message };
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('the owner’s provider setting', () => {
  it('refuses to boot on a TEST provider outside dev or test, a missing or non-loopback URL, or an unknown provider', () => {
    for (const env of ['production', 'staging', undefined, 'DEV'])
      expect(() => embeddedWalletFromSetting('TEST:test', URL, env)).toThrow(/TEST value .* Refusing to boot/);
    expect(() => embeddedWalletFromSetting('TEST:test', undefined, 'test')).toThrow(/TEST_URL .* Refusing to boot/);
    expect(() => embeddedWalletFromSetting('TEST:test', 'https://provider.example', 'test')).toThrow(/loopback/);
    expect(() => embeddedWalletFromSetting('TEST:other', URL, 'test')).toThrow(/names no TEST provider/);
    expect(() => embeddedWalletFromSetting('test', URL, 'test')).toThrow(/must be written TEST:test/);
    expect(() => embeddedWalletFromSetting('privvy', undefined, 'production')).toThrow(/not a provider this build knows/);
  });
});

describe('create (J-wallet-22 #1, #2, #3, #7)', () => {
  it('a wallet the provider bound to someone else is never recorded', async () => {
    const { adapter } = fakeProvider({ createWallet: async () => ({ walletId: 'w-x', address: ADDRESS, ownerRef: BOB }) });
    const d = deps({ kind: 'ready', adapter });
    expect((await refusal(() => createEmbeddedWallet(d, { userId: ALICE, passkey: PASSKEY }, T0))).code).toBe(
      'wallet.embedded_wallet_mismatch',
    );
    expect(d.store.rows.size).toBe(0);
  });
});

describe('the owner’s provider, made through svc-identity', () => {
  const IDENTITY = 'http://svc-identity:4002';
  const FORWARDED = { 'x-intafaced-principal': 'p', 'x-intafaced-principal-sig': 's', 'x-intafaced-region': 'DE' };
  const WALLET_ID = 'sub-1/wallet-1';
  type Sent = { url: string; method: string; headers: Headers; body: string };
  function identity(status: number, body: unknown) {
    const sent: Sent[] = [];
    const fetcher: typeof fetch = async (input, init) => {
      sent.push({ url: String(input), method: String(init?.method), headers: new Headers(init?.headers), body: String(init?.body) });
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    };
    return { fetcher, sent };
  }

  it('signs embeddedWallet.provision with svc-protocol’s S2S v3 keypair bound to the forwarded principal, and drops the shared secret in keypair mode', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
    const x = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
    const keyring: Keyring = [{ kid: 'svc-protocol.a', svc: 'svc-protocol', use: 's2s', x }];
    const signer = createServiceSigner({ service: 'svc-protocol', kid: 'svc-protocol.a', privateKey: pkcs8, keyring });
    const verifier = createServiceVerifier({ self: 'svc-identity', keyring, bootSecond: 0 });
    const { fetcher, sent } = identity(200, { result: { data: { walletId: WALLET_ID, address: ADDRESS, ownerRef: ALICE } } });
    const adapter = identityProvisionAdapter(IDENTITY, fetcher, { s2sMode: 'keypair', signer });
    expect(
      await adapter.createWallet({ ownerRef: ALICE, idempotencyKey: embeddedWalletKey(ALICE), passkey: PASSKEY, forwarded: FORWARDED }),
    ).toEqual({ walletId: WALLET_ID, address: ADDRESS, ownerRef: ALICE });
    const receivedHeaders = Object.fromEntries(sent[0]!.headers.entries());
    expect(receivedHeaders['x-intafaced-service-sig']).toBeUndefined();
    const verdict = verifyServiceRequest(
      { method: 'POST', url: '/trpc/embeddedWallet.provision', headers: receivedHeaders, body: sent[0]!.body },
      { verifier, mode: 'keypair' },
    );
    expect(verdict).toMatchObject({ service: 'svc-protocol', scheme: 'keypair', rejected: null });
  });
});

describe('the beta leaves the passkey out', () => {
  const TICKET = 'TEST-ticket';
  const provider = () => {
    const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const path = String(input).slice(URL.length);
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      sent.push({ path, body });
      const answer = path === '/server/tickets' ? { ticket: TICKET } : { walletId: 'w-1', address: ADDRESS, ownerRef: body.ownerRef };
      return new Response(JSON.stringify(answer), { status: 200 });
    };
    return { sent, noPasskey: noPasskeyProvider(URL, fetcher) };
  };
  const real = () =>
    deps({ kind: 'ready', adapter: identityProvisionAdapter(URL, async () => new Response('{}', { status: 500 }), PROVISION_AUTH) });

  it('makes the wallet at the TEST provider and hands its ticket to its owner only', async () => {
    const { sent, noPasskey } = provider();
    const d = { ...real(), noPasskey };
    expect(await caller(d).embeddedWallet.status()).toMatchObject({ provider: { id: 'test', test: true, noPasskey: true }, wallet: null });
    expect(await caller(d).embeddedWallet.create({})).toMatchObject({ created: true, wallet: { test: true, signerTicket: TICKET } });
    expect(sent.at(-1)).toEqual({ path: '/server/tickets', body: { walletId: 'w-1', ownerRef: ALICE } });
    expect(await caller(d).embeddedWallet.status()).toMatchObject({ wallet: { address: ADDRESS, signerTicket: TICKET } });
    const asked = sent.length;
    expect((await caller(d, signedIn(BOB)).embeddedWallet.status()).wallet).toBeNull();
    expect(sent).toHaveLength(asked);
  });

  it('a wallet a person already keeps at the real provider stays there, with its passkey', async () => {
    const { sent, noPasskey } = provider();
    const d = { ...real(), noPasskey };
    d.store.rows.set(embeddedWalletKey(ALICE), {
      userId: ALICE,
      idempotencyKey: embeddedWalletKey(ALICE),
      provider: 'turnkey',
      providerWalletId: 'sub-org/wallet',
      address: ADDRESS,
      test: false,
      createdAt: T0,
    });
    const status = await caller(d).embeddedWallet.status();
    expect(status.provider).toMatchObject({ id: 'turnkey', test: false });
    expect(status.provider).not.toHaveProperty('noPasskey');
    expect(status.wallet).not.toHaveProperty('signerTicket');
    expect(sent).toEqual([]);
  });

  it('everywhere else a wallet without a passkey is refused before a provider is asked, and no ticket is given', async () => {
    const { adapter, calls } = fakeProvider();
    const d = deps({ kind: 'ready', adapter });
    await expect(caller(d).embeddedWallet.create({})).rejects.toMatchObject({ cause: { code: 'wallet.embedded_wallet_mismatch' } });
    expect(calls).toEqual([]);
    expect(d.store.rows.size).toBe(0);
    await caller(d).embeddedWallet.create({ passkey: PASSKEY });
    expect((await caller(d).embeddedWallet.status()).wallet).not.toHaveProperty('signerTicket');
  });
});

const EDGE_SECRET = 'a-protocol-embedded-wallet-test-edge-secret';
const edge = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-protocol' });
function signedIn(userId: string, region = 'DE') {
  const raw = encodePrincipal({
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['protocol:read'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal);
  return edge({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, region),
      'x-intafaced-region': region,
    },
    id: 'req-signed',
  });
}
const ZERO = '0x0000000000000000000000000000000000000000' as Address;
function caller(embeddedWallet: EmbeddedWalletRouterDeps | undefined, ctx = signedIn(ALICE)) {
  const routerDeps = {
    chain: { config: { chainId: 84532, factory: ZERO, implementation: ZERO }, isDeployed: async () => false },
    registry: { accountsOf: async () => [] },
    relay: {},
    relayEnabled: () => true,
    ammFactoryAddress: () => ZERO,
    ...(embeddedWallet ? { embeddedWallet } : {}),
  } as unknown as ProtocolRouterDeps;
  return createProtocolRouter(routerDeps).createCaller(ctx);
}

describe('#15498 embeddedWallet.read: a made wallet reads its own chain through our node', () => {
  const NODE = 'https://node.example/421614';
  const node = (answers: Record<string, unknown>) => {
    const asked: Array<{ url: string; method: string; params: unknown[] }> = [];
    const nodePost = async (url: string, body: string) => {
      const { method, params } = JSON.parse(body) as { method: string; params: unknown[] };
      asked.push({ url, method, params });
      if (!(method in answers)) throw new Error('connection refused');
      return answers[method];
    };
    return { asked, nodePost };
  };
  const made = async (d: EmbeddedWalletDeps) => {
    await createEmbeddedWallet(d, { userId: ALICE, passkey: PASSKEY }, T0);
    return d;
  };
  const nodes = () => ({ kind: 'set' as const, urls: new Map([[421614, NODE]]) });

  // Catches: a node read that serves people with no made wallet, a blank owner node, or a silent node as an answer; each is a runtime branch no type or schema reaches.
  it('planted faults: no node set, a chain with no node, no made wallet, a node on another chain or not answering, each refuse by code', async () => {
    const code = (p: Promise<unknown>) =>
      p.then(
        () => 'answered',
        (e: { cause?: { code?: string } }) => e.cause?.code,
      );
    const ask = { chainId: 421614, method: 'eth_getBalance' as const, params: [ADDRESS, 'latest'] };
    const good = node({ eth_chainId: { result: '0x66eee' }, eth_getBalance: { result: '0x1' } });
    const wallet = await made(deps({ kind: 'ready', adapter: fakeProvider().adapter }));
    expect(await code(caller({ ...wallet, nodePost: good.nodePost }).embeddedWallet.read(ask))).toBe('wallet.node_unset');
    expect(await code(caller({ ...wallet, nodes, nodePost: good.nodePost }).embeddedWallet.read({ ...ask, chainId: 1 }))).toBe(
      'wallet.node_unset',
    );
    const none = deps({ kind: 'ready', adapter: fakeProvider().adapter });
    expect(await code(caller({ ...none, nodes, nodePost: good.nodePost }).embeddedWallet.read(ask))).toBe('wallet.node_no_wallet');
    const elsewhere = node({ eth_chainId: { result: '0x1' }, eth_getBalance: { result: '0x1' } });
    expect(await code(caller({ ...wallet, nodes, nodePost: elsewhere.nodePost }).embeddedWallet.read(ask))).toBe('wallet.node_down');
    expect(elsewhere.asked.map((a) => a.method)).toEqual(['eth_chainId']);
    const silent = node({});
    expect(await code(caller({ ...wallet, nodes, nodePost: silent.nodePost }).embeddedWallet.read(ask))).toBe('wallet.node_down');
    expect(
      await code(
        caller({ ...wallet, nodes, nodePost: good.nodePost }).embeddedWallet.read({
          ...ask,
          method: 'eth_sendRawTransaction' as 'eth_call',
        }),
      ),
    ).not.toBe('answered');
  });
});

describe('embeddedWallet.* mounted', () => {
  const saved = { regions: process.env[SANCTIONS_REGIONS_ENV], source: process.env[SANCTIONS_SOURCE_ENV] };
  afterEach(() => {
    if (saved.regions === undefined) delete process.env[SANCTIONS_REGIONS_ENV];
    else process.env[SANCTIONS_REGIONS_ENV] = saved.regions;
    if (saved.source === undefined) delete process.env[SANCTIONS_SOURCE_ENV];
    else process.env[SANCTIONS_SOURCE_ENV] = saved.source;
  });

  it('status names where the person’s own wallet is kept, not the setting’s provider, so the room signs there (#10582)', async () => {
    const store = new MemoryEmbeddedWalletStore();
    await createEmbeddedWallet(deps({ kind: 'ready', adapter: fakeProvider().adapter }, store), { userId: ALICE, passkey: PASSKEY }, T0);
    const owner = deps(
      { kind: 'ready', adapter: identityProvisionAdapter(URL, async () => new Response('{}', { status: 500 }), PROVISION_AUTH) },
      store,
    );
    const alice = await caller(owner).embeddedWallet.status();
    expect(alice.provider).toEqual({
      id: 'test',
      displayName: 'Passkey wallet provider',
      test: true,
      capabilities: { export: true, recovery: true },
    });
    expect(alice.wallet).toMatchObject({ provider: 'test', test: true });
    expect((await caller(owner, signedIn(BOB)).embeddedWallet.status()).provider).toEqual({
      id: 'turnkey',
      displayName: 'Turnkey',
      test: false,
      capabilities: { export: false, recovery: false },
    });
    expect((await caller(deps({ kind: 'unset' }, store)).embeddedWallet.status()).provider).toMatchObject({ id: 'test', test: true });
    expect((await caller(deps({ kind: 'unset' }, store), signedIn(BOB)).embeddedWallet.status()).provider).toBeNull();
    store.rows.set(embeddedWalletKey(BOB), {
      userId: BOB,
      idempotencyKey: embeddedWalletKey(BOB),
      provider: 'turnkey',
      providerWalletId: 'sub-org/wallet',
      address: ADDRESS,
      test: false,
      createdAt: T0,
    });
    expect(
      (await caller(deps({ kind: 'ready', adapter: fakeProvider().adapter }, store), signedIn(BOB)).embeddedWallet.status()).provider,
    ).toEqual({
      id: 'turnkey',
      displayName: 'Turnkey',
      test: false,
      capabilities: { export: false, recovery: false },
    });
  });

  it('#1 refuses a visitor from a region on the per-country switch, with its reason, before the provider is asked', async () => {
    process.env[SANCTIONS_REGIONS_ENV] = 'US:TEST blocked at launch';
    process.env[SANCTIONS_SOURCE_ENV] = 'TEST fixture for J-wallet-22';
    const { adapter, calls } = fakeProvider();
    const d = deps({ kind: 'ready', adapter });
    await expect(caller(d, signedIn(ALICE, 'US')).embeddedWallet.create({ passkey: PASSKEY })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'TEST blocked at launch',
      cause: { code: 'denied.region_blocked' },
    });
    expect(calls).toEqual([]);
    expect(d.store.rows.size).toBe(0);
  });

  it('a signed-out visitor cannot read or make a wallet, and a person cannot call outcome', async () => {
    const signedOut = edge({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' });
    const d = deps({ kind: 'ready', adapter: fakeProvider().adapter });
    await expect(caller(d, signedOut).embeddedWallet.status()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(caller(d, signedOut).embeddedWallet.create({ passkey: PASSKEY })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(caller(d, signedOut).embeddedWallet.outcome({ userId: ALICE, outcome: 'quota', status: 429 })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(caller(d, signedIn(ALICE)).embeddedWallet.outcome({ userId: ALICE, outcome: 'quota', status: 429 })).rejects.toMatchObject(
      {
        code: 'UNAUTHORIZED',
      },
    );
  });
});
