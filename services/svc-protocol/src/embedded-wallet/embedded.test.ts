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
import { createProtocolRouter } from '../router.js';
import { ProtocolChain } from '../chain/client.js';
import { SessionRelay } from '../session/relay.js';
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
    expect(await caller(d).embeddedWallet.create({})).toMatchObject({ created: true, wallet: { test: true } });
    expect(await caller(d).embeddedWallet.status()).toMatchObject({ wallet: { address: ADDRESS } });
    expect(sent.map((one) => one.path)).toEqual(['/server/wallets']);
    const act = { act: 'sign', hash: 'h'.repeat(43) } as const;
    expect(await caller(d).embeddedWallet.ticket(act)).toEqual({ ticket: TICKET });
    const { sessionId, ...of } = sent.at(-1)!.body;
    expect([sent.at(-1)!.path, of]).toEqual(['/server/tickets', { ...act, walletId: 'w-1', ownerRef: ALICE }]);
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);
    const asked = sent.length;
    expect((await caller(d, signedIn(BOB)).embeddedWallet.status()).wallet).toBeNull();
    expect(await caller(d, signedIn(BOB)).embeddedWallet.ticket(act)).toEqual({ ticket: null });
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
    expect(await caller(d).embeddedWallet.ticket({ act: 'sign', hash: 'h'.repeat(43) })).toEqual({ ticket: null });
    expect(sent).toEqual([]);
  });

  // Catches: somebody whose passkey is on another device who can never trade again, and a second wallet that takes the place of the first.
  it('makes a second wallet beside one that needs its passkey, only when they ask, and leaves the first as it was', async () => {
    const { sent, noPasskey } = provider();
    const d = { ...real(), noPasskey, seconds: new MemoryEmbeddedWalletStore() };
    const FIRST = '0x2222222222222222222222222222222222222222' as Address;
    const first = {
      userId: ALICE,
      idempotencyKey: embeddedWalletKey(ALICE),
      provider: 'turnkey' as const,
      providerWalletId: 'sub-org/wallet',
      address: FIRST,
      test: false,
      createdAt: T0,
    };
    d.store.rows.set(first.idempotencyKey, first);
    const before = await caller(d).embeddedWallet.status();
    expect(before).toMatchObject({ provider: { id: 'turnkey' }, wallet: { address: FIRST }, second: 'offered' });
    // nobody asked for one: the answer is the wallet they have, and nothing is made
    expect(await caller(d).embeddedWallet.create({})).toMatchObject({ created: false, wallet: { address: FIRST } });
    expect(sent).toEqual([]);

    const made = await caller(d).embeddedWallet.create({ second: true });
    expect(made).toMatchObject({ created: true, wallet: { address: ADDRESS, provider: 'test', test: true } });
    expect(await caller(d).embeddedWallet.create({ second: true })).toMatchObject({ created: false, wallet: { address: ADDRESS } });
    const after = await caller(d).embeddedWallet.status();
    expect(after).toMatchObject({
      provider: { id: 'test', noPasskey: true },
      wallet: { address: ADDRESS },
      first: { provider: { id: 'turnkey', test: false }, wallet: { address: FIRST, provider: 'turnkey' } },
    });
    expect(after).not.toHaveProperty('second');
    // the first can never be signed for without its passkey
    expect(await caller(d).embeddedWallet.ticket({ act: 'sign', hash: 'h'.repeat(43) })).toEqual({ ticket: TICKET });
    expect(sent.at(-1)!.body).toMatchObject({ walletId: 'w-1' });
    expect(after.first!.provider).not.toHaveProperty('noPasskey');
    expect(d.store.rows.get(first.idempotencyKey)).toEqual(first);
    // somebody else sees neither, and where the beta's shortcut is off there is only the first
    expect((await caller(d, signedIn(BOB)).embeddedWallet.status()).wallet).toBeNull();
    const { noPasskey: _off, ...launch } = d;
    const plain = await caller(launch).embeddedWallet.status();
    expect(plain).toMatchObject({ provider: { id: 'turnkey' }, wallet: { address: FIRST } });
    expect([plain.second, plain.first]).toEqual([undefined, undefined]);
    expect(await caller(launch).embeddedWallet.create({ second: true })).toMatchObject({ created: false, wallet: { address: FIRST } });
  });

  it('everywhere else a wallet without a passkey is refused before a provider is asked, and no ticket is given', async () => {
    const { adapter, calls } = fakeProvider();
    const d = deps({ kind: 'ready', adapter });
    await expect(caller(d).embeddedWallet.create({})).rejects.toMatchObject({ cause: { code: 'wallet.embedded_wallet_mismatch' } });
    expect(calls).toEqual([]);
    expect(d.store.rows.size).toBe(0);
    await caller(d).embeddedWallet.create({ passkey: PASSKEY });
    expect(await caller(d).embeddedWallet.ticket({ act: 'sign', hash: 'h'.repeat(43) })).toEqual({ ticket: null });
    // Which passkey opens it is told on every device of theirs, so that one with several offers only this one. Nobody else hears of it.
    expect((await caller(d).embeddedWallet.status()).wallet).toMatchObject({ credentialId: PASSKEY.credentialId });
    expect((await caller(d, signedIn(BOB)).embeddedWallet.status()).wallet).toBeNull();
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
const TEST_CHAIN = new ProtocolChain({
  chainId: 84532,
  rpcUrl: 'http://127.0.0.1:4',
  entryPoint: ZERO,
  factory: ZERO,
  implementation: ZERO,
});
function protocolRouter(embeddedWallet: EmbeddedWalletRouterDeps | undefined) {
  return createProtocolRouter({
    chain: TEST_CHAIN,
    relay: new SessionRelay(),
    relayEnabled: () => true,
    ammFactoryAddress: () => ZERO,
    ...(embeddedWallet ? { embeddedWallet } : {}),
  });
}

function caller(embeddedWallet: EmbeddedWalletRouterDeps | undefined, ctx = signedIn(ALICE)) {
  return protocolRouter(embeddedWallet).createCaller(ctx);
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

  // Catches: one silent coin that takes the whole wallet with it, and a shared question that lets through what a single one refuses.
  it('answers several reads in one question, each by itself, and refuses there what it refuses alone', async () => {
    const silent = '0x3333333333333333333333333333333333333333';
    const reads = [
      { method: 'eth_getBalance' as const, params: [ADDRESS, '0x10'] },
      { method: 'eth_call' as const, params: [{ to: silent, data: '0x' }, '0x10'] },
      { method: 'eth_call' as const, params: [{ to: ADDRESS, data: '0x' }, '0x10'] },
    ];
    const good = node({ eth_chainId: { result: '0x66eee' }, eth_getBalance: { result: '0x1' } });
    const nodePost = async (url: string, body: string) => {
      if (body.includes(silent)) throw new Error('connection refused');
      return body.includes('eth_call') ? { error: { code: -32000, message: 'execution reverted' } } : good.nodePost(url, body);
    };
    const wallet = await made(deps({ kind: 'ready', adapter: fakeProvider().adapter }));
    const readAll = (d: EmbeddedWalletRouterDeps, asked: unknown, chainId = 421614) =>
      caller(d).embeddedWallet.readAll({ chainId, reads: asked as typeof reads });
    expect(await readAll({ ...wallet, nodes, nodePost }, reads)).toEqual({
      chainId: 421614,
      answers: [{ result: '0x1', error: null }, null, { result: null, error: { code: -32000, message: 'execution reverted' } }],
    });

    good.asked.length = 0;
    const sends = [reads[0], { method: 'eth_sendRawTransaction', params: ['0x00'] }];
    await expect(readAll({ ...wallet, nodes, nodePost }, sends)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(readAll({ ...wallet, nodes, nodePost }, Array(17).fill(reads[0]))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(readAll({ ...wallet, nodes, nodePost }, reads, 1)).rejects.toMatchObject({ cause: { code: 'wallet.node_unset' } });
    const none = deps({ kind: 'ready', adapter: fakeProvider().adapter });
    await expect(readAll({ ...none, nodes, nodePost }, reads)).rejects.toMatchObject({ cause: { code: 'wallet.node_no_wallet' } });
    await expect(
      protocolRouter({ ...wallet, nodes, nodePost })
        .createCaller(edge({ headers: {}, id: 'req-nobody' }))
        .embeddedWallet.readAll({
          chainId: 421614,
          reads,
        }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(good.asked).toEqual([]);
  });

  const deferred = <T>() => {
    let resolve: (value: T) => void = () => undefined;
    let reject: (err: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const flushMicrotasks = async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  };

  it('coalesces concurrent store.find calls, caches known wallets, and never caches missing wallets', async () => {
    const backing = new MemoryEmbeddedWalletStore();
    let findCalls = 0;
    let findStarted = deferred<void>();
    let findGate = deferred<void>();
    const countedStore = {
      async find(userId: string) {
        findCalls += 1;
        findStarted.resolve();
        await findGate.promise;
        return backing.find(userId);
      },
      insert: backing.insert.bind(backing),
      markBackedUp: backing.markBackedUp.bind(backing),
      paidFor: backing.paidFor.bind(backing),
    };
    const good = node({ eth_chainId: { result: '0x66eee' }, eth_getBalance: { result: '0x5' } });
    const app = protocolRouter({
      store: countedStore,
      setting: () => ({ kind: 'ready', adapter: fakeProvider().adapter }),
      nodes,
      nodePost: good.nodePost,
    });
    const alice = app.createCaller(signedIn(ALICE));
    const bob = app.createCaller(signedIn(BOB));
    const ask = { chainId: 421614, method: 'eth_getBalance' as const, params: [ADDRESS, 'latest'] };

    // Missing wallet: concurrent reads share one store.find and refuse with WALLET_NODE_NO_WALLET.
    const missingBatch = Promise.allSettled([
      alice.embeddedWallet.read(ask),
      alice.embeddedWallet.read(ask),
      alice.embeddedWallet.read(ask),
    ]);
    await findStarted.promise;
    await flushMicrotasks();
    expect(findCalls).toBe(1);
    findGate.resolve();
    const missingResults = await missingBatch;
    expect(findCalls).toBe(1);
    for (const r of missingResults) {
      expect(r.status).toBe('rejected');
      if (r.status === 'rejected') expect((r.reason as { cause?: { code?: string } }).cause?.code).toBe('wallet.node_no_wallet');
    }

    // Creating the wallet immediately afterward succeeds (negative result was never cached) and concurrent reads share one lookup.
    await createEmbeddedWallet(deps({ kind: 'ready', adapter: fakeProvider().adapter }, backing), { userId: ALICE, passkey: PASSKEY }, T0);
    findStarted = deferred<void>();
    findGate = deferred<void>();
    const createdBatch = Promise.all([
      alice.embeddedWallet.read(ask),
      alice.embeddedWallet.read(ask),
      alice.embeddedWallet.read(ask),
      alice.embeddedWallet.read(ask),
    ]);
    await findStarted.promise;
    await flushMicrotasks();
    expect(findCalls).toBe(2);
    findGate.resolve();
    const createdResults = await createdBatch;
    expect(findCalls).toBe(2);
    expect(createdResults.map((r) => r.result)).toEqual(['0x5', '0x5', '0x5', '0x5']);

    // Subsequent reads for ALICE hit the positive known-wallet cache with zero store.find queries.
    expect((await alice.embeddedWallet.read(ask)).result).toBe('0x5');
    expect(findCalls).toBe(2);

    // Another user without a wallet is unaffected by ALICE's cached entry.
    await expect(bob.embeddedWallet.read(ask)).rejects.toMatchObject({ cause: { code: 'wallet.node_no_wallet' } });
    expect(findCalls).toBe(3);
  });

  it('coalesces concurrent identical RPC calls into one nodePost while sequential calls re-query cleanly', async () => {
    const OTHER_ADDRESS = '0x2222222222222222222222222222222222222222' as Address;
    const d = deps({ kind: 'ready', adapter: fakeProvider().adapter });
    await createEmbeddedWallet(d, { userId: ALICE, passkey: PASSKEY }, T0);
    await createEmbeddedWallet(d, { userId: BOB, passkey: PASSKEY }, T0);

    const asked: Array<{ method: string; params: unknown[] }> = [];
    let blockReads = 0;
    let aliceBalReads = 0;
    const blockStarted = deferred<void>();
    const balStarted = deferred<void>();
    const otherBalStarted = deferred<void>();
    let blockGate = deferred<void>();
    let balGate = deferred<void>();
    let failNextCall = false;
    const nodePost = async (_url: string, body: string) => {
      const { method, params } = JSON.parse(body) as { method: string; params: unknown[] };
      asked.push({ method, params });
      if (method === 'eth_chainId') return { result: '0x66eee' };
      if (method === 'eth_getBlockByNumber') {
        blockReads += 1;
        blockStarted.resolve();
        await blockGate.promise;
        return { result: { number: `0x${(16 + blockReads - 1).toString(16)}` } };
      }
      if (method === 'eth_getBalance') {
        if (params[0] === OTHER_ADDRESS) {
          otherBalStarted.resolve();
          return { result: '0x99' };
        }
        aliceBalReads += 1;
        balStarted.resolve();
        await balGate.promise;
        if (failNextCall) {
          failNextCall = false;
          throw new Error('upstream timeout');
        }
        return { result: `0x${aliceBalReads}` };
      }
      if (method === 'eth_call') return { error: { code: -32000, message: 'execution reverted' } };
      throw new Error(`unexpected method ${method}`);
    };

    const app = protocolRouter({ ...d, nodes, nodePost });
    const alice = app.createCaller(signedIn(ALICE));
    const bob = app.createCaller(signedIn(BOB));

    const blockReq = { chainId: 421614, method: 'eth_getBlockByNumber' as const, params: ['latest', false] };
    const aliceBalReq = { chainId: 421614, method: 'eth_getBalance' as const, params: [ADDRESS, '0x10'] };
    const otherBalReq = { chainId: 421614, method: 'eth_getBalance' as const, params: [OTHER_ADDRESS, '0x10'] };

    // Concurrent identical reads coalesce (including across users for eth_getBlockByNumber); distinct params do not.
    const batch = Promise.all([
      alice.embeddedWallet.read(blockReq),
      bob.embeddedWallet.read(blockReq),
      alice.embeddedWallet.read(aliceBalReq),
      alice.embeddedWallet.read(aliceBalReq),
      alice.embeddedWallet.read(otherBalReq),
    ]);
    await Promise.all([blockStarted.promise, balStarted.promise, otherBalStarted.promise]);
    await flushMicrotasks();
    expect(asked.filter((a) => a.method === 'eth_getBlockByNumber')).toHaveLength(1);
    expect(asked.filter((a) => a.method === 'eth_getBalance')).toHaveLength(2);
    blockGate.resolve();
    balGate.resolve();
    const [b1, b2, a1, a2, o1] = await batch;
    expect(asked.filter((a) => a.method === 'eth_getBlockByNumber')).toHaveLength(1);
    expect(asked.filter((a) => a.method === 'eth_getBalance')).toHaveLength(2);
    expect(b1.result).toEqual({ number: '0x10' });
    expect(b2.result).toEqual({ number: '0x10' });
    expect(a1.result).toBe('0x1');
    expect(a2.result).toBe('0x1');
    expect(o1.result).toBe('0x99');

    // Sequential reads after completion re-query cleanly with zero staleness.
    blockGate = deferred<void>();
    balGate = deferred<void>();
    blockGate.resolve();
    balGate.resolve();
    expect((await alice.embeddedWallet.read(blockReq)).result).toEqual({ number: '0x11' });
    expect((await alice.embeddedWallet.read(aliceBalReq)).result).toBe('0x2');
    expect(asked.filter((a) => a.method === 'eth_getBlockByNumber')).toHaveLength(2);
    expect(asked.filter((a) => a.method === 'eth_getBalance' && a.params[0] === ADDRESS)).toHaveLength(2);

    // JSON-RPC error pass-through and recovery after transient WALLET_NODE_DOWN are preserved.
    expect(
      await alice.embeddedWallet.read({ chainId: 421614, method: 'eth_call', params: [{ to: ADDRESS, data: '0x' }, 'latest'] }),
    ).toEqual({ chainId: 421614, result: null, error: { code: -32000, message: 'execution reverted' } });
    failNextCall = true;
    await expect(alice.embeddedWallet.read(aliceBalReq)).rejects.toMatchObject({ cause: { code: 'wallet.node_down' } });
    expect((await alice.embeddedWallet.read(aliceBalReq)).result).toBe('0x4');
  });

  it('sends only one eth_chainId check across concurrent cold-start calls and retries if it fails', async () => {
    const wallet = await made(deps({ kind: 'ready', adapter: fakeProvider().adapter }));
    const asked: string[] = [];
    const chainIdStarted = deferred<void>();
    const chainIdGate = deferred<unknown>();
    const nodePost = async (_url: string, body: string) => {
      const { method } = JSON.parse(body) as { method: string };
      asked.push(method);
      if (method === 'eth_chainId') {
        chainIdStarted.resolve();
        return chainIdGate.promise;
      }
      return { result: '0x1' };
    };
    const app = protocolRouter({ ...wallet, nodes, nodePost });
    const alice = app.createCaller(signedIn(ALICE));

    // Cold start: 4 concurrent different reads trigger only 1 eth_chainId POST.
    const cold = Promise.all([
      alice.embeddedWallet.read({ chainId: 421614, method: 'eth_getBlockByNumber', params: ['latest', false] }),
      alice.embeddedWallet.read({ chainId: 421614, method: 'eth_getBalance', params: [ADDRESS, 'latest'] }),
      alice.embeddedWallet.read({ chainId: 421614, method: 'eth_call', params: [{ to: ADDRESS, data: '0x01' }, 'latest'] }),
      alice.embeddedWallet.read({ chainId: 421614, method: 'eth_call', params: [{ to: ADDRESS, data: '0x02' }, 'latest'] }),
    ]);
    await chainIdStarted.promise;
    await flushMicrotasks();
    expect(asked).toEqual(['eth_chainId']);
    chainIdGate.resolve({ result: '0x66eee' });
    const answers = await cold;
    expect(answers.map((a) => a.result)).toEqual(['0x1', '0x1', '0x1', '0x1']);
    expect(asked.filter((m) => m === 'eth_chainId')).toHaveLength(1);

    // Failed cold-start eth_chainId is not cached and retries cleanly on the next call.
    const asked2: string[] = [];
    const chainIdStarted2 = deferred<void>();
    let chainIdGate2 = deferred<unknown>();
    const app2 = protocolRouter({
      ...wallet,
      nodes,
      nodePost: async (_url: string, body: string) => {
        const { method } = JSON.parse(body) as { method: string };
        asked2.push(method);
        if (method === 'eth_chainId') {
          chainIdStarted2.resolve();
          return chainIdGate2.promise;
        }
        return { result: '0x7' };
      },
    });
    const alice2 = app2.createCaller(signedIn(ALICE));
    const failing = Promise.allSettled([
      alice2.embeddedWallet.read({ chainId: 421614, method: 'eth_getBalance', params: [ADDRESS, 'latest'] }),
      alice2.embeddedWallet.read({ chainId: 421614, method: 'eth_blockNumber', params: [] }),
    ]);
    await chainIdStarted2.promise;
    await flushMicrotasks();
    expect(asked2).toEqual(['eth_chainId']);
    chainIdGate2.reject(new Error('connection reset'));
    for (const r of await failing) {
      expect(r.status).toBe('rejected');
      if (r.status === 'rejected') expect((r.reason as { cause?: { code?: string } }).cause?.code).toBe('wallet.node_down');
    }
    chainIdGate2 = deferred<unknown>();
    chainIdGate2.resolve({ result: '0x66eee' });
    expect((await alice2.embeddedWallet.read({ chainId: 421614, method: 'eth_blockNumber', params: [] })).result).toBe('0x7');
    expect(asked2.filter((m) => m === 'eth_chainId')).toHaveLength(2);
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
      capabilities: { export: true, recovery: true },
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
      capabilities: { export: true, recovery: true },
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
