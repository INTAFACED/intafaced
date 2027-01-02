import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAddress, type Address, type Hex, type LocalAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { Chain, digestOf } from '../../src/chain/chain.js';
import {
  authorizationNonce,
  firmTypedData,
  joinOwnerSignatures,
  listHash,
  payCall,
  safeTypedData,
  secondTypedData,
  type PayLine,
  type PayoutTerms,
} from '../../src/chain/desk.js';
import { localAccount, startLocalChain, type LocalChain } from '../support/local-chain.js';
import { RpcProxy } from '../support/rpc-proxy.js';
import { usdc } from '../support/world.js';

/** The contract by itself, against Circle's own token code. No server and no database. */
let chain: LocalChain;
let reader: Chain;
beforeAll(async () => {
  chain = await startLocalChain();
  reader = new Chain(chain.url, 200, { contract: chain.contract.toLowerCase() as Address });
});
afterAll(() => chain?.stop());

const hex = (bytes: number) => `0x${randomBytes(bytes).toString('hex')}` as Hex;
const people = (count: number, units = usdc(1)): PayLine[] =>
  Array.from({ length: count }, (_, i) => ({ address: hex(20), units: units + BigInt(i) }));
const total = (lines: readonly PayLine[]) => lines.reduce((all, l) => all + l.units, 0n);
const newWallet = async (units: bigint): Promise<LocalAccount> => {
  const wallet = privateKeyToAccount(generatePrivateKey());
  await chain.mint(wallet.address, units);
  return wallet;
};
const terms = async (firm: Address, change: Partial<PayoutTerms> = {}): Promise<PayoutTerms> => ({
  contract: chain.contract,
  firm,
  chainPayoutId: hex(32),
  secondApprover: null,
  validBefore: (await chain.client.getBlock()).timestamp + 3_600n,
  ...change,
});
const sign = (wallet: LocalAccount, data: unknown): Promise<Hex> => wallet.signTypedData(data as never);
const nonceFor = (t: PayoutTerms, lines: readonly PayLine[]) => authorizationNonce(t, listHash(lines));
const signMoney = (wallet: LocalAccount, t: PayoutTerms, lines: readonly PayLine[]) =>
  sign(wallet, firmTypedData(t, nonceFor(t, lines), total(lines)));

const submitter = localAccount(5);
const send = async (data: Hex, gas = 16_000_000n) =>
  chain.client.waitForTransactionReceipt({
    hash: await chain.client.sendTransaction({ account: submitter, to: chain.contract, data, gas }),
  });
const why = (data: Hex) => reader.simulate(data, submitter.address, 16_000_000n);
const holds = (who: Address) => reader.balance(who);

// Catches: one of the four small contracts that only read is changed and not compiled again; the ordinary tests compare only the contract
// that holds money with its source.
it('the compiled code in the repository is what the source gives', () => {
  const run = spawnSync(process.execPath, ['scripts/compile.mjs', '--check'], { encoding: 'utf8' });
  // A machine without the compiler cannot check it, and says so.
  expect(run.status === 0 || /solc 0.8.28 is not on this machine/.test(run.stderr), run.stderr).toBe(true);
});

describe('paying a list', () => {
  // Catches: the money of a refused person stays in the contract; the ordinary tests run a copy of the contract that is written in
  // TypeScript, never the real code.
  it('holds nothing and loses nothing, whatever the list and whoever is refused', async () => {
    for (let round = 0; round < 12; round++) {
      const lines = people(1 + Math.floor(Math.random() * 20), BigInt(1 + Math.floor(Math.random() * 5_000_000)));
      // Some people twice, some refused.
      if (lines.length > 3) lines.push({ ...lines[0]!, units: 5n });
      const refused = new Set(lines.filter(() => Math.random() < 0.3).map((l) => l.address));
      for (const who of refused) await chain.block(who);
      const spare = BigInt(Math.floor(Math.random() * 1_000));
      const firm = await newWallet(total(lines) + spare);
      const t = await terms(firm.address);
      const receipt = await send(payCall(t, { lines, firmSignature: await signMoney(firm, t, lines), secondSignature: '0x' }));
      expect(receipt.status).toBe('success');
      const back = total(lines.filter((l) => refused.has(l.address)));
      expect(await holds(firm.address)).toBe(spare + back);
      expect(await holds(chain.contract)).toBe(0n);
      for (const who of new Set(lines.map((l) => l.address)))
        expect(await holds(who)).toBe(refused.has(who) ? 0n : total(lines.filter((l) => l.address === who)));
      const [landing] = await reader.landingsIn(receipt);
      expect(landing!.lines.map((l) => [l.address, l.units, l.outcome])).toEqual(
        lines.map((l) => [l.address, l.units, refused.has(l.address) ? 'returned' : 'paid']),
      );
    }
  });
});

// Catches: somebody whose wallet only delegates to code (EIP-7702) is told that they can't be paid; the network of the ordinary tests has no code.
it('a wallet that delegates is a person, and a contract is a contract, whatever its code begins with', async () => {
  const [plain, delegating, contract, alike] = [hex(20), hex(20), hex(20), hex(20)] as Address[];
  await chain.client.setCode({ address: delegating!, bytecode: `0xef0100${chain.contract.slice(2)}` as Hex });
  // As long as a delegation, and none.
  await chain.client.setCode({ address: contract!, bytecode: `0x${'00'.repeat(23)}` });
  await chain.client.setCode({ address: alike!, bytecode: '0x00' });
  await chain.block(delegating!);
  const { contracts, blocked } = await reader.checkAddresses([plain!, delegating!, contract!, alike!]);
  expect([...contracts]).toEqual([contract, alike]);
  expect([...blocked]).toEqual([delegating]);
});

// Catches: whoever submits gives just so little gas that the payout goes through and somebody in it is left out.
// Two things see to it. A call gets at most 63 of 64 parts of the gas, so after a transfer that ran out of it too little is left to finish the
// payout, and all of it is taken back: with Circle's token of today this holds without the contract's own `ROOM` (tried on 1 January 2027).
// `ROOM` is for a token whose transfer would cost many times more, which Circle can put in its place.
it('however little gas it gets, everybody is paid or nobody is', async () => {
  const firm = await newWallet(usdc(100_000));
  // A payout of its own each time, for people who have never held any.
  const fresh = async () => {
    const [lines, t] = [people(6), await terms(firm.address)];
    return { lines, data: payCall(t, { lines, firmSignature: await signMoney(firm, t, lines), secondSignature: '0x' }) };
  };
  const enough = await chain.client.estimateGas({ account: submitter, to: chain.contract, data: (await fresh()).data });
  const seen = new Set<string>();
  for (let gas = enough + 20_000n; gas > 60_000n; gas -= 2_500n) {
    const { lines, data } = await fresh();
    const { status } = await send(data, gas);
    const got = await Promise.all(lines.map((l) => holds(l.address)));
    expect(got, `with ${gas}`).toEqual(lines.map((l) => (status === 'success' ? l.units : 0n)));
    seen.add(status);
  }
  expect([...seen]).toEqual(['success', 'reverted']);
});

describe('what a stranger with the signature can do', () => {
  // Catches: one payout is paid twice, with two lists that were both signed; only the copy in TypeScript refuses it in the ordinary
  // tests.
  it('cannot pay two signed versions of one payout', async () => {
    const [first, second] = [people(3), people(3)];
    const firm = await newWallet(usdc(100));
    const t = await terms(firm.address);
    const calls = [
      payCall(t, { lines: first, firmSignature: await signMoney(firm, t, first), secondSignature: '0x' }),
      payCall(t, { lines: second, firmSignature: await signMoney(firm, t, second), secondSignature: '0x' }),
    ];
    expect((await send(calls[1]!)).status).toBe('success');
    expect(await why(calls[0]!)).toBe('already_paid_out');
    expect((await send(calls[0]!)).status).toBe('reverted');
    expect(await holds(first[0]!.address)).toBe(0n);
  });
});

describe('two people', () => {
  // Catches: the contract pays without the second approver; only the copy in TypeScript asks for that signature in the ordinary tests.
  it('the contract itself refuses without the second approver, and with anybody else', async () => {
    const lines = people(3);
    const [firm, second, stranger] = [await newWallet(usdc(50)), localAccount(2), localAccount(3)];
    const t = await terms(firm.address, { secondApprover: second.address });
    const money = await signMoney(firm, t, lines);
    const approval = secondTypedData(t, { nonce: nonceFor(t, lines), total: total(lines), people: 3 });
    for (const bad of ['0x', await sign(stranger, approval), await sign(firm, approval), money] as Hex[])
      expect(await why(payCall(t, { lines, firmSignature: money, secondSignature: bad }))).toBe('second_approval_no_longer_valid');
    // Leaving the second approver out changes the hash the firm signed.
    expect(await why(payCall({ ...t, secondApprover: null }, { lines, firmSignature: money, secondSignature: '0x' }))).toBe(
      'signature_no_longer_valid',
    );
    expect((await send(payCall(t, { lines, firmSignature: money, secondSignature: await sign(second, approval) }))).status).toBe('success');
  });

  // Catches: the signatures of a Safe's owners are put together in the order they came, and the Safe refuses to pay; the network of the
  // ordinary tests has no Safe.
  it('a real Safe pays when enough of its owners signed, and not before', async () => {
    const owners = [localAccount(1), localAccount(2), localAccount(3)];
    const safe = await chain.newSafe(
      owners.map((o) => o.address),
      2,
    );
    await chain.mint(safe, usdc(50));
    expect(await reader.safe(safe.toLowerCase() as Address)).toEqual({ owners: expect.any(Array), threshold: 2 });
    const lines = people(3);
    const t = await terms(getAddress(safe));
    const digest = digestOf(firmTypedData(t, nonceFor(t, lines), total(lines)));
    const signed = await Promise.all(
      owners.map(async (o) => ({ approver: o.address, signature: await sign(o, safeTypedData(safe, digest)) })),
    );
    expect(await why(payCall(t, { lines, firmSignature: joinOwnerSignatures(signed.slice(0, 1)), secondSignature: '0x' }))).toBe(
      'signature_no_longer_valid',
    );
    const receipt = await send(payCall(t, { lines, firmSignature: joinOwnerSignatures([signed[2]!, signed[0]!]), secondSignature: '0x' }));
    expect(receipt.status).toBe('success');
    expect(await holds(safe)).toBe(usdc(50) - total(lines));
  });
});

// Catches: "paid" is read together with the number of another block; the ordinary tests answer this read from TypeScript and never run
// its code.
it('whether it has paid, and in the same answer for which block', async () => {
  const firm = await newWallet(usdc(10));
  const lines = people(1);
  const t = await terms(firm.address);
  const data = payCall(t, { lines, firmSignature: await signMoney(firm, t, lines), secondSignature: '0x' });
  const before = await chain.client.getBlock();
  await send(data);
  await chain.client.mine({ blocks: 1 });
  const after = await chain.client.getBlock();
  const at = (block: typeof before) => reader.paidAt(t.firm, t.chainPayoutId, block.hash);
  expect(await at(before)).toEqual({ paid: false, number: before.number, parent: before.parentHash });
  expect(await at(after)).toEqual({ paid: true, number: after.number, parent: after.parentHash });
  await expect(reader.paidAt(t.firm, t.chainPayoutId, hex(32))).rejects.toThrow();
});

// Catches: the number of transactions is proven with another account, so one could be sent again; the ordinary tests answer this read
// from TypeScript.
it('how many transactions an account had sent, proven, and in the same answer at which block', async () => {
  const { client } = chain;
  const at = async (block: Awaited<ReturnType<typeof client.getBlock>>, who = submitter.address) => reader.sentAt(who, block.hash!);
  const before = await client.getBlock();
  const count = BigInt(await client.getTransactionCount({ address: submitter.address }));
  await client.sendTransaction({ account: submitter, to: submitter.address, value: 0n });
  await client.mine({ blocks: 1 });
  const after = await client.getBlock();
  expect(await at(before)).toEqual({ count, number: before.number, parent: before.parentHash });
  expect(await at(after)).toEqual({ count: count + 1n, number: after.number, parent: after.parentHash });
  // One that never sent anything and holds nothing.
  expect((await at(after, hex(20))).count).toBe(0n);
  // A number that does not fit to the proof is thrown away.
  const proxy = new RpcProxy(chain.url);
  await proxy.start();
  try {
    const liar = new Chain(proxy.url, 200, { contract: chain.contract.toLowerCase() as Address });
    proxy.rule = (call) => (call.method === 'eth_getTransactionCount' ? 'nothing there' : undefined);
    await expect(liar.sentAt(submitter.address, after.hash!)).rejects.toThrow();
  } finally {
    await proxy.stop();
  }
});

describe('the past of a block in one question', () => {
  /** Where the chain keeps the hashes of its last 8,191 blocks, and the real code of that contract (EIP-2935). */
  const store = '0x0000F90827F1C53a10cb7A02335B175320002935';
  const code =
    '0x3373fffffffffffffffffffffffffffffffffffffffe14604657602036036042575f35600143038111604257611fff81430311604257611fff9006545f5260205ff35b5f5ffd5b5f35611fff60014303065500';

  // Catches: a block that nobody kept counts as known, with an empty hash; the ordinary tests answer this read from TypeScript.
  it('is what the blocks themselves say, at a block given by its hash; and it cannot be said for that block itself or a later one', async () => {
    const { client } = chain;
    await client.mine({ blocks: 900 });
    const head = await client.getBlock();
    const numbers = Array.from({ length: 700 }, (_, i) => head.number - 700n + BigInt(i));
    const hashes = await Promise.all(numbers.map(async (n) => (await client.getBlock({ blockNumber: n })).hash));
    await client.setCode({ address: store, bytecode: code });
    for (const [i, n] of numbers.entries()) await client.setStorageAt({ address: store, index: Number(n % 8_191n), value: hashes[i]! });
    await client.mine({ blocks: 1 });
    // From here on the local chain may keep them itself or not; those from before are there either way.
    const at = await client.getBlock();
    expect(await reader.pastOf(at.hash, numbers)).toEqual(hashes);
    await client.mine({ blocks: 3 });
    expect(await reader.pastOf(at.hash, numbers.slice(-3))).toEqual(hashes.slice(-3));
    expect(await reader.pastOf(at.hash, [at.number])).toBeNull();
    expect(await reader.pastOf(at.hash, [numbers[0]!, at.number + 1n])).toBeNull();
    // Kept nowhere: the whole question fails, and no zero is taken for a hash.
    await client.setStorageAt({ address: store, index: Number(numbers[5]! % 8_191n), value: `0x${'00'.repeat(32)}` });
    await client.mine({ blocks: 1 });
    expect(await reader.pastOf((await client.getBlock()).hash, numbers.slice(0, 10))).toBeNull();
    await expect(reader.pastOf(hex(32), numbers.slice(0, 1))).rejects.toThrow();
  });

  // Catches: a network that keeps no old blocks counts as one that does; the ordinary tests answer this read from TypeScript.
  it('says that it cannot on a chain that does not keep them', async () => {
    await chain.client.setCode({ address: store, bytecode: '0x' });
    await chain.client.mine({ blocks: 1 });
    const at = await chain.client.getBlock();
    expect(await reader.pastOf(at.hash, [at.number - 1n])).toBeNull();
  });
});
