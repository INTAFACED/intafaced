import { randomUUID } from 'node:crypto';
import { setImmediate as turn } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  encodeFunctionData,
  keccak256,
  parseTransaction,
  serializeTransaction,
  stringToHex,
  type Address,
  type Hex,
  type TransactionSerialized,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { callWords, embeddedWalletKey } from '@intafaced/contracts/protocol-embedded-wallet';
import { NETWORK } from '@intafaced/onchain-desk-contract';
import { approve } from '@intafaced/onchain-desk-contract/signed';
import { loadArtifact } from '../chain/artifacts.js';
import { whileFrozen } from '../keeper/while-frozen.js';
import { createProtocolRouter } from '../router.js';
import { ProtocolChain } from '../chain/client.js';
import { SessionRelay } from '../session/relay.js';
import { MemoryEmbeddedWalletStore, type EmbeddedWalletRow } from './embedded.js';
import { nodePost as overHttp, walletNodeReader, type NodePost } from './node-read.js';
import { MemoryPaidSignatureStore, monthOf } from './paid-signatures.js';
import { coinsIn, type Stopped } from './what-leaves.js';
import { whilePaused, type Act } from './while-paused.js';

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

const [KEEPER, OWN_KEY] = [`0x${'4'.repeat(40)}`, `0x${'5'.repeat(40)}`] as [Address, Address];
const blockOf = (height: bigint) => {
  const hashOf = (n: bigint) => `0x${(n + 1n).toString(16).padStart(64, '0')}`;
  return { number: `0x${height.toString(16)}`, hash: hashOf(height), parentHash: hashOf(height - 1n), transactions: [] };
};
const never = () => Promise.reject(new Error('nobody is asked here'));
/** The service's own rule for what a frozen account may still do for protected money. */
const { protects } = whileFrozen({ freeze: { frozen: never }, stop: { stopped: never }, peopleOf: never });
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
  const node = {
    has: new Set<string>(),
    asked: [] as string[],
    does,
    odd: undefined as unknown,
    /** What the network has in blocks: how many of anybody's, and under which hashes. */
    used: 0,
    done: new Set<string>(),
    isDown: false,
    /** How a question gets to the node. */
    way: null as NodePost | null,
  };
  const frozen = { is: false as boolean | 'unanswered', asked: 0, changedAt: null as Date | null, isSignedIn: true };
  /** What svc-money says of a payment, and what it was asked. */
  const limit = { says: null as Stopped | null, asked: [] as Act[] };
  const answers = async (url: string, body: string) => {
    const { method, params } = JSON.parse(body) as { method: string; params: string[] };
    expect(url).toBe(NODE);
    node.asked.push(method);
    if (method === 'eth_chainId') return { result: `0x${on.toString(16)}` };
    if (method === 'eth_getTransactionByHash' && node.odd !== undefined) return { result: node.odd };
    if (method === 'eth_getTransactionByHash') return { result: node.has.has(params[0]!) ? { hash: params[0] } : null };
    if (method === 'eth_getBlockByNumber') {
      if (node.isDown) throw new Error('no answer');
      return { result: blockOf(params[0] === 'latest' ? 100n : BigInt(params[0]!)) };
    }
    if (method === 'eth_getTransactionCount') return { result: `0x${node.used.toString(16)}` };
    if (method === 'eth_getTransactionReceipt') {
      return { result: node.done.has(params[0]!) ? { ...RECEIPT, transactionHash: params[0] } : null };
    }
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
      nodePost: (url, body, waitMs) => (node.way ?? answers)(url, body, waitMs),
      paid,
      paidCeiling: () => ceiling,
      paidLog: () => {},
      keeperOn: () => KEEPER,
      isOwnKey: async (_, __, key) => key === OWN_KEY,
      staysHere: whilePaused({
        pauses: {
          paused: async () => {
            frozen.asked += 1;
            if (frozen.is === 'unanswered') throw new Error('svc-identity is away');
            return { now: frozen.is, changedAt: frozen.changedAt };
          },
        },
        signIns: { signInOf: async () => ({ userId: ALICE, since: new Date(0).toISOString(), isOpen: frozen.isSignedIn }) },
        isCoin: coinsIn({ dollars: null, own: { trading: [], spending: null, savings: null } }),
        keeperOn: () => KEEPER,
        tightens: ({ data }) => protects({ client: { readContract: never } as never, keeper: KEEPER }, data as Hex),
        keptBack: async () => null,
        pays: async (_, act) => {
          limit.asked.push(act);
          return limit.says;
        },
      }),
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
  return { node, answers, store, paid, as, router, frozen, limit };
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

  // Catches: a wallet that can't be read, and a payment that is refused, in the seconds in which the practice network writes its copy (#23717).
  it('waits for a practice network that is silent for 8 seconds, and not for a real one', async () => {
    const s = await stand();
    const signed = await alice.signTransaction(FIELDS);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
        const over = new AbortController();
        setTimeout(() => over.abort(new Error(`no answer in ${ms} ms`)), ms);
        return over.signal;
      });
      // Like Anvil: it takes every question, and answers them all once its copy is written.
      let isCopied = () => {};
      const copied = new Promise<void>((go) => {
        isCopied = go;
      });
      setTimeout(() => isCopied(), 8_000);
      const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, { body, signal } = {}) => {
        await Promise.race([copied, new Promise((_go, no) => signal!.addEventListener('abort', () => no(signal!.reason)))]);
        return Response.json(await s.answers(NODE, String(body)));
      });
      s.node.way = overHttp;
      const lock = { check: never, take: never } as never;
      const real = walletNodeReader({
        store: s.store,
        nodes: () => ({ kind: 'set', urls: new Map(), real: { urls: new Map([[1, ['http://one', 'http://two']]]), lock } }),
      });
      const ended: string[] = [];
      const until = <T>(name: string, work: Promise<T>) => work.finally(() => ended.push(name));
      const read = until(
        'read',
        said(s.as(ALICE).read({ chainId: CHAIN, method: 'eth_getTransactionCount', params: [alice.address, 'latest'] })),
      );
      const sent = until('sent', said(s.as(ALICE).send({ chainId: CHAIN, signed })));
      const refused = until(
        'real',
        real(ALICE, { chainId: 1, method: 'eth_blockNumber', params: [] }).catch((err: { code?: string }) => err.code),
      );
      // Each of them stands before a silent node: two of ours, and both of the real ones.
      while (fetched.mock.calls.length < 4) await turn();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(ended).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(await refused).toBe('wallet.node_down');
      await vi.advanceTimersByTimeAsync(2_999);
      expect(ended).toEqual(['real']);
      await vi.advanceTimersByTimeAsync(1);
      expect(await read).toEqual({ chainId: CHAIN, result: '0x0', error: null });
      expect(await sent).toEqual({ hash: keccak256(signed) });
      expect(s.node.asked.filter((method) => method === 'eth_sendRawTransaction')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: a receipt that is there and can't be read, so that whoever sent waits for it for ever.
  it('what became of it can be read afterwards, as the practice network writes it', async () => {
    const s = await stand();
    const { hash } = await s.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction(FIELDS) });
    s.node.done.add(hash);
    const receipt = await s.as(ALICE).read({ chainId: CHAIN, method: 'eth_getTransactionReceipt', params: [hash] });
    expect(receipt).toEqual({ chainId: CHAIN, result: { ...RECEIPT, transactionHash: hash }, error: null });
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
    const all = await Promise.all(
      Array.from({ length: 61 }, (_, nonce) => alice.signTransaction({ ...FIELDS, nonce, value: BigInt(nonce) })),
    );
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

  // Catches: a limit for a day that is used up by payments that never went, so that the next real one doesn't go.
  it('nobody counts what doesn’t go: a press that is over, and the same thing twice', async () => {
    const s = await stand();
    const own = s.as(ALICE);
    const first = await alice.signTransaction(FIELDS);
    await own.send({ chainId: CHAIN, signed: first });
    s.node.has.clear();
    s.limit.asked.length = 0;
    const month = monthOf(new Date());
    const before = await s.paid.count(month);
    expect(await said(own.send({ chainId: CHAIN, signed: await alice.signTransaction({ ...FIELDS, nonce: FIELDS.nonce + 1 }) }))).toBe(
      'wallet.send_twice',
    );
    const { to, value, data } = FIELDS;
    const nonce = FIELDS.nonce + 2;
    const press = { id: randomUUID(), chainId: CHAIN, wallet: alice.address, nonce };
    await own.close({ ...press, call: callOf({ chainId: CHAIN, to, value: value + 1n, data }) });
    const late = await alice.signTransaction({ ...FIELDS, value: value + 1n, nonce });
    expect(await said(own.handIn({ id: press.id, chainId: CHAIN, signed: late }))).toBe('wallet.send_closed');
    expect(s.limit.asked).toEqual([]);
    expect(await s.paid.count(month)).toBe(before);
  });

  // Catches: the same payment from two devices in one moment that takes twice as much of what a day lets go.
  it('the same thing under two numbers at once is counted once and goes once', async () => {
    const s = await stand();
    const both = await Promise.all([0, 1].map((nonce) => alice.signTransaction({ ...FIELDS, nonce })));
    const answers = await Promise.all(both.map((signed) => said(s.as(ALICE).send({ chainId: CHAIN, signed }))));
    expect(answers.filter((one) => one === 'wallet.send_twice')).toHaveLength(1);
    expect(s.limit.asked).toHaveLength(1);
    expect(await s.paid.count(monthOf(new Date()))).toBe(1);
    expect(s.node.has.size).toBe(1);
  });

  // Catches: a payment that somebody heard no about in a freeze, and that goes later all the same; and "it is out" about one that never went.
  it('a press that hears no is over, whatever the reason', async () => {
    const signed = await alice.signTransaction(FIELDS);
    const { to, value, data, nonce } = FIELDS;
    const press = { chainId: CHAIN, wallet: alice.address, nonce, call: callOf({ chainId: CHAIN, to, value, data }) };
    for (const [stops, code] of [
      [(s: Awaited<ReturnType<typeof stand>>) => (s.frozen.is = true), 'wallet.send_frozen'],
      [(s: Awaited<ReturnType<typeof stand>>) => (s.frozen.is = 'unanswered'), 'wallet.send_freeze_unread'],
      [(s: Awaited<ReturnType<typeof stand>>) => (s.limit.says = 'over day'), 'wallet.send_over_day'],
    ] as const) {
      const s = await stand();
      const own = s.as(ALICE);
      const id = randomUUID();
      await own.open({ ...press, id, from: 0 });
      stops(s);
      expect(await said(own.handIn({ id, chainId: CHAIN, signed }))).toBe(code);
      Object.assign(s.frozen, { is: false });
      s.limit.says = null;
      expect(await said(own.handIn({ id, chainId: CHAIN, signed })), code).toBe('wallet.send_closed');
      expect(await own.close({ ...press, id, call: null }), code).toEqual({ isOut: false });
      expect(s.node.asked).not.toContain('eth_sendRawTransaction');
      // A new press goes.
      expect(await own.send({ chainId: CHAIN, signed })).toHaveProperty('hash');
    }
  });

  // Catches: "nothing was sent" about a transaction that another try of the same press had handed in.
  it('a no to one try says nothing while the very same went in with another', async () => {
    for (const [stops, code] of [
      [(s: Awaited<ReturnType<typeof stand>>) => (s.frozen.is = true), 'wallet.send_frozen'],
      [(s: Awaited<ReturnType<typeof stand>>) => (s.limit.says = 'off'), 'wallet.send_off'],
      [(s: Awaited<ReturnType<typeof stand>>) => (s.limit.says = 'over day'), 'wallet.send_over_day'],
    ] as const) {
      // The first one's answer was lost on its way from the node, which doesn't show it yet.
      const s = await stand('dies');
      const own = s.as(ALICE);
      const signed = await alice.signTransaction(FIELDS);
      const { to, value, data, nonce } = FIELDS;
      const id = randomUUID();
      await own.open({ id, chainId: CHAIN, wallet: alice.address, nonce, call: callOf({ chainId: CHAIN, to, value, data }), from: 0 });
      expect(await said(own.handIn({ id, chainId: CHAIN, signed }))).toBe('no code');
      stops(s);
      expect(await said(own.handIn({ id, chainId: CHAIN, signed })), code).toBe('no code');
      // Something else under the next number did surely not go.
      const other = await alice.signTransaction({ ...FIELDS, nonce: 1, value: 8n });
      expect(await said(own.send({ chainId: CHAIN, signed: other }))).toBe(code);
    }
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
    const signed = (nonce: number) => alice.signTransaction({ ...FIELDS, nonce, value: BigInt(nonce) });
    expect(await said(unset.as(ALICE).send({ chainId: CHAIN, signed: await signed(0) }))).toBe('wallet.paid_signature_ceiling_unset');
    expect(unset.node.asked).not.toContain('eth_sendRawTransaction');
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

  describe('whatever was handed in and isn’t final counts, at every number', () => {
    const at = (nonce: number, over: Partial<typeof FIELDS> = {}) => alice.signTransaction({ ...FIELDS, nonce, ...over });
    const goes = async (s: Awaited<ReturnType<typeof stand>>, signed: Promise<Hex>) =>
      said(s.as(ALICE).send({ chainId: CHAIN, signed: await signed }));

    // Catches: two in a row that the network forgets, and the second of them sent anew under the number of the first: then both come back and it is paid twice.
    it('the same thing never goes out under a second number while the first can still go in', async () => {
      const s = await stand();
      const [first, second] = [await at(0, { value: 1n }), await at(1)];
      for (const signed of [first, second]) expect(await goes(s, Promise.resolve(signed))).toEqual({ hash: keccak256(signed) });
      s.node.has.clear();
      expect(await goes(s, at(0)), 'lower').toBe('wallet.send_twice');
      expect(await goes(s, at(2)), 'higher').toBe('wallet.send_twice');
      expect(s.node.has.size).toBe(0);
      expect(await goes(s, at(1)), 'the very same one again').toEqual({ hash: keccak256(second) });
      expect(await goes(s, at(1, { maxFeePerGas: 9_000_000_000n })), 'dearer, under its own number').toHaveProperty('hash');
      expect(await goes(s, at(0, { value: 3n })), 'something else').toHaveProperty('hash');
      expect(await goes({ ...s, as: () => s.as(BOB) }, bob.signTransaction(FIELDS)), 'somebody else').toHaveProperty('hash');
    });

    it('once it went in, or its number is over for good, the same thing can be sent again', async () => {
      const s = await stand();
      const first = await at(0);
      await goes(s, Promise.resolve(first));
      expect(await goes(s, at(1))).toBe('wallet.send_twice');
      s.node.done.add(keccak256(first));
      expect(await goes(s, at(1)), 'it went in').toHaveProperty('hash');
      expect(await goes(s, at(2))).toBe('wallet.send_twice');
      s.node.used = 2;
      expect(await goes(s, at(2)), 'something else used the number up').toHaveProperty('hash');
    });

    // Catches: a payment that was in a block going out twice, because the block was taken back and the network forgot it.
    it('one whose block was taken back counts again', async () => {
      const s = await stand();
      const first = await at(0);
      await goes(s, Promise.resolve(first));
      s.node.done.add(keccak256(first));
      s.node.done.delete(keccak256(first));
      s.node.has.clear();
      expect(await goes(s, at(1))).toBe('wallet.send_twice');
      expect(await goes(s, Promise.resolve(first)), 'the very same one again').toHaveProperty('hash');
    });

    it('without the network’s word it says so, and something else still goes', async () => {
      const s = await stand();
      await goes(s, at(0));
      s.node.isDown = true;
      expect(await goes(s, at(1))).toBe('wallet.node_down');
      expect(await goes(s, at(1, { value: 2n }))).toHaveProperty('hash');
    });
  });

  describe('a stop for protected money', () => {
    const { abi } = loadArtifact('AccountKeeper');
    const stop = encodeFunctionData({ abi, functionName: 'stop', args: [alice.address, 1n, [], []] });
    const urgent = (nonce: number, over: Partial<typeof FIELDS> = {}) =>
      alice.signTransaction({ ...FIELDS, nonce, to: KEEPER, value: 0n, data: stop, ...over });
    const handIn = async (s: Awaited<ReturnType<typeof stand>>, signed: Promise<Hex>, id = randomUUID()) =>
      said(s.as(ALICE).handIn({ id, chainId: CHAIN, signed: await signed }));

    // Catches: money that somebody takes out while its owner is told to wait for a payment that hangs.
    it('waits for nothing, needs no press that is open, and keeps its number', async () => {
      const s = await stand();
      const payment = await alice.signTransaction(FIELDS);
      await s.as(ALICE).send({ chainId: CHAIN, signed: payment });
      s.frozen.is = true;
      s.node.isDown = true;
      expect(await handIn(s, urgent(0))).toHaveProperty('hash');
      expect(await handIn(s, urgent(1)), 'and once more under the next number').toHaveProperty('hash');
      const other = await urgent(2, { data: '0xa9059cbb' });
      expect(await said(s.as(ALICE).send({ chainId: CHAIN, signed: other })), 'anything else there').toBe('wallet.send_frozen');
      s.frozen.is = false;
      s.node.has.clear();
      expect(await said(s.as(ALICE).send({ chainId: CHAIN, signed: payment })), 'what it pushed out').toBe('wallet.send_closed');
      expect(await said(s.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction({ ...FIELDS, value: 1n }) }))).toBe(
        'wallet.send_closed',
      );
    });

    // Catches: a stop that the network lost and that can't go in again, or a payment that takes its number, because somebody pressed for that one meanwhile.
    it('a payment that it turned away is over, so the stop goes in again and that payment never does', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const s = await stand();
        const own = s.as(ALICE);
        const stopped = await handIn(s, urgent(0));
        const press = { id: randomUUID(), chainId: CHAIN };
        const { to, value, data } = FIELDS;
        await own.open({ ...press, wallet: alice.address, nonce: 0, call: callOf({ chainId: CHAIN, to, value, data }), from: 0 });
        const signed = await alice.signTransaction(FIELDS);
        expect(await said(own.handIn({ ...press, signed }))).toBe('wallet.send_closed');
        s.node.has.clear();
        expect(await own.again({ chainId: CHAIN, wallet: alice.address })).toEqual({ wentIn: 1 });
        expect(stopped).toEqual({ hash: [...s.node.has][0] });
        vi.setSystemTime(Date.now() + 5 * 60_000 + 1_000);
        expect(await said(own.handIn({ ...press, signed }))).toBe('wallet.send_closed');
        expect(s.node.has.size).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('and what the person’s own main key needs for one goes the same way, to nobody else and no more than that', async () => {
      const s = await stand();
      await s.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction(FIELDS) });
      const gift = { to: OWN_KEY, data: '0x' as Hex, value: 10n ** 15n };
      expect(await handIn(s, urgent(0, gift))).toHaveProperty('hash');
      for (const over of [{ to: `0x${'77'.repeat(20)}` as Hex }, { value: 10n ** 17n }])
        expect(await handIn(s, urgent(0, { ...gift, ...over }))).toBe('wallet.send_closed');
    });

    it('is only that very call to that very contract, and one that was closed stays closed', async () => {
      const s = await stand();
      const elsewhere = [{ to: OWN_KEY }, { value: 1n }, { data: '0xa9059cbb' as Hex }];
      for (const over of elsewhere) expect(await handIn(s, urgent(0, over)), JSON.stringify(over.data)).toBe('wallet.send_closed');
      const press = { id: randomUUID(), chainId: CHAIN, wallet: alice.address, nonce: 0 };
      const call = callOf({ chainId: CHAIN, to: KEEPER, value: 0n, data: stop });
      expect(await s.as(ALICE).close({ ...press, call })).toEqual({ isOut: false });
      expect(await handIn(s, urgent(0), press.id)).toBe('wallet.send_closed');
      expect(s.node.has.size).toBe(0);
    });
  });

  describe('while its owner has frozen their account', () => {
    // Catches: a payment that leaves a wallet of somebody who pressed "Freeze everything".
    it('nothing goes out, and nothing either while nobody can say whether they did', async () => {
      for (const [is, code] of [
        [true, 'wallet.send_frozen'],
        ['unanswered', 'wallet.send_freeze_unread'],
      ] as const) {
        const s = await stand();
        s.frozen.is = is;
        expect(await said(s.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction(FIELDS) }))).toBe(code);
        expect(s.node.asked).not.toContain('eth_sendRawTransaction');
        expect((await s.as(ALICE).handedIn({ chainId: CHAIN, wallet: alice.address, from: 0 })).handedIn).toEqual([]);
        // It is asked anew each time.
        s.frozen.is = false;
        expect(await said(s.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction(FIELDS) }))).toHaveProperty('hash');
      }
    });

    it('one that the network has already is only told, taking a permission away still goes, and nothing is given to anybody', async () => {
      const s = await stand();
      const signed = await alice.signTransaction(FIELDS);
      const sent = await s.as(ALICE).send({ chainId: CHAIN, signed });
      s.frozen.is = true;
      expect(await s.as(ALICE).send({ chainId: CHAIN, signed })).toEqual(sent);
      const [token] = NETWORK.tokens;
      const away = approve(token!.address, NETWORK.cow.vaultRelayer, 0n);
      const goes = async (call: object) =>
        said(s.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction({ ...FIELDS, ...call }) }));
      expect(await goes({ to: token!.address, value: 0n, data: away.callData, nonce: 1 })).toHaveProperty('hash');
      // Not to a stranger, and not to the person's own main key either.
      for (const to of [`0x${'6'.repeat(40)}`, OWN_KEY])
        expect(await goes({ to, value: 1_000n, data: '0x', nonce: 2 }), to).toBe('wallet.send_frozen');
    });

    // Catches: a signature that somebody gets while the account is paused, and uses when it is open again.
    it('nothing is signed with a passkey either, whatever it is, and nothing is counted for it', async () => {
      const typedData = {
        domain: { name: 'USD Coin', chainId: CHAIN },
        types: {
          EIP712Domain: [
            { name: 'name', type: 'string' },
            { name: 'chainId', type: 'uint256' },
          ],
          Permit: [{ name: 'spender', type: 'address' }],
        },
        primaryType: 'Permit',
        message: { spender: OWN_KEY },
      };
      const asks = [
        { what: 'transaction', chainId: CHAIN, unsigned: serializeTransaction(FIELDS) as string },
        { what: 'typed data', json: JSON.stringify(typedData) },
        { what: 'message', message: 'mine' },
      ] as const;
      for (const [is, code] of [
        [true, 'wallet.send_frozen'],
        ['unanswered', 'wallet.send_freeze_unread'],
      ] as const) {
        const s = await stand();
        s.frozen.is = is;
        for (const ask of asks) expect(await said(s.as(ALICE).maySign(ask)), ask.what).toBe(code);
        expect(await s.paid.count(monthOf(new Date()))).toBe(0);
      }
    });
  });

  // Catches: "stop payments" and the limit for a day that hold for one kind of wallet, and not for one that opens with a passkey.
  it('nothing is signed, handed in or handed in again against what its owner said about payments', async () => {
    const message = { spender: OWN_KEY };
    const types = { Permit: [{ name: 'spender', type: 'address' }] };
    const json = JSON.stringify({ domain: { chainId: CHAIN }, types, primaryType: 'Permit', message });
    for (const [says, code] of [
      ['off', 'wallet.send_off'],
      ['over day', 'wallet.send_over_day'],
      ['limit unanswered', 'wallet.send_limit_unread'],
    ] as const) {
      const s = await stand();
      s.limit.says = says;
      const own = s.as(ALICE);
      expect(await said(own.maySign({ what: 'transaction', chainId: CHAIN, unsigned: serializeTransaction(FIELDS) }))).toBe(code);
      expect(await said(own.maySign({ what: 'typed data', json }))).toBe(code);
      // How long a sentence is as it is signed, because it could be the short form of something that nobody can read.
      expect(await said(own.maySign({ what: 'message', message: 'für €' }))).toBe(code);
      expect(await s.paid.count(monthOf(new Date()))).toBe(0);
      const signed = await alice.signTransaction(FIELDS);
      expect(await said(own.send({ chainId: CHAIN, signed }))).toBe(code);
      expect(s.node.asked).not.toContain('eth_sendRawTransaction');
      // Its number goes along each time, so one payment counts once, however often it is asked about.
      const { to, value, data, nonce } = FIELDS;
      const payment = { is: 'transaction', chainId: CHAIN, from: alice.address, value: `0x${value.toString(16)}`, data, nonce };
      const [first, typed, sentence, second] = s.limit.asked;
      for (const one of [first, second]) expect(one).toEqual({ ...payment, to: expect.stringMatching(new RegExp(to, 'i')) });
      expect(typed).toEqual({ is: 'typed', from: alice.address, primaryType: 'Permit', types, domain: { chainId: CHAIN }, message });
      expect(sentence).toEqual({ is: 'message', bytes: 8 });

      s.limit.says = null;
      await own.send({ chainId: CHAIN, signed });
      s.node.has.clear();
      s.node.asked.length = 0;
      s.limit.says = says;
      expect(await own.again({ chainId: CHAIN, wallet: alice.address })).toEqual({ wentIn: 0 });
      expect(s.node.asked).not.toContain('eth_sendRawTransaction');
    }
  });

  describe('what the network lost goes in again', () => {
    beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
    afterEach(() => void vi.useRealTimers());
    const later = (ms = 16_000) => vi.setSystemTime(Date.now() + ms);
    /** Two payments went out, one behind the other, and then the node knows neither. */
    async function forgotten() {
      const s = await stand();
      const both = [await alice.signTransaction(FIELDS), await alice.signTransaction({ ...FIELDS, nonce: 1, value: 8n })];
      for (const signed of both) await s.as(ALICE).send({ chainId: CHAIN, signed });
      later();
      s.node.has.clear();
      s.node.asked.length = 0;
      const again = (who = ALICE, wallet: string = alice.address) => s.as(who).again({ chainId: CHAIN, wallet });
      const has = () => [...s.node.has];
      return {
        ...s,
        again,
        has,
        both,
        hashes: both.map((raw) => keccak256(raw)),
        sent: () => s.node.asked.filter((one) => one === 'eth_sendRawTransaction'),
      };
    }

    // Catches: somebody who can neither pay nor order any more, because two payments were lost and nobody hands them in.
    it('the very same ones, the lowest first, and those that it has or that are through are left alone', async () => {
      const s = await forgotten();
      s.limit.asked.length = 0;
      expect(await s.again()).toEqual({ wentIn: 2 });
      // Each is asked about under its own number, so that it counts as the one that it is.
      expect(s.limit.asked).toMatchObject([
        { nonce: 0, value: `0x${FIELDS.value.toString(16)}` },
        { nonce: 1, value: '0x8' },
      ]);
      expect(s.has()).toEqual(s.hashes);
      later();
      expect(await s.again()).toEqual({ wentIn: 0 });
      s.node.has.clear();
      s.node.used = 1;
      later();
      expect(await s.again()).toEqual({ wentIn: 1 });
      expect(s.has()).toEqual([s.hashes[1]]);
      expect(s.sent()).toHaveLength(3);
    });

    // Catches: a payment from before "Freeze everything" that leaves by itself, during it or after the account is open again.
    it('nothing from before a freeze, during it or afterwards, and nothing while nobody can say', async () => {
      for (const how of [
        { is: true },
        { is: 'unanswered' as const },
        { is: false, changedAt: 'since' },
        { is: false, isSignedIn: false },
      ]) {
        const s = await forgotten();
        Object.assign(s.frozen, how, 'changedAt' in how ? { changedAt: new Date() } : {});
        expect(await s.again(), JSON.stringify(how)).toEqual({ wentIn: 0 });
        expect(s.sent()).toEqual([]);
      }
    });

    // Catches: a payment that somebody presses again because it is still on its way, and that goes out twice: the first one is through by that moment.
    it('one that went in again and through is still the one that its owner means', async () => {
      const s = await forgotten();
      expect(await s.again()).toEqual({ wentIn: 2 });
      for (const hash of s.hashes) s.node.done.add(hash);
      const same = async () => said(s.as(ALICE).send({ chainId: CHAIN, signed: await alice.signTransaction({ ...FIELDS, nonce: 2 }) }));
      expect(await same()).toBe('wallet.send_twice');
      later(5 * 60_000);
      expect(await same(), 'by then they have seen it').toHaveProperty('hash');
    });

    it('nothing of somebody else, nothing on a real network, and not again and again', async () => {
      const s = await forgotten();
      expect(await said(s.again(BOB))).toBe('wallet.node_no_wallet');
      expect(await said(s.as(ALICE).again({ chainId: 1, wallet: alice.address }))).toBe('wallet.send_real_network');
      expect(s.node.asked).toEqual([]);
      expect(await s.again()).toEqual({ wentIn: 2 });
      s.node.has.clear();
      expect(await s.again(), 'a moment later').toEqual({ wentIn: 0 });
    });

    it('nothing while the node doesn’t clearly say that it has none, and a no of the node changes nothing about it', async () => {
      const s = await forgotten();
      s.node.odd = false;
      expect(await s.again()).toEqual({ wentIn: 0 });
      expect(s.sent()).toEqual([]);
      s.node.odd = undefined;
      s.node.does = { error: 'insufficient funds for gas * price + value' };
      later();
      expect(await s.again()).toEqual({ wentIn: 0 });
      expect(s.sent()).toHaveLength(2);
      const { handedIn } = await s.as(ALICE).handedIn({ chainId: CHAIN, wallet: alice.address, from: 0 });
      expect(handedIn.map(({ hash }) => hash).sort()).toEqual([...s.hashes].sort());
      expect(JSON.stringify(handedIn)).not.toContain(s.both[0]!.slice(2, 60));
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
