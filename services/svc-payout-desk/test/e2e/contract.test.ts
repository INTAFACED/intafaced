import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAddress, parseAbi, type Address, type Hex, type LocalAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { PAYOUT_DESK } from '../../src/chain/artifact.js';
import { Chain, digestOf } from '../../src/chain/chain.js';
import {
  authorizationNonce,
  DESK_ABI,
  firmTypedData,
  joinOwnerSignatures,
  listHash,
  payCall,
  safeTypedData,
  secondTypedData,
  type PayLine,
  type PayoutTerms,
} from '../../src/chain/desk.js';
import { MOST_PEOPLE, TOKEN, TRANSACTION_GAS_CEILING } from '../../src/chain/network.js';
import { localAccount, localKey, startLocalChain, type LocalChain } from '../support/local-chain.js';
import { RpcProxy } from '../support/rpc-proxy.js';
import { usdc } from '../support/world.js';

/** The contract by itself, against Circle's own token code. No server and no database. */
let chain: LocalChain;
let reader: Chain;
beforeAll(async () => {
  chain = await startLocalChain();
  reader = new Chain(chain.url, 200, chain.contract.toLowerCase() as Address);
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

it('the compiled code in the repository is what the source gives', () => {
  const run = spawnSync(process.execPath, ['scripts/compile.mjs', '--check'], { encoding: 'utf8' });
  // A machine without the compiler cannot check it, and says so.
  expect(run.status === 0 || /solc 0.8.28 is not on this machine/.test(run.stderr), run.stderr).toBe(true);
});

it('the deploy script sends nothing until it is told to, then puts exactly our contract there, and refuses other networks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'payout-desk-deploy-'));
  writeFileSync(join(dir, 'key.json'), JSON.stringify({ deployer: localKey(3) }));
  // A node that says it is Base's main net.
  const other = createServer((_req, res) => res.end(JSON.stringify({ jsonrpc: '2.0', id: 0, result: '0x2105' })));
  await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
  try {
    const run = (url: string, ...args: string[]) =>
      new Promise<{ code: number | null; text: string }>((resolve) => {
        const env = { ...process.env, PAYOUT_DESK_DEPLOY_RPC_URL: url, PAYOUT_DESK_DEPLOY_KEY_FILE: join(dir, 'key.json') };
        const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/deploy.ts', ...args], { env });
        let text = '';
        for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
        child.on('exit', (code) => resolve({ code, text }));
      });
    const deployer = localAccount(3).address;
    const dry = await run(chain.url);
    expect(dry).toMatchObject({ code: 0, text: expect.stringContaining('Nothing was sent') });
    expect(await chain.client.getTransactionCount({ address: deployer })).toBe(0);
    const done = await run(chain.url, '--yes');
    expect(done, done.text).toMatchObject({ code: 0 });
    const address = /PAYOUT_DESK_CONTRACT=(0x[0-9a-fA-F]{40})/.exec(done.text)![1] as Address;
    expect(await chain.client.getCode({ address })).toBe(PAYOUT_DESK.runtimeCode);
    expect(await run(`http://127.0.0.1:${(other.address() as AddressInfo).port}`, '--yes')).toMatchObject({
      code: 1,
      text: expect.stringContaining('payout_desk.wrong_chain'),
    });
    for (const r of [dry, done]) expect(r.text).not.toContain(localKey(3).slice(2));
  } finally {
    other.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('what is signed', () => {
  it('is computed the same way here and in the contract', async () => {
    const lines = people(7);
    const t = await terms(localAccount(1).address, { secondApprover: localAccount(2).address });
    const p = { firm: t.firm, id: t.chainPayoutId, secondApprover: t.secondApprover!, validBefore: t.validBefore };
    const words = lines.map((l) => (l.units << 160n) | BigInt(l.address));
    const [nonce, sum] = await chain.client.readContract({
      address: chain.contract,
      abi: DESK_ABI,
      functionName: 'authorizationOf',
      args: [p, words],
    });
    expect([nonce, sum]).toEqual([nonceFor(t, lines), total(lines)]);
    const digest = await chain.client.readContract({
      address: chain.contract,
      abi: parseAbi([
        'struct Payout { address firm; bytes32 id; address secondApprover; uint256 validBefore; }',
        'function secondApprovalDigest(Payout p, uint256 people, uint256 total, bytes32 authorization) view returns (bytes32)',
      ]),
      functionName: 'secondApprovalDigest',
      args: [p, 7n, sum, nonce],
    });
    expect(digest).toBe(digestOf(secondTypedData(t, { nonce, total: sum, people: 7 })));
  });
});

describe('paying a list', () => {
  it('pays everyone exactly, keeps nothing, and refuses the same payout a second time', async () => {
    const lines = people(25);
    const firm = await newWallet(total(lines) + usdc(3));
    const t = await terms(firm.address);
    const data = payCall(t, { lines, firmSignature: await signMoney(firm, t, lines), secondSignature: '0x' });
    expect((await send(data)).status).toBe('success');
    for (const l of lines) expect(await holds(l.address)).toBe(l.units);
    expect(await holds(firm.address)).toBe(usdc(3));
    expect(await holds(chain.contract)).toBe(0n);
    expect(await why(data)).toBe('already_paid_out');
    expect((await send(data)).status).toBe('reverted');
  });

  it('fits the most people we allow in one transaction, all with addresses the token never saw', async () => {
    const lines = people(MOST_PEOPLE);
    const firm = await newWallet(total(lines));
    const t = await terms(firm.address);
    const receipt = await send(
      payCall(t, { lines, firmSignature: await signMoney(firm, t, lines), secondSignature: '0x' }),
      TRANSACTION_GAS_CEILING,
    );
    expect(receipt.status).toBe('success');
    const guess = await reader.estimateCost(MOST_PEOPLE);
    const small = people(1);
    const other = await newWallet(total(small));
    const t2 = await terms(other.address);
    const one = await send(payCall(t2, { lines: small, firmSignature: await signMoney(other, t2, small), secondSignature: '0x' }));
    const guessOne = await reader.estimateCost(1);
    process.stdout.write(
      `gas: ${MOST_PEOPLE} people ${receipt.gasUsed} (guess ${guess.gas}), 1 person ${one.gasUsed} (guess ${guessOne.gas})\n`,
    );
    // Room to spare, and a guess that is a little high but not misleading.
    expect(receipt.gasUsed).toBeLessThan((TRANSACTION_GAS_CEILING * 95n) / 100n);
    for (const [used, guessed] of [
      [receipt.gasUsed, guess.gas],
      [one.gasUsed, guessOne.gas],
    ] as const) {
      expect(guessed).toBeGreaterThanOrEqual(used);
      expect(guessed).toBeLessThan((used * 14n) / 10n);
    }
  });

  it('sends the money of a refused person back to the firm and pays the rest', async () => {
    const lines = people(6);
    await chain.block(lines[2]!.address);
    await chain.block(lines[5]!.address);
    const firm = await newWallet(total(lines));
    const t = await terms(firm.address);
    const receipt = await send(payCall(t, { lines, firmSignature: await signMoney(firm, t, lines), secondSignature: '0x' }));
    expect(receipt.status).toBe('success');
    const [landing] = await reader.landingsIn(receipt);
    expect(landing!.lines.map((l) => l.outcome)).toEqual(['paid', 'paid', 'returned', 'paid', 'paid', 'returned']);
    expect(await holds(firm.address)).toBe(lines[2]!.units + lines[5]!.units);
    expect(landing).toMatchObject({ returned: lines[2]!.units + lines[5]!.units, taken: total(lines) });
    expect(await holds(chain.contract)).toBe(0n);
  });

  it('never leaves people out because the submitter gave too little gas: it is everything or nothing', async () => {
    const lines = people(30);
    const firm = await newWallet(total(lines));
    const t = await terms(firm.address);
    const data = payCall(t, { lines, firmSignature: await signMoney(firm, t, lines), secondSignature: '0x' });
    for (let gas = 250_000n; gas < 1_250_000n; gas += 100_000n) {
      const receipt = await send(data, gas);
      if (receipt.status === 'success') {
        const [landing] = await reader.landingsIn(receipt);
        expect(landing!.returned).toBe(0n);
        return;
      }
      expect(await holds(firm.address)).toBe(total(lines));
    }
    expect((await send(data)).status).toBe('success');
  });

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

describe('what a stranger with the signature can do', () => {
  it('nothing but pay that list: another address, amount, order, person, payout or time does not fit', async () => {
    const lines = people(4);
    const firm = await newWallet(total(lines) * 3n);
    const t = await terms(firm.address);
    const signature = await signMoney(firm, t, lines);
    const thief = localAccount(6).address;
    const lists: PayLine[][] = [
      [{ ...lines[0]!, address: thief }, ...lines.slice(1)],
      [{ ...lines[0]!, units: lines[0]!.units + 1n }, { ...lines[1]!, units: lines[1]!.units - 1n }, ...lines.slice(2)],
      [lines[1]!, lines[0]!, ...lines.slice(2)],
      lines.slice(1),
      [...lines, { address: thief, units: 1n }],
    ];
    for (const list of lists)
      expect(await why(payCall(t, { lines: list, firmSignature: signature, secondSignature: '0x' }))).toBe('signature_no_longer_valid');
    for (const other of [
      { ...t, chainPayoutId: hex(32) },
      { ...t, validBefore: t.validBefore + 1n },
      { ...t, firm: thief },
    ])
      expect(await why(payCall(other, { lines, firmSignature: signature, secondSignature: '0x' }))).toBe('signature_no_longer_valid');
    // Straight at the token: it lets only the named receiver use this kind of signature, and that is the contract.
    const abi = parseAbi([
      'function receiveWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)',
    ]);
    const args = [firm.address, chain.contract, total(lines), 0n, t.validBefore, nonceFor(t, lines), signature] as const;
    await expect(
      chain.client.simulateContract({ account: submitter, address: TOKEN, abi, functionName: 'receiveWithAuthorization', args }),
    ).rejects.toThrow(/caller must be the payee/);
    expect(await why(payCall(t, { lines, firmSignature: signature, secondSignature: '0x' }))).toBe('ok');
  });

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

  it('cannot use another firm to use up a payout id', async () => {
    const lines = people(2);
    const [firm, other] = [await newWallet(usdc(10)), await newWallet(usdc(10))];
    const t = await terms(firm.address);
    const theirs = { ...t, firm: other.address };
    expect(
      (await send(payCall(theirs, { lines, firmSignature: await signMoney(other, theirs, lines), secondSignature: '0x' }))).status,
    ).toBe('success');
    expect(await why(payCall(t, { lines, firmSignature: await signMoney(firm, t, lines), secondSignature: '0x' }))).toBe('ok');
  });
});

describe('refusals', () => {
  it('names why: too little money, too late, an empty or impossible list', async () => {
    const lines = people(2);
    const firm = await newWallet(total(lines) - 1n);
    const t = await terms(firm.address);
    expect(await why(payCall(t, { lines, firmSignature: await signMoney(firm, t, lines), secondSignature: '0x' }))).toBe(
      'insufficient_balance',
    );
    const late = await terms(firm.address, { validBefore: (await chain.client.getBlock()).timestamp });
    expect(await why(payCall(late, { lines, firmSignature: await signMoney(firm, late, lines), secondSignature: '0x' }))).toBe(
      'authorization_expired',
    );
    for (const bad of [
      [],
      [
        { address: hex(20), units: 1n },
        { address: chain.contract, units: 1n },
      ],
    ]) {
      const data = payCall(t, { lines: bad, firmSignature: hex(65), secondSignature: '0x' });
      expect(await why(data)).toBe('refused');
    }
  });
});

describe('two people', () => {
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

it('says which addresses the token blocks and which are contracts, for a full list in one call', async () => {
  const list = people(MOST_PEOPLE).map((l) => l.address);
  await chain.block(list[7]!);
  list[9] = TOKEN;
  const { blocked, contracts } = await reader.checkAddresses(list);
  // USDC blocks itself, so nobody can strand money there.
  expect([...blocked]).toEqual([list[7], TOKEN]);
  expect([...contracts]).toEqual([TOKEN]);
});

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
    const liar = new Chain(proxy.url, 200, chain.contract.toLowerCase() as Address);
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

  it('also when the first hash begins with a byte that no code may begin with', async () => {
    const { client } = chain;
    const at = await client.getBlock();
    const odd = `0xef${'11'.repeat(31)}` as const;
    await client.setStorageAt({ address: store, index: Number((at.number - 1n) % 8_191n), value: odd });
    await client.mine({ blocks: 1 });
    expect(await reader.pastOf((await client.getBlock()).hash, [at.number - 1n])).toEqual([odd]);
  });

  it('says that it cannot on a chain that does not keep them', async () => {
    await chain.client.setCode({ address: store, bytecode: '0x' });
    await chain.client.mine({ blocks: 1 });
    const at = await chain.client.getBlock();
    expect(await reader.pastOf(at.hash, [at.number - 1n])).toBeNull();
  });
});
