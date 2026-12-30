import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createTestClient,
  createWalletClient,
  encodeFunctionData,
  getAddress,
  hashTypedData,
  http,
  keccak256,
  parseEther,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { loadArtifact } from '../chain/artifacts.js';
import { keeperPlaces, SAFE_CODE_HASHES } from './where.js';
import { ProtectedAccountWarnings, watchedChain, type Warning } from './warnings.js';
import { keeperClient } from './look.js';
import { protectedAccountUse } from './use.js';
import type { Recovery, Vouch } from './vouch.js';
import { MemoryFollowStore } from './warnings.testkit.js';
import {
  devChain,
  devChainReachable,
  devChainRequired,
  devRpcUrl,
  devSuiteClients,
  type DevChainClients,
} from '../../scripts/dev-chain.js';

const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC answered at ${rpcUrl}.`);

const { abi, bytecode } = loadArtifact('AccountKeeper');
const token = loadArtifact('TestToken');
type Part = keyof typeof SAFE_CODE_HASHES;
const parts = JSON.parse(readFileSync(new URL('../../contracts/keeper/safe-1.4.1.json', import.meta.url), 'utf8')) as Record<
  Part,
  { address: Address; code: Hex }
>;

/** Short waits: the other tests share this chain and its clock. The rules between them are the contract's own. */
const WAITS = { slow: 60n, recovery: 90n, silence: 120n, notice: 100n };
/** What a guardian's wallet shows and signs. */
const RECOVER = {
  Recover: [
    { name: 'account', type: 'address' },
    { name: 'newOwner', type: 'address' },
    { name: 'round', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

const ALICE = '11111111-1111-4111-8111-111111111111';
function memoryVouches() {
  const kept: { for: string; vouch: Vouch }[] = [];
  const name = (r: Recovery) => JSON.stringify(r);
  return {
    add: async (recovery: Recovery, vouch: Vouch) => (kept.push({ for: name(recovery), vouch }), true),
    of: async (recovery: Recovery) => kept.filter((one) => one.for === name(recovery)).map((one) => one.vouch),
  };
}

describe.skipIf(!reachable)('a protected account on a chain, with real keys', () => {
  let clients: DevChainClients;
  let keeper: Address;
  let coin: Address;
  let safe: Address;
  let friends: PrivateKeyAccount[];
  let owner: PrivateKeyAccount;
  let daily: PrivateKeyAccount;
  let fresh: PrivateKeyAccount;
  const shop = privateKeyToAccount(generatePrivateKey()).address;
  const thief = privateKeyToAccount(generatePrivateKey()).address;

  const chain = devChain(rpcUrl);
  const tester = () => createTestClient({ mode: 'anvil', chain, transport: http(rpcUrl) });
  const call = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName, args });
  const read = <T>(functionName: string, args: readonly unknown[]) =>
    clients.publicClient.readContract({ address: keeper, abi, functionName, args }) as Promise<T>;
  const held = (who: Address) =>
    clients.publicClient.readContract({ address: coin, abi: token.abi, functionName: 'balanceOf', args: [who] }) as Promise<bigint>;
  /** Sends it as a transaction and says whether the chain took it. The gas is given, so that a refusal is mined as well. */
  async function send(by: PrivateKeyAccount, data: Hex, to: Address = keeper): Promise<boolean> {
    const wallet = createWalletClient({ account: by, chain, transport: http(rpcUrl) });
    const hash = await wallet.sendTransaction({ to, data, gas: 1_500_000n, account: by, chain });
    return (await clients.publicClient.waitForTransactionReceipt({ hash })).status === 'success';
  }
  const store = new MemoryFollowStore();
  const using = () =>
    protectedAccountUse({
      places: keeperPlaces({ keepers: new Map([[chain.id, keeper]]), nodeOf: () => rpcUrl }),
      open: () => keeperClient(rpcUrl),
      since: (chainId, account) => store.since(chainId, account),
      vouches: memoryVouches(),
      mayHandIn: () => true,
    });
  const look = () => using().look({ chainId: chain.id, account: safe, tokens: [coin] });
  /** The way the app sends: tried first, signed on the person's own device, and handed in here. */
  async function handedIn(by: PrivateKeyAccount, data: Hex): Promise<string> {
    const use = using();
    const check = await use.check({ chainId: chain.id, from: by.address, data });
    if (check.is === 'refused') return check.why === 'over limit' ? `${check.why} ${check.left}` : check.why;
    const signed = await by.signTransaction({
      type: 'eip1559',
      chainId: chain.id,
      to: keeper,
      data,
      nonce: check.nonce,
      gas: BigInt(check.gas),
      maxFeePerGas: BigInt(check.maxFeePerGas),
      maxPriorityFeePerGas: BigInt(check.maxPriorityFeePerGas),
    });
    const { hash } = await use.send(ALICE, { chainId: chain.id, signed });
    // The same one again is the same one.
    expect(await use.send(ALICE, { chainId: chain.id, signed })).toEqual({ hash });
    await clients.publicClient.waitForTransactionReceipt({ hash: hash as Hex });
    return (await use.landed({ chainId: chain.id, hash })).state;
  }
  const later = async (seconds: bigint) => {
    await tester().increaseTime({ seconds: Number(seconds) });
    await tester().mine({ blocks: 1 });
  };

  beforeAll(async () => {
    clients = await devSuiteClients(import.meta.url, rpcUrl);
    for (const part of Object.keys(SAFE_CODE_HASHES) as Part[]) {
      expect(keccak256(parts[part].code), part).toBe(SAFE_CODE_HASHES[part]);
      await tester().setCode({ address: parts[part].address, bytecode: parts[part].code });
    }
    const deploy = async (artifact: { abi: typeof abi; bytecode: Hex }, args: readonly unknown[]) => {
      const hash = await clients.walletClient.deployContract({ ...artifact, args, account: clients.walletClient.account!, chain });
      return getAddress((await clients.publicClient.waitForTransactionReceipt({ hash })).contractAddress!);
    };
    keeper = await deploy({ abi, bytecode }, [
      parts.factory.address,
      parts.singleton.address,
      parts.fallbackHandler.address,
      WAITS.slow,
      WAITS.recovery,
      WAITS.silence,
      WAITS.notice,
    ]);
    coin = await deploy(token, ['Test dollars', 'USDT', 6]);
    const person = () => privateKeyToAccount(generatePrivateKey());
    [owner, daily, fresh] = [person(), person(), person()];
    friends = [person(), person(), person()].sort((a, b) => (a.address.toLowerCase() < b.address.toLowerCase() ? -1 : 1));
    for (const one of [owner, daily, fresh, ...friends]) await tester().setBalance({ address: one.address, value: parseEther('1') });
    const start = {
      daily: daily.address,
      heir: zeroAddress,
      silence: 0,
      guardians: friends.map((one) => one.address),
      threshold: 2,
      tokens: [coin],
      limits: [{ perDay: 100n, perPayee: 60n }],
    };
    expect(await send(owner, call('make', [start]))).toBe(true);
    safe = (await read<Address[]>('heldBy', [owner.address]))[0]!;
    await give(safe, 10_000n);
  }, 60_000);

  async function give(to: Address, amount: bigint): Promise<void> {
    const hash = await clients.walletClient.writeContract({
      address: coin,
      abi: token.abi,
      functionName: 'mint',
      args: [to, amount],
      account: clients.walletClient.account!,
      chain,
    });
    await clients.publicClient.waitForTransactionReceipt({ hash });
  }

  // Catches: the contract, the keys a wallet really has and the text a guardian signs not fitting together on a chain, which the Foundry tests can't see.
  it('is found at its address, with the waits it was given', async () => {
    const waits = { slow: 60, recovery: 90, silence: 120, notice: 100 };
    const look = (at: Address) => keeperPlaces({ keepers: new Map([[chain.id, at]]), nodeOf: () => rpcUrl })();
    expect(await look(keeper)).toEqual([{ state: 'ready', chainId: chain.id, keeper, waits }]);
    expect(await look(coin)).toEqual([{ state: 'other_code', chainId: chain.id }]);
  });

  it('is back in its owner’s hands after a lost key, and a stolen daily key never spent more than the limit', async () => {
    const pay = (to: Address, amount: bigint) => call('pay', [safe, coin, to, amount]);
    const said: Warning[] = [];
    const warnings = new ProtectedAccountWarnings({
      places: keeperPlaces({ keepers: new Map([[chain.id, keeper]]), nodeOf: () => rpcUrl }),
      store,
      open: () => watchedChain(rpcUrl),
      publish: async (warning) => void said.push(warning),
      onError: (err) => {
        throw err;
      },
    });
    await warnings.follow(ALICE, chain.id, safe);

    // The thief has the daily key.
    expect(await send(daily, pay(thief, 61n))).toBe(false);
    expect(await send(daily, pay(thief, 60n))).toBe(true);
    expect(await send(daily, pay(thief, 1n))).toBe(false);
    expect(await send(daily, pay(shop, 41n))).toBe(false);
    expect(await send(daily, pay(shop, 40n))).toBe(true);
    expect(await send(daily, call('paySlowly', [safe, coin, thief, 9_000n]))).toBe(false);
    expect(await send(daily, call('stop', [safe]))).toBe(false);
    expect(await held(safe)).toBe(9_900n);

    // The owner's key was used for something big right before it got lost.
    const theft = call('paySlowly', [safe, coin, thief, 9_000n]);
    expect(await send(owner, theft)).toBe(true);

    // Two friends sign what their wallets show them. The new key hands it in and pays for it.
    const { round } = await read<{ round: bigint }>('accountOf', [safe]);
    const deadline = (await clients.publicClient.getBlock()).timestamp + 3_600n;
    const typed = {
      domain: { name: 'INTAFACED protected account', version: '1', chainId: chain.id, verifyingContract: keeper },
      types: RECOVER,
      primaryType: 'Recover',
      message: { account: safe, newOwner: fresh.address, round, deadline },
    } as const;
    expect(hashTypedData(typed)).toBe(await read('recoverDigest', [safe, fresh.address, deadline]));
    const [a, b] = [friends[0]!, friends[1]!];
    const signatures = [await a.signTypedData(typed), await b.signTypedData(typed)];
    const recover = call('recover', [safe, fresh.address, deadline, [a.address, b.address], signatures]);
    const alone = call('recover', [safe, fresh.address, deadline, [a.address], signatures.slice(0, 1)]);
    expect(await send(fresh, alone)).toBe(false);
    expect(await send(fresh, recover)).toBe(true);
    expect(await send(fresh, recover)).toBe(false);
    expect(await send(fresh, call('take', [safe]))).toBe(false);
    await later(WAITS.recovery);
    expect(await send(fresh, call('take', [safe]))).toBe(true);

    // Whoever follows the account was told of each step, and not of an ordinary payment.
    await warnings.tick();
    expect(said.map((one) => one.warning)).toEqual(['payment_asked', 'owner_named', 'owner_changed']);

    // Every old right is dead, and the new key works.
    for (const old of [theft, pay(thief, 1n), call('alive', [safe])]) expect(await send(owner, old)).toBe(false);
    expect(await send(daily, pay(thief, 1n))).toBe(false);
    expect((await read<{ owner: Address }>('accountOf', [safe])).owner).toBe(fresh.address);
    const home = call('paySlowly', [safe, coin, fresh.address, 9_900n]);
    expect(await send(fresh, home)).toBe(true);
    await later(WAITS.slow);
    expect(await send(fresh, home)).toBe(true);
    expect([await held(thief), await held(shop), await held(fresh.address), await held(safe)]).toEqual([60n, 40n, 9_900n, 0n]);
  }, 90_000);

  // Catches: what the app shows and hands on not being what the contract holds. It goes on with the account of the story above.
  it('shows what the contract holds, hands on what was signed, and collects only what guardians sign', async () => {
    const use = using();
    const story = await look();
    expect(story.whole).toBe(true);
    expect(story.state).toMatchObject({ owner: fresh.address, daily: null, threshold: 2, heir: null, next: null });
    expect(story.waiting).toEqual([]);
    expect(story.changes.map((one) => one.what)).toEqual([
      'paid',
      'asked',
      'taken',
      'heir',
      'named',
      'asked',
      'paid',
      'paid',
      'limit',
      'daily',
      'guardians',
      'made',
    ]);
    expect(await use.held({ chainId: chain.id, owner: fresh.address })).toEqual({ accounts: [safe] });
    expect(await use.held({ chainId: chain.id, owner: owner.address })).toEqual({ accounts: [] });

    await give(safe, 1_000n);
    const key = privateKeyToAccount(generatePrivateKey());
    await tester().setBalance({ address: key.address, value: parseEther('1') });
    expect(await handedIn(owner, call('setDaily', [safe, key.address]))).toBe('not yours');
    expect(await handedIn(fresh, call('setDaily', [safe, key.address]))).toBe('done');
    // What the everyday key has left is counted out of the contract's own memory, and what it tells one address is never more.
    const held0 = (await look()).tokens.find((one) => one.token === coin);
    expect(held0).toMatchObject({ symbol: 'USDT', decimals: 6, holds: '1000', perDay: '100', perPayee: '60', left: '0', caps: [] });
    await later(27n * 3_600n);
    expect(await handedIn(key, call('pay', [safe, coin, shop, 61n]))).toBe('over limit 60');
    expect(await handedIn(key, call('pay', [safe, coin, shop, 25n]))).toBe('done');
    expect((await look()).tokens.find((one) => one.token === coin)).toMatchObject({ holds: '975', left: '75' });
    expect(await read('leftToday', [safe, coin, thief])).toBe(60n);
    // What was paid hours ago still counts.
    await later(20n * 3_600n);
    expect((await look()).tokens.find((one) => one.token === coin)?.left).toBe('75');
    expect(await handedIn(key, call('pay', [safe, coin, thief, 60n]))).toBe('done');
    expect((await look()).tokens.find((one) => one.token === coin)?.left).toBe('15');
    expect(await read('leftToday', [safe, coin, privateKeyToAccount(generatePrivateKey()).address])).toBe(15n);

    // A raise and a cap wait, and lowering one voids what was asked on top of it.
    const raise = call('setLimit', [safe, coin, { perDay: 500n, perPayee: 60n }]);
    const cap = call('setCap', [safe, coin, shop, 90n]);
    expect([await handedIn(fresh, raise), await handedIn(fresh, cap), await handedIn(fresh, raise)]).toEqual(['done', 'done', 'too soon']);
    const both = (await look()).waiting;
    expect(both.map((one) => [one.call, one.asked])).toEqual([
      [raise, { what: 'limit', token: coin, perDay: '500', perPayee: '60' }],
      [cap, { what: 'cap', token: coin, payee: shop, perDay: '90' }],
    ]);
    expect(await handedIn(fresh, call('setLimit', [safe, coin, { perDay: 80n, perPayee: 60n }]))).toBe('done');
    expect((await look()).waiting.map((one) => one.asked.what)).toEqual(['cap']);
    await later(WAITS.slow);
    expect(await handedIn(fresh, cap)).toBe('done');
    const after = await look();
    expect(after.waiting).toEqual([]);
    expect(after.tokens.find((one) => one.token === coin)?.caps).toEqual([{ payee: shop, perDay: '90' }]);
    // An order that waits is void once it is stopped, and is not shown any more.
    expect(await handedIn(fresh, raise)).toBe('done');
    expect(await handedIn(fresh, call('stop', [safe]))).toBe('done');
    expect((await look()).waiting).toEqual([]);

    // Only what a guardian signs for exactly this is kept.
    const { round } = await read<{ round: bigint }>('accountOf', [safe]);
    const deadline = Number((await clients.publicClient.getBlock()).timestamp) + 3_600;
    const asked = { chainId: chain.id, account: safe, newOwner: key.address, deadline };
    const newOwner = privateKeyToAccount(generatePrivateKey());
    const recovery = { ...asked, newOwner: newOwner.address };
    const sign = (by: PrivateKeyAccount, more: { round?: bigint; deadline?: number } = {}) =>
      by.signTypedData({
        domain: { name: 'INTAFACED protected account', version: '1', chainId: chain.id, verifyingContract: keeper },
        types: RECOVER,
        primaryType: 'Recover',
        message: { account: safe, newOwner: newOwner.address, round: more.round ?? round, deadline: BigInt(more.deadline ?? deadline) },
      });
    const [a, b] = [friends[2]!, friends[0]!];
    const vouch = async (signer: Address, signature: Hex, into = recovery) =>
      use.vouch({ ...into, signer, signature }).then(
        (now) => now.signatures.map((one) => one.signer),
        (err: Error) => err.message.split(':')[0],
      );
    const NO = 'protocol.protected_account_not_a_guardian';
    expect(await vouch(key.address, await sign(key))).toBe(NO);
    expect(await vouch(a.address, await sign(b))).toBe(NO);
    expect(await vouch(a.address, await sign(a, { round: round + 1n }))).toBe(NO);
    expect(await vouch(a.address, await sign(a), { ...recovery, deadline: deadline + 1 })).toBe(NO);
    const far = deadline + 8 * 86_400;
    expect(await vouch(a.address, await sign(a, { deadline: far }), { ...recovery, deadline: far })).toBe(NO);
    expect(await vouch(a.address, await sign(a))).toEqual([a.address]);
    expect(await vouch(b.address, await sign(b))).toEqual([b.address, a.address]);
    const { signatures, threshold } = await use.vouched(recovery);
    expect(threshold).toBe(2);
    await tester().setBalance({ address: newOwner.address, value: parseEther('1') });
    const recover = call('recover', [
      safe,
      newOwner.address,
      BigInt(deadline),
      signatures.map((one) => one.signer),
      signatures.map((one) => one.signature),
    ]);
    expect(await handedIn(newOwner, recover)).toBe('done');
    expect((await look()).state?.next).toMatchObject({ owner: newOwner.address, byGuardians: true });
    expect(await handedIn(key, call('pay', [safe, coin, shop, 1n]))).toBe('not yours');
    // Used up: this round is over, and nobody hands them in a second time.
    expect((await use.vouched(recovery)).signatures).toEqual([]);
  }, 90_000);

  it('hands on nothing but a signed call to our contract', async () => {
    const use = using();
    const good = {
      type: 'eip1559',
      chainId: chain.id,
      to: keeper,
      data: call('alive', [safe]),
      nonce: 0,
      gas: 100_000n,
      maxFeePerGas: 2n * 10n ** 9n,
    } as const;
    const refused = async (tx: Parameters<typeof daily.signTransaction>[0]) =>
      use.send(ALICE, { chainId: chain.id, signed: await daily.signTransaction(tx) }).then(
        () => 'sent',
        (err: Error) => err.message.replace('protocol.protected_account_call_refused: ', ''),
      );
    expect(await refused({ ...good, to: coin })).toBe('it goes somewhere else.');
    expect(await refused({ ...good, to: null })).toBe('it goes somewhere else.');
    expect(await refused({ ...good, value: 1n })).toBe('it carries coins, and the contract takes none.');
    expect(await refused({ ...good, chainId: 1 })).toBe('it is for another network.');
    expect(await refused({ ...good, gas: 6_000_000n })).toBe('its gas is out of bounds.');
    expect(await refused({ type: 'legacy', chainId: chain.id, to: keeper, data: good.data, nonce: 0, gas: 100_000n, gasPrice: 1n })).toBe(
      'only a transaction of type 2 is taken.',
    );
    const unsigned = await use.send(ALICE, { chainId: chain.id, signed: '0x02c0' }).catch((err: Error) => err.message);
    expect(unsigned).toContain('it can’t be read, or nobody signed it');
  });
});
