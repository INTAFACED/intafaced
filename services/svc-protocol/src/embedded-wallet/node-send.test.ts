import { afterEach, describe, expect, it, vi } from 'vitest';
import { keccak256, serializeTransaction, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { embeddedWalletKey } from '@intafaced/contracts/protocol-embedded-wallet';
import { createProtocolRouter } from '../router.js';
import { ProtocolChain } from '../chain/client.js';
import { SessionRelay } from '../session/relay.js';
import { MemoryEmbeddedWalletStore } from './embedded.js';
import { MemoryPaidSignatureStore, monthOf } from './paid-signatures.js';

const CHAIN = 11155111;
const NODE = 'http://127.0.0.1:6262';
const [ALICE, BOB, TESTER, NOBODY] = ['1', '3', '5', '7'].map((n) => `${n.repeat(8)}-1111-4111-8111-${n.repeat(12)}`) as [
  string,
  string,
  string,
  string,
];
const [alice, bob, tester] = [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()].map((key) => privateKeyToAccount(key)) as [
  ReturnType<typeof privateKeyToAccount>,
  ReturnType<typeof privateKeyToAccount>,
  ReturnType<typeof privateKeyToAccount>,
];
const ZERO = '0x0000000000000000000000000000000000000000' as Address;
const FIELDS = {
  type: 'eip1559' as const,
  chainId: CHAIN,
  to: '0x3333333333333333333333333333333333333333' as Address,
  value: 7n,
  data: '0xa9059cbb' as Hex,
  nonce: 0,
  gas: 60_000n,
  maxFeePerGas: 2_000_000_000n,
  maxPriorityFeePerGas: 1n,
};

/** As the practice network gives it: Anvil writes one time of it as a plain number. */
const RECEIPT = { status: '0x1', blockNumber: '0x76', blockTimestamp: 1_798_647_040, logs: [{ data: '0x05f5e100', removed: false }] };

const EDGE_SECRET = 'a-protocol-wallet-send-test-edge-secret';
const edge = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-protocol' });
function signedIn(userId: string) {
  const raw = encodePrincipal({
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['protocol:read'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal);
  const headers = { 'x-intafaced-principal': raw, 'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE') };
  return edge({ headers: { ...headers, 'x-intafaced-region': 'DE' }, id: 'req-signed' });
}

/** `does`: what the node does with a transaction handed to it. */
async function stand(does: 'takes' | 'takes and dies' | 'dies' | { error: string } = 'takes', on = CHAIN) {
  const store = new MemoryEmbeddedWalletStore();
  const row = (userId: string, address: Address, test: boolean) => ({
    userId,
    idempotencyKey: embeddedWalletKey(userId),
    provider: test ? 'test' : 'turnkey',
    providerWalletId: `sub/${userId}`,
    address,
    test,
    createdAt: new Date(),
  });
  for (const one of [row(ALICE, alice.address, false), row(BOB, bob.address, false), row(TESTER, tester.address, true)])
    await store.insert(one);
  const node = { has: new Set<string>(), asked: [] as string[], does };
  const nodePost = async (url: string, body: string) => {
    const { method, params } = JSON.parse(body) as { method: string; params: string[] };
    expect(url).toBe(NODE);
    node.asked.push(method);
    if (method === 'eth_chainId') return { result: `0x${on.toString(16)}` };
    if (method === 'eth_getTransactionByHash') return { result: node.has.has(params[0]!) ? { hash: params[0] } : null };
    if (method === 'eth_getTransactionReceipt') return { result: RECEIPT };
    if (method !== 'eth_sendRawTransaction') throw new Error(`unexpected ${method}`);
    if (typeof node.does === 'object') return { error: { code: -32000, message: node.does.error } };
    if (node.does === 'dies') throw new Error(`connection reset while sending ${params[0]}`);
    node.has.add(keccak256(params[0] as Hex));
    if (node.does === 'takes and dies') throw new Error(`connection reset while sending ${params[0]}`);
    return { result: keccak256(params[0] as Hex) };
  };
  const paid = new MemoryPaidSignatureStore();
  const router = createProtocolRouter({
    chain: new ProtocolChain({ chainId: 84532, rpcUrl: 'http://127.0.0.1:4', entryPoint: ZERO, factory: ZERO, implementation: ZERO }),
    relay: new SessionRelay(),
    relayEnabled: () => true,
    ammFactoryAddress: () => ZERO,
    embeddedWallet: {
      store,
      setting: () => ({ kind: 'unset' }),
      nodes: () => ({ kind: 'set', urls: new Map([1, CHAIN].map((id) => [id, NODE])) }),
      nodePost,
      paid,
      paidCeiling: () => 400,
      paidLog: () => {},
    },
  });
  const as = (userId: string) => router.createCaller(signedIn(userId)).embeddedWallet;
  return { node, paid, as, router };
}
const said = (work: Promise<unknown>) =>
  work.then(
    (answer) => answer,
    (err: { cause?: { code?: string } }) => err.cause?.code ?? 'no code',
  );

describe('our service hands on what a made wallet signed', () => {
  afterEach(() => vi.restoreAllMocks());

  it('takes this person’s own transaction once, and says so each time it is asked with the same one', async () => {
    const s = await stand();
    const signed = await alice.signTransaction(FIELDS);
    const hash = keccak256(signed);
    expect(await s.as(ALICE).send({ chainId: CHAIN, signed })).toEqual({ hash });
    expect(await s.as(ALICE).send({ chainId: CHAIN, signed })).toEqual({ hash });
    expect(s.node.asked.filter((method) => method === 'eth_sendRawTransaction')).toHaveLength(1);
  });

  // Catches: a receipt that is there and can't be read, so that whoever sent waits for it for ever.
  it('what became of it can be read afterwards, as the practice network writes it', async () => {
    const s = await stand();
    const { hash } = await s.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction(FIELDS) });
    const receipt = await s.as(ALICE).read({ chainId: CHAIN, method: 'eth_getTransactionReceipt', params: [hash] });
    expect(receipt).toEqual({ chainId: CHAIN, result: RECEIPT, error: null });
  });

  it('passes on nothing that isn’t from the wallet of whoever is signed in, for this practice network, in the one form it takes', async () => {
    const s = await stand();
    const good = await alice.signTransaction(FIELDS);
    const sent = async (userId: string, signed: string, chainId = CHAIN) => said(s.as(userId).send({ chainId, signed }));
    expect(await sent(BOB, good)).toBe('wallet.send_refused');
    expect(await sent(ALICE, await bob.signTransaction(FIELDS))).toBe('wallet.send_refused');
    expect(await sent(TESTER, await tester.signTransaction(FIELDS))).toBe('wallet.node_no_wallet');
    expect(await sent(NOBODY, good)).toBe('wallet.node_no_wallet');
    expect(await sent(ALICE, await alice.signTransaction({ ...FIELDS, chainId: 1 }), 1)).toBe('wallet.send_real_network');
    expect(await sent(ALICE, await alice.signTransaction({ ...FIELDS, chainId: 1 }))).toBe('wallet.send_refused');
    expect(await sent(ALICE, await alice.signTransaction({ ...FIELDS, chainId: 84532 }), 84532)).toBe('wallet.node_unset');
    expect(await sent(ALICE, await alice.signTransaction({ ...FIELDS, to: null }))).toBe('wallet.send_refused');
    const list = [{ address: ZERO, storageKeys: [] }];
    expect(await sent(ALICE, await alice.signTransaction({ ...FIELDS, accessList: list }))).toBe('wallet.send_refused');
    expect(await sent(ALICE, serializeTransaction(FIELDS))).toBe('wallet.send_refused');
    expect(await sent(ALICE, '0x02c0')).toBe('wallet.send_refused');
    const old = await alice.signTransaction({ type: 'legacy', chainId: CHAIN, to: ZERO, gas: 21_000n, gasPrice: 1n });
    for (const wrong of [old, `${good}0`, `0x02${'00'.repeat(9_000)}`, 'zz']) expect(await sent(ALICE, wrong)).not.toHaveProperty('hash');
    const nobody = s.router.createCaller(edge({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' })).embeddedWallet;
    await expect(nobody.send({ chainId: CHAIN, signed: good })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(nobody.maySign({ chainId: CHAIN, unsigned: keccak256(good) })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(s.node.asked).toEqual([]);
  });

  it('a node that stands on another network gets nothing', async () => {
    const s = await stand('takes', 1);
    expect(await said(s.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction(FIELDS) }))).toBe('wallet.node_down');
    expect(s.node.asked).toEqual(['eth_chainId']);
  });

  it('gives a reason only when it surely didn’t go out, and never repeats the transaction, in an answer or a log', async () => {
    const written: string[] = [];
    for (const out of ['log', 'info', 'warn', 'error', 'debug'] as const)
      vi.spyOn(console, out).mockImplementation((...line) => void written.push(line.map(String).join(' ')));
    const signed = await alice.signTransaction(FIELDS);
    const answer = async (does: Parameters<typeof stand>[0]) => {
      const s = await stand(does);
      try {
        return await s.as(ALICE).send({ chainId: CHAIN, signed });
      } catch (err) {
        for (let at: unknown = err; at instanceof Error; at = at.cause) written.push(String(at.stack), JSON.stringify(at));
        return (err as { cause?: { code?: string } }).cause?.code ?? 'no code';
      }
    };
    expect(await answer('takes and dies')).toEqual({ hash: keccak256(signed) });
    expect(await answer('dies')).toBe('no code');
    expect(await answer({ error: 'nonce too low' })).toBe('no code');
    expect(await answer({ error: `already known ${signed}` })).toBe('no code');
    expect(await answer({ error: 'insufficient funds for gas * price + value' })).toBe('wallet.send_refused');
    expect(written.length).toBeGreaterThan(0);
    expect(written.join('\n')).not.toContain(signed.slice(10, 60));
  });

  it('a person hands in so many within an hour and no more; the same one again is no new one', async () => {
    const s = await stand();
    const all = await Promise.all(Array.from({ length: 61 }, (_, nonce) => alice.signTransaction({ ...FIELDS, nonce })));
    for (const signed of all.slice(0, 60)) expect(await s.as(ALICE).send({ chainId: CHAIN, signed })).toHaveProperty('hash');
    expect(await said(s.as(ALICE).send({ chainId: CHAIN, signed: all[60]! }))).toBe('wallet.send_too_many');
    expect(await s.as(ALICE).send({ chainId: CHAIN, signed: all[0]! })).toHaveProperty('hash');
    expect(await s.as(BOB).send({ chainId: CHAIN, signed: await bob.signTransaction(FIELDS) })).toHaveProperty('hash');
  });

  it('counts one paid signature for one transaction, on a practice network only and never for a tester', async () => {
    const s = await stand();
    const ask = { chainId: CHAIN, unsigned: keccak256(serializeTransaction(FIELDS)) };
    expect(await s.as(ALICE).maySign(ask)).toEqual({ counted: true });
    expect(await s.as(ALICE).maySign({ ...ask, unsigned: ask.unsigned.toUpperCase().replace('0X', '0x') })).toEqual({ counted: false });
    expect(await said(s.as(ALICE).maySign({ ...ask, chainId: 1 }))).toBe('wallet.send_real_network');
    expect(await said(s.as(ALICE).maySign({ ...ask, chainId: 84532 }))).toBe('wallet.node_unset');
    expect(await said(s.as(TESTER).maySign(ask))).toBe('wallet.node_no_wallet');
    expect(await s.paid.count(monthOf(new Date()))).toBe(1);
  });
});
