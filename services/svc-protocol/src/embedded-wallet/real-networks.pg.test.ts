// What this catches: real money that leaves without the lock, past its day, or while two nodes say different things; a retry that counts twice, and a wallet
// told that nothing went out while one node has it.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { encodeFunctionData, erc20Abi, keccak256, parseTransaction, serializeTransaction, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { callWords, embeddedWalletKey } from '@intafaced/contracts/protocol-embedded-wallet';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { createDb } from '@intafaced/db/drizzle';
import { compare, parseAmount } from '@intafaced/money-math';
import { RealMoneyRefusedError, type RealMoneyMove, type Tally } from '@intafaced/real-money-lock';
import { stringToHex } from 'viem';
import { MemoryEmbeddedWalletStore } from './embedded.js';
import { signatureCounter } from './may-sign.js';
import { nodesBehindLock, walletNodeReader, walletNodesFromSetting, type WalletNodes } from './node-read.js';
import { walletNodeSender, walletSendsAgain, walletsOf } from './node-send.js';
import { MemoryPaidSignatureStore } from './paid-signatures.js';
import { PostgresTally, type SendLock } from './real-sends.js';
import { postgresHandInLimit } from './send-hours.js';
import { PostgresSendStore } from './sends.js';

const URL_ = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
if (!(await postgresAvailable(URL_))) throw new Error('postgres unavailable');
const db = createDb({ url: URL_, schema: 'protocol', max: 8 }, {});
const sql: Sql = db.sql;
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');

const CHAIN = 8_453;
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const SHOP = '0x3333333333333333333333333333333333333333';
const PERSON = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const SETTING = JSON.stringify({ [CHAIN]: ['https://one.test/rpc', 'https://two.test/rpc'] });
const pays = (units: bigint, to: Address = SHOP) => encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, units] });
const entry = (key: string, usd: string) => ({ purpose: 'send' as const, key, account: '0xa', usd: parseAmount(usd), atMs: Date.now() });

/** Stands for a release of both founders: this wallet, 50 at once and 120 in a day. What a release itself has to be, its own package proves. */
const lockOver = (tally: Tally, allowed: string): SendLock & { ended: boolean } => {
  const holds = (move: RealMoneyMove) => {
    if (lock.ended) throw new RealMoneyRefusedError('release_ended');
    if (move.account.toLowerCase() !== allowed.toLowerCase()) throw new RealMoneyRefusedError('account_not_allowed');
    if (move.usd === null) throw new RealMoneyRefusedError('amount_unknown');
    if (compare(move.usd, parseAmount('50')) > 0) throw new RealMoneyRefusedError('above_largest');
    return { ...move, usd: move.usd, account: move.account.toLowerCase(), atMs: Date.now() };
  };
  const lock = {
    ended: false,
    check: async (move: RealMoneyMove) => tally.fits(holds(move), parseAmount('120')),
    take: async (move: RealMoneyMove) => tally.take(holds(move), parseAmount('120')),
  };
  return lock;
};

type Does = 'takes' | 'takes and dies' | 'dies' | { error: string };
async function stand() {
  const mine = privateKeyToAccount(generatePrivateKey());
  const store = new MemoryEmbeddedWalletStore();
  await store.insert({
    userId: PERSON,
    idempotencyKey: embeddedWalletKey(PERSON),
    provider: 'turnkey',
    providerWalletId: 'sub/real',
    address: mine.address,
    test: false,
    createdAt: new Date(),
  });
  const node = () => ({ does: 'takes' as Does, has: new Set<string>(), chain: CHAIN, balance: 9n, block: 100n, got: 0 });
  const nodes_: Record<string, ReturnType<typeof node>> = { 'one.test': node(), 'two.test': node() };
  const [one, two] = [nodes_['one.test']!, nodes_['two.test']!];
  const post = async (url: string, body: string) => {
    const at = nodes_[new URL(url).host]!;
    const { method, params } = JSON.parse(body) as { method: string; params: string[] };
    const word = (n: bigint) => `0x${n.toString(16).padStart(64, '0')}`;
    if (method === 'eth_chainId') return { result: `0x${at.chain.toString(16)}` };
    if (method === 'eth_getBalance') return { result: `0x${at.balance.toString(16)}` };
    if (method === 'eth_getTransactionCount') return { result: '0x0' };
    if (method === 'eth_getTransactionReceipt') return { result: null };
    if (method === 'eth_getTransactionByHash') return { result: at.has.has(params[0]!) ? { hash: params[0] } : null };
    if (method === 'eth_getBlockByNumber') {
      const height = params[0]!.startsWith('0x') ? BigInt(params[0]!) : params[0] === 'finalized' ? at.block - 50n : at.block;
      return { result: { number: `0x${height.toString(16)}`, hash: word(height + 1n), parentHash: word(height), transactions: [] } };
    }
    if (method !== 'eth_sendRawTransaction') throw new Error(`unexpected ${method}`);
    at.got += 1;
    if (typeof at.does === 'object') return { error: { code: -32000, message: at.does.error } };
    if (at.does === 'dies') throw new Error('no answer');
    at.has.add(keccak256(params[0] as Hex));
    if (at.does === 'takes and dies') throw new Error('no answer');
    return { result: keccak256(params[0] as Hex) };
  };
  const lock = lockOver(new PostgresTally(sql), mine.address);
  const nodes: WalletNodes = await nodesBehindLock(walletNodesFromSetting(SETTING), async () => lock);
  const sends = new PostgresSendStore(sql);
  const walletOf = walletsOf(store);
  const staysHere = async () => null;
  const paid = new MemoryPaidSignatureStore();
  const counter = signatureCounter({ store, nodes: () => nodes, post, staysHere, paid: { store, paid, ceiling: () => 400 } });
  const base = { walletOf, nodes: () => nodes, post, sends, staysHere, keeperOn: () => null };
  const send = walletNodeSender({ ...base, mayHandIn: postgresHandInLimit(sql), counted: counter.sent, isOwnKey: async () => false });
  const fields = { type: 'eip1559' as const, chainId: CHAIN, to: USDC as Address, value: 0n, nonce: 0, gas: 65_000n };
  const fee = { maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1n };
  type Change = Partial<{ to: Address; value: bigint; nonce: number; gas: bigint; maxFeePerGas: bigint }>;
  const tx = (units: bigint, change: Change = {}) => ({ ...fields, ...fee, data: pays(units), ...change });
  const maySign = (units: bigint, change?: Change) =>
    counter.maySign(PERSON, { what: 'transaction', chainId: CHAIN, unsigned: serializeTransaction(tx(units, change)) }, new Date());
  const go = async (units: bigint, change?: Change) => {
    const signed = await mine.signTransaction(tx(units, change));
    const { to, value = 0n, data = '0x', nonce = 0 } = parseTransaction(signed);
    const id = randomUUID();
    await sends.open({
      id,
      chainId: CHAIN,
      wallet: mine.address,
      nonce,
      call: keccak256(stringToHex(callWords({ chainId: CHAIN, to: to!, value, data }))),
    });
    return send(PERSON, { id, chainId: CHAIN, signed });
  };
  const taken = async () =>
    (
      await sql<
        { usd: string }[]
      >`SELECT usd::text FROM protocol.real_money_taken WHERE account = ${mine.address.toLowerCase()} ORDER BY at_ms, key`
    ).map((row) => Number(row.usd));
  return { one, two, lock, go, maySign, taken, counter, mine, nodes, post, store, again: walletSendsAgain(base) };
}
const said = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => 'went',
    (err: { code?: string }) => err.code ?? 'nobody knows',
  );
const REAL = 'wallet.send_real_network';

beforeAll(async () => {
  await assertTestDatabase(sql, 'svc-protocol real-networks.pg.test');
  await applyMigrations(sql, { schema: 'protocol', dir: drizzle, log: () => undefined });
});
beforeEach(async () => {
  await sql`DELETE FROM protocol.real_money_taken`;
  await sql`DELETE FROM protocol.wallet_send_hours WHERE user_id = ${PERSON}`;
});
afterAll(async () => {
  await sql`DELETE FROM protocol.real_money_taken`;
  await sql`DELETE FROM protocol.wallet_send_hours WHERE user_id = ${PERSON}`;
  await db.close();
});

describe('a network where money is real', () => {
  it('isn’t there without the lock, nor with one node, nor with two at the same host', async () => {
    const refuses = async () => Promise.reject(new RealMoneyRefusedError('release_missing'));
    await expect(nodesBehindLock(walletNodesFromSetting(SETTING), refuses)).rejects.toMatchObject({ reason: 'release_missing' });
    const practice = walletNodesFromSetting('{"84532":"https://one.test"}');
    expect(await nodesBehindLock(practice, refuses)).not.toHaveProperty('real');
    for (const wrong of ['"https://one.test"', '["https://one.test"]', '["https://one.test/a","https://one.test/b"]', '[]'])
      expect(() => walletNodesFromSetting(`{"${CHAIN}":${wrong}}`), wrong).toThrow('Refusing to boot');
    expect(() => walletNodesFromSetting('{"84532":["https://one.test","https://two.test"]}')).toThrow('Refusing to boot');
  });

  it('lets dollars out as far as the release goes, and counts one payment once, also with a higher fee', async () => {
    const s = await stand();
    await s.maySign(50_000_000n);
    expect(await s.taken(), 'asking counts nothing').toEqual([]);
    expect(await said(s.go(50_000_000n))).toBe('went');
    expect([s.one.got, s.two.got]).toEqual([1, 1]);
    expect(await said(s.go(50_000_000n, { maxFeePerGas: 3_000_000_000n }))).toBe('went');
    expect(await s.taken()).toEqual([50]);
    expect(await said(s.maySign(50_000_001n, { nonce: 1 }))).toBe(REAL);
    expect(await said(s.go(50_000_001n, { nonce: 1 }))).toBe(REAL);
    expect(await said(s.go(50_000_000n, { nonce: 1, to: SHOP }))).toBe(REAL);
    expect(await said(s.go(1n, { nonce: 1, value: 1n })), 'its own coin: nobody knows what that is worth').toBe(REAL);
    expect(await said(s.go(1n, { nonce: 1, maxFeePerGas: 10n ** 12n }))).toBe('wallet.send_refused');
    expect(s.one.got).toBe(2);
    s.lock.ended = true;
    expect(await said(s.go(1n, { nonce: 1 }))).toBe(REAL);
    expect(await s.taken()).toEqual([50]);
  });

  it('never lets two at once pass the day together', async () => {
    const s = await stand();
    const all = await Promise.all(Array.from({ length: 5 }, (_, nonce) => said(s.go(40_000_000n + BigInt(nonce), { nonce }))));
    expect(all.filter((one) => one === 'went')).toHaveLength(2);
    expect(all.filter((one) => one === REAL)).toHaveLength(3);
    expect(s.one.got).toBe(2);
  });

  it('keeps what a lost answer may have sent, and says nothing definite while one node has it or is silent', async () => {
    const s = await stand();
    [s.one.does, s.two.does] = [{ error: 'insufficient funds for gas * price + value' }, 'dies'];
    expect(await said(s.go(10_000_000n))).toBe('nobody knows');
    [s.one.does, s.two.does] = [{ error: 'transaction underpriced' }, 'takes and dies'];
    expect(await said(s.go(20_000_000n, { nonce: 1 })), 'the other one has it').toBe('went');
    [s.one.does, s.two.does] = [{ error: 'transaction underpriced' }, { error: 'insufficient funds for gas * price + value' }];
    expect(await said(s.go(30_000_000n, { nonce: 2 }))).toBe('wallet.send_fee');
    expect((await s.taken()).sort()).toEqual([10, 20, 30]);
  });

  it('hands nothing in again by itself once the release has ended', async () => {
    const s = await stand();
    [s.one.does, s.two.does] = ['dies', 'dies'];
    await said(s.go(10_000_000n));
    [s.one.does, s.two.does] = ['takes', 'takes'];
    s.lock.ended = true;
    const who = { userId: PERSON, sid: randomUUID() };
    const at = { chainId: CHAIN, wallet: s.mine.address };
    const before = s.one.got;
    expect(await s.again(who, at)).toEqual({ wentIn: 0 });
    expect(s.one.got).toBe(before);
  });

  it('signs nothing that a contract there could take money with, and still signs what takes a payment back', async () => {
    const s = await stand();
    const typed = (primaryType: string, fields: object, domain: object = { chainId: CHAIN, verifyingContract: USDC }) =>
      said(
        s.counter.maySign(
          PERSON,
          {
            what: 'typed data',
            json: JSON.stringify({
              domain,
              primaryType,
              types: { [primaryType]: Object.keys(fields).map((name) => ({ name, type: 'address' })) },
              message: fields,
            }),
          },
          new Date(),
        ),
      );
    expect(await typed('Permit', { owner: s.mine.address, spender: SHOP })).toBe(REAL);
    expect(await typed('Anything', { owner: SHOP }, { chainId: 1, verifyingContract: SHOP })).toBe(REAL);
    expect(await typed('Anything', { owner: SHOP }, { verifyingContract: SHOP }), 'nobody says where').toBe(REAL);
    expect(await typed('CancelAuthorization', { authorizer: s.mine.address })).toBe('went');
    expect(await typed('Permit', { owner: SHOP }, { chainId: 84_532, verifyingContract: USDC })).toBe('went');
  });

  it('is read from both, and only what both say counts', async () => {
    const s = await stand();
    const read = walletNodeReader({ store: s.store, nodes: () => s.nodes, post: s.post });
    const ask = async (method: Parameters<typeof read>[1]['method'], params: unknown[] = []) =>
      read(PERSON, { chainId: CHAIN, method, params }).then(
        ({ result }) => result,
        (err: { code?: string }) => err.code,
      );
    s.two.balance = 7n;
    s.two.block = 98n;
    expect(await ask('eth_getBalance', [s.mine.address, 'latest'])).toBe('0x7');
    expect(await ask('eth_getBlockByNumber', ['latest', false])).toMatchObject({ number: '0x62' });
    const lost = await walletNodeReader({
      store: s.store,
      nodes: () => s.nodes,
      post: async (url, body) => (url.includes('two') ? Promise.reject(new Error('away')) : s.post(url, body)),
    })(PERSON, { chainId: CHAIN, method: 'eth_getBalance', params: [] }).catch((err: { code?: string }) => err.code);
    expect(lost, 'one alone is nobody').toBe('wallet.node_down');
    s.two.chain = 1;
    expect(await said(s.go(1_000_000n))).toBe('wallet.node_down');
  });
});

describe('the hour of a person', () => {
  it('goes on after a restart, and one thing signed twice is one', async () => {
    const may = () => postgresHandInLimit(sql, 2);
    expect(await Promise.all(['a', 'a', 'b'].map((what) => may()(PERSON, what)))).toEqual([true, true, true]);
    expect([await may()(PERSON, 'c'), await may()(PERSON, 'a'), await may()(randomUUID(), 'c')]).toEqual([false, true, true]);
    await sql`UPDATE protocol.wallet_send_hours SET at = at - interval '1 hour' WHERE user_id = ${PERSON}`;
    expect(await may()(PERSON, 'c')).toBe(true);
  });
});

it('the tally takes back only what it is told to, and one name stands for one amount', async () => {
  const tally = new PostgresTally(sql);
  const most = parseAmount('120');
  expect([await tally.take(entry('k', '50'), most), await tally.take(entry('k', '50'), most)]).toEqual([true, false]);
  await expect(tally.take(entry('k', '49'), most)).rejects.toMatchObject({ reason: 'key_reused' });
  await expect(tally.fits(entry('l', '70.000000000000000001'), most)).rejects.toMatchObject({ reason: 'day_total_reached' });
  await tally.giveBack({ purpose: 'send', key: 'k' });
  expect([await tally.counted({ purpose: 'send', key: 'k' }), await tally.take(entry('l', '120'), most)]).toEqual([false, true]);
  const old = { ...entry('old', '120'), atMs: Date.now() - 86_400_001 };
  await tally.giveBack({ purpose: 'send', key: 'l' });
  await tally.take(old, most);
  expect(await tally.take(entry('new', '120'), most)).toBe(true);
  await expect(tally.take({ ...old, atMs: Date.now() }, most)).rejects.toMatchObject({ reason: 'day_total_reached' });
  await tally.giveBack({ purpose: 'send', key: 'new' });
  expect(await tally.take({ ...old, atMs: Date.now() }, most)).toBe(false);
  await expect(tally.take(entry('next', '1'), most)).rejects.toMatchObject({ reason: 'day_total_reached' });
});
