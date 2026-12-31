import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keccak256, parseTransaction, serializeTransaction, stringToHex, type Address, type Hex, type TransactionSerialized } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { callWords, embeddedWalletKey } from '@intafaced/contracts/protocol-embedded-wallet';
import { NETWORK } from '@intafaced/onchain-desk-contract';
import { approve } from '@intafaced/onchain-desk-contract/signed';
import { createProtocolRouter } from '../router.js';
import { ProtocolChain } from '../chain/client.js';
import { SessionRelay } from '../session/relay.js';
import { MemoryEmbeddedWalletStore, type EmbeddedWalletRow } from './embedded.js';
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

const callOf = (what: Parameters<typeof callWords>[0]): Hex => keccak256(stringToHex(callWords(what)));

/** `does`: what the node does with a transaction handed to it. */
async function stand(does: 'takes' | 'takes and dies' | 'dies' | { error: string } = 'takes', on = CHAIN, ceiling: number | null = 400) {
  const store = new MemoryEmbeddedWalletStore();
  const row = (userId: string, address: Address, test: boolean): EmbeddedWalletRow => ({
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
  const node = { has: new Set<string>(), asked: [] as string[], does, odd: undefined as unknown };
  const nodePost = async (url: string, body: string) => {
    const { method, params } = JSON.parse(body) as { method: string; params: string[] };
    expect(url).toBe(NODE);
    node.asked.push(method);
    if (method === 'eth_chainId') return { result: `0x${on.toString(16)}` };
    if (method === 'eth_getTransactionByHash' && node.odd !== undefined) return { result: node.odd };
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
      paidCeiling: () => ceiling,
      paidLog: () => {},
    },
  });
  const as = (userId: string) => {
    const it = router.createCaller(signedIn(userId)).embeddedWallet;
    /** Pressed, then handed in, as a page does it. */
    const send = async ({ chainId, signed }: { chainId: number; signed: string }) => {
      const id = randomUUID();
      const tx = /^0x02(?:[0-9a-f]{2}){60,}$/.test(signed) ? parseTransaction(signed as TransactionSerialized) : null;
      const wallet = { [ALICE]: alice, [BOB]: bob, [TESTER]: tester }[userId]?.address;
      if (tx?.to && wallet) {
        const call = callOf({ chainId, to: tx.to, value: tx.value ?? 0n, data: tx.data ?? '0x' });
        await it.open({ id, chainId, wallet, nonce: tx.nonce ?? 0, call, from: 0 }).catch(() => null);
      }
      return it.send({ id, chainId, signed });
    };
    return Object.assign(Object.create(it) as typeof it, { send, handIn: it.send });
  };
  return { node, paid, as, router };
}
const said = (work: Promise<unknown>) =>
  work.then(
    (answer) => answer,
    (err: { cause?: { code?: string } }) => err.cause?.code ?? 'no code',
  );

describe('our service hands on what a made wallet signed', () => {
  afterEach(() => vi.restoreAllMocks());

  // Catches: a page that is told to go on with a press that is over, and asks for a passkey for nothing.
  it('a press that was closed is not opened again, also when it was closed before it came', async () => {
    const own = (await stand()).as(ALICE);
    const { to, value, data, nonce } = FIELDS;
    const call = callOf({ chainId: CHAIN, to, value, data });
    const press = { id: randomUUID(), chainId: CHAIN, wallet: alice.address, nonce, call };
    expect(await own.close(press)).toEqual({ isOut: false });
    expect(await said(own.open({ ...press, from: 0 }))).toBe('wallet.send_closed');
    expect(await said(own.handIn({ id: press.id, chainId: CHAIN, signed: await alice.signTransaction(FIELDS) }))).toBe(
      'wallet.send_closed',
    );
  });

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
    expect(await sent(BOB, good)).toBe('wallet.node_no_wallet');
    expect(await sent(ALICE, await bob.signTransaction(FIELDS))).toBe('wallet.node_no_wallet');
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
    await expect(nobody.send({ id: randomUUID(), chainId: CHAIN, signed: good })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(nobody.maySign({ what: 'transaction', chainId: CHAIN, unsigned: serializeTransaction(FIELDS) })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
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
    const s = await stand('takes', CHAIN, 10_000);
    const all = await Promise.all(Array.from({ length: 61 }, (_, nonce) => alice.signTransaction({ ...FIELDS, nonce })));
    for (const signed of all.slice(0, 60)) expect(await s.as(ALICE).send({ chainId: CHAIN, signed })).toHaveProperty('hash');
    expect(await said(s.as(ALICE).send({ chainId: CHAIN, signed: all[60]! }))).toBe('wallet.send_too_many');
    expect(await s.as(ALICE).send({ chainId: CHAIN, signed: all[0]! })).toHaveProperty('hash');
    expect(await s.as(BOB).send({ chainId: CHAIN, signed: await bob.signTransaction(FIELDS) })).toHaveProperty('hash');
  });

  it('counts one paid signature for one transaction, on a practice network only and never for a tester', async () => {
    const s = await stand();
    const ask = { what: 'transaction' as const, chainId: CHAIN, unsigned: serializeTransaction(FIELDS) as string };
    expect(await s.as(ALICE).maySign(ask)).toEqual({ counted: true });
    expect(await said(s.as(ALICE).maySign({ ...ask, chainId: 1 }))).toBe('wallet.send_real_network');
    expect(await said(s.as(ALICE).maySign({ ...ask, chainId: 84532 }))).toBe('wallet.node_unset');
    expect(await said(s.as(TESTER).maySign(ask))).toBe('wallet.node_no_wallet');
    const counted = () => s.paid.count(monthOf(new Date()));
    expect(await counted(), 'before it is signed').toBe(1);
    const signed = await alice.signTransaction(FIELDS);
    await s.as(ALICE).send({ chainId: CHAIN, signed });
    await s.as(ALICE).send({ chainId: CHAIN, signed });
    expect(await counted()).toBe(1);
  });

  // Catches: one that arrives late and goes in, after its owner was told on another device that nothing was sent.
  it('hands in only for a press that is open, of whoever owns the wallet', async () => {
    const s = await stand();
    const signed = await alice.signTransaction(FIELDS);
    const [mine, theirs] = [s.as(ALICE), s.as(BOB)];
    const call = callOf({ chainId: CHAIN, to: FIELDS.to, value: FIELDS.value, data: FIELDS.data });
    const press = () => ({ id: randomUUID(), chainId: CHAIN, wallet: alice.address, nonce: FIELDS.nonce, call });
    const one = press();
    expect(await said(theirs.open({ ...one, from: 0 }))).toBe('wallet.node_no_wallet');
    expect(await said(theirs.handedIn({ chainId: CHAIN, wallet: alice.address, from: 0 }))).toBe('wallet.node_no_wallet');
    expect(await said(mine.handIn({ id: one.id, chainId: CHAIN, signed }))).toBe('wallet.send_closed');
    expect(await mine.open({ ...one, from: 0 })).toEqual({ handedIn: [] });
    expect(await said(theirs.close(one)), 'somebody else closes nothing here').toBe('wallet.node_no_wallet');
    expect(await mine.close(one)).toEqual({ isOut: false });
    expect(await said(mine.handIn({ id: one.id, chainId: CHAIN, signed }))).toBe('wallet.send_closed');
    expect(s.node.asked).not.toContain('eth_sendRawTransaction');
    const next = press();
    await mine.open({ ...next, from: 0 });
    expect(await mine.handIn({ id: next.id, chainId: CHAIN, signed })).toEqual({ hash: keccak256(signed) });
    expect(await mine.close(one)).toEqual({ isOut: true });
    // Where real money is nothing can be handed in, so no press begins there.
    expect(await said(mine.open({ ...press(), chainId: 1, from: 0 }))).toBe('wallet.send_real_network');
  });

  // Catches: a tester who can't send, or whose signatures are counted among those that are paid for.
  it('hands in for a tester’s wallet the same way, and counts nothing for it', async () => {
    const s = await stand('takes', CHAIN, null);
    const signed = await tester.signTransaction(FIELDS);
    expect(await s.as(TESTER).send({ chainId: CHAIN, signed })).toEqual({ hash: keccak256(signed) });
    expect(await s.paid.count(monthOf(new Date()))).toBe(0);
    expect(await said(s.as(TESTER).send({ chainId: 1, signed: await tester.signTransaction({ ...FIELDS, chainId: 1 }) }))).toBe(
      'wallet.send_real_network',
    );
  });

  // Catches: a way past the count, by handing in what nobody asked for.
  it('sends nothing for which there is no room, also when nobody asked before', async () => {
    const [unset, small] = [await stand('takes', CHAIN, null), await stand('takes', CHAIN, 20)];
    const signed = (nonce: number) => alice.signTransaction({ ...FIELDS, nonce });
    expect(await said(unset.as(ALICE).send({ chainId: CHAIN, signed: await signed(0) }))).toBe('wallet.paid_signature_ceiling_unset');
    expect(unset.node.asked).toEqual([]);
    for (const nonce of [0, 1]) expect(await small.as(ALICE).send({ chainId: CHAIN, signed: await signed(nonce) })).toHaveProperty('hash');
    expect(await said(small.as(ALICE).send({ chainId: CHAIN, signed: await signed(2) }))).toBe('wallet.paid_signatures_spent');
    // Taking a permission away still goes.
    const end = await alice.signTransaction({
      ...FIELDS,
      to: NETWORK.tokens[0]!.address,
      value: 0n,
      data: approve(NETWORK.tokens[0]!.address, NETWORK.cow.vaultRelayer, 0n).callData,
      nonce: 2,
    });
    expect(await small.as(ALICE).send({ chainId: CHAIN, signed: end })).toHaveProperty('hash');
    expect(small.node.asked.filter((method) => method === 'eth_sendRawTransaction')).toHaveLength(3);
  });

  describe('what was handed in is found again by its owner', () => {
    const at = async (s: Awaited<ReturnType<typeof stand>>, userId = ALICE) =>
      (await s.as(userId).handedIn({ chainId: CHAIN, wallet: userId === BOB ? bob.address : alice.address, from: 0 })).handedIn;

    it('with what tells it apart, on every device, and by nobody else', async () => {
      const s = await stand('takes and dies');
      const signed = await alice.signTransaction(FIELDS);
      await s.as(ALICE).send({ chainId: CHAIN, signed });
      const call = callOf({ chainId: CHAIN, to: FIELDS.to, value: FIELDS.value, data: FIELDS.data });
      const [one, ...others] = await at(s);
      expect(others).toEqual([]);
      expect(one).toMatchObject({
        hash: keccak256(signed),
        nonce: 0,
        call,
        to: FIELDS.to,
        maxFeePerGas: '2000000000',
        maxPriorityFeePerGas: '1',
      });
      expect(one!.agoMs).toBeLessThan(60_000);
      expect(JSON.stringify(one)).not.toContain(signed.slice(-60));
      expect(await at(s, BOB)).toEqual([]);
      expect((await s.as(ALICE).handedIn({ chainId: 84532, wallet: alice.address, from: 0 })).handedIn).toEqual([]);
    });

    it('also when nobody knows whether it went, but not when it surely didn’t', async () => {
      const lost = await stand('dies');
      expect(await said(lost.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction(FIELDS) }))).toBe('no code');
      expect(await at(lost)).toHaveLength(1);
      for (const [error, code] of [
        ['insufficient funds for gas * price + value', 'wallet.send_refused'],
        ['max fee per gas less than block base fee: address 0x1, maxFeePerGas: 1, baseFee: 2', 'wallet.send_fee'],
        ['replacement transaction underpriced', 'wallet.send_fee'],
      ] as const) {
        const s = await stand({ error });
        expect(await said(s.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction(FIELDS) }))).toBe(code);
        expect(await at(s)).toEqual([]);
        // The one before it may have gone, so its trace stays.
        lost.node.does = { error };
        expect(await said(lost.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction(FIELDS) }))).toBe(code);
        expect(await at(lost)).toHaveLength(1);
      }
    });
  });

  // Catches: "it is sent" because a node said something other than "I don't know it".
  it('only the transaction itself is a word that the network has it', async () => {
    for (const odd of [false, true, '0x0', {}, [], { hash: null }, { hash: `0x${'ab'.repeat(32)}` }]) {
      const s = await stand();
      s.node.odd = odd;
      await s.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction(FIELDS) });
      expect(s.node.asked, JSON.stringify(odd)).toContain('eth_sendRawTransaction');
    }
  });
});
