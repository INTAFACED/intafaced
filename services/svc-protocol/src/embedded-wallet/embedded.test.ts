import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { Address } from 'viem';
import type { Principal } from '@intafaced/auth';
import { SANCTIONS_REGIONS_ENV, SANCTIONS_SOURCE_ENV } from '@intafaced/config';
import {
  createEdgeContext,
  createServiceSigner,
  createServiceVerifier,
  encodePrincipal,
  signPrincipalHeader,
  verifyServiceHeaders,
  verifyServiceRequest,
  type Keyring,
} from '@intafaced/contracts';
import { embeddedWalletKey, type EmbeddedWalletPasskey } from '@intafaced/contracts/protocol-embedded-wallet';
import { createProtocolRouter, type ProtocolRouterDeps } from '../router.js';
import { EmbeddedWalletRefusedError, MemoryEmbeddedWalletStore, createEmbeddedWallet, type EmbeddedWalletDeps } from './embedded.js';
import {
  ProviderUnavailableError,
  TEST_PROVIDER_DISPLAY_NAME,
  embeddedWalletFromSetting,
  identityProvisionAdapter,
  testProviderAdapter,
  type EmbeddedWalletProviderAdapter,
  type EmbeddedWalletSetting,
  type ProviderWallet,
} from './provider.js';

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
  it('boots the TEST provider in the beta posture (staging, INTAFACED_BETA_POSTURE test-networks), loopback URL still required', () => {
    expect(embeddedWalletFromSetting('TEST:test', URL, 'staging', fetch, 'test-networks').kind).toBe('ready');
    expect(() => embeddedWalletFromSetting('TEST:test', 'https://provider.example', 'staging', fetch, 'test-networks')).toThrow(/loopback/);
    for (const [env, beta] of [
      ['prod', 'test-networks'],
      ['staging', 'mainnet'],
      ['staging', undefined],
    ] as const)
      expect(() => embeddedWalletFromSetting('TEST:test', URL, env, fetch, beta)).toThrow(/TEST value .* Refusing to boot/);
  });
});

describe('create (J-wallet-22 #1, #2, #3, #7)', () => {
  it('#1 a blank setting refuses wallet.embedded_provider_unset and nothing is made; an unwired one refuses by its own name', async () => {
    const d = deps({ kind: 'unset' });
    expect((await refusal(() => createEmbeddedWallet(d, { userId: ALICE, passkey: PASSKEY }, T0))).code).toBe(
      'wallet.embedded_provider_unset',
    );
    expect(d.store.rows.size).toBe(0);
    const u = deps({ kind: 'unwired', id: 'privy' });
    expect((await refusal(() => createEmbeddedWallet(u, { userId: ALICE, passkey: PASSKEY }, T0))).code).toBe(
      'wallet.embedded_provider_unwired',
    );
    expect(u.store.rows.size).toBe(0);
  });

  it('#2 records the address and the provider’s wallet id under wallet:embedded:<personId>, and nothing else', async () => {
    const { adapter, calls } = fakeProvider();
    const d = deps({ kind: 'ready', adapter });
    const { row, created } = await createEmbeddedWallet(d, { userId: ALICE, passkey: PASSKEY }, T0);
    expect(created).toBe(true);
    expect(row).toEqual({
      userId: ALICE,
      idempotencyKey: `wallet:embedded:${ALICE}`,
      provider: 'test',
      providerWalletId: 'w-1',
      address: ADDRESS,
      test: true,
      createdAt: T0,
    });
    expect(calls).toEqual([{ ownerRef: ALICE, idempotencyKey: embeddedWalletKey(ALICE) }]);
    expect(JSON.stringify([...d.store.rows.values()])).not.toContain(PASSKEY.publicKey);
    expect(JSON.stringify([...d.store.rows.values()])).not.toContain(PASSKEY.credentialId);
  });

  it('#3 a second press or a replay gives the same wallet, never a second, and does not ask the provider again', async () => {
    const { adapter, calls } = fakeProvider();
    const d = deps({ kind: 'ready', adapter });
    const first = await createEmbeddedWallet(d, { userId: ALICE, passkey: PASSKEY }, T0);
    const again = await createEmbeddedWallet(d, { userId: ALICE, passkey: PASSKEY }, T0);
    expect(again).toEqual({ row: first.row, created: false });
    expect(calls).toHaveLength(1);
    const race = deps({ kind: 'ready', adapter: fakeProvider().adapter });
    const [a, b] = await Promise.all([
      createEmbeddedWallet(race, { userId: BOB, passkey: PASSKEY }, T0),
      createEmbeddedWallet(race, { userId: BOB, passkey: PASSKEY }, T0),
    ]);
    expect(a.row).toEqual(b.row);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect(race.store.rows.size).toBe(1);
  });

  it('#7 the provider down refuses wallet.embedded_provider_down naming the provider, and records nothing', async () => {
    const { adapter } = fakeProvider({
      createWallet: async () => {
        throw new ProviderUnavailableError(TEST_PROVIDER_DISPLAY_NAME, 'did not answer');
      },
    });
    const d = deps({ kind: 'ready', adapter });
    const r = await refusal(() => createEmbeddedWallet(d, { userId: ALICE, passkey: PASSKEY }, T0));
    expect(r.code).toBe('wallet.embedded_provider_down');
    expect(r.message).toContain('TEST wallet provider');
    expect(d.store.rows.size).toBe(0);
  });

  it('a provider that refuses the passkey (4xx) is a refusal by name, not the provider down', async () => {
    const adapter = testProviderAdapter(URL, async () => new Response(JSON.stringify({ error: 'passkey_invalid' }), { status: 400 }));
    const d = deps({ kind: 'ready', adapter });
    const r = await refusal(() => createEmbeddedWallet(d, { userId: ALICE, passkey: PASSKEY }, T0));
    expect(r.code).toBe('wallet.embedded_wallet_mismatch');
    expect(r.message).toContain('TEST wallet provider');
    expect(d.store.rows.size).toBe(0);
  });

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
  const make = (fetcher: typeof fetch, forwarded: Record<string, string> | undefined = FORWARDED) =>
    identityProvisionAdapter(IDENTITY, fetcher, PROVISION_AUTH).createWallet({
      ownerRef: ALICE,
      idempotencyKey: embeddedWalletKey(ALICE),
      passkey: PASSKEY,
      ...(forwarded ? { forwarded } : {}),
    });

  it('asks svc-identity’s record service-to-service as svc-protocol with the person’s own signed principal and the passkey only, and keeps its answer', async () => {
    const { fetcher, sent } = identity(200, { result: { data: { walletId: WALLET_ID, address: ADDRESS.toLowerCase(), ownerRef: ALICE } } });
    expect(await make(fetcher)).toEqual({ walletId: WALLET_ID, address: ADDRESS, ownerRef: ALICE });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(`${IDENTITY}/trpc/embeddedWallet.provision`);
    expect(sent[0]!.method).toBe('POST');
    expect(JSON.parse(sent[0]!.body)).toEqual({ passkey: PASSKEY });
    for (const [name, value] of Object.entries(FORWARDED)) expect(sent[0]!.headers.get(name)).toBe(value);
    const receivedHeaders = Object.fromEntries(sent[0]!.headers.entries());
    const verified = verifyServiceHeaders(receivedHeaders, INTERNAL_SECRET, {
      mode: 'require',
      rawBody: { retained: true, bytes: Buffer.from(sent[0]!.body) },
    });
    expect(verified).toMatchObject({ service: 'svc-protocol', rejected: null });
  });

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
    expiresAt: new Date(Date.now() + 60_000),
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
function caller(embeddedWallet: EmbeddedWalletDeps | undefined, ctx = signedIn(ALICE)) {
  const routerDeps = {
    chain: { config: { chainId: 84532, factory: ZERO, implementation: ZERO }, isDeployed: async () => false },
    registry: { accountsOf: async () => [] },
    relay: {},
    relayEnabled: () => true,
    ammFactoryAddress: () => ZERO,
    swapSlippageBps: () => null,
    ...(embeddedWallet ? { embeddedWallet } : {}),
  } as unknown as ProtocolRouterDeps;
  return createProtocolRouter(routerDeps).createCaller(ctx);
}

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
      displayName: 'TEST wallet provider',
      test: true,
      capabilities: { export: true, recovery: true },
    });
    expect(alice.wallet).toMatchObject({ provider: 'test', test: true });
    expect((await caller(owner, signedIn(BOB)).embeddedWallet.status()).provider).toEqual({
      id: 'turnkey',
      displayName: 'your wallet provider',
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
      displayName: 'your wallet provider',
      test: false,
      capabilities: { export: false, recovery: false },
    });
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

  it('outcome counts a provider outcome only when called by svc-trade against the person’s own wallet at a provider outside the stack', async () => {
    const store = new MemoryEmbeddedWalletStore();
    const lines: unknown[] = [];
    const d = { ...deps({ kind: 'unset' }, store), outcomes: (line: unknown) => lines.push(line) };
    const tradeCtx = { principal: null, service: 'svc-trade', region: 'DE', requestId: 'req-trade' };
    expect(await caller(d, tradeCtx).embeddedWallet.outcome({ userId: ALICE, outcome: 'quota', status: 429 })).toEqual({ recorded: false });
    store.rows.set(embeddedWalletKey(ALICE), {
      userId: ALICE,
      idempotencyKey: embeddedWalletKey(ALICE),
      provider: 'test',
      providerWalletId: 'w-1',
      address: ADDRESS,
      test: true,
      createdAt: T0,
    });
    expect(await caller(d, tradeCtx).embeddedWallet.outcome({ userId: ALICE, outcome: 'quota', status: 429 })).toEqual({ recorded: false });
    expect(lines).toEqual([]);
    store.rows.set(embeddedWalletKey(BOB), {
      userId: BOB,
      idempotencyKey: embeddedWalletKey(BOB),
      provider: 'turnkey',
      providerWalletId: 'sub-org/wallet',
      address: ADDRESS,
      test: false,
      createdAt: T0,
    });
    expect(await caller(d, tradeCtx).embeddedWallet.outcome({ userId: BOB, outcome: 'quota', status: 429 })).toEqual({ recorded: true });
    expect(await caller(d, tradeCtx).embeddedWallet.outcome({ userId: BOB, outcome: 'down', status: null })).toEqual({ recorded: true });
    expect(lines).toEqual([
      { msg: 'protocol.embedded_provider_outcome', provider: 'turnkey', outcome: 'quota', status: 429, at: expect.any(String) },
      { msg: 'protocol.embedded_provider_outcome', provider: 'turnkey', outcome: 'down', status: null, at: expect.any(String) },
    ]);
    await expect(
      caller(d, tradeCtx).embeddedWallet.outcome({ userId: BOB, outcome: 'busy' as 'quota', status: 429 }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });
});
